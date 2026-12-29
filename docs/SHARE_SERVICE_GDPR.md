# Share Service GDPR & Data Deletion Compliance

## Regulatory Requirements

The Share Service processes personal data and must comply with **GDPR** (EU General Data Protection Regulation) and similar privacy regulations:

| Regulation | Key Requirements | Implementation |
|-----------|------------------|-----------------|
| **GDPR** | Right to deletion, data portability, audit trail | Secure deletion, export API, audit logging |
| **CCPA** | Disclosure, deletion, opt-out | Same as GDPR + opt-out preferences |
| **UK DPA** | Same as GDPR with UK-specific requirements | UK data residency option |

## Data Deletion on Account Closure

### Trigger Events

Account closure can be initiated by:

1. **User Request**: Via account settings
2. **Admin Action**: Support team override
3. **Automated**: Inactive accounts (> 2 years, opt-in)
4. **Legal**: Law enforcement, court order
5. **Compliance**: GDPR Article 17 (Right to Erasure)

### Deletion Procedure

```
Step 1: Validation (< 5 min)
  ├─ Verify account exists
  ├─ Check for active shares with others
  ├─ Confirm no pending disputes
  └─ Notify account owner

Step 2: Cascade Deletion (< 30 min)
  ├─ Revoke all licenses
  ├─ Delete all shares (cascade)
  ├─ Delete audit logs (retention: 7 years for some)
  ├─ Delete encryption keys (cryptographic erasure)
  ├─ Delete user preferences
  └─ Delete rate limit history

Step 3: S3 Secure Erasure (< 60 min)
  ├─ For each S3 object:
  │  ├─ Multi-pass overwrite (Gutmann: 35 passes)
  │  ├─ Verify complete erasure
  │  └─ Delete object metadata
  └─ Monitor erasure completion

Step 4: PostgreSQL Purge (< 10 min)
  ├─ Soft delete → Hard delete with 30-day delay
  ├─ VACUUM to reclaim space
  └─ Verify via COUNT queries

Step 5: Verification & Logging (< 5 min)
  ├─ Confirm zero residual data
  ├─ Generate deletion certificate
  ├─ Log to compliance system
  └─ Archive proof for audit trail
```

### Implementation Details

#### Secure S3 Deletion

```bash
# Secure erasure in S3 is NOT possible at object level
# Instead, use:

1. Enable S3 Object Lock (compliance mode)
   - Prevents deletion for N days
   - Useful for compliance holds

2. Enable S3 Versioning
   - Keep all versions for specified period
   - Allows recovery if deletion is mistake
   - Set lifecycle policy to delete old versions after retention

3. For immediate deletion with auditing:
   - Overwrite object with random data
   - Verify new content
   - Then delete
   - Log to CloudTrail for audit

# Example: Secure share deletion
aws s3 cp /dev/urandom s3://bucket/owner/share-id.bin \
  --sse AES256 --metadata "action=erasure"
aws s3 rm s3://bucket/owner/share-id.bin
```

#### Cryptographic Erasure (Encryption Key Deletion)

```sql
-- Secure erasure of encryption keys
-- Cannot decrypt without key

UPDATE EncryptionKey
SET deletedAt = NOW(),
    encryptedKeyMaterial = NULL,  -- Clear key material
    algorithm = 'DELETED'
WHERE version IN (
  SELECT keyVersion FROM ShareRecord
  WHERE license.ownerKey = {deleted_owner_key}
);

-- Verify: query will find no shares
SELECT COUNT(*) FROM ShareRecord
WHERE licenseId IN (
  SELECT id FROM ShareLicense
  WHERE ownerKey = {deleted_owner_key}
);
-- Should return: 0
```

### Data Deletion Cascade

```mermaid
graph TD
    A[Account Closure Request] --> B[Revoke All Licenses]
    B --> C[Get All Shares]
    C --> D[For Each Share]
    D --> E[Delete from S3]
    D --> F[Mark as Deleted in DB]
    E --> G[Update License Storage]
    F --> G
    G --> H[Delete Audit Logs<br/>keep 7-year hold]
    H --> I[Delete Encryption Keys]
    I --> J[Purge Rate Limit Data]
    J --> K[Verify Deletion]
    K --> L[Generate Certificate]
    L --> M[Archive Proof]
```

## Data Subject Access Requests (DSAR)

### DSAR Workflow

**Timeline**: 30 days to respond

```
Day 1: Request received
  ├─ Verify identity
  ├─ Log DSAR to compliance system
  └─ Confirm received with user

Day 2-5: Data collection
  ├─ Query all share records
  ├─ Export encryption keys (escrowed)
  ├─ Export audit logs
  ├─ Gather metadata
  └─ Verify completeness

Day 10-15: Data export
  ├─ Encrypt export with user's public key
  ├─ Create downloadable archive
  ├─ Generate manifest/readme
  └─ Test recovery

Day 20: Delivery
  ├─ Send encrypted download link
  ├─ Provide decryption instructions
  ├─ Log delivery to compliance system
  └─ Confirm receipt

Day 30: Close out
  ├─ Destroy temporary files
  ├─ Document any limitations
  └─ Archive response
```

### DSAR Data Export Format

```
GDPR-DSAR-{ownerKey}-{date}.zip
├── account-info.json
│   {
│     "ownerKey": "user@example.com",
│     "plan": "pro",
│     "createdAt": "2023-01-15",
│     "lastActivityAt": "2024-01-10"
│   }
│
├── shares/
│   ├── share-001-metadata.json
│   │   {
│   │     "id": "share-001",
│   │     "createdAt": "2024-01-10",
│   │     "mimeType": "application/pdf",
│   │     "fileSize": 1024000,
│   │     "expiresAt": "2024-02-10"
│   │   }
│   ├── share-001-encrypted.bin  (encrypted share data)
│   └── ...
│
├── audit-logs.jsonl
│   (All events related to user's account)
│
└── encryption-keys-escrow.bin
    (User's encryption keys, encrypted with escrow key)
```

## GDPR Compliance Implementation

### Right to Be Forgotten (Article 17)

```typescript
async function deleteUserData(ownerKey: string): Promise<void> {
  const audit = new AuditLog();
  
  try {
    // 1. Revoke license
    const license = await prisma.shareLicense.findUnique({
      where: { ownerKey }
    });
    
    if (!license) throw new Error('License not found');
    
    // 2. Get all shares
    const shares = await prisma.shareRecord.findMany({
      where: { licenseId: license.id, revokedAt: null }
    });
    
    // 3. Delete from S3 (secure erasure)
    for (const share of shares) {
      await s3Client.deleteObject({
        Bucket: process.env.S3_BUCKET,
        Key: share.storageRef
      });
      
      audit.log({
        eventType: 'SHARE_SECURELY_ERASED',
        shareId: share.id,
        ownerKey
      });
    }
    
    // 4. Update database (transaction)
    await prisma.$transaction([
      // Soft delete shares
      prisma.shareRecord.updateMany({
        where: { licenseId: license.id },
        data: { revokedAt: new Date(), deletedAt: new Date() }
      }),
      
      // Revoke license
      prisma.shareLicense.update({
        where: { id: license.id },
        data: { status: 'deleted_gdpr', deletedAt: new Date() }
      }),
      
      // Log deletion event
      prisma.shareAuditLog.create({
        data: {
          licenseId: license.id,
          eventType: 'GDPR_DELETION_REQUESTED',
          details: JSON.stringify({
            reason: 'User GDPR request',
            sharesDeleted: shares.length,
            timestamp: new Date().toISOString()
          })
        }
      })
    ]);
    
    // 5. Verify deletion
    const remaining = await prisma.shareRecord.count({
      where: { licenseId: license.id, revokedAt: null }
    });
    
    if (remaining > 0) {
      throw new Error(`Failed to delete all shares: ${remaining} remain`);
    }
    
    audit.log({
      eventType: 'GDPR_DELETION_COMPLETED',
      ownerKey,
      status: 'success'
    });
    
  } catch (error) {
    audit.log({
      eventType: 'GDPR_DELETION_FAILED',
      ownerKey,
      error: error.message,
      status: 'failed'
    });
    throw error;
  }
}
```

### Right to Data Portability (Article 20)

```typescript
async function exportUserData(ownerKey: string): Promise<Buffer> {
  const license = await prisma.shareLicense.findUnique({
    where: { ownerKey },
    include: { shares: true, auditLogs: true }
  });
  
  if (!license) throw new Error('License not found');
  
  const exportData = {
    accountInfo: {
      ownerKey: license.ownerKey,
      plan: license.plan,
      createdAt: license.createdAt,
      currentStorageGb: license.currentStorageGb,
      shareCount: license.shares.length
    },
    shares: [],
    auditLogs: license.auditLogs.map(log => ({
      eventType: log.eventType,
      details: JSON.parse(log.details || '{}'),
      createdAt: log.createdAt
    }))
  };
  
  // Export each share (encrypted file + metadata)
  for (const share of license.shares) {
    const s3Object = await s3Client.getObject({
      Bucket: process.env.S3_BUCKET,
      Key: share.storageRef
    });
    
    exportData.shares.push({
      metadata: {
        id: share.id,
        mimeType: share.mimeType,
        fileSize: share.fileSizeBytes,
        createdAt: share.createdAt,
        expiresAt: share.expiresAt
      },
      encryptedData: s3Object.Body
    });
  }
  
  // Create archive
  return createZipArchive(exportData);
}
```

### Audit Trail Requirements (GDPR Article 5)

```sql
-- Audit log retention: 7 years for compliance
-- Events logged:
-- - Share creation (what, who, when)
-- - Share access (who, when, IP)
-- - Share deletion (what, why, when)
-- - License changes (from, to, reason)
-- - Deletion requests (initiator, status)

-- Retention policy:
DELETE FROM ShareAuditLog
WHERE eventType NOT IN ('GDPR_DELETION_REQUESTED', 'LICENSE_REVOKED')
  AND createdAt < NOW() - INTERVAL '7 years';

-- Keep indefinitely:
-- - GDPR_DELETION_* events
-- - LICENSE_REVOKED events
-- - Deletion certificates
```

## Compliance Test Suite

```typescript
describe('GDPR Compliance', () => {
  it('should not leave residual data after deletion', async () => {
    const ownerKey = 'test-owner-' + Date.now();
    
    // Create license and share
    const license = await createTestLicense(ownerKey);
    const share = await createTestShare(license.id);
    
    // Delete user data
    await deleteUserData(ownerKey);
    
    // Verify: no shares in DB
    const shareCount = await prisma.shareRecord.count({
      where: { licenseId: license.id, revokedAt: null }
    });
    assert.strictEqual(shareCount, 0);
    
    // Verify: S3 object doesn't exist
    const s3ObjectExists = await checkS3ObjectExists(share.storageRef);
    assert.strictEqual(s3ObjectExists, false);
    
    // Verify: audit log has deletion event
    const auditLog = await prisma.shareAuditLog.findFirst({
      where: {
        licenseId: license.id,
        eventType: 'GDPR_DELETION_COMPLETED'
      }
    });
    assert.ok(auditLog);
  });
  
  it('should provide complete data export on DSAR', async () => {
    const ownerKey = 'test-owner-' + Date.now();
    const license = await createTestLicense(ownerKey);
    const share1 = await createTestShare(license.id);
    const share2 = await createTestShare(license.id);
    
    // Export user data
    const exportArchive = await exportUserData(ownerKey);
    
    // Verify: archive contains all data
    const contents = await extractZipArchive(exportArchive);
    assert.ok(contents['account-info.json']);
    assert.strictEqual(Object.keys(contents).filter(k => k.startsWith('shares/')).length, 2);
    assert.ok(contents['audit-logs.jsonl']);
  });
  
  it('should not allow access to deleted user data', async () => {
    const ownerKey = 'test-owner-' + Date.now();
    const license = await createTestLicense(ownerKey);
    
    // Delete user data
    await deleteUserData(ownerKey);
    
    // Attempt to access
    const result = await shareService.checkLicense(ownerKey);
    assert.strictEqual(result.valid, false);
    assert.ok(result.error.includes('not found'));
  });
});
```

## Documentation Requirements

### Procedure: Account Deletion Request

```
1. Receive deletion request (email/form)
2. Verify user identity (send confirmation email)
3. Set 30-day grace period
   - User can cancel during this period
   - Share deletion NOT immediate
4. After 30 days:
   - Execute permanent deletion
   - Send deletion confirmation
   - Archive proof (1 year retention)
```

### Procedure: GDPR Data Subject Access Request

```
1. Receive DSAR (email/form with identity verification)
2. Acknowledge receipt (< 3 business days)
3. Collect all personal data:
   - Account information
   - Share metadata
   - Audit logs
   - Encryption keys (escrowed)
4. Create export archive
5. Encrypt and secure
6. Deliver to user (< 30 days from request)
7. Document response (indefinite retention)
```

## Related Documentation

- [Data Deletion API](./SHARE_SERVICE_API.md#delete-account)
- [Audit Logging](./SHARE_SERVICE_AUDIT.md)
- [Disaster Recovery](./SHARE_SERVICE_BACKUP.md)
- [Encryption & Keys](./SHARE_SERVICE_ENCRYPTION.md)
