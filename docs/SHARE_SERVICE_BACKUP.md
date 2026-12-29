# Share Service Disaster Recovery & Backup

## Overview

The Share Service requires robust disaster recovery (DR) procedures to protect against data loss and service interruptions. This document defines:
- **RTO** (Recovery Time Objective): 1 hour to restore service
- **RPO** (Recovery Point Objective): 15 minutes (max data loss)

## Backup Strategy

### Backup Architecture

```
Production Environment:
┌─────────────────┐     ┌──────────────┐     ┌──────────────┐
│  PostgreSQL DB  │────▶│ Primary S3   │────▶│ Secondary S3 │
│   Primary (EU)  │     │   (EU-West)  │     │  (US-East)   │
└────────┬────────┘     └──────┬───────┘     └──────┬───────┘
         │                     │                    │
      ┌──▼─────────┐      ┌───▼──────┐        ┌────▼───────┐
      │  Replication        │ Replication        │ Replication
      │  Lag: 2-5s          │ Lag: 100-300ms     │ Lag: 300-600ms
      └───────────┘      └──────────┘        └────────────┘
         
Backup Pipeline (Every 15 minutes):
┌─────────────────┐
│  Incremental    │
│  Backup Job     │
└────────┬────────┘
         │
    ┌────▼──────────────────┐
    │  Collect Changes:      │
    │  - New shares          │
    │  - Updated metadata    │
    │  - Deleted records     │
    └────┬───────────────────┘
         │
    ┌────▼──────────────────┐
    │  Encrypt with Backup  │
    │  Key (rotation: 6mo)   │
    └────┬───────────────────┘
         │
    ┌────▼──────────────────┐
    │  Store:               │
    │  - PostgreSQL backups │
    │  - S3 object backups  │
    │  - Metadata snapshots │
    └────┬───────────────────┘
         │
    ┌────▼──────────────────┐
    │  Replicate to         │
    │  Secondary Region     │
    │  (Async, encrypted)   │
    └────────────────────────┘

Full Backup (Daily, 02:00 UTC):
├─ Database dump (SQL)
├─ All S3 objects manifest
├─ Encryption keys (escrowed)
└─ Configuration snapshot
```

### Backup Schedule

| Type | Frequency | Duration | Retention | Location |
|------|-----------|----------|-----------|----------|
| **Incremental** | Every 15 min | 2-5 min | 24 hours | Primary + Secondary S3 |
| **Hourly** | Every hour | 10-15 min | 7 days | Secondary S3 |
| **Daily** | 02:00 UTC | 30-60 min | 30 days | Secondary S3 + Offline |
| **Weekly** | Sun 03:00 UTC | 60-90 min | 90 days | Offline + Vault |
| **Monthly** | 1st day 04:00 UTC | 90-120 min | 1 year | Offline + Vault |

### Backup Content

Each backup package includes:

```
backup-20240115T143000Z.tar.gz.enc
├── metadata/
│   ├── backup-manifest.json
│   │   {
│   │     "timestamp": "2024-01-15T14:30:00Z",
│   │     "type": "incremental",
│   │     "shareCount": 1250,
│   │     "totalSize": "123.4 GB",
│   │     "keyVersion": 2
│   │   }
│   ├── s3-object-manifest.jsonl
│   │   (List of all S3 objects: key, size, hash, metadata)
│   └── database-state.json
│       (Counts, indices, sequences)
│
├── postgresql/
│   └── backup.sql.gz
│       (SQL dump of PostgreSQL, compressed)
│
├── s3-objects/
│   └── manifest.txt
│       (List of S3 objects backed up)
│
└── encryption/
    └── key-escrow.bin
        (Backup key encrypted with master key)
```

### Backup Encryption

```bash
# Encrypt backup with backup key (separate from share key)
openssl enc -aes-256-cbc -salt -in backup.tar \
  -out backup.tar.enc \
  -K $(aws kms decrypt --ciphertext-blob backup_key.bin --query Plaintext)

# Encrypt backup key with master key (escrow)
aws kms encrypt \
  --key-id alias/eteczka-master \
  --plaintext fileb://backup_key_v1.txt \
  --output text > backup_key_v1.bin

# Upload encrypted backup
aws s3 cp backup.tar.enc s3://eteczka-backups/incremental/
aws s3 cp backup_key_v1.bin s3://eteczka-backups/keys/
```

## Disaster Recovery Procedures

### Scenario 1: Data Corruption in Primary (Low Impact)

**Symptoms**: Few shares show corruption, audit log shows recent anomaly

**RTO**: < 15 minutes  
**RPO**: Last backup (15 min ago max)

**Procedure**:
```
Step 1: Isolate (< 2 min)
  - Set license to read-only: UPDATE ShareLicense SET status='readonly'
  - Alert: Page on-call engineer

Step 2: Identify scope (< 3 min)
  - Run data integrity check:
    SELECT COUNT(*) FROM ShareRecord
    WHERE keyVersion NOT IN (SELECT version FROM EncryptionKey)
  - Find bad records with specific share IDs

Step 3: Point-in-time recovery (< 5 min)
  - Restore database from backup BEFORE corruption
  - Verify file hashes in S3 match backup manifest
  
Step 4: Validate (< 3 min)
  - Run consistency check
  - Verify share counts match
  - Test sample share download

Step 5: Resume (< 2 min)
  - Set license back to active
  - Monitor metrics for 15 minutes
```

### Scenario 2: S3 Outage / Data Loss

**Symptoms**: Unable to upload/download shares, S3 errors in logs

**RTO**: 1 hour  
**RPO**: Last backup (15 min)

**Procedure**:
```
Step 1: Activate failover (< 10 min)
  - Failover S3 to secondary region
  - Update S3 endpoint configuration
  - Redirect all requests to secondary bucket

Step 2: Restore data (< 30 min)
  - Restore S3 objects from backup manifest:
    1. Download incremental backup
    2. Extract S3 objects
    3. Upload to secondary bucket
    4. Verify counts match manifest

Step 3: Update PostgreSQL (< 10 min)
  - Update storageRef paths (old region → new region)
  - Verify referential integrity

Step 4: Validate (< 5 min)
  - Run data consistency check
  - Verify storage usage totals

Step 5: Resume (< 5 min)
  - Set status back to active
  - Monitor S3 operations closely
```

### Scenario 3: Complete Service Failure (Critical)

**Symptoms**: Both primary and secondary down, no access to either region

**RTO**: < 1 hour  
**RPO**: 24 hours (last daily backup)

**Procedure**:
```
Step 1: Activate backup site (< 20 min)
  - Provision new PostgreSQL instance
  - Provision new S3-compatible bucket
  - Set up replication from backup

Step 2: Restore from daily backup (< 30 min)
  - Retrieve encrypted backup from vault
  - Decrypt backup key (need 2 of 3 Shamir shares)
  - Decrypt backup archive
  - Restore PostgreSQL: psql < backup.sql
  - Restore S3 objects: sync from backup manifest

Step 3: Validate (< 5 min)
  - Run integrity checks
  - Verify audit logs intact
  - Test download sample shares

Step 4: DNS failover (< 2 min)
  - Update Route53 to new service location
  - Wait for TTL expiration (5 min worst case)

Step 5: Gradual traffic migration (< 3 min)
  - Increase traffic %: 10% → 25% → 50% → 100%
  - Monitor error rates at each step
```

## Recovery Testing

### Monthly Recovery Drill

**Objective**: Verify backup integrity and test recovery procedures

```
Schedule: Last Monday of each month, 10:00 UTC
Duration: 2-3 hours
Participants: 2 engineers, 1 DBA, 1 ops lead
Environment: Staging (isolated from production)

Step 1: Retrieve backup (10 min)
  - Download backup from vault
  - Verify signature and encryption

Step 2: Restore to staging (45 min)
  - Provision temporary resources
  - Decrypt and extract backup
  - Restore PostgreSQL
  - Restore S3 objects

Step 3: Validation (45 min)
  - Run integrity checks:
    * File count match
    * File hashes match
    * License data consistency
    * Audit log completeness
  - Test share download
  - Verify audit trail

Step 4: Document (20 min)
  - Record actual recovery time
  - Note any deviations from procedure
  - Identify improvements
  - Sign off on success/failure

Step 5: Cleanup (10 min)
  - Destroy temporary resources
  - Update recovery runbook if needed
```

### Validation Checklist

```
Recovery Validation Checklist:

□ Backup file integrity (signature verification)
□ Decryption successful
□ PostgreSQL restore completed
□ Database constraints validated
□ Share count matches manifest
□ File hash verification (1% sample)
□ License data integrity
□ Audit log completeness (last 100 entries)
□ No orphaned S3 objects
□ No missing S3 objects
□ Sample share download successful
□ Performance baseline met (< 1s download)
□ No data corruption detected
□ All audit tables populated
```

## Migration Procedures (File → PostgreSQL+S3)

See: [Multi-Instance Architecture - Migration Strategy](./SHARE_SERVICE_MULTI_INSTANCE.md#migration-strategy-file--postgresql--s3)

## Recovery Runbooks

### Database Recovery from Backup

```bash
#!/bin/bash
# Restore PostgreSQL from backup

BACKUP_FILE="backup-20240115T143000Z.tar.gz.enc"
BACKUP_KEY="backup_key_v1.bin"

# 1. Decrypt backup
aws kms decrypt --ciphertext-blob fileb://${BACKUP_KEY} \
  --query Plaintext --output text | base64 --decode > backup_key.txt

openssl enc -d -aes-256-cbc -in ${BACKUP_FILE} \
  -out backup.tar.gz \
  -K $(cat backup_key.txt | xxd -p -c 256)

# 2. Extract
tar xzf backup.tar.gz

# 3. Restore PostgreSQL
psql postgresql://user:pass@postgres:5432/eteczka < postgresql/backup.sql

# 4. Verify
psql postgresql://user:pass@postgres:5432/eteczka \
  -c "SELECT COUNT(*) as share_count FROM ShareRecord WHERE revokedAt IS NULL"
```

### S3 Object Recovery from Backup

```bash
#!/bin/bash
# Restore S3 objects from backup manifest

BACKUP_MANIFEST="backup-20240115T143000Z/s3-objects/manifest.txt"
SOURCE_BUCKET="eteczka-backups"
DEST_BUCKET="eteczka-share-service"
DEST_REGION="eu-west-1"

# 1. Read manifest and restore objects
while IFS= read -r s3_path; do
  aws s3 cp \
    s3://${SOURCE_BUCKET}/objects/${s3_path} \
    s3://${DEST_BUCKET}/${s3_path} \
    --region ${DEST_REGION}
done < ${BACKUP_MANIFEST}

# 2. Verify counts match
SOURCE_COUNT=$(aws s3 ls s3://${SOURCE_BUCKET}/objects/ --recursive | wc -l)
DEST_COUNT=$(aws s3 ls s3://${DEST_BUCKET}/ --recursive | wc -l)

echo "Source objects: ${SOURCE_COUNT}"
echo "Destination objects: ${DEST_COUNT}"

if [ "${SOURCE_COUNT}" = "${DEST_COUNT}" ]; then
  echo "✓ Recovery successful"
else
  echo "✗ Count mismatch, manual review required"
  exit 1
fi
```

## Related Documentation

- [Multi-Instance Architecture](./SHARE_SERVICE_MULTI_INSTANCE.md)
- [Encryption & Key Management](./SHARE_SERVICE_ENCRYPTION.md)
- [Production Deployment](./SHARE_SERVICE_DEPLOYMENT.md)
- [GDPR & Data Deletion](./SHARE_SERVICE_GDPR.md)
