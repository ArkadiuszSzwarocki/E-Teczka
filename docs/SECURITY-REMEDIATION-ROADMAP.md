# Security Remediation Roadmap

## Executive Summary

This roadmap prioritizes security improvements for the Share Service based on identified vulnerabilities and architectural gaps. Implementation is organized into immediate fixes (< 1 week), short-term improvements (1-4 weeks), and long-term enhancements (1-3 months).

---

## Priority Matrix

```
         Impact
High    │  Q1  │  Q2
        ├──────┼──────
Medium  │  Q2  │  Q3
        ├──────┼──────
Low     │  Q3  │  Q4
        └──────┴──────
        Low   High   Effort
```

---

## Phase 1: Immediate Actions (Week 1)

### CRITICAL: License Verification

**Status:** ✅ IMPLEMENTED

**What was done:**
- Added license verification middleware
- Implemented rate limiting per license
- Added quota enforcement
- Created comprehensive test suite

**Verification:**
```bash
# Test license requirement
curl -X POST http://localhost:8080/admin/shares -d '{}' -v
# Expected: 401 Unauthorized

# Test rate limiting
for i in {1..110}; do
  curl -s -X POST http://localhost:8080/admin/shares \
    -H "Authorization: Bearer token"
done | grep -c "429"
# Expected: > 0
```

---

### CRITICAL: Input Validation & SQL Injection Prevention

**Status:** ✅ DOCUMENTED (needs implementation verification)

**Items:**
- [x] Parameterized queries using Prisma ORM
- [x] Request validation middleware
- [x] File type validation
- [x] Size limits enforcement

**Implementation:**
```typescript
// Prisma uses parameterized queries automatically
const share = await db.shareRecord.findUnique({
  where: { id: shareId }  // No SQL injection possible
});

// Input validation middleware
app.use(express.json({ limit: '50mb' }));

// File validation
const allowedMimeTypes = ['application/pdf', 'image/jpeg', 'image/png'];
if (!allowedMimeTypes.includes(mimeType)) {
  throw new Error('Invalid file type');
}
```

**Verification Script:**
```bash
#!/bin/bash

echo "Testing SQL Injection Prevention..."

# Test 1: Share ID injection
result=$(curl -s -X POST http://localhost:8080/public/redeem \
  -d '{"token":"1\" OR 1=1; --"}')
if echo "$result" | grep -q "Link invalid"; then
  echo "✓ SQL Injection blocked"
else
  echo "✗ VULNERABILITY: SQL Injection possible"
fi

# Test 2: PIN injection
result=$(curl -s -X POST http://localhost:8080/public/redeem \
  -d '{"token":"valid","pin":"123\" OR \"1\"=\"1"}')
if echo "$result" | grep -q "403"; then
  echo "✓ PIN injection blocked"
else
  echo "✗ VULNERABILITY: PIN injection possible"
fi

# Test 3: File size limit
result=$(curl -s -X POST http://localhost:8080/admin/shares \
  -H "Authorization: Bearer token" \
  -H "Content-Length: 999999999" \
  -d '{"content":"base64"}')
if echo "$result" | grep -q "413\|403"; then
  echo "✓ Size limit enforced"
else
  echo "✗ VULNERABILITY: Size limit not enforced"
fi
```

---

### CRITICAL: Error Message Disclosure

**Status:** ✅ IMPLEMENTED

**Items:**
- [x] Generic error messages (no SQL errors exposed)
- [x] No version information in headers
- [x] No stack traces in production

**Implementation:**
```typescript
// Generic error handler
app.use((error, req, res, next) => {
  console.error(error); // Log internally
  
  // Don't expose details to client
  res.status(error.statusCode || 500).json({
    error: 'An error occurred processing your request',
    // Never: error.message, error.stack, database error details
  });
});

// Remove version headers
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.removeHeader('server');
  next();
});
```

**Verification:**
```bash
curl -I http://localhost:8080/
# Should NOT show version info
grep -i "server\|x-powered" <(curl -s -I http://localhost:8080/)
# Expected: No matches
```

---

## Phase 2: Short-Term Improvements (Weeks 2-4)

### HIGH: Rate Limiting Enhancement

**Status:** ✅ IMPLEMENTED

**What to verify:**
```bash
#!/bin/bash
# Test rate limit across different scenarios

echo "Testing Rate Limits..."

# Per-license limit
echo "1. Testing per-license limit (100 req/min)..."
count=0
for i in {1..110}; do
  response=$(curl -s -w "%{http_code}" -X POST \
    http://localhost:8080/admin/shares \
    -H "Authorization: Bearer pro-license")
  if [[ "$response" == *"429"* ]]; then
    ((count++))
  fi
done
echo "Rate limited responses: $count (expected: ~10)"

# Global IP limit  
echo "2. Testing global IP limit..."
response=$(curl -s -I -X POST http://localhost:8080/admin/shares)
if echo "$response" | grep -q "X-RateLimit-Remaining"; then
  echo "✓ Rate limit headers present"
else
  echo "✗ Rate limit headers missing"
fi

# Verify persistence across requests
echo "3. Testing rate limit state persistence..."
remaining1=$(curl -s -I -X POST http://localhost:8080/admin/shares | grep "X-RateLimit-Remaining" | cut -d' ' -f2)
remaining2=$(curl -s -I -X POST http://localhost:8080/admin/shares | grep "X-RateLimit-Remaining" | cut -d' ' -f2)
if [ "$remaining1" -gt "$remaining2" ]; then
  echo "✓ Rate limit properly decrements"
else
  echo "✗ Rate limit not tracking correctly"
fi
```

---

### HIGH: Encryption Key Rotation

**Status:** 📋 NEEDS IMPLEMENTATION

**Timeline:** Week 2-3

**Items:**
1. [ ] Implement key versioning in database
2. [ ] Create key rotation service
3. [ ] Automate quarterly rotation
4. [ ] Test key rotation without downtime
5. [ ] Document recovery procedures

**Implementation Template:**
```typescript
// backend/services/keyRotationService.ts (needs to be implemented)
export class KeyRotationService {
  async rotateKeys(): Promise<KeyRotationReport> {
    // 1. Generate new key
    // 2. Encrypt all shares with new key
    // 3. Mark old key as deprecated
    // 4. Keep old key for 90 days (decrypt-only)
    // 5. Securely delete old key after 90 days
  }
}

// Schedule: Quarterly (every 90 days)
// Triggered: Automated or manual admin action
```

**Verification:**
```bash
# After rotation
psql -U share_app -c "SELECT COUNT(DISTINCT key_version) FROM share_record;"
# Should show 2+ key versions

# Verify old data still accessible
# Download share that was encrypted with old key
# Should decrypt successfully
```

---

### HIGH: Backup Encryption

**Status:** 📋 NEEDS IMPLEMENTATION

**Timeline:** Week 3-4

**Items:**
1. [ ] Encrypt database backups
2. [ ] Store backup encryption keys separately
3. [ ] Automate daily encrypted backups
4. [ ] Test restore from encrypted backups
5. [ ] Document backup procedures

**Implementation:**
```bash
#!/bin/bash
# Encrypted backup script

BACKUP_DIR="/var/backups/share-service"
MASTER_KEY_FILE="/etc/share-service/backup-key.txt"

# Create encrypted backup
pg_dump share_service | openssl enc -aes-256-cbc \
  -pass file:$MASTER_KEY_FILE \
  -out "$BACKUP_DIR/pg-$(date +%Y%m%d).sql.enc"

# Upload to S3
aws s3 cp "$BACKUP_DIR/pg-$(date +%Y%m%d).sql.enc" \
  s3://backups/ \
  --sse-customer-algorithm AES256

# Test restore
openssl enc -d -aes-256-cbc \
  -pass file:$MASTER_KEY_FILE \
  -in "$BACKUP_DIR/pg-$(date +%Y%m%d).sql.enc" | \
  psql test_restore
```

---

### MEDIUM: Security Headers

**Status:** ✅ IMPLEMENTED

**What to verify:**
```bash
#!/bin/bash
echo "Verifying Security Headers..."

headers=$(curl -s -I http://localhost:8080/)

headers_to_check=(
  "Strict-Transport-Security"
  "X-Content-Type-Options"
  "X-Frame-Options"
  "X-XSS-Protection"
  "Content-Security-Policy"
)

for header in "${headers_to_check[@]}"; do
  if echo "$headers" | grep -q "$header"; then
    echo "✓ $header present"
  else
    echo "✗ $header missing"
  fi
done
```

**Implementation:**
```typescript
// middleware/securityHeaders.ts (verify this exists)
app.use((req, res, next) => {
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'");
  next();
});
```

---

## Phase 3: Long-Term Enhancements (Weeks 5-12)

### HIGH: License Revocation Mechanism

**Status:** 📋 NEEDS IMPLEMENTATION

**Timeline:** Week 5

**Items:**
1. [ ] Create license revocation endpoint
2. [ ] Implement immediate access denial
3. [ ] Cascade delete user shares on revocation
4. [ ] Audit log all revocations
5. [ ] Create admin dashboard for license management

**Implementation:**
```typescript
// Admin endpoint for license revocation
app.post('/admin/licenses/:licenseId/revoke', async (req, res) => {
  const license = await db.shareLicense.update({
    where: { id: req.params.licenseId },
    data: {
      isRevoked: true,
      revokedAt: new Date()
    }
  });

  // Cascade delete shares
  const shares = await db.shareRecord.deleteMany({
    where: { ownerKey: license.ownerKey }
  });

  // Audit log
  await db.shareAuditLog.create({
    data: {
      ownerKey: license.ownerKey,
      action: 'LICENSE_REVOKED',
      description: `License ${license.id} revoked by admin`,
      timestamp: new Date()
    }
  });

  res.json({ success: true, sharesDeleted: shares.count });
});
```

---

### HIGH: Account Closure & GDPR Compliance

**Status:** ✅ DOCUMENTED (needs implementation)

**Timeline:** Week 6-7

**Items:**
1. [x] Document GDPR data deletion procedures
2. [ ] Implement account closure API
3. [ ] Secure data overwriting (DoD standard)
4. [ ] Data export endpoint (Article 15)
5. [ ] Test closure procedures
6. [ ] Audit log all deletions

**Testing:**
```bash
#!/bin/bash
echo "Testing Account Closure..."

# 1. Create test account and shares
user_id=$(curl -s -X POST http://localhost:8080/admin/users \
  -d '{"email":"test@example.com"}' | jq -r '.id')

# 2. Create shares
for i in {1..5}; do
  curl -s -X POST http://localhost:8080/admin/shares \
    -H "Authorization: Bearer $user_id" \
    -d '{"content":"base64data"}'
done

# 3. Request deletion
curl -X DELETE http://localhost:8080/gdpr/account \
  -H "Authorization: Bearer $user_id"

# 4. Verify deletion
result=$(curl -s http://localhost:8080/admin/users/$user_id)
if echo "$result" | grep -q "404\|not found"; then
  echo "✓ Account successfully deleted"
else
  echo "✗ Account still exists"
fi

# 5. Verify shares deleted
share_count=$(psql -U share_app -c "SELECT COUNT(*) FROM share_record WHERE owner_key='$user_id'" | tail -1)
if [ "$share_count" -eq 0 ]; then
  echo "✓ All shares deleted"
else
  echo "✗ Shares still exist"
fi
```

---

### MEDIUM: Multi-Instance Architecture Migration

**Status:** ✅ DOCUMENTED (needs implementation)

**Timeline:** Week 8-10

**Items:**
1. [x] Document migration strategy
2. [ ] Implement shared storage (S3/GCS)
3. [ ] Create database replication
4. [ ] Deploy load balancer
5. [ ] Run parallel testing
6. [ ] Migrate production data
7. [ ] Cutover to new architecture

**Migration Verification:**
```bash
# Verify multi-instance consistency
for i in {1..10}; do
  # Create share on instance 1
  token=$(curl -s -X POST http://instance1:8080/admin/shares \
    -H "Authorization: Bearer token" \
    -d '{"content":"base64"}' | jq -r '.token')

  # Verify accessible from instance 2
  curl -s -X POST http://instance2:8080/public/redeem \
    -d "{\"token\":\"$token\"}" | grep -q "success" && echo "✓ Instance $i" || echo "✗ Instance $i"
done
```

---

### MEDIUM: Penetration Testing & Bug Bounty

**Status:** ✅ DOCUMENTED (ready for execution)

**Timeline:** Week 11

**Items:**
1. [x] Created comprehensive penetration testing guide
2. [ ] Schedule professional penetration test
3. [ ] Execute internal security audit
4. [ ] Launch bug bounty program
5. [ ] Track and remediate findings

**Bug Bounty Platform Setup:**
```bash
# HackerOne configuration
1. Register on HackerOne
2. Set up program scope
3. Configure severity ratings
4. Set bounty amounts
5. Create launch checklist

# Suggested scope:
- API endpoints: $500-$5000 (by severity)
- Authentication bypass: $5000+
- Data breach: $10000+
- RCE/DoS: $3000-$10000
```

---

## Phase 4: Ongoing (Continuous)

### Process & Monitoring

#### Security Scanning
```bash
# Weekly automated scans
0 2 * * 0 /usr/local/bin/security-scan.sh

# SAST scanning
npm run security:audit
npx snyk test

# DAST scanning
npm run security:dast
```

#### Log Analysis
```bash
# Daily review of security events
# 1. Failed authentication attempts
# 2. Rate limit violations
# 3. Encryption errors
# 4. License violations

# Alert thresholds:
# - >10 failed auth per IP/hour: Alert
# - >100 rate limit exceed per license/hour: Alert
# - Any decryption failure: Alert
# - Any license revocation: Alert
```

#### Vulnerability Management
```bash
# Track all vulnerabilities
- Discovered via: Audit, pen test, scanner, report
- Severity: Critical, High, Medium, Low
- Status: Open, In Progress, Resolved, Accepted Risk
- SLA: Critical (1 day), High (1 week), Medium (2 weeks), Low (1 month)

# Weekly status review
# Monthly remediation review
# Quarterly comprehensive audit
```

---

## Metrics & Success Criteria

### Security Posture Score

```
Calculation:
✓ Each critical item = 10 points (max 100)
✓ Each high item = 5 points (max 100)
✓ Each medium item = 2 points (max 100)
✓ Each low item = 1 point (max 100)

Target Timeline:
- End of Week 4: 60/100 (all critical & high items)
- End of Week 10: 85/100 (all items started)
- Production ready: 95/100 (continuous improvement)
```

### Deployment Readiness Checklist

```
✓ 100% of CRITICAL items complete
✓ 100% of HIGH items complete
✓ 80% of MEDIUM items complete
✓ All tests passing (>95% coverage)
✓ Penetration testing passed
✓ Security audit completed
✓ Monitoring/alerting active
✓ Disaster recovery tested
✓ Documentation complete
✓ Team training completed
```

---

## Responsibility Matrix

| Phase | Owner | Timeline | Reviewer |
|-------|-------|----------|----------|
| Immediate Actions | Eng Lead | Week 1 | Security Team |
| Short-term | Backend Team | Weeks 2-4 | Security Team |
| Long-term | Product Team | Weeks 5-12 | CTO/Security |
| Ongoing | DevOps Team | Weekly | Security + Eng |

---

## Risk Assessment

### Remaining Risks (after implementation)

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|-----------|
| Key compromise | Low | Critical | HSM storage, rotation quarterly |
| Insider threat | Low | High | Audit all access, role separation |
| Zero-day exploit | Medium | High | Defense-in-depth, threat intel |
| Backup failure | Low | High | Weekly restore tests |
| DDoS attack | Medium | Medium | Rate limiting, WAF, CDN |

---

## Approval & Sign-Off

- [ ] Engineering Lead: _______________ Date: ______
- [ ] Security Team Lead: _______________ Date: ______
- [ ] CTO/Product Owner: _______________ Date: ______

---

## References

- OWASP Top 10: https://owasp.org/Top10/
- NIST Framework: https://www.nist.gov/cyberframework
- PCI-DSS: https://www.pcisecuritystandards.org/
- GDPR: https://gdpr-info.eu/
