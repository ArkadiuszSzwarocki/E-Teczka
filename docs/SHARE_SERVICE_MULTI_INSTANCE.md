# Share Service Multi-Instance Architecture

## Executive Summary

The current Share Service operates as a single-instance prototype with file-based storage on the local filesystem. This document outlines the migration strategy to a production-ready multi-instance architecture using PostgreSQL for metadata and S3-compatible object storage for files.

**Current State (Prototype)**:
- Single Node.js Express server
- Local filesystem storage (`/dataDir`)
- No replication or high availability
- Suitable for: testing, staging, small deployments

**Target State (Production)**:
- Multiple service instances (horizontal scaling)
- PostgreSQL 15+ for metadata and audit trails
- S3-compatible object storage (AWS S3, MinIO, Backblaze B2, etc.)
- Zero-downtime deployments
- Geographic redundancy with cross-region replication

## Current Architecture Analysis

### Filesystem Storage Model

```
/dataDir/
├── {shareHash1}.json          # Share metadata + encrypted data
├── {shareHash2}.json
└── {shareHash3}.json

File format (per share):
{
  "version": 1,
  "expiresAt": 1699564324000,
  "mimeType": "application/pdf",
  "iv": "abc123...",            # AES-256-GCM initialization vector
  "tag": "def456...",           # AES-256-GCM authentication tag
  "ciphertext": "base64...",    # Encrypted file bytes
  "salt": "ghi789...",          # For PIN scrypt derivation
  "pinHash": "jkl012...",       # PIN verification hash
  "attempts": 2,
  "blockedUntil": 0,
  "singleUse": false
}
```

### Limitations

| Limitation | Impact | Solution |
|-----------|--------|----------|
| **Single filesystem** | No HA, single point of failure | Distributed object storage |
| **File I/O for each request** | High latency, slow concurrency | Database metadata + object store |
| **No replication** | Data loss if server fails | S3 cross-region replication |
| **Manual backup** | Missing backups during outages | Automated backup pipelines |
| **Scaling difficult** | Cannot add instances easily | Shared PostgreSQL + S3 backend |
| **No quota tracking** | Unbounded growth | License-based quotas in DB |
| **Audit trail limited** | Compliance issues | Comprehensive audit logs in DB |

## Target Multi-Instance Architecture

### Component Diagram

```
┌─────────────────────────────────────────────────┐
│          Load Balancer / API Gateway             │
└──────────────┬──────────────────────────────────┘
               │
        ┌──────┴─────┬──────────┐
        │             │          │
    ┌───▼──┐      ┌──▼──┐    ┌─▼───┐
    │Share │      │Share │    │Share │  (Stateless instances)
    │Svc-1 │      │Svc-2 │    │Svc-N │
    └───┬──┘      └──┬──┘    └─┬───┘
        │             │          │
        └──────┬──────┴──────────┘
               │
        ┌──────▼─────────┐
        │   PostgreSQL   │  (License, audit, encryption keys)
        │   Primary DB   │
        └──────┬─────────┘
               │
        ┌──────▼─────────┐
        │   PostgreSQL   │  (Read replica, standby)
        │   Replica DB   │
        └────────────────┘
        
        ┌──────────────────┐
        │  S3-Compatible   │  (Encrypted file storage)
        │  Object Store    │
        │ (Primary Region) │
        └──────┬───────────┘
               │
        ┌──────▼───────────┐
        │  S3-Compatible   │  (Backup/replication)
        │  Object Store    │
        │(Secondary Region)│
        └──────────────────┘
```

### Database Schema (PostgreSQL)

The existing Prisma schema defines three models for Share Service:

```prisma
model ShareLicense {
  id                Int      @id @default(autoincrement())
  ownerKey          String   @unique
  plan              String   @default("free")
  status            String   @default("active")
  expiresAt         DateTime?
  maxShares         Int      @default(10)
  maxFileSizeMb     Int      @default(50)
  maxStorageGb      Int      @default(1)
  currentStorageGb  Float    @default(0)
  rateLimit         Int      @default(60)
  rateLimitWindow   Int      @default(3600)
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  shares            ShareRecord[]
  auditLogs         ShareAuditLog[]
  
  @@index([status])
  @@index([expiresAt])
}

model ShareRecord {
  id                String   @id
  licenseId         Int
  license           ShareLicense @relation(fields: [licenseId], references: [id], onDelete: Cascade)
  storageRef        String          # S3 path: s3://bucket/region/owner/shareId
  fileSizeBytes     Int
  mimeType          String?
  keyVersion        Int      @default(1)
  hasPin            Boolean  @default(false)
  singleUse         Boolean  @default(false)
  expiresAt         DateTime
  revokedAt         DateTime?
  downloadCount     Int      @default(0)
  createdAt         DateTime @default(now())
  
  @@index([licenseId])
  @@index([licenseId, expiresAt])
  @@index([revokedAt])
}

model EncryptionKey {
  version           Int      @id
  encryptedKeyMaterial String # Encrypted with KMS
  algorithm         String   # AES-256-GCM
  createdAt         DateTime @default(now())
  deprecatedAt      DateTime?
  
  @@index([deprecatedAt])
}

model ShareAuditLog {
  id                Int      @id @default(autoincrement())
  licenseId         Int
  license           ShareLicense @relation(fields: [licenseId], references: [id], onDelete: Cascade)
  shareId           String?
  eventType         String   # SHARE_CREATED, SHARE_ACCESSED, etc.
  details           String?  # JSON
  ipAddress         String?
  userAgent         String?
  createdAt         DateTime @default(now())
  
  @@index([licenseId])
  @@index([createdAt])
  @@index([eventType])
}
```

## Migration Strategy: File → PostgreSQL + S3

### Phase 1: Dual-Write Shadow Mode (Week 1)

```
┌─────────────────┐
│  File Upload    │
└────────┬────────┘
         │
    ┌────▼────┐
    │ Existing│
    │  File   │
    │  Svc    │  (Primary)
    └────┬────┘
         │
    ┌────▼──────┐
    │ PostgreSQL│
    │  Metadata │  (Shadow write, no failures)
    └───────────┘
         │
    ┌────▼──────┐
    │  S3 Blob  │
    │  Storage  │  (Shadow write, ignored)
    └───────────┘
```

**During this phase**:
- Share creation goes to filesystem (primary)
- PostgreSQL and S3 are populated via async background job
- No failures from DB/S3 affect user requests
- Validation: Compare filesystem with DB+S3 hourly

### Phase 2: Validation & Consistency Checks (Week 2)

```
Compare:
- Filesystem state (count, sizes, hashes)
- PostgreSQL metadata (counts, checksums)
- S3 objects (exist, sizes, consistency)
```

Identify discrepancies:
- Files in filesystem not in DB → orphaned, delete
- DB records with no S3 object → corrupted, mark as revoked
- S3 objects untracked → add to DB

### Phase 3: Read Switching (Week 3)

```
Share Access Requests:
1. Try PostgreSQL + S3 (new path)
2. Fall back to filesystem (old path)
3. Log mismatch to alert operators
```

**Success criteria**: 95% of reads hit new path without fallback

### Phase 4: Write Switching (Week 4)

```
Share Creation Requests:
1. Create in PostgreSQL + S3 (primary)
2. Optionally write to filesystem (for safety)
3. If DB/S3 fails, write to filesystem + queue retry
```

**Success criteria**: All new shares created in PostgreSQL+S3, zero filesystem writes

### Phase 5: Cleanup (Week 5)

```
1. Final consistency check
2. Archive filesystem for 30 days (disaster recovery)
3. Delete filesystem data
4. Remove dual-write code
5. Update documentation
```

## S3 Storage Layout

### Bucket Structure

```
s3://eteczka-share-service/
├── region=eu-west-1/              # Regional prefix
│   ├── owner=account-123/
│   │   ├── shareId-001.bin         # Encrypted blob
│   │   ├── shareId-002.bin
│   │   └── shareId-003.bin
│   └── owner=account-456/
│       └── shareId-004.bin
├── region=us-east-1/
│   └── owner=account-789/
│       └── shareId-005.bin
└── backups/                         # Backup snapshots
    ├── 2024-01-01T00:00:00Z/
    │   ├── metadata.jsonl
    │   └── objects-manifest.txt
    └── 2024-01-02T00:00:00Z/
```

### Naming Convention

```
Key Pattern: region={region}/owner={ownerKey}/shareId-{uuid}.bin

Example:
  region=eu-west-1/owner=akd@example.com/shareId-a1b2c3d4-e5f6-7890-ijkl.bin

Metadata stored in PostgreSQL:
  storageRef = "s3://bucket/region/owner/shareId.bin"
```

## Configuration for Production

### Environment Variables

```bash
# Database
DATABASE_URL="postgresql://user:pass@postgres:5432/eteczka"
DATABASE_POOL_SIZE=20
DATABASE_IDLE_TIMEOUT=900
DATABASE_REPLICA_URL="postgresql://user:pass@postgres-replica:5432/eteczka"

# S3 Storage
S3_ENDPOINT="https://s3.amazonaws.com"
S3_BUCKET="eteczka-share-service"
S3_REGION="eu-west-1"
S3_ACCESS_KEY_ID="..."
S3_SECRET_ACCESS_KEY="..."
S3_REPLICA_ENDPOINT="https://s3.us-east-1.amazonaws.com"
S3_REPLICA_BUCKET="eteczka-share-service-backup"

# Encryption Key Management
KMS_KEY_ARN="arn:aws:kms:eu-west-1:123456789:key/..."
KMS_ENDPOINT="https://kms.eu-west-1.amazonaws.com"

# Rate Limiting
RATE_LIMIT_BACKEND="redis"
REDIS_URL="redis://redis:6379/0"

# Logging
LOG_LEVEL="info"
SENTRY_DSN="https://...@sentry.io/..."
```

## Deployment Considerations

### High Availability Setup

**PostgreSQL**:
- Primary-Replica with automatic failover
- Connection pooling (pgBouncer: 100 connections max)
- Replication lag monitoring (<1s target)

**S3**:
- Multi-region replication (RPO: 15min, RTO: 1h)
- Lifecycle policies for auto-cleanup of old backups
- Versioning enabled for all objects

**Share Service Instances**:
- Minimum 3 instances for HA
- Health check endpoint: `GET /health`
- Graceful shutdown: 30s drain period
- Load balancing: round-robin with health checks

### Scaling Considerations

**For 1 million active licenses**:
- PostgreSQL: 32GB RAM, SSD storage
- S3: Automatic scaling, pay-per-use
- Share Service: 100-200 instances (2 vCPU, 2GB RAM each)
- Redis (rate limiting): 1-2 instances (8GB RAM)

**For 100 TB of data**:
- S3 storage cost: ~$2000/month (us-east-1 standard)
- Replication: 1x redundancy = 2x cost
- Backups: 30-day retention = additional 1x cost

## Fallback & Rollback Procedures

### Partial Outage (DB available, S3 unavailable)

```
1. Continue accepting requests
2. Buffer shares to PostgreSQL queue table
3. Background job retries S3 upload (exponential backoff)
4. User can download from temporary cache
5. Eventually consistent when S3 recovers
```

### Major Outage (Both DB and S3)

```
1. Failover to secondary region PostgreSQL
2. Failover to secondary S3 bucket
3. If both fail: use filesystem backup (async restore)
4. Manual intervention: restore from point-in-time backup
```

## Monitoring & Validation

### Key Metrics

```
1. Database Latency
   - p50 < 10ms
   - p95 < 50ms
   - p99 < 100ms

2. S3 Upload Latency
   - p50 < 500ms
   - p95 < 1000ms (includes network)

3. Consistency
   - File count match: filesystem vs DB (hourly)
   - File hash verification: spot check 1% of files
   - Replication lag: < 1 second

4. Availability
   - Share creation success rate > 99.9%
   - Share download success rate > 99.95%
```

### Validation Queries

```sql
-- Compare file counts
SELECT 
  'filesystem' as source,
  COUNT(*) as share_count,
  SUM(fileSizeBytes)/1024/1024/1024 as total_gb
FROM ShareRecord
WHERE revokedAt IS NULL
GROUP BY source

UNION ALL

SELECT
  'db_audit',
  COUNT(*),
  SUM(size_bytes)/1024/1024/1024
FROM share_audit_state_comparison;

-- Find orphaned DB records
SELECT sr.id, sr.storageRef
FROM ShareRecord sr
WHERE sr.revokedAt IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM s3_object_manifest som
    WHERE som.key = sr.storageRef
  )
LIMIT 10;
```

## Related Documentation

- [Disaster Recovery & Backup](./SHARE_SERVICE_BACKUP.md)
- [Encryption & Key Management](./SHARE_SERVICE_ENCRYPTION.md)
- [Production Deployment](./SHARE_SERVICE_DEPLOYMENT.md)
- [Security Audit](./SHARE_SERVICE_SECURITY.md)
