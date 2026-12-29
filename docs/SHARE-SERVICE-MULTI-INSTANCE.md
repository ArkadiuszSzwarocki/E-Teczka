# Share Service: Multi-Instance Architecture Guide

## Current State Analysis

### Single-Instance Architecture (Current)

```
User Request → Share Service (Node.js Express)
                    ↓
            Local File System (/data)
                    ↓
            Share Files (JSON + encrypted data)
```

**Limitations:**
1. **State Not Shared** — Revocation list only on local instance
2. **No Horizontal Scaling** — Each instance has separate data
3. **Loss of State** — Restarting loses revocation tracking
4. **Backup Complexity** — Must backup filesystem per instance
5. **No Database Coordination** — Can't query revocation list
6. **Storage Bottleneck** — Limited by instance's disk
7. **No Multi-AZ** — Single point of failure

## Multi-Instance Options

### Option A: PostgreSQL + S3 (Recommended for Scale)

```
                ┌─────────────────┐
                │   Reverse Proxy │
                │  (Rate Limiting)│
                └────────┬────────┘
                         │
        ┌────────────────┼────────────────┐
        │                │                │
   Instance 1       Instance 2       Instance 3
   (Share API)      (Share API)      (Share API)
        │                │                │
        └────────────────┼────────────────┘
                         │
                 ┌───────┴────────┐
                 │                │
           PostgreSQL           S3/GCS
           (Metadata)        (Encrypted Files)
```

**Benefits:**
- ✅ Horizontal scaling (add instances)
- ✅ Shared state via database
- ✅ Managed storage service
- ✅ Built-in redundancy (S3)
- ✅ Cost-effective at scale
- ✅ Easy backup/recovery
- ✅ Multi-AZ support

**Tradeoffs:**
- ❌ Requires database management
- ❌ S3 latency for downloads
- ❌ Additional service dependencies
- ❌ Higher operational complexity
- ❌ S3 costs for large files

**Costs (AWS, monthly):**
- PostgreSQL RDS: $50-200 (depends on size)
- S3 Storage: $0.023 per GB
- S3 Data Transfer: $0.09 per GB (outbound)
- Example: 10GB storage + 100GB transfers = ~$240

### Option B: PostgreSQL + Binary BLOB

```
                ┌─────────────────┐
                │   Reverse Proxy │
                └────────┬────────┘
                         │
        ┌────────────────┼────────────────┐
        │                │                │
   Instance 1       Instance 2       Instance 3
   (Share API)      (Share API)      (Share API)
        │                │                │
        └────────────────┼────────────────┘
                         │
                 PostgreSQL (All Data)
         ┌─────────────────────────────┐
         │  Metadata + Encrypted Files │
         │        in BYTEA columns     │
         └─────────────────────────────┘
```

**Benefits:**
- ✅ Single dependency (just database)
- ✅ Atomic transactions
- ✅ Simpler disaster recovery
- ✅ No additional service costs
- ✅ Full ACID guarantees
- ✅ Easier access control

**Tradeoffs:**
- ❌ Database I/O bottleneck
- ❌ Difficult to scale past ~100GB
- ❌ Backup size = database size
- ❌ Recovery slower (restore from backup)
- ❌ No CDN distribution
- ❌ Higher database costs at scale

**Costs (AWS, monthly):**
- PostgreSQL RDS (high spec): $500-2000
- Storage: included in RDS cost
- Backups: included
- Example: 50GB database = ~$1000

### Comparison Matrix

| Feature | Option A (PG+S3) | Option B (PG+BLOB) | Single File |
|---------|------------------|--------------------|-------------|
| **Scalability** | ⭐⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐ |
| **Performance** | ⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐⭐⭐⭐ |
| **Cost (small)** | ⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐⭐⭐⭐ |
| **Cost (large)** | ⭐⭐⭐⭐⭐ | ⭐⭐ | N/A |
| **Operational** | ⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ |
| **Recovery** | ⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐ |
| **Multi-AZ** | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐ |

## Recommended Migration Path

### Phase 1: Hybrid Mode (Weeks 1-2)

```
Share Service Instance
    ↓
    ├→ Local Filesystem (current)
    └→ PostgreSQL (new, metadata only)
```

**Purpose:** Validate PostgreSQL without breaking current system
**Implementation:**
1. Add PostgreSQL connection to Share Service
2. Sync metadata to PostgreSQL on share creation
3. Fall back to filesystem if DB fails
4. Monitor dual writes for discrepancies

**Risk:** Low — filesystem still source of truth

### Phase 2: Read from Database (Weeks 3-4)

```
Share Service Instance
    ↓
PostgreSQL (primary for metadata)
    ↓
Local Filesystem (fallback, deprecated)
```

**Purpose:** Verify database reads work correctly
**Implementation:**
1. Read revocation list from PostgreSQL
2. Validate download access from database
3. Log filesystem/database mismatches
4. Plan filesystem deprecation

**Risk:** Medium — need failover to filesystem

### Phase 3: S3 Migration (Weeks 5-6)

```
Share Service Instance
    ↓
PostgreSQL (metadata) + S3 (files)
    ↓
(Filesystem deprecated)
```

**Purpose:** Move to scalable architecture
**Implementation:**
1. Add S3 SDK to Share Service
2. Upload new shares to S3
3. Keep metadata in PostgreSQL
4. Update download handler for S3

**Risk:** High — requires S3 credentials/setup

### Phase 4: Instance Replication (Weeks 7-8)

```
Reverse Proxy / LB
    ├→ Instance 1 (read)
    ├→ Instance 2 (read)
    ├→ Instance 3 (read)
    └→ Instance 4 (read)
        ↓
PostgreSQL (primary) + S3
```

**Purpose:** Enable horizontal scaling
**Implementation:**
1. Set up multiple instances
2. All share PostgreSQL/S3 backend
3. Add load balancer
4. Implement health checks

**Risk:** Medium — distributed system complexity

## Database Schema (PostgreSQL)

### Core Tables

```sql
-- License Management
CREATE TABLE share_licenses (
  id SERIAL PRIMARY KEY,
  owner_key VARCHAR(255) UNIQUE NOT NULL,
  plan VARCHAR(50) DEFAULT 'free',
  status VARCHAR(50) DEFAULT 'active',
  expires_at TIMESTAMP,
  max_shares INT DEFAULT 10,
  max_file_size_mb INT DEFAULT 50,
  max_storage_gb INT DEFAULT 1,
  current_storage_gb NUMERIC(10,2) DEFAULT 0,
  rate_limit INT DEFAULT 100,
  rate_limit_window INT DEFAULT 3600,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  
  CONSTRAINT valid_plan CHECK (plan IN ('free', 'pro', 'business', 'enterprise')),
  CONSTRAINT valid_status CHECK (status IN ('active', 'suspended', 'revoked')),
  INDEX idx_status (status),
  INDEX idx_expires (expires_at)
);

-- Share Records (Metadata)
CREATE TABLE shares (
  id VARCHAR(64) PRIMARY KEY,
  license_id INT NOT NULL REFERENCES share_licenses(id) ON DELETE CASCADE,
  storage_ref VARCHAR(255) NOT NULL,  -- S3 key or similar
  file_size_bytes INT NOT NULL,
  mime_type VARCHAR(100),
  key_version INT DEFAULT 1,
  has_pin BOOLEAN DEFAULT FALSE,
  single_use BOOLEAN DEFAULT FALSE,
  expires_at TIMESTAMP NOT NULL,
  revoked_at TIMESTAMP,
  downloaded_count INT DEFAULT 0,
  created_at TIMESTAMP DEFAULT NOW(),
  
  CONSTRAINT valid_mime CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  INDEX idx_license_expires (license_id, expires_at),
  INDEX idx_revoked (revoked_at),
  INDEX idx_expires (expires_at)
);

-- Encryption Keys
CREATE TABLE encryption_keys (
  version INT PRIMARY KEY,
  encrypted_key_material TEXT NOT NULL,
  algorithm VARCHAR(50),
  created_at TIMESTAMP DEFAULT NOW(),
  deprecated_at TIMESTAMP,
  
  INDEX idx_deprecated (deprecated_at)
);

-- Audit Log
CREATE TABLE share_audit_log (
  id SERIAL PRIMARY KEY,
  license_id INT REFERENCES share_licenses(id) ON DELETE CASCADE,
  share_id VARCHAR(64),
  event_type VARCHAR(50),
  details JSONB,
  ip_address INET,
  user_agent TEXT,
  created_at TIMESTAMP DEFAULT NOW(),
  
  CONSTRAINT valid_event CHECK (event_type IN (
    'SHARE_CREATED', 'SHARE_DOWNLOADED', 'SHARE_REVOKED',
    'LICENSE_VERIFIED', 'LICENSE_REVOKED', 'QUOTA_EXCEEDED'
  )),
  INDEX idx_license_created (license_id, created_at),
  INDEX idx_event_created (event_type, created_at)
);
```

### Indexes for Performance

```sql
-- Fast lookup by owner
CREATE INDEX idx_licenses_owner ON share_licenses(owner_key);

-- Fast cleanup of expired shares
CREATE INDEX idx_shares_cleanup ON shares(expires_at) 
  WHERE revoked_at IS NULL;

-- Fast audit queries
CREATE INDEX idx_audit_time_range ON share_audit_log(created_at DESC);

-- Fast license status checks
CREATE INDEX idx_license_active ON share_licenses(status, expires_at)
  WHERE status IN ('active', 'suspended');
```

## S3 Bucket Structure

```
s3://eteczka-share-service/
├── shares/
│   ├── [shareId1]/
│   │   └── data.bin  (encrypted)
│   ├── [shareId2]/
│   │   └── data.bin  (encrypted)
│   └── ...
├── backups/
│   ├── 2024-01-15/
│   │   └── backup.tar.gz.enc
│   └── ...
└── keys/
    ├── key-v1.enc
    ├── key-v2.enc
    └── ...
```

**Bucket Policies:**
- Private by default
- Encryption: AES-256
- Versioning: Enabled
- Lifecycle: Delete old backups after 30 days
- MFA Delete: Enabled for critical operations

## Migration Script Template

```bash
#!/bin/bash
# Phase 1: Migrate from filesystem to PostgreSQL

set -e

BACKUP_DIR="./backups/$(date +%Y%m%d_%H%M%S)"
mkdir -p "$BACKUP_DIR"

echo "Starting migration..."

# 1. Backup filesystem
echo "Backing up filesystem..."
cp -r /data "$BACKUP_DIR/filesystem"

# 2. Create PostgreSQL database
echo "Creating PostgreSQL schema..."
psql -h "$DB_HOST" -U "$DB_USER" < schema.sql

# 3. Migrate shares from filesystem
echo "Migrating share data..."
for file in /data/*.json; do
  shareId=$(basename "$file" .json)
  # Parse JSON and insert into PostgreSQL
  jq -r '. as $data | {
    id: $shareId,
    mime_type: $data.mimeType,
    expires_at: $data.expiresAt,
    has_pin: ($data.pinHash != null),
    single_use: $data.singleUse,
    created_at: now()
  }' < "$file" | \
  psql -h "$DB_HOST" -U "$DB_USER" -c \
    "INSERT INTO shares (id, mime_type, expires_at, has_pin, single_use, created_at) 
     VALUES (nextval('shares_id_seq'), :mime_type, :expires_at, :has_pin, :single_use, :created_at)"
done

echo "Migration complete! Backup: $BACKUP_DIR"
```

## Validation Checklist

After migration, verify:

- [ ] All shares in PostgreSQL
- [ ] All revocations in PostgreSQL
- [ ] Revocation list accurate
- [ ] Database transactions work
- [ ] S3 uploads successful
- [ ] Downloads work from S3
- [ ] Encryption keys secure
- [ ] Backup/restore works
- [ ] Multi-instance state synced
- [ ] Rate limiting accurate
- [ ] Audit logs complete

## Rollback Procedures

### Rollback from PostgreSQL to Filesystem

```bash
#!/bin/bash
# Rollback procedure if PostgreSQL fails

# 1. Stop all instances
sudo systemctl stop share-service

# 2. Restore filesystem from backup
cp -r backups/filesystem/* /data/

# 3. Update config to disable PostgreSQL
export USE_POSTGRES=false

# 4. Start service with filesystem
sudo systemctl start share-service

# 5. Verify revocation list
curl -X GET http://localhost:8080/admin/revocations
```

## Production Checklist

Before going live with PostgreSQL/S3:

- [ ] PostgreSQL high availability configured
- [ ] RDS automated backups enabled
- [ ] S3 bucket versioning enabled
- [ ] S3 encryption configured
- [ ] Database access via private VPC only
- [ ] S3 bucket not publicly readable
- [ ] Read replicas for disaster recovery
- [ ] Monitoring and alerting set up
- [ ] Runbooks for common issues
- [ ] Load testing completed
- [ ] Security audit completed
- [ ] Compliance review (GDPR) completed

## Monitoring After Migration

**Key Metrics:**
- Database query latency (< 100ms p99)
- S3 upload latency (< 500ms p99)
- S3 download latency (< 1s p99)
- PostgreSQL connection pool usage
- Replication lag (< 1 second)
- Backup success rate (> 99.9%)

**Alerts:**
- Database connection failure
- S3 API errors
- Replication lag > 10 seconds
- Disk usage > 80%
- CPU > 80%
- Memory > 80%
