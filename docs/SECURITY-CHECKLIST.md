# Share Service Security Checklist

## Critical Security Controls

This checklist covers 30+ essential security controls for the Share Service. All items marked **MUST** are non-negotiable for production deployment.

### A. Encryption & Key Management (8 items)

#### ✅ Master Key Management

- [ ] **MUST** Master encryption key stored in HSM or secure vault (not filesystem)
  - [ ] AWS KMS, Azure Key Vault, or Hardware Security Module
  - [ ] Key accessed via secure API (never inline in code)
  - [ ] Audit log all key access
  - [ ] Rotation: 90 days maximum

- [ ] **MUST** Key derivation uses secure algorithm
  - [ ] AES-256-GCM for file encryption
  - [ ] Scrypt with salt for PIN-based derivation
  - [ ] Never use MD5 or SHA1 for key derivation
  - [ ] Test vectors in test suite

- [ ] **MUST** Encryption for data at rest
  - [ ] PostgreSQL: Encryption enabled at column level (sensitive data)
  - [ ] S3: AES-256-SSE, managed keys via KMS
  - [ ] Backups: Encrypted with separate key
  - [ ] Keys rotated quarterly

- [ ] **MUST** Encryption for data in transit
  - [ ] HTTPS/TLS 1.2+ minimum
  - [ ] Valid certificate (not self-signed)
  - [ ] HSTS header present (Strict-Transport-Security)
  - [ ] Cipher suite hardened (no RC4, 3DES)

#### ✅ Cryptographic Implementation

- [ ] **MUST** Proper IV usage
  - [ ] New random IV for each encryption
  - [ ] IV never reused with same key
  - [ ] IV transmitted with ciphertext (OK to be public)
  - [ ] 12 bytes for AES-GCM (96 bits)

- [ ] **MUST** Authentication tags verified
  - [ ] AES-GCM authentication tag checked
  - [ ] Tag verification fails entire request (no truncation)
  - [ ] Additional Authenticated Data (AAD) includes share ID
  - [ ] Timing-safe comparison (crypto.timingSafeEqual)

- [ ] **MUST** Key versioning implemented
  - [ ] Multiple key versions maintained
  - [ ] Old files re-encrypted on key rotation
  - [ ] Backward compatibility for 10 key versions
  - [ ] Deprecation timeline in place

- [ ] **SHOULD** Hardware Security Module integration
  - [ ] HSM for master key storage
  - [ ] NIST certification (FIPS 140-2 Level 2+)
  - [ ] Failover HSM available
  - [ ] Regular key backup testing

---

### B. Access Control & Authentication (7 items)

#### ✅ License Verification

- [ ] **MUST** License required for all operations
  - [ ] Every endpoint validates license
  - [ ] Expired licenses rejected immediately
  - [ ] Revoked licenses block all access
  - [ ] No fallback or bypass mechanisms

- [ ] **MUST** Rate limiting enforced
  - [ ] Per-license rate limit
  - [ ] Per-IP global rate limit
  - [ ] Sliding window algorithm
  - [ ] Configurable limits per plan

#### ✅ Share Access Control

- [ ] **MUST** Token validation on download
  - [ ] Token format validated (base64url)
  - [ ] Token hashed before storage
  - [ ] No token logged in plaintext
  - [ ] Download requires token + optional PIN

- [ ] **MUST** PIN protection
  - [ ] 6-digit numeric PIN only
  - [ ] Scrypt key derivation (cost factor ≥ 20000)
  - [ ] Random salt per PIN
  - [ ] 5 failed attempts → 15 min lockout
  - [ ] Lockout time logged

- [ ] **MUST** Single-use enforcement
  - [ ] File deleted after first download
  - [ ] Atomic operation (download + delete)
  - [ ] No retry after deletion
  - [ ] Event logged with timestamp

#### ✅ Administrative Access

- [ ] **MUST** Admin endpoints authenticated
  - [ ] Bearer token required (not Basic auth)
  - [ ] Token stored securely (hash, not plaintext)
  - [ ] Token rotated quarterly
  - [ ] Multiple tokens for key rotation

- [ ] **MUST** Network isolation
  - [ ] Admin endpoints only accessible from internal IPs
  - [ ] Configured at reverse proxy or WAF
  - [ ] No public internet access
  - [ ] VPC/security group restrictions

- [ ] **SHOULD** Two-factor authentication for admin
  - [ ] TOTP or hardware token
  - [ ] Fallback codes stored securely
  - [ ] MFA bypass only with 2 admins

---

### C. Input Validation & Error Handling (6 items)

#### ✅ Request Validation

- [ ] **MUST** Validate file content
  - [ ] Accept only PDF, JPEG, PNG (Content-Type check)
  - [ ] Magic number validation (file signature)
  - [ ] Maximum file size enforced (Content-Length header)
  - [ ] Reject suspicious files (polyglots)

- [ ] **MUST** Validate share ID format
  - [ ] Accept only hex string (64 chars)
  - [ ] Reject SQL injection attempts
  - [ ] Reject path traversal (../)
  - [ ] Sanitize in logs

- [ ] **MUST** Validate expiry time
  - [ ] Accept only future timestamps
  - [ ] Accept only sane values (1 hour to 1 year)
  - [ ] Reject negative or zero values
  - [ ] Convert to UTC, store as ISO 8601

- [ ] **MUST** Validate PIN format
  - [ ] Accept only digits (0-9)
  - [ ] Exactly 6 characters
  - [ ] No special characters
  - [ ] Reject empty/null values

#### ✅ Error Handling

- [ ] **MUST** Generic error messages to users
  - [ ] Never reveal why authentication failed
  - [ ] All errors: "Link invalid, expired, or revoked"
  - [ ] Log detailed errors server-side
  - [ ] No stack traces in responses

- [ ] **MUST** Proper HTTP status codes
  - [ ] 400 Bad Request: Validation failure
  - [ ] 401 Unauthorized: Authentication failure
  - [ ] 403 Forbidden: Access denied
  - [ ] 404 Not Found: Share doesn't exist
  - [ ] 410 Gone: Share was deleted
  - [ ] 429 Too Many Requests: Rate limited
  - [ ] 500 Internal Server Error: Encryption failure

#### ✅ Logging & Monitoring

- [ ] **MUST** Comprehensive audit logging
  - [ ] Share creation: ownerKey, file size, expiry
  - [ ] Share download: token (hashed), result
  - [ ] PIN attempts: share ID, success/failure
  - [ ] Admin operations: action, operator, timestamp
  - [ ] No sensitive data in logs (tokens, PINs)

---

### D. Database Security (5 items)

#### ✅ Database Access

- [ ] **MUST** Least privilege database user
  - [ ] Read-only user for downloads
  - [ ] Write user for creates/deletes
  - [ ] Admin user restricted
  - [ ] No superuser for application

- [ ] **MUST** Network isolation
  - [ ] Database in private VPC subnet
  - [ ] No public internet access
  - [ ] Security group: inbound only from app servers
  - [ ] Encryption in transit (SSL/TLS)

- [ ] **MUST** Parameterized queries
  - [ ] Use prepared statements only
  - [ ] No string concatenation for SQL
  - [ ] ORM with built-in protection (Prisma)
  - [ ] Regular code reviews for SQL

#### ✅ Data Protection

- [ ] **MUST** Sensitive data encryption
  - [ ] PIN hashes: encrypted in database
  - [ ] Auth tokens: hashed and encrypted
  - [ ] API secrets: encrypted at rest
  - [ ] Backups: encrypted with separate key

- [ ] **MUST** Backup security
  - [ ] Automated daily backups
  - [ ] Encrypted backups (separate encryption key)
  - [ ] Backups in private storage
  - [ ] Encryption key stored separately from backups
  - [ ] Recovery tested monthly

---

### E. API Security (5 items)

#### ✅ HTTP Security Headers

- [ ] **MUST** Security headers present
  - [ ] `Content-Security-Policy: default-src 'none'`
  - [ ] `X-Content-Type-Options: nosniff`
  - [ ] `X-Frame-Options: DENY`
  - [ ] `Referrer-Policy: no-referrer`
  - [ ] `Cache-Control: no-store, no-cache`
  - [ ] `Strict-Transport-Security: max-age=31536000`

- [ ] **MUST** CORS properly configured
  - [ ] Whitelist specific origins
  - [ ] No `Access-Control-Allow-Origin: *`
  - [ ] Only needed methods allowed
  - [ ] Credentials explicitly allowed/denied

#### ✅ Request/Response Security

- [ ] **MUST** Rate limiting headers
  - [ ] `X-RateLimit-Limit`
  - [ ] `X-RateLimit-Remaining`
  - [ ] `X-RateLimit-Reset`
  - [ ] `Retry-After` on 429

- [ ] **MUST** Response size limits
  - [ ] Maximum JSON response: 10 MB
  - [ ] File upload: configurable limit (default 50 MB)
  - [ ] Request timeout: 30 seconds
  - [ ] Connection timeout: 10 seconds

- [ ] **MUST** Protection against common attacks
  - [ ] No XML parsing (XXE protection)
  - [ ] No eval() or similar code execution
  - [ ] No unserialize() with untrusted data
  - [ ] Regular security scanning for CVEs

---

### F. Data Deletion & Privacy (5 items)

#### ✅ Secure Deletion

- [ ] **MUST** Secure file deletion
  - [ ] Overwrite 3 times (or OS-dependent)
  - [ ] Verify deletion before confirming
  - [ ] Revocation list updated atomically
  - [ ] Backup also deleted (if retention allows)

- [ ] **MUST** Share expiration
  - [ ] Automated cleanup job
  - [ ] Runs at least hourly
  - [ ] Deletes expired shares completely
  - [ ] Frees storage quota

#### ✅ GDPR Compliance

- [ ] **MUST** Data export capability
  - [ ] User can export all their shares
  - [ ] JSON format with decrypted metadata
  - [ ] Available immediately on request
  - [ ] Audit log entry created

- [ ] **MUST** Right to be forgotten
  - [ ] User can request account deletion
  - [ ] All shares deleted within 30 days
  - [ ] Backups purged (if possible)
  - [ ] Audit log retention: 90 days minimum

- [ ] **MUST** Data residency
  - [ ] Store data in specified region
  - [ ] No transfer to other regions without consent
  - [ ] Database in EU for GDPR compliance
  - [ ] Backups in same region

---

### G. Deployment & Infrastructure (4 items)

#### ✅ Infrastructure Hardening

- [ ] **MUST** Network segmentation
  - [ ] Application in public tier
  - [ ] Database in private tier
  - [ ] Admin endpoints internal-only
  - [ ] Separate VPC from production user apps

- [ ] **MUST** Container/VM hardening
  - [ ] Run as non-root user (UID 1000)
  - [ ] Read-only filesystem (where possible)
  - [ ] Limited capabilities (CAP_NET_BIND_SERVICE only)
  - [ ] No debug shells in production

- [ ] **MUST** Dependency management
  - [ ] npm audit run before each release
  - [ ] No high/critical vulnerabilities
  - [ ] Monthly dependency updates
  - [ ] Testing after updates

- [ ] **MUST** Deployment security
  - [ ] Code reviews required
  - [ ] CI/CD pipeline with automated tests
  - [ ] No secrets in git repository
  - [ ] Environment-specific configs
  - [ ] Signed commits (GPG/SSH)

---

### H. Monitoring & Incident Response (4 items)

#### ✅ Security Monitoring

- [ ] **MUST** Alerting configured
  - [ ] Alert on 10+ failed PINs (5 min window)
  - [ ] Alert on rate limit exceeding threshold
  - [ ] Alert on database connection failures
  - [ ] Alert on encryption key access
  - [ ] Alert on admin operations
  - [ ] Response time: < 15 minutes

- [ ] **MUST** Log aggregation
  - [ ] All logs sent to central store
  - [ ] Tamper-proof (write-once)
  - [ ] Encrypted in transit
  - [ ] Retention: 90 days minimum
  - [ ] Searchable, auditable

#### ✅ Incident Response

- [ ] **MUST** Incident response plan
  - [ ] Documented procedures
  - [ ] On-call rotation
  - [ ] Escalation procedures
  - [ ] Contact list updated quarterly

- [ ] **MUST** Recovery procedures
  - [ ] Disaster recovery test monthly
  - [ ] Recovery runbook available
  - [ ] RTO: 1 hour, RPO: 15 minutes
  - [ ] Key recovery procedures tested

---

### I. Compliance & Testing (4 items)

#### ✅ Security Testing

- [ ] **MUST** Automated security tests
  - [ ] Unit tests for encryption
  - [ ] Integration tests for access control
  - [ ] SQL injection tests
  - [ ] XSS vulnerability tests
  - [ ] CSRF protection tests
  - [ ] Rate limit enforcement tests

- [ ] **MUST** Code review process
  - [ ] All code reviewed before merge
  - [ ] Security-focused reviews
  - [ ] Approval from 2 reviewers minimum
  - [ ] No self-approval

- [ ] **MUST** Penetration testing
  - [ ] Annual professional pen test
  - [ ] Vulnerabilities remediated < 30 days
  - [ ] Re-test after fixes
  - [ ] Report filed and archived

#### ✅ Compliance

- [ ] **MUST** Compliance documentation
  - [ ] Security controls documented
  - [ ] Data flow diagrams
  - [ ] Threat model updated
  - [ ] Risk assessment completed

- [ ] **SHOULD** Certifications
  - [ ] SOC 2 Type II (annual audit)
  - [ ] GDPR compliance verified
  - [ ] ISO 27001 self-assessment
  - [ ] Regular security audits

---

## Implementation Timeline

### Week 1-2: Encryption & Keys
- [ ] Implement HSM/KMS integration
- [ ] Add key versioning
- [ ] Audit current AES-GCM usage
- [ ] Write encryption tests

### Week 3-4: Access Control
- [ ] Implement license verification
- [ ] Add rate limiting
- [ ] Implement PIN lockout
- [ ] Add authentication tests

### Week 5-6: Data Protection
- [ ] Database encryption setup
- [ ] Backup encryption
- [ ] Secure deletion implementation
- [ ] GDPR compliance

### Week 7-8: Deployment Security
- [ ] Network segmentation
- [ ] Container hardening
- [ ] CI/CD security
- [ ] Dependency scanning

### Week 9-10: Monitoring & Testing
- [ ] Log aggregation
- [ ] Alert configuration
- [ ] Security testing suite
- [ ] Penetration testing

### Week 11: Compliance & Documentation
- [ ] Complete all documentation
- [ ] Compliance audit
- [ ] Incident response plan
- [ ] Deploy to production

---

## Scoring System

Track completion with:
- 🔴 Red: Not started (0%)
- 🟡 Yellow: In progress (1-50%)
- 🟢 Green: Complete (51-99%)
- ✅ Checkmark: Done (100%)

**Production Readiness:**
- ≥ 95% Green items → Approved for production
- ≥ 100% "MUST" items → Approved for production
- < 90% any section → Hold for security review

---

## References

- [OWASP Top 10 2021](https://owasp.org/www-project-top-ten/)
- [NIST Cryptographic Recommendations](https://csrc.nist.gov/publications/detail/sp/800-38d/final)
- [GDPR Data Protection](https://gdpr-info.eu/)
- [CWE-200: Information Exposure](https://cwe.mitre.org/data/definitions/200.html)
- [SANS Top 25 Software Errors](https://www.sans.org/top25-software-errors/)
