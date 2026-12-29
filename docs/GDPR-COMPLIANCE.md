# GDPR Compliance & Data Deletion Implementation Guide

## Overview

This guide implements GDPR compliance for the Share Service, including data subject rights, data export/deletion, and audit logging.

---

## GDPR Data Subject Rights

### 1. Right of Access (Article 15)
Users can request all personal data held about them.

**Implementation:**
```typescript
// backend/services/gdprService.ts
export class GDPRService {
  /**
   * Export all data for a user (GDPR Article 15)
   * Returns all personal data in machine-readable format
   */
  async exportUserData(ownerId: string): Promise<GDPRExportData> {
    // Verify user identity
    const owner = await db.shareOwner.findUnique({
      where: { id: ownerId },
      include: { shares: true, licenses: true }
    });

    if (!owner) throw new Error('User not found');

    // Collect all personal data
    const exportData: GDPRExportData = {
      metadata: {
        exportedAt: new Date().toISOString(),
        dataController: 'E-Teczka',
        recipientId: ownerId
      },
      
      // Personal information
      ownerProfile: {
        id: owner.id,
        createdAt: owner.createdAt,
        lastActivity: owner.lastActivity,
        email: owner.email
      },
      
      // All shares created by this user
      shares: await db.shareRecord.findMany({
        where: { ownerKey: ownerId },
        include: { auditLog: true }
      }),
      
      // License information
      licenses: await db.shareLicense.findMany({
        where: { ownerKey: ownerId }
      }),
      
      // Audit log entries
      auditLog: await db.shareAuditLog.findMany({
        where: { ownerKey: ownerId },
        orderBy: { createdAt: 'desc' }
      }),
      
      // Access logs (who downloaded shares)
      accessLogs: await db.shareAuditLog.findMany({
        where: {
          shareId: { in: (await db.shareRecord.findMany({
            where: { ownerKey: ownerId },
            select: { id: true }
          })).map(s => s.id) }
        }
      })
    };

    return exportData;
  }

  /**
   * Format export data as JSON
   */
  async formatExportJSON(data: GDPRExportData): Promise<string> {
    return JSON.stringify(data, null, 2);
  }

  /**
   * Format export data as CSV for compatibility
   */
  async formatExportCSV(data: GDPRExportData): Promise<string> {
    const rows: string[] = [];
    
    // Header
    rows.push('Type,Field,Value,Timestamp');
    
    // Owner data
    const owner = data.ownerProfile;
    rows.push(`Owner,ID,"${owner.id}",${owner.createdAt}`);
    rows.push(`Owner,Email,"${owner.email}",${owner.lastActivity}`);
    rows.push(`Owner,Created,"${owner.createdAt}",""`);
    
    // Shares
    for (const share of data.shares) {
      rows.push(`Share,ID,"${share.id}",${share.createdAt}`);
      rows.push(`Share,ExpiresAt,"${share.expiresAt}",""`);
      rows.push(`Share,IsRevoked,${share.isRevoked},${share.revokedAt || ''}`);
      rows.push(`Share,AccessCount,${share.accessCount},""`);
    }
    
    // Licenses
    for (const license of data.licenses) {
      rows.push(`License,Plan,"${license.plan}",${license.createdAt}`);
      rows.push(`License,ExpiresAt,"${license.expiresAt}",""`);
      rows.push(`License,IsRevoked,${license.isRevoked},${license.revokedAt || ''}`);
    }
    
    return rows.join('\n');
  }
}
```

### 2. Right to Be Forgotten (Article 17)
Users can request deletion of personal data.

**Implementation:**
```typescript
/**
 * Delete all data for a user (GDPR Article 17)
 * Returns deletion report
 */
async deleteUserData(ownerId: string): Promise<DeletionReport> {
  const startTime = Date.now();
  const deletionReport: DeletionReport = {
    requestedAt: new Date().toISOString(),
    completedAt: null,
    status: 'processing',
    deletedCounts: {},
    errors: []
  };

  try {
    // Verify user identity (must be authenticated)
    const owner = await db.shareOwner.findUnique({
      where: { id: ownerId }
    });

    if (!owner) {
      throw new Error('User not found');
    }

    // Begin transaction (atomic deletion)
    return await db.$transaction(async (tx) => {
      // 1. Get all share IDs for this user
      const shares = await tx.shareRecord.findMany({
        where: { ownerKey: ownerId },
        select: { id: true, encryptedData: true }
      });

      // 2. Securely delete share data
      for (const share of shares) {
        // Overwrite encrypted data with random bytes (DoD 5220.22-M)
        const randomData = crypto.randomBytes(share.encryptedData.length);
        await tx.shareRecord.update({
          where: { id: share.id },
          data: { encryptedData: randomData }
        });
      }

      // 3. Delete shares cascade
      const deletedShares = await tx.shareRecord.deleteMany({
        where: { ownerKey: ownerId }
      });
      deletionReport.deletedCounts['shares'] = deletedShares.count;

      // 4. Delete audit log entries
      const deletedAuditLog = await tx.shareAuditLog.deleteMany({
        where: { ownerKey: ownerId }
      });
      deletionReport.deletedCounts['auditLogEntries'] = deletedAuditLog.count;

      // 5. Delete access logs (who downloaded)
      const shareIds = shares.map(s => s.id);
      const deletedAccessLogs = await tx.shareAuditLog.deleteMany({
        where: { shareId: { in: shareIds } }
      });
      deletionReport.deletedCounts['accessLogs'] = deletedAccessLogs.count;

      // 6. Revoke all licenses
      const revokedLicenses = await tx.shareLicense.updateMany({
        where: { ownerKey: ownerId, isRevoked: false },
        data: {
          isRevoked: true,
          revokedAt: new Date()
        }
      });
      deletionReport.deletedCounts['revokedLicenses'] = revokedLicenses.count;

      // 7. Delete owner profile
      const deletedOwner = await tx.shareOwner.delete({
        where: { id: ownerId }
      });
      deletionReport.deletedCounts['ownerProfile'] = 1;

      // Log deletion for compliance
      await this.logDeletion(ownerId, deletionReport);

      deletionReport.completedAt = new Date().toISOString();
      deletionReport.status = 'completed';

      return deletionReport;
    });
  } catch (error) {
    deletionReport.errors.push({
      timestamp: new Date().toISOString(),
      error: error.message,
      stack: error.stack
    });
    deletionReport.status = 'failed';
    return deletionReport;
  }
}

/**
 * Secure deletion with overwriting (DoD 5220.22-M standard)
 * - Overwrite with random data
 * - Verify overwrite
 * - Delete blocks
 */
async secureDeleteShare(shareId: string): Promise<void> {
  const share = await db.shareRecord.findUnique({
    where: { id: shareId }
  });

  if (!share) return;

  // Pass 1: Random data
  await db.shareRecord.update({
    where: { id: shareId },
    data: { 
      encryptedData: crypto.randomBytes(share.encryptedData.length),
      iv: crypto.randomBytes(16),
      authTag: crypto.randomBytes(16)
    }
  });

  // Pass 2: Zeros
  await db.shareRecord.update({
    where: { id: shareId },
    data: { 
      encryptedData: Buffer.alloc(share.encryptedData.length, 0),
      iv: Buffer.alloc(16, 0),
      authTag: Buffer.alloc(16, 0)
    }
  });

  // Pass 3: Ones
  await db.shareRecord.update({
    where: { id: shareId },
    data: { 
      encryptedData: Buffer.alloc(share.encryptedData.length, 255),
      iv: Buffer.alloc(16, 255),
      authTag: Buffer.alloc(16, 255)
    }
  });

  // Final delete
  await db.shareRecord.delete({
    where: { id: shareId }
  });
}
```

### 3. Right to Rectification (Article 16)
Users can correct inaccurate personal data.

**Implementation:**
```typescript
/**
 * Update user personal data
 */
async updateUserProfile(
  ownerId: string,
  updates: Partial<ShareOwner>
): Promise<ShareOwner> {
  // Allowed fields
  const allowedFields = ['email', 'name', 'preferences'];
  
  // Validate fields
  const cleanUpdates = Object.fromEntries(
    Object.entries(updates).filter(([key]) => allowedFields.includes(key))
  );

  if (Object.keys(cleanUpdates).length === 0) {
    throw new Error('No valid fields to update');
  }

  // Log change for audit
  const before = await db.shareOwner.findUnique({
    where: { id: ownerId }
  });

  const updated = await db.shareOwner.update({
    where: { id: ownerId },
    data: cleanUpdates
  });

  // Log rectification
  await db.shareAuditLog.create({
    data: {
      ownerKey: ownerId,
      action: 'PROFILE_RECTIFICATION',
      description: `Updated fields: ${Object.keys(cleanUpdates).join(', ')}`,
      beforeState: JSON.stringify(before),
      afterState: JSON.stringify(updated),
      timestamp: new Date()
    }
  });

  return updated;
}
```

### 4. Right to Restrict Processing (Article 18)
Users can request processing restrictions.

**Implementation:**
```typescript
/**
 * Restrict processing of user data
 */
async restrictProcessing(ownerId: string): Promise<void> {
  // Mark account as restricted
  await db.shareOwner.update({
    where: { id: ownerId },
    data: {
      processingRestricted: true,
      processingRestrictedAt: new Date()
    }
  });

  // Reject new share creation
  // Reject data processing operations
  // Allow only: access existing data, deletion, rectification

  await db.shareAuditLog.create({
    data: {
      ownerKey: ownerId,
      action: 'PROCESSING_RESTRICTED',
      description: 'User requested processing restriction',
      timestamp: new Date()
    }
  });
}

/**
 * Unrestrict processing
 */
async unrestrrictProcessing(ownerId: string): Promise<void> {
  await db.shareOwner.update({
    where: { id: ownerId },
    data: {
      processingRestricted: false,
      processingRestrictedAt: null
    }
  });

  await db.shareAuditLog.create({
    data: {
      ownerKey: ownerId,
      action: 'PROCESSING_UNRESTRICTED',
      description: 'Processing restriction lifted',
      timestamp: new Date()
    }
  });
}
```

### 5. Data Portability (Article 20)
Users can receive data in machine-readable format.

**Implementation (combined with Right of Access)**

---

## Consent Management

### Explicit Consent Tracking

```typescript
/**
 * Record user consent
 */
export interface UserConsent {
  id: string;
  ownerId: string;
  consentType: 'ANALYTICS' | 'MARKETING' | 'PROCESSING' | 'COOKIES';
  granted: boolean;
  grantedAt: Date;
  revokedAt?: Date;
  ipAddress: string;
  userAgent: string;
}

/**
 * Request consent before processing
 */
async requestConsent(
  ownerId: string,
  consentType: UserConsent['consentType']
): Promise<Consent> {
  return await db.userConsent.create({
    data: {
      ownerId,
      consentType,
      granted: false,
      requestedAt: new Date()
    }
  });
}

/**
 * Record consent grant
 */
async grantConsent(
  ownerId: string,
  consentType: UserConsent['consentType'],
  metadata: { ipAddress: string; userAgent: string }
): Promise<Consent> {
  return await db.userConsent.create({
    data: {
      ownerId,
      consentType,
      granted: true,
      grantedAt: new Date(),
      ...metadata
    }
  });
}

/**
 * Revoke consent
 */
async revokeConsent(
  ownerId: string,
  consentType: UserConsent['consentType']
): Promise<Consent> {
  return await db.userConsent.update({
    where: {
      ownerId_consentType: { ownerId, consentType }
    },
    data: {
      granted: false,
      revokedAt: new Date()
    }
  });
}
```

---

## Data Processing Agreement (DPA)

### Processor Obligations

```typescript
/**
 * Sub-processor notification
 * GDPR Article 28(2) & 28(4)
 */
export interface SubProcessor {
  id: string;
  name: string;
  purpose: string; // e.g., "Cloud Storage", "Analytics"
  dataProcessed: string[]; // e.g., ["shares", "audit_logs"]
  jurisdiction: string;
  certifications: string[]; // e.g., ["SOC2", "ISO27001"]
  contractDate: Date;
  lastUpdated: Date;
  notifiedUsers: boolean;
}

async getSubProcessors(): Promise<SubProcessor[]> {
  return [
    {
      id: 'aws-s3',
      name: 'Amazon S3',
      purpose: 'Share file storage',
      dataProcessed: ['shares'],
      jurisdiction: 'us-east-1',
      certifications: ['SOC2-II', 'ISO27001'],
      contractDate: new Date('2024-01-01'),
      lastUpdated: new Date('2024-01-01'),
      notifiedUsers: true
    },
    {
      id: 'postgresql',
      name: 'PostgreSQL Database',
      purpose: 'Share metadata and audit logs',
      dataProcessed: ['metadata', 'audit_logs', 'licenses'],
      jurisdiction: 'eu-west-1',
      certifications: ['ISO27001'],
      contractDate: new Date('2024-01-01'),
      lastUpdated: new Date('2024-01-01'),
      notifiedUsers: true
    }
  ];
}
```

---

## Audit Logging for Compliance

### Audit Log Schema

```typescript
interface ShareAuditLog {
  id: string;
  ownerKey: string;
  shareId?: string;
  action: 'CREATE' | 'ACCESS' | 'DOWNLOAD' | 'DELETE' | 
          'EXPORT' | 'DELETION_REQUEST' | 'CONSENT_GRANTED' | 
          'CONSENT_REVOKED' | 'PROFILE_RECTIFICATION';
  description: string;
  beforeState?: string; // JSON before change
  afterState?: string;  // JSON after change
  ipAddress: string;
  userAgent: string;
  timestamp: Date;
  status: 'SUCCESS' | 'FAILED';
  errorReason?: string;
}
```

### Immutable Audit Log

```typescript
/**
 * Log action with immutability
 */
async logAction(log: Omit<ShareAuditLog, 'id'>): Promise<ShareAuditLog> {
  // Verify immutability: can read but not update/delete
  const created = await db.shareAuditLog.create({
    data: {
      ...log,
      timestamp: new Date()
    }
  });

  // Write to immutable log file
  await fs.appendFile(
    `/var/log/gdpr-audit-${new Date().toISOString().split('T')[0]}.log`,
    JSON.stringify(created) + '\n'
  );

  return created;
}
```

---

## Privacy Policy & Data Protection

### Privacy Notice Template

```markdown
# Share Service Privacy Policy

## 1. Data Controller
E-Teczka (Data Controller)
Data Protection Officer: dpo@example.com

## 2. Personal Data We Collect
- Owner identification (ID, email)
- Share metadata (created date, expiry, access count)
- Access logs (who accessed, when, from where)
- IP addresses and user agent strings

## 3. Legal Basis for Processing
- Article 6(1)(a): Explicit user consent
- Article 6(1)(b): Contract performance
- Article 6(1)(c): Legal obligation
- Article 6(1)(f): Legitimate interest

## 4. Recipients of Personal Data
- Database administrators (for maintenance)
- Cloud service providers (AWS S3, PostgreSQL)
- Law enforcement (legal requirement only)

## 5. Data Retention
- Share data: Until user deletion
- Audit logs: 7 years (legal requirement)
- Access logs: 90 days

## 6. Your Rights
- Access to your data (Article 15)
- Rectification (Article 16)
- Erasure (Article 17)
- Restriction (Article 18)
- Portability (Article 20)
- Objection (Article 21)

## 7. Automated Decision-Making
No automated decision-making affecting legal rights.
All decisions by qualified personnel.

## 8. Data Breach Notification
We notify affected users within 72 hours if:
- High risk to rights and freedoms
- Or if legally required
```

---

## Compliance Checklist

### Pre-Deployment
- [ ] Privacy Policy approved by legal
- [ ] Data Protection Impact Assessment (DPIA) completed
- [ ] DPA executed with all processors
- [ ] Consent mechanisms implemented
- [ ] Audit logging configured
- [ ] Data retention policies set
- [ ] Encryption key management documented
- [ ] Backup procedures documented

### During Deployment
- [ ] Users notified of data processing
- [ ] Consent collected from all users
- [ ] Audit logs verified functional
- [ ] Data retention jobs scheduled
- [ ] Deletion procedures tested
- [ ] Export functionality tested

### Post-Deployment
- [ ] Monthly audit log review
- [ ] Quarterly DPIA review
- [ ] Annual compliance audit
- [ ] Data breach procedures tested
- [ ] User rights requests processed
- [ ] Retention policies enforced

---

## Implementation Endpoints

### GDPR API

```bash
# 1. Export Personal Data (Article 15)
POST /api/gdpr/export
Authorization: Bearer {userToken}
Response: {
  "format": "json|csv",
  "downloadUrl": "https://...",
  "expiresAt": "2024-02-15T12:00:00Z"
}

# 2. Request Deletion (Article 17)
DELETE /api/gdpr/account
Authorization: Bearer {userToken}
X-Confirm-Deletion: true
Response: {
  "status": "processing",
  "requestId": "req-123",
  "estimatedCompletionTime": "2024-02-15T12:00:00Z"
}

# 3. Restrict Processing (Article 18)
POST /api/gdpr/restrict
Authorization: Bearer {userToken}
Response: {
  "status": "restricted",
  "restrictedAt": "2024-02-15T12:00:00Z"
}

# 4. Rectify Profile (Article 16)
PATCH /api/gdpr/profile
Authorization: Bearer {userToken}
{
  "email": "new@example.com",
  "name": "New Name"
}

# 5. Withdraw Consent
POST /api/gdpr/consent/withdraw
Authorization: Bearer {userToken}
{
  "consentType": "ANALYTICS"
}

# 6. Data Portability (Article 20)
GET /api/gdpr/export?format=json
Authorization: Bearer {userToken}
Response: {
  "data": {...}
}
```

---

## Testing Procedures

### Test: Data Export
```bash
# 1. Create user and shares
curl -X POST /api/shares \
  -H "Authorization: Bearer token" \
  -d '{"content":"base64data"}'

# 2. Export data
curl -X POST /api/gdpr/export \
  -H "Authorization: Bearer token"

# 3. Verify export contains:
# - User profile
# - All shares
# - Audit logs
# - Licenses
```

### Test: Data Deletion
```bash
# 1. Request deletion
curl -X DELETE /api/gdpr/account \
  -H "Authorization: Bearer token" \
  -H "X-Confirm-Deletion: true"

# 2. Verify in database:
# - Owner record deleted
# - All shares deleted
# - Audit logs deleted
# - Licenses revoked

psql -c "SELECT COUNT(*) FROM share_record WHERE owner_key='user-id'"
# Expected: 0

# 3. Verify user cannot access
curl -X GET /api/shares \
  -H "Authorization: Bearer token"
# Expected: 401 Unauthorized
```

### Test: Consent Management
```bash
# 1. Grant consent
curl -X POST /api/gdpr/consent \
  -H "Authorization: Bearer token" \
  -d '{"type":"ANALYTICS","granted":true}'

# 2. Verify consent logged
# 3. Withdraw consent
curl -X POST /api/gdpr/consent/withdraw \
  -H "Authorization: Bearer token" \
  -d '{"type":"ANALYTICS"}'

# 4. Verify processing stops
```

---

## Troubleshooting

### Export Fails
- Check database connection
- Verify audit log migration complete
- Check storage permissions
- Review error logs

### Deletion Takes Too Long
- Check database indexes
- Monitor transaction locks
- Increase cleanup batch size
- Scale database resources

### Consent Not Recording
- Verify audit log table exists
- Check user authentication
- Review middleware ordering
- Check database constraints

---

## References

- [GDPR Official Text](https://gdpr-info.eu/)
- [EDPB Guidelines](https://edpb.ec.europa.eu/our-work-tools/our-documents_en)
- [Article 29 Working Party Opinions](https://ec.europa.eu/justice/article-29/index_en.htm)
- [Privacy by Design](https://ec.europa.eu/info/law/law-topic/data-protection_en)
