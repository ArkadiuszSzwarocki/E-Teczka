# Share Service Production Deployment Guide

## Infrastructure Requirements

### Minimum Production Setup

```yaml
# AWS Infrastructure
Compute:
  - EC2 Instances: 2x t3.large (auto-scaling group, min=2, max=5)
  - Load Balancer: Application Load Balancer (ALB)
  - Container: Docker containers in ECS or Kubernetes

Database:
  - PostgreSQL 14+: Multi-AZ RDS instance (db.r6i.xlarge recommended)
  - Backup: Automated daily snapshots + cross-region replication
  - Connection pooling: PgBouncer (25-50 connections)

Storage:
  - S3 bucket: Versioning enabled, encryption at rest (KMS)
  - Lifecycle: 7-year retention for audit compliance
  - Replication: Cross-region for disaster recovery

Network:
  - VPC: Private subnets for database/cache
  - Security Groups: Minimal privileges principle
  - NAT Gateway: Outbound internet (future integrations)

Monitoring:
  - CloudWatch: CPU, memory, disk, database metrics
  - X-Ray: Distributed tracing for requests
  - SNS: Alert notifications
  - CloudTrail: API audit logging

Backup:
  - RDS: Automated backups (7-day retention)
  - S3: Versioning + cross-region replication
  - Disaster recovery: Monthly recovery drills

Security:
  - ACM: TLS/SSL certificates for HTTPS
  - Secrets Manager: Store master encryption key
  - IAM: Fine-grained permissions (no root access)
  - VPC Endpoints: Private access to AWS services
```

### High Availability Setup

```yaml
# Multi-Region Active-Active
Regions: us-east-1 (primary), eu-west-1 (secondary)
Route53: Failover routing + health checks

Share Service Instances:
  Region 1:
    - ASG: 2-5 instances across 3 AZs
    - Database: PostgreSQL primary
    - Cache: Redis cluster
    - S3: Regional bucket

  Region 2:
    - ASG: 2-5 instances across 3 AZs
    - Database: PostgreSQL read replica
    - Cache: Redis replica
    - S3: Cross-region replication

Data Replication:
  - Database: Streaming replication (RPO < 1 minute)
  - S3: Cross-region replication (RPO < 15 minutes)
  - Cache: Primary-replica synchronization

Failover Procedure:
  1. Route53 detects unhealthy primary region
  2. Automatically routes traffic to secondary region
  3. Secondary database promoted to primary
  4. Manual re-sync of primary region (after recovery)
```

## Database Setup Procedures

### PostgreSQL Installation & Configuration

```bash
# 1. Install PostgreSQL 14 (AWS RDS)
# Skip for managed RDS; AWS handles this

# 2. Create database and user
psql -U postgres
> CREATE DATABASE share_service;
> CREATE USER share_user WITH PASSWORD 'secure_password_min_32_chars';
> ALTER ROLE share_user SET client_encoding TO 'utf8';
> GRANT ALL PRIVILEGES ON DATABASE share_service TO share_user;

# 3. Connect as share_user and run Prisma migrations
DATABASE_URL="postgresql://share_user:password@rds.amazonaws.com:5432/share_service"
npx prisma migrate deploy
```

### Prisma Schema Deployment

```bash
# 1. Generate Prisma client
npx prisma generate

# 2. Run migrations in production
DATABASE_URL="postgresql://..." npx prisma migrate deploy

# 3. Seed initial data (if needed)
npx prisma db seed

# 4. Verify tables
npx prisma db pull  # Verify schema matches
```

### Schema Verification

```sql
-- Verify required tables exist
\dt

-- Should see:
-- ShareLicense | Table
-- ShareRecord | Table
-- EncryptionKey | Table
-- ShareAuditLog | Table
-- License | Table

-- Verify indexes
\di

-- Should see:
-- idx_share_license_owner_key
-- idx_share_record_token_hash
-- idx_share_audit_owner_key
-- idx_encryption_key_version
```

### Backup Configuration

```bash
# 1. Enable automated backups (AWS RDS)
aws rds modify-db-instance \
  --db-instance-identifier share-service-prod \
  --backup-retention-period 35 \
  --preferred-backup-window "03:00-04:00" \
  --enable-cloudwatch-logs-exports postgresql

# 2. Enable cross-region backup
aws rds create-db-instance-read-replica \
  --db-instance-identifier share-service-backup \
  --source-db-instance-identifier share-service-prod \
  --source-region us-east-1 \
  --region eu-west-1

# 3. Test backup restore (monthly)
aws rds restore-db-instance-from-db-snapshot \
  --db-instance-identifier share-service-restore \
  --db-snapshot-identifier share-service-prod-20240101
```

## Encryption Key Management Setup

### Master Key Generation & Storage

```bash
# 1. Generate 256-bit master key
openssl rand -hex 32
# Output: a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1

# 2. Store in AWS Secrets Manager
aws secretsmanager create-secret \
  --name share-service/master-key \
  --description "Master encryption key for Share Service" \
  --secret-string "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1" \
  --tags Key=Environment,Value=Production

# 3. Retrieve in application (not in code!)
aws secretsmanager get-secret-value \
  --secret-id share-service/master-key
```

### Key Rotation Implementation

```bash
# 1. Add new key version to secrets manager
aws secretsmanager put-secret-value \
  --secret-id share-service/master-key \
  --secret-string "new_key_hex_value" \
  --client-request-token "rotation-token-uuid"

# 2. Database migration (dual-write phase)
# - New shares encrypted with new key
# - Old shares with old key still decrypted

# 3. Re-encrypt existing shares (background job)
npx ts-node backend/scripts/rotateEncryptionKeys.ts \
  --batch-size 1000 \
  --delay 100  # 100ms between batches

# 4. Mark rotation complete
aws secretsmanager update-secret-version-stage \
  --secret-id share-service/master-key \
  --version-stage AWSCURRENT \
  --move-to-version-id "new-version-id"

# 5. Deactivate old key (after 90 days)
# Keep old key for 90 days to allow fallback if needed
```

### Disaster Recovery Key Backup

```bash
# 1. Create Shamir secret sharing (2-of-3)
openssl rand -hex 32 | \
  python3 -c "
import sys
from shamir import split_secret
key = sys.stdin.read().strip()
shares = split_secret(key, 3, 2)  # Create 3 shares, need 2 to recover
for i, share in enumerate(shares):
  print(f'Share {i+1}: {share}')
"

# 2. Store shares separately
# Share 1: AWS Secrets Manager (primary)
# Share 2: Offline safe deposit box
# Share 3: Encrypted USB drive in secure location

# 3. Recovery procedure
python3 -c "
from shamir import recover_secret
share1 = 'share1_hex_value'
share2 = 'share2_hex_value'
key = recover_secret([share1, share2])
print(f'Recovered key: {key}')
"
```

## License System Integration Checklist

```bash
# Production deployment checklist

## License Verification
- [ ] ShareLicense table populated with plan definitions
- [ ] License middleware active on all /share-service endpoints
- [ ] Expiry cron job running (hourly)
- [ ] License suspension working (HTTP 403 when expired)

## Plan Configuration
- [ ] Free plan: 10 shares, 10MB max, 100MB total
- [ ] Pro plan: 50 shares, 100MB max, 10GB total
- [ ] Enterprise plan: 500 shares, 1GB max, 100GB total

## Admin License Management
- [ ] License creation endpoint: POST /admin/licenses
- [ ] License revocation endpoint: DELETE /admin/licenses/{id}
- [ ] License upgrade endpoint: PATCH /admin/licenses/{id}
- [ ] License status endpoint: GET /admin/licenses/{id}

## Usage Tracking
- [ ] Rate limiting: sliding window per license
- [ ] Storage quota: enforce before accepting shares
- [ ] File size: reject > plan max
- [ ] Share count: reject when at limit

## Monitoring
- [ ] Alert: License expiry (7 days before)
- [ ] Alert: Quota approaching (80%+ used)
- [ ] Alert: Suspicious spike in share creation
- [ ] Dashboard: License usage by plan
```

## Monitoring & Alerting Setup

### CloudWatch Metrics

```bash
# 1. Enable Share Service metrics
aws cloudwatch put-metric-alarm \
  --alarm-name share-service-error-rate \
  --alarm-description "Alert if error rate > 1%" \
  --metric-name ErrorRate \
  --namespace ShareService \
  --statistic Average \
  --period 60 \
  --threshold 1.0 \
  --comparison-operator GreaterThanThreshold \
  --alarm-actions "arn:aws:sns:us-east-1:123456789:alerts"

# 2. CPU & Memory
aws cloudwatch put-metric-alarm \
  --alarm-name share-service-cpu-high \
  --metric-name CPUUtilization \
  --namespace AWS/EC2 \
  --statistic Average \
  --period 300 \
  --threshold 80 \
  --comparison-operator GreaterThanThreshold

# 3. Database connections
aws cloudwatch put-metric-alarm \
  --alarm-name share-service-db-connections \
  --metric-name DatabaseConnections \
  --namespace AWS/RDS \
  --statistic Average \
  --period 60 \
  --threshold 40 \
  --comparison-operator GreaterThanThreshold
```

### Application Logging

```javascript
// backend/middleware/logging.ts
import winston from 'winston';

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.json(),
  defaultMeta: { service: 'share-service' },
  transports: [
    new winston.transports.File({ filename: 'error.log', level: 'error' }),
    new winston.transports.File({ filename: 'combined.log' }),
  ],
});

// Log share operations
logger.info('Share created', {
  shareId: share.id,
  ownerKey: sha256(owner.id),
  fileSize: share.fileSizeBytes,
  license: share.licenseId,
});

// Log failed access attempts
logger.warn('Invalid share token', {
  token: sha256(token), // Log hash, not token
  attempt: 1,
  ip: req.ip,
  licenseSuspended: license.suspended,
});
```

### Alert Thresholds

| Metric | Threshold | Action |
|--------|-----------|--------|
| Error rate | > 1% | Page oncall |
| Response time (p99) | > 2s | Alert |
| Database CPU | > 80% | Scale up |
| Memory usage | > 85% | Restart app |
| Disk space | < 10% | Archive/cleanup |
| Failed license verifications | > 10/min | Investigate |
| Rate limit rejections | > 50/min | Check for abuse |
| Encryption errors | > 0 | Page immediately |

## Disaster Recovery Procedures

### Recovery Time Objectives (RTO) & Recovery Point Objectives (RPO)

```
RTO: Recovery Time Objective (downtime tolerance)
- Target RTO: 1 hour
- Acceptable downtime: < 60 minutes

RPO: Recovery Point Objective (data loss tolerance)
- Target RPO: 15 minutes
- Acceptable data loss: < 15 minutes
```

### RTO/RPO Strategy

```
Backup Frequency:
- Database: Hourly snapshots (RPO 1 hour)
- S3: Continuous replication (RPO 15 minutes)
- Encryption keys: Quarterly backup + Shamir shares

Recovery Locations:
- Primary: us-east-1 (active)
- Secondary: eu-west-1 (read-only replica)
- Tertiary: Offline archive (tape backup)

Expected Recovery Times:
- Scenario 1 (single instance failure): 5 minutes
  - Load balancer detects health check failure
  - Routes traffic to remaining instances
  
- Scenario 2 (database node failure): 15 minutes
  - RDS automatic failover to standby
  - Application reconnects (connection pooling)
  
- Scenario 3 (region failure): 1 hour
  - Promote secondary region to primary
  - Update Route53 routing policy
  - Verify data consistency before accepting writes
```

### Monthly Recovery Drill Checklist

```bash
#!/bin/bash
# disaster_recovery_drill.sh

# 1. Backup snapshot
SNAPSHOT_ID=$(date +%Y%m%d%H%M%S)
aws rds create-db-snapshot \
  --db-instance-identifier share-service-prod \
  --db-snapshot-identifier "drill-$SNAPSHOT_ID"

echo "✓ Snapshot created: drill-$SNAPSHOT_ID"

# 2. Restore to test environment
aws rds restore-db-instance-from-db-snapshot \
  --db-instance-identifier "share-service-restore-$SNAPSHOT_ID" \
  --db-snapshot-identifier "drill-$SNAPSHOT_ID" \
  --publicly-accessible false

echo "✓ Restore in progress..."

# 3. Wait for restore to complete
aws rds wait db-instance-available \
  --db-instance-identifier "share-service-restore-$SNAPSHOT_ID"

echo "✓ Database available"

# 4. Test connection
psql -h "share-service-restore-$SNAPSHOT_ID.123456.us-east-1.rds.amazonaws.com" \
  -U share_user \
  -d share_service \
  -c "SELECT COUNT(*) FROM \"ShareRecord\";" && \
  echo "✓ Database accessible"

# 5. Verify data integrity
psql -h "share-service-restore-$SNAPSHOT_ID.123456.us-east-1.rds.amazonaws.com" \
  -U share_user \
  -d share_service \
  -c "SELECT COUNT(*) FROM \"ShareRecord\" WHERE \"createdAt\" > NOW() - INTERVAL '1 hour';" && \
  echo "✓ Recent data present"

# 6. Test decryption
node -e "
const crypto = require('crypto');
const key = Buffer.from(process.env.MASTER_KEY, 'hex');
const testShare = { /* retrieve from restored DB */ };
// Attempt decryption
console.log('✓ Encryption key accessible');
"

# 7. Cleanup
aws rds delete-db-instance \
  --db-instance-identifier "share-service-restore-$SNAPSHOT_ID" \
  --skip-final-snapshot

echo "✓ Restore deleted"
echo "✅ Recovery drill complete at $(date)"
```

### Incident Response Procedure

```
DURING AN OUTAGE:

1. DETECT (Automated)
   - CloudWatch alarm triggers
   - PagerDuty notification sent
   - Oncall engineer paged

2. ASSESS (< 5 minutes)
   - Check CloudWatch dashboard
   - Review logs for errors
   - Determine scope: (single instance | database | region)

3. COMMUNICATE (< 10 minutes)
   - Update status page
   - Notify affected customers
   - Estimate time to recovery

4. RECOVER (depends on scenario)
   - Single instance: Wait for auto-recovery or manual restart
   - Database: Wait for RDS failover or restore from snapshot
   - Region: Promote secondary region to primary

5. VERIFY (< 60 minutes)
   - Health checks pass
   - Shares downloadable
   - Encryption working
   - Audit logs consistent

6. DOCUMENT
   - Incident timeline
   - Root cause analysis
   - Preventive measures
   - Update runbooks
```

## Production Checklist

Before deploying to production:

```bash
# Security
- [ ] All secrets stored in AWS Secrets Manager
- [ ] No hardcoded API keys or passwords
- [ ] TLS/SSL certificates valid and installed
- [ ] Security headers configured (CSP, X-Frame-Options, etc)
- [ ] SQL injection prevention verified (Prisma ORM)
- [ ] Authentication/authorization tested

# Performance
- [ ] Load testing completed (target: 100 req/s per instance)
- [ ] Database query optimization done
- [ ] Connection pooling configured (25-50 connections)
- [ ] Caching strategy implemented (Redis)
- [ ] Response time SLA met (p99 < 2s)

# Reliability
- [ ] Auto-scaling configured (2-5 instances)
- [ ] Load balancer health checks active
- [ ] Database backups scheduled
- [ ] Disaster recovery tested (monthly drill)
- [ ] Monitoring/alerting configured

# Compliance
- [ ] Audit logging enabled (7-year retention)
- [ ] GDPR compliance verified
- [ ] Data deletion working
- [ ] Encryption key management documented
- [ ] License verification working

# Operations
- [ ] Runbooks created for common issues
- [ ] Oncall rotation established
- [ ] Incident response procedure documented
- [ ] Status page configured
- [ ] Customer support escalation path clear

# Testing
- [ ] Unit tests passing (> 80% coverage)
- [ ] Integration tests passing
- [ ] Load tests passing (target throughput)
- [ ] Security tests passing (25-item checklist)
- [ ] Disaster recovery drill completed
```

## Related Documentation

- [Security Audit & Testing](./SHARE_SERVICE_SECURITY.md)
- [Encryption & Key Management](./SHARE_SERVICE_ENCRYPTION.md)
- [Disaster Recovery](./SHARE_SERVICE_BACKUP.md)
- [GDPR & Data Deletion](./SHARE_SERVICE_GDPR.md)
