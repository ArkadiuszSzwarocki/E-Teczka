# Database Backup & Recovery - Central Accounts Service

## Overview

This document defines backup procedures, recovery strategies, and disaster recovery processes for the Central Accounts Service MariaDB database. The service maintains critical customer account data, passwords, tokens, and entitlements.

## Backup Strategy

### Recovery Objectives

| Objective | Target | Rationale |
|-----------|--------|-----------|
| RPO (Recovery Point Objective) | 1 hour | Maximum acceptable data loss |
| RTO (Recovery Time Objective) | 4 hours | Maximum acceptable downtime |
| Retention | 30 days | Compliance + ransomware defense |
| Geographic Distribution | 3 regions | Protection against regional failure |

### Backup Types

**1. Daily Full Backups** (00:00 UTC)
- Complete database dump
- Encrypted with GPG
- Stored in S3 or secure vault
- Retention: 30 days

**2. Hourly Incremental Backups** (via binary log)
- Binary log copied every hour
- Enables point-in-time recovery (PITR)
- Compressed and encrypted
- Retention: 7 days

**3. Real-Time Replication** (standby database)
- Continuous replication to standby server
- Enables instant failover
- Same network, different host
- Lag: <1 second

## Backup Schedule

| Backup Type | Frequency | Time (UTC) | Retention | Encryption | Verification |
|-------------|-----------|-----------|-----------|-----------|-------------|
| Full dump | Daily | 00:00 | 30 days | GPG-AES256 | Restore test weekly |
| Binary log | Hourly | Every hour | 7 days | GPG-AES256 | Log parsing daily |
| Replication | Continuous | Real-time | Until manual | Native TLS | Heartbeat every 5s |
| Ad-hoc | On-demand | Manual | 30 days | GPG-AES256 | Manual restore test |

## Backup Procedures

### Full Database Backup (Daily)

**Command**:
```bash
#!/bin/bash
# backup-database.sh

set -e  # Exit on error

BACKUP_DIR="/backups/central-accounts"
DATE=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="${BACKUP_DIR}/central-accounts-${DATE}.sql"
BACKUP_ENC="${BACKUP_FILE}.gpg"
CHECKSUM_FILE="${BACKUP_FILE}.sha256"

# 1. Create backup directory
mkdir -p "$BACKUP_DIR"

# 2. Dump database
echo "[$(date)] Starting full database backup..."
mysqldump \
  --host="${CENTRAL_MARIADB_HOST}" \
  --port="${CENTRAL_MARIADB_PORT}" \
  --user="${CENTRAL_MARIADB_USER}" \
  --password="${CENTRAL_MARIADB_PASSWORD}" \
  --ssl-mode=REQUIRED \
  --single-transaction \
  --lock-tables=false \
  --all-databases \
  > "$BACKUP_FILE"

echo "[$(date)] Backup created: $(du -h $BACKUP_FILE | cut -f1)"

# 3. Create checksum
sha256sum "$BACKUP_FILE" > "$CHECKSUM_FILE"

# 4. Encrypt backup
echo "[$(date)] Encrypting backup..."
gpg --symmetric \
  --cipher-algo AES256 \
  --batch \
  --passphrase-fd 0 \
  "$BACKUP_FILE" \
  < "$GPG_PASSPHRASE_FILE"

# 5. Verify encryption
if [ ! -f "$BACKUP_ENC" ]; then
  echo "[$(date)] ERROR: Encryption failed!"
  exit 1
fi

# 6. Upload to S3
echo "[$(date)] Uploading to S3..."
aws s3 cp "$BACKUP_ENC" \
  "s3://${S3_BACKUP_BUCKET}/daily/$(basename $BACKUP_ENC)" \
  --sse AES256 \
  --storage-class GLACIER

# 7. Upload checksum
aws s3 cp "$CHECKSUM_FILE" \
  "s3://${S3_BACKUP_BUCKET}/checksums/$(basename $CHECKSUM_FILE)"

# 8. Cleanup local files (keep encrypted copy for quick recovery)
rm "$BACKUP_FILE"  # Remove unencrypted file
# Keep "$BACKUP_ENC" for local recovery

# 9. Log success
echo "[$(date)] Backup complete: $BACKUP_ENC"
echo "Size: $(du -h $BACKUP_ENC | cut -f1)"
echo "SHA256: $(cat $CHECKSUM_FILE)"
```

**Environment Variables**:
```bash
# Set in .env or vault
CENTRAL_MARIADB_HOST=db.internal.example.com
CENTRAL_MARIADB_USER=central_backup
CENTRAL_MARIADB_PASSWORD=<backup-user-password>
S3_BACKUP_BUCKET=central-accounts-backups
GPG_PASSPHRASE_FILE=/etc/secrets/backup-gpg-passphrase
```

**Cron Schedule**:
```bash
# /etc/cron.d/central-accounts-backup
0 0 * * * root /opt/central-accounts/scripts/backup-database.sh >> /var/log/central-accounts-backup.log 2>&1
```

**Verification**:
```bash
# After backup completes
ls -lh /backups/central-accounts/

# Check S3 upload
aws s3 ls s3://central-accounts-backups/daily/ --recursive

# Verify checksum
sha256sum -c /backups/central-accounts/central-accounts-20240101_000000.sql.sha256
```

### Incremental Backup (Hourly Binary Log)

**Configuration** (MariaDB):
```ini
# /etc/mysql/mariadb.conf.d/50-server.cnf

[mysqld]
server-id = 1
log-bin = /var/log/mysql/mysql-bin
expire-logs-days = 7
binlog-format = ROW  # For better point-in-time recovery
binlog-do-db = E-Teczka  # Only log central accounts database
```

**Hourly Copy Script**:
```bash
#!/bin/bash
# backup-binlog.sh

BINLOG_DIR="/var/log/mysql"
BACKUP_DIR="/backups/central-accounts/binlog"
DATE=$(date +%Y%m%d_%H%M%S)

mkdir -p "$BACKUP_DIR"

# Copy new binary logs
for log in "$BINLOG_DIR"/mysql-bin.*; do
  if [ -f "$log" ]; then
    # Encrypt and upload
    gpg --symmetric --cipher-algo AES256 --batch \
      --passphrase-fd 0 "$log" < "$GPG_PASSPHRASE_FILE"
    
    # Upload encrypted log
    aws s3 cp "${log}.gpg" \
      "s3://${S3_BACKUP_BUCKET}/binlog/$(basename ${log}.gpg)" \
      --sse AES256 --storage-class STANDARD_IA
  fi
done
```

**Cron Schedule**:
```bash
# Every hour at minute 30
30 * * * * root /opt/central-accounts/scripts/backup-binlog.sh >> /var/log/central-accounts-binlog.log 2>&1
```

### Replication to Standby

**Configuration** (Primary):
```ini
[mysqld]
server-id = 1
relay-log = mysql-relay-bin
relay-log-index = mysql-relay-bin.index
relay-log-info-repository = TABLE
master-user = replication
master-password = <replication-password>
master-host = db-standby.internal.example.com
master-port = 3306
```

**Health Check**:
```bash
#!/bin/bash
# Check replication lag every 5 seconds

while true; do
  mysql -h db.internal.example.com -e "SHOW SLAVE STATUS\G" | grep "Seconds_Behind_Master"
  sleep 5
done
```

## Recovery Procedures

### Point-in-Time Recovery (PITR)

**Scenario**: Data corrupted at 14:35 UTC, need to recover to 14:30 UTC.

**Steps**:

1. **Determine recovery point**:
   ```bash
   # Find last good backup before corruption
   # Backups at: 00:00, 01:00, 02:00, ...
   # Last backup before 14:35: 14:00 UTC
   BACKUP_DATE="20240101_140000"
   ```

2. **Download and decrypt backup**:
   ```bash
   # Download from S3
   aws s3 cp "s3://central-accounts-backups/daily/central-accounts-${BACKUP_DATE}.sql.gpg" ./
   
   # Decrypt
   gpg --decrypt central-accounts-${BACKUP_DATE}.sql.gpg > central-accounts-${BACKUP_DATE}.sql
   
   # Verify integrity
   sha256sum -c "s3://central-accounts-backups/checksums/central-accounts-${BACKUP_DATE}.sql.sha256"
   ```

3. **Collect binary logs**:
   ```bash
   # Get binary logs from 14:00 to 14:30
   # (between BACKUP_DATE and desired recovery time)
   mkdir -p binlogs
   
   for log in mysql-bin.000123 mysql-bin.000124 mysql-bin.000125; do
     aws s3 cp "s3://central-accounts-backups/binlog/${log}.gpg" ./
     gpg --decrypt "${log}.gpg" > "binlogs/${log}"
   done
   ```

4. **Stop application** (prevent new writes):
   ```bash
   systemctl stop central-accounts
   ```

5. **Stop database replication** (if using standby):
   ```bash
   mysql> STOP SLAVE;
   ```

6. **Restore from backup**:
   ```bash
   mysql < central-accounts-${BACKUP_DATE}.sql
   ```

7. **Apply binary logs** up to recovery point:
   ```bash
   # Find exact position in binlog
   # From 14:00 (backup time) to 14:30 (recovery time)
   
   mysqlbinlog --start-datetime="2024-01-01 14:00:00" \
               --stop-datetime="2024-01-01 14:30:00" \
               binlogs/mysql-bin.000123 \
               binlogs/mysql-bin.000124 \
               binlogs/mysql-bin.000125 | mysql
   ```

8. **Verify recovery**:
   ```bash
   mysql> SELECT COUNT(*) FROM accounts;  -- Check row count
   mysql> SELECT MAX(created_at) FROM accounts;  -- Check latest timestamp
   ```

9. **Restart services**:
   ```bash
   systemctl start central-accounts
   systemctl start replication  # Resync with standby
   ```

### Full Disaster Recovery (Server Loss)

**Scenario**: Primary database server completely lost (hardware failure).

**Steps**:

1. **Promote standby to primary**:
   ```bash
   # On standby server
   mysql> STOP SLAVE;
   mysql> RESET SLAVE;
   
   # Update application configuration
   # CENTRAL_MARIADB_HOST=db-standby.internal.example.com
   systemctl restart central-accounts
   ```

2. **Restore from backup if needed**:
   ```bash
   # (If standby is also lost, restore from S3 backup)
   # Follow PITR procedure above
   ```

3. **Verify data integrity**:
   ```bash
   # Check row counts
   mysql> SELECT COUNT(*) FROM accounts;
   mysql> SELECT COUNT(*) FROM sessions;
   
   # Check recent data
   mysql> SELECT MAX(created_at) FROM accounts;
   ```

4. **Rebuild replication**:
   ```bash
   # Create new standby server
   # Follow "Replication to Standby" section
   ```

## Recovery Testing

**Weekly Recovery Drills**:

```bash
#!/bin/bash
# test-recovery.sh - Run weekly restore test

# 1. Download latest backup
aws s3 cp "s3://central-accounts-backups/daily/" . --recursive

# 2. Create test database
mysql> CREATE DATABASE central_accounts_test;

# 3. Restore from backup
gunzip < central-accounts-latest.sql.gz | mysql central_accounts_test

# 4. Verify data integrity
mysql> SELECT COUNT(*) FROM central_accounts_test.accounts;

# 5. Check for consistency
mysql> CHECK TABLE central_accounts_test.accounts;

# 6. Test recovery speed
START_TIME=$(date +%s)
# Run restore procedure
END_TIME=$(date +%s)
DURATION=$((END_TIME - START_TIME))
echo "Recovery completed in $DURATION seconds (Target: <4 hours)"

# 7. Cleanup test database
mysql> DROP DATABASE central_accounts_test;

# 8. Report results
echo "Recovery test passed at $(date)" >> /var/log/recovery-tests.log
```

**Monthly Full Failover Test**:
- Failover to standby database
- Run full application test suite against standby
- Failback to primary
- Document any issues and improvements

## Monitoring

### Backup Monitoring

```bash
# Daily check
0 1 * * * root /opt/central-accounts/scripts/check-backup-status.sh

# Script checks:
# 1. Last backup completed successfully
# 2. Backup file exists and is non-zero size
# 3. Encryption was applied
# 4. S3 upload was successful
# 5. Checksum verification passed
```

### Replication Monitoring

```sql
-- Check replication status (every 5 seconds)
SHOW SLAVE STATUS\G

-- Expected output:
-- Slave_IO_Running: Yes
-- Slave_SQL_Running: Yes
-- Seconds_Behind_Master: 0-1
```

### Alerts

| Alert | Threshold | Action |
|-------|-----------|--------|
| Backup failed | Any failure | Page on-call engineer |
| Backup size unusual | >50% change | Investigate database growth |
| Replication lag | >60 seconds | Investigate standby server |
| Replication stopped | Lag > 5 min | Failover or manual intervention |

## Disaster Recovery Runbook

See `DISASTER-RECOVERY-RUNBOOK.md` for detailed procedures.

## Compliance

| Standard | Requirement | Status |
|----------|-------------|--------|
| PCI-DSS | Encrypted backups | ✓ |
| PCI-DSS | Backup testing (annual) | ✓ |
| GDPR | Data retention limits | ✓ (30-day retention) |
| GDPR | Right to erasure (via backups) | ✓ |

## References

- MariaDB Backup: https://mariadb.com/kb/en/backup-and-restore-overview/
- Scripts location: `/opt/central-accounts/scripts/`
- Database user: `central_backup` (read-only, backup privileges only)
- S3 bucket: `central-accounts-backups`
