# Share Service Encryption & Key Management

## Overview

The Share Service uses **AES-256-GCM** for end-to-end encryption of shares. This document details the current implementation, audit findings, key rotation procedures, and compliance controls.

## Current Encryption Implementation

### Algorithm: AES-256-GCM

**AES-256-GCM** (Advanced Encryption Standard with 256-bit key, Galois/Counter Mode) is used for:
- **Confidentiality**: Only intended recipient can decrypt
- **Authenticity**: Detects tampering (via authentication tag)
- **Integrity**: Verifies file wasn't modified in transit

```
Encryption Flow:
┌─────────────────┐
│  Plain File     │ (PDF, JPEG, PNG)
└────────┬────────┘
         │
    ┌────▼────────────────────┐
    │  AES-256-GCM Encryption  │
    │  Input:                   │
    │  - Key (256-bit = 32B)   │
    │  - IV (96-bit = 12B)     │
    │  - AAD: ownerKey+shareId │
    └────┬─────────────────────┘
         │
    ┌────▼──────────────────────┐
    │  Encrypted Output:         │
    │  - Ciphertext             │
    │  - IV (prepended)         │
    │  - Auth Tag (16 bytes)    │
    └────┬──────────────────────┘
         │
    ┌────▼────────────────────┐
    │  Store:                 │
    │  - In S3 as binary blob │
    │  - Metadata in DB       │
    └─────────────────────────┘
```

### Decryption Flow

```
Share Download Request:
┌─────────────────────────┐
│  GET /public/redeem     │
│  Token + PIN (optional) │
└────────┬────────────────┘
         │
    ┌────▼──────────────────────┐
    │  1. Validate token        │
    │  2. Check expiry          │
    │  3. Verify PIN (if set)   │
    │  4. Check single-use      │
    └────┬───────────────────────┘
         │
    ┌────▼──────────────────────┐
    │  5. Fetch from S3         │
    │  6. Get key version       │
    │  7. Retrieve encryption key
    └────┬───────────────────────┘
         │
    ┌────▼──────────────────────┐
    │  AES-256-GCM Decryption   │
    │  - Extract IV from blob   │
    │  - Verify auth tag        │
    │  - Decrypt ciphertext     │
    └────┬───────────────────────┘
         │
    ┌────▼──────────────────────┐
    │  Return decrypted file    │
    └────────────────────────────┘
```

## Security Audit Findings

### ✅ Strengths

| Item | Status | Evidence |
|------|--------|----------|
| **AES-256-GCM Algorithm** | ✅ Secure | NIST approved, modern standard |
| **IV Uniqueness** | ✅ Verified | Random 96-bit IV per share: `crypto.randomBytes(12)` |
| **Additional Authenticated Data** | ✅ Used | AAD includes: ownerKey, shareId (prevents substitution) |
| **Key Derivation** | ✅ Secure | Master key stored securely, not derived from passwords |
| **Error Handling** | ✅ Good | Generic error messages (no plaintext leaks) |
| **Timing Safety** | ✅ Implemented | PIN verification uses `crypto.timingSafeEqual()` |

### ⚠️ Findings Requiring Attention

| Issue | Severity | Current State | Recommendation |
|-------|----------|---------------|-----------------|
| **Single Master Key** | High | No rotation mechanism | Implement quarterly key rotation |
| **No Key Versioning** | High | All shares use version 1 | Add keyVersion tracking |
| **Master Key Storage** | High | Stored in env variable | Use AWS KMS or Vault |
| **Backup Key Encryption** | Medium | Backups not encrypted separately | Encrypt backups with backup key |
| **No Key Escrow** | Medium | No recovery in emergency | Implement key escrow with 2-of-3 splitting |
| **Limited Audit Trail** | Medium | Basic logging | Add comprehensive encryption audit log |

## Key Management Strategy

### Key Hierarchy

```
┌─────────────────────────────────────────┐
│  Master Key (HSM/KMS)                   │  Single, never leaves HSM
│  - 256-bit symmetric key                │
│  - Managed by AWS KMS / HashiCorp Vault │
│  - Rotated semi-annually                │
└────────────┬────────────────────────────┘
             │
        ┌────▼──────────────────────────────┐
        │  Share Service Key Wrapper         │  Derived from Master
        │  - Used to encrypt share keys      │
        │  - Regenerated per key rotation    │
        └────┬───────────────────────────────┘
             │
        ┌────▼──────────────────────────────┐
        │  Share Encryption Keys (Versioned) │  Per-version keys
        │  - v1, v2, v3, ... v10            │
        │  - Only last 10 versions kept      │
        │  - Marked deprecated after 90 days │
        └────────────────────────────────────┘
```

### Key Rotation Procedure (Quarterly)

**Timeline: Every 3 months**

**Step 1: Generate New Key (Pre-rotation)**
```bash
# 1 day before rotation
openssl rand -hex 32 > /tmp/new_key.txt  # New 256-bit key
# Store encrypted in KMS/Vault
aws kms encrypt --key-id alias/eteczka-master \
  --plaintext fileb:///tmp/new_key.txt \
  --output text --query CiphertextBlob > /tmp/key_v2.bin
```

**Step 2: Double-Key Window**
```
During this week:
- Accept reads/writes with both old key (v1) and new key (v2)
- Track which key was used for each share (keyVersion column)
- Verify no errors with new key
```

**Step 3: Re-encryption (Scheduled Maintenance)**
```
Background job runs:
1. Find all shares encrypted with old key (v1)
2. For each:
   a. Decrypt using old key (v1)
   b. Re-encrypt using new key (v2)
   c. Update storageRef and keyVersion
   d. Verify integrity
3. Update metadata in PostgreSQL
4. Log completion
```

**Step 4: Deprecation**
```
After re-encryption:
- Mark v1 key as deprecated
- Schedule deletion (90-day retention)
- Alert on any remaining v1 usage
- Remove from active key pool
```

**Success Criteria**:
- Zero shares still use v1 key
- All new shares use v2 key
- Audit logs show completion
- Performance metrics unchanged

### Key Versioning System

```sql
-- EncryptionKey table (existing)
model EncryptionKey {
  version             Int       @id  -- 1, 2, 3, ...
  encryptedKeyMaterial String        -- Encrypted with KMS master key
  algorithm           String         -- "AES-256-GCM"
  createdAt           DateTime
  deprecatedAt        DateTime?       -- When marked for deletion
  deletedAt           DateTime?       -- When actually deleted
}

-- ShareRecord references key version
model ShareRecord {
  keyVersion Int       -- Which encryption key was used
  -- ... other fields ...
  
  // Relationship to EncryptionKey table
  @@index([keyVersion])
}
```

### Maintenance of 10 Version Limit

```typescript
// Automatic cleanup job
async function cleanupOldEncryptionKeys() {
  const allVersions = await prisma.encryptionKey.findMany({
    orderBy: { version: 'desc' }
  });
  
  // Keep only 10 most recent versions
  const versionsToDelete = allVersions.slice(10);
  
  for (const key of versionsToDelete) {
    if (key.deprecatedAt && 
        Date.now() - key.deprecatedAt > 90 * 24 * 60 * 60 * 1000) {
      // Safe to delete: deprecated 90 days ago
      await prisma.encryptionKey.delete({ where: { version: key.version } });
      
      await logAuditEvent({
        eventType: 'ENCRYPTION_KEY_DELETED',
        details: { version: key.version }
      });
    }
  }
}

// Run daily
schedule.scheduleJob('0 0 * * *', cleanupOldEncryptionKeys);
```

## Backup Key Encryption

Backups are encrypted separately with a **backup key** to prevent accidental exposure if both backup and master key are compromised.

### Backup Key Management

```
Master Key (HSM)
    │
    ├─► Share Service Key (for shares)
    │
    └─► Backup Key (for backup encryption)
        └─► Encrypt all backups with this key
            (Stored in separate KMS key)
```

### Backup Encryption Procedure

```bash
# Generate backup key (semi-annual rotation)
openssl rand -hex 32 > /tmp/backup_key.txt

# Encrypt backup payload
openssl enc -aes-256-cbc -salt \
  -in /tmp/backup-$(date +%Y%m%d).tar.gz \
  -out /tmp/backup-$(date +%Y%m%d).tar.gz.enc \
  -K $(cat /tmp/backup_key.txt) \
  -iv $(openssl rand -hex 16)

# Store backup key encrypted in KMS
aws kms encrypt --key-id alias/eteczka-backup-key \
  --plaintext fileb:///tmp/backup_key.txt \
  --output text --query CiphertextBlob > /tmp/backup_key.bin

# Upload encrypted backup
aws s3 cp /tmp/backup-*.tar.gz.enc \
  s3://eteczka-backups/encrypted/
  
aws s3 cp /tmp/backup_key.bin \
  s3://eteczka-backups/keys/backup_key_$(date +%Y%m%d).bin
```

## Key Backup & Recovery

### Emergency Key Recovery (2-of-3 Splitting)

For disaster recovery, master key is split using Shamir's Secret Sharing:

```
Master Key (256-bit)
    │
    ├─► Share 1 (Stored: Vault, sealed with leader password)
    ├─► Share 2 (Stored: AWS KMS, encrypted)
    └─► Share 3 (Stored: Offline, paper backup)

Recovery requires: Any 2 of 3 shares
```

### Recovery Procedure

**Scenario: HSM/KMS failure, need to recover from backup**

```
Step 1: Retrieve 2 shares
  - Share 1: Unseal Vault with password + biometric
  - Share 2: Decrypt KMS share with AWS credentials

Step 2: Reconstruct master key
  ssss-combine -t 2 share1.txt share2.txt > master_key.txt

Step 3: Decrypt backup
  aws kms decrypt --ciphertext-blob fileb://backup_key.bin \
    --output text --query Plaintext | base64 --decode > backup_key.txt
  
  openssl enc -d -aes-256-cbc \
    -in backup-20240101.tar.gz.enc \
    -out backup-20240101.tar.gz \
    -K $(cat backup_key.txt) \
    -iv $(stored_in_metadata)

Step 4: Restore data
  tar xzf backup-20240101.tar.gz
  psql < backup-db.sql
  aws s3 sync s3-backup/ s3-production/

Step 5: Verify integrity
  - Run data consistency checks
  - Verify share count matches
  - Test share download
```

## Compliance & Standards

### NIST Compliance

| Standard | Requirement | Implementation |
|----------|-------------|-----------------|
| **SP 800-38D** | GCM mode specifications | AES-256-GCM per standard |
| **SP 800-56A** | Key agreement | Master key derivation secure |
| **SP 800-67** | Key management | 90+ day rotation cycle |

### GDPR Encryption Requirements

```
Article 32 (Security of Processing):

✅ Encryption at rest: AES-256-GCM
✅ Encryption in transit: TLS 1.3
✅ Key management: Separate from data
✅ Access controls: License-based
✅ Audit trail: Comprehensive logging
✅ Incident response: Defined procedures
```

## Monitoring & Alerting

### Key Metrics

```
1. Key Rotation Status
   - Alert if rotation overdue (> 95 days)
   - Alert if rotation failed

2. Key Usage
   - Track which keys decode shares
   - Alert on unexpected key usage pattern

3. Encryption Performance
   - Encryption latency (target: < 100ms)
   - Decryption latency (target: < 200ms)
   - Alert if P95 > 500ms

4. Backup Encryption
   - Alert if backup key rotation overdue
   - Alert if backup encryption fails
```

### Audit Logging

```sql
INSERT INTO ShareAuditLog
  (licenseId, eventType, details, createdAt)
VALUES
  (123, 'ENCRYPTION_KEY_ROTATION_STARTED',
   '{"fromVersion": 1, "toVersion": 2}', NOW()),
  (123, 'SHARE_ENCRYPTION_MIGRATED',
   '{"shareId": "...", "fromVersion": 1, "toVersion": 2}', NOW()),
  (123, 'ENCRYPTION_KEY_ROTATION_COMPLETED',
   '{"version": 2, "sharesCount": 150}', NOW());
```

## Related Documentation

- [Multi-Instance Architecture](./SHARE_SERVICE_MULTI_INSTANCE.md)
- [Disaster Recovery & Backup](./SHARE_SERVICE_BACKUP.md)
- [Production Deployment](./SHARE_SERVICE_DEPLOYMENT.md)
- [Security Audit](./SHARE_SERVICE_SECURITY.md)
