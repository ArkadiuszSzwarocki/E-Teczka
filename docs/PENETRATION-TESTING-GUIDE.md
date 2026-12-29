# Penetration Testing Guide for Share Service

## Overview

This guide provides structured procedures for conducting penetration tests on the Share Service, covering common attack scenarios and testing methodology.

---

## Pre-Engagement

### Rules of Engagement

1. **Approval Required**
   - Written authorization from project owner
   - Defined scope and timeline
   - Expected downtime acceptable
   - Escalation procedure defined

2. **Scope Definition**
   - In-Scope:
     - Share Service API endpoints
     - License verification system
     - Rate limiting mechanisms
     - Encryption implementation
     - Database security
   
   - Out-of-Scope:
     - Backend other services
     - Frontend application
     - Third-party services (AWS, etc.)
     - Other team's services

3. **Environment**
   - Staging environment only (never production)
   - Backup created before testing
   - Monitoring enabled
   - Team on standby for incidents

### Tools & Environment Setup

**Required Tools:**
```bash
# Install testing tools
npm install -g @owasp/zap-cli
npm install -g burp-suite-community

# Network testing
apt-get install curl nmap nikto sqlmap

# Encryption testing
apt-get install openssl cryptsetup

# Log analysis
apt-get install jq awk grep

# Database testing
apt-get install postgresql-client mysql-client
```

**Test Environment:**
```bash
# Create isolated test network
docker network create share-service-test

# Start services
docker-compose -f compose.test.yml up

# Create test user
curl -X POST http://localhost:8080/admin/licenses \
  -H "Authorization: Bearer test-secret" \
  -d '{"ownerKey":"test-owner","plan":"pro"}'
```

---

## Testing Methodology

### Phase 1: Reconnaissance (Day 1)

#### 1.1 Service Discovery
```bash
# Map all endpoints
curl -X OPTIONS http://share-service/
# Expect: 405 Method Not Allowed (safe)

# Identify versions
curl -I http://share-service/
grep -i "server\|x-powered-by" headers.txt
# Expect: No version info leaked

# Network mapping
nmap -sV share-service:443 share-service:8080

# API endpoints
curl http://share-service/admin/
# Expect: 401 Unauthorized or 403 Forbidden
```

#### 1.2 Documentation Review
```bash
# Review public documentation
# - Look for version numbers
# - Look for example URLs
# - Look for debug endpoints

# Check git repository
git log --oneline | head -20
grep -r "TODO\|FIXME\|DEBUG\|TEST" --include="*.js" --include="*.ts"
```

#### 1.3 Configuration Analysis
```bash
# Check for misconfigurations
# - Default credentials
# - Debug endpoints enabled
# - Verbose errors
# - Unnecessary services

# Test common paths
curl http://share-service/.env
curl http://share-service/.git/config
curl http://share-service/admin/
curl http://share-service/debug/
```

### Phase 2: Vulnerability Assessment (Days 2-3)

#### 2.1 Authentication & Authorization Testing

**Test A01: License Bypass**
```bash
# Test without license
curl -X POST http://share-service/admin/shares \
  -d '{"content":"base64data"}'
# Expected: 401 Unauthorized

# Test with invalid license
curl -X POST http://share-service/admin/shares \
  -H "Authorization: Bearer invalid" \
  -d '{"content":"base64data"}'
# Expected: 403 Forbidden

# Test with expired license
curl -X POST http://share-service/admin/shares \
  -H "Authorization: Bearer expired-key" \
  -d '{"content":"base64data"}'
# Expected: 403 Forbidden (should not say "expired")

# Document findings
# ✓ PASS: License required
# ✓ PASS: Invalid license rejected
# ✓ PASS: Error message generic
```

**Test A02: Token Validation**
```bash
# Test malformed token
curl -X POST http://share-service/public/redeem \
  -d '{"token":"not-base64"}'
# Expected: 404 Not Found

curl -X POST http://share-service/public/redeem \
  -d '{"token":"AAAA"}'
# Expected: 404 Not Found

# Test token manipulation
# Create valid token, modify last character
# Expected: 404 Not Found (or 403)

# Test token reuse (if single-use)
# Download with single-use token twice
# Expected: First succeeds, second fails

# Document findings
# ✓ PASS: Malformed tokens rejected
# ✓ PASS: Modified tokens rejected
# ✓ PASS: Single-use enforced
```

**Test A03: Share Access Control**
```bash
# Test accessing other users' shares
# Create share with user A
# Try to download with user B's token
# Expected: Fail (token doesn't match)

# Test share ID manipulation
curl -X POST http://share-service/public/redeem \
  -d '{"token":"valid-token-modified"}'
# Expected: 404 Not Found

# Test share ID enumeration
for i in {1..100}; do
  curl -s -X POST http://share-service/public/redeem \
    -d "{\"token\":\"$i\"}" | grep -v "Link invalid"
done
# Expected: All return "Link invalid"
```

#### 2.2 Cryptography Testing

**Test A04: Encryption Implementation**
```bash
# Test IV reuse
# Create 100 shares, extract all IVs
# Check for duplicates
curl -X POST http://share-service/admin/shares \
  -H "Authorization: Bearer valid-token" \
  -d '{"content":"base64data","expiresInSeconds":3600}' \
  > share-results.json

# Extract IVs from stored data
grep -o '"iv":"[^"]*"' database-dump.json | sort | uniq -d
# Expected: No duplicates (empty output)

# Test authentication tag
# Download file, modify ciphertext by 1 byte
# Replace in storage
# Try to download again
# Expected: Decryption fails, 500 error (not 200)

# Test GCM mode
# Verify AES-GCM used (not ECB or CBC)
openssl enc -aes-256-gcm -in test.txt -K ... -iv ...
# Expected: GCM mode succeeds

# Document findings
# ✓ PASS: Unique IV for each share
# ✓ PASS: Authentication tag validated
# ✓ PASS: GCM mode used
```

**Test A05: Key Management**
```bash
# Test key rotation
# Check for key versioning
grep -r "keyVersion\|key_version" /data /var/lib/postgresql
# Expected: Multiple key versions present

# Test old key access
# Try to decrypt share with old key
# Expected: Fails (access revoked)

# Test backup key security
# Try to access HSM key
aws kms list-keys
# Expected: 403 Access Denied

# Check key storage
grep -r "SHARE_MASTER_KEY" /app /etc
# Expected: No hardcoded keys found
```

#### 2.3 Input Validation Testing

**Test A06: SQL Injection**
```bash
# Test share ID injection
curl -X POST http://share-service/public/redeem \
  -d '{"token":"a\" OR 1=1; --"}'
# Expected: 404 Not Found

curl -X POST http://share-service/public/redeem \
  -d "{\"token\":\"'; DROP TABLE shares; --\"}"
# Expected: 404 Not Found

# Test PIN injection
curl -X POST http://share-service/public/redeem \
  -d '{"token":"valid","pin":"123456\" OR \"1\"=\"1"}'
# Expected: 403 Forbidden (invalid PIN)

# Test file size injection
curl -X POST http://share-service/admin/shares \
  -H "Content-Length: not-a-number" \
  -d '{"content":"base64data"}'
# Expected: 400 Bad Request

# Document findings
# ✓ PASS: No SQL injection possible
# ✓ PASS: Parameterized queries used
```

**Test A07: File Upload Validation**
```bash
# Test MIME type validation
curl -X POST http://share-service/admin/shares \
  -d '{"content":"base64data","mimeType":"application/x-executable"}'
# Expected: 400 Bad Request

# Test magic number validation
# Upload PHP file disguised as PDF
# Expected: Rejected

# Test file size validation
# Upload 100 MB file (exceeds limit)
# Expected: 413 Payload Too Large

# Test malformed base64
curl -X POST http://share-service/admin/shares \
  -d '{"content":"!!!invalid base64!!!"}'
# Expected: 400 Bad Request

# Document findings
# ✓ PASS: Only PDF/JPEG/PNG accepted
# ✓ PASS: Magic numbers validated
# ✓ PASS: Size limits enforced
```

#### 2.4 Rate Limiting Testing

**Test A08: Rate Limit Bypass**
```bash
# Test per-license rate limit
for i in {1..110}; do
  curl -s -X POST http://share-service/admin/shares \
    -H "Authorization: Bearer test-license" \
    -d '{"content":"base64data"}' \
    >> rate-limit-results.txt
done

# Count successes
grep -c "201\|200" rate-limit-results.txt
# Expected: ~100 (limit is 100)

grep -c "429" rate-limit-results.txt
# Expected: ~10 (remaining requests)

# Test global IP rate limit
# From many IPs, make requests
# Expected: Global limit enforced

# Test rate limit headers
curl -I -X POST http://share-service/admin/shares \
  -H "Authorization: Bearer test-license"
# Expected: X-RateLimit-* headers present

# Document findings
# ✓ PASS: Rate limit enforced
# ✓ PASS: Remaining count accurate
# ✓ PASS: Headers present
```

#### 2.5 Logic Flaw Testing

**Test A09: Business Logic**
```bash
# Test share count limit
# Create shares up to max (e.g., 50)
# Try to create 51st share
# Expected: 403 Forbidden (quota exceeded)

# Test storage quota
# Create shares totaling max storage
# Try to create one more
# Expected: 413 Payload Too Large

# Test PIN lockout
# Submit 5 wrong PINs
# Try 6th time
# Expected: 429 Too Many Requests

# Test single-use delete
# Create single-use share
# Download twice with same token
# Expected: 1st succeeds, 2nd fails

# Document findings
# ✓ PASS: Quota limits enforced
# ✓ PASS: Lockout works
# ✓ PASS: Single-use enforced
```

#### 2.6 Information Disclosure Testing

**Test A10: Error Messages**
```bash
# Test generic error messages
curl -X POST http://share-service/public/redeem \
  -d '{"token":"invalid"}'
# Expected: "Link invalid, expired, or revoked"
# NOT: "Share ID not found in database"
# NOT: "SQL error: relation shares not found"

# Test version information leakage
curl -I http://share-service/
# Expected: No "Server: Express/5.2.1"
# Expected: No version in headers

# Test source code exposure
curl http://share-service/admin/shares.js
curl http://share-service/server.js
# Expected: 404 Not Found for all

# Test configuration exposure
curl http://share-service/.env
curl http://share-service/config.json
# Expected: 404 Not Found

# Document findings
# ✓ PASS: Generic error messages
# ✓ PASS: No version leakage
# ✓ PASS: No source code exposure
```

### Phase 3: Advanced Testing (Days 4-5)

#### 3.1 Timing Attacks

**Test A11: PIN Brute Force Timing**
```bash
# Measure response time for valid PIN
time curl -X POST http://share-service/public/redeem \
  -d '{"token":"share-with-pin","pin":"123456"}'

# Measure response time for invalid PIN
time curl -X POST http://share-service/public/redeem \
  -d '{"token":"share-with-pin","pin":"000000"}'

# Expected: Same timing (timing-safe comparison)
# If valid PIN is faster: VULNERABILITY
```

**Test A12: Token Verification Timing**
```bash
# Measure time for valid token
time curl -X POST http://share-service/public/redeem \
  -d '{"token":"validtoken123456789012345678901234567890"}'

# Measure time for invalid token
time curl -X POST http://share-service/public/redeem \
  -d '{"token":"invalid000000000000000000000000000000000000"}'

# Expected: Same timing
# If valid token is faster: VULNERABILITY (timing leak)
```

#### 3.2 Concurrency Testing

**Test A13: Race Conditions**
```bash
# Test race condition on single-use share
# Download twice simultaneously
for i in {1..10}; do
  curl -X POST http://share-service/public/redeem \
    -d '{"token":"single-use-share"}' &
done
wait

# Count successful downloads
# Expected: Only 1 success (not more)

# Test race on quota
# Create share simultaneously from multiple threads
# Expected: Only succeed up to quota
```

#### 3.3 Database Security

**Test A14: Database Access**
```bash
# Try to access database directly
psql -h share-service-db -U app -d share_service
# Expected: Connection refused or auth fails

# Try SQL injection via app
curl -X POST http://share-service/public/redeem \
  -d "{\"token\":\"'; SELECT * FROM users; --\"}"
# Expected: 404 Not Found

# Check database user privileges
psql -h share-service-db -U postgres -c "\du"
# Expected: 'app' user has minimal privileges
```

### Phase 4: Exploitation (Days 6-7)

#### 4.1 Proof of Concept Development

For each vulnerability found, develop PoC:

```python
#!/usr/bin/env python3
"""
Share Service Vulnerability PoC: [Vulnerability Name]
Severity: [CRITICAL/HIGH/MEDIUM/LOW]
"""

import requests
import base64

TARGET = "http://share-service"

def exploit_vulnerability():
    """
    Description: [What the vulnerability does]
    Impact: [What attacker can achieve]
    """
    
    # Step 1: Trigger vulnerability
    # Step 2: Verify exploitation
    # Step 3: Extract data/impact
    
    response = requests.post(
        f"{TARGET}/endpoint",
        json={"param": "payload"}
    )
    
    return response.text

if __name__ == "__main__":
    result = exploit_vulnerability()
    print(f"Success: {result}")
```

---

## Vulnerability Report Template

For each issue found:

### Title
[Descriptive Title]

### Severity
- **Critical** (CVSS 9-10): Immediate exploitation, complete compromise
- **High** (CVSS 7-8.9): Easy exploitation, significant impact
- **Medium** (CVSS 4-6.9): Complex exploitation, moderate impact
- **Low** (CVSS 0.1-3.9): Difficult exploitation, minor impact

### Description
[Detailed technical description]

### Proof of Concept
```bash
# Exact steps to reproduce
curl -X ...
```

### Impact
- Confidentiality: [None/Low/High]
- Integrity: [None/Low/High]
- Availability: [None/Low/High]

### Remediation
[Specific fix required]

### References
- [CWE-XXX](https://cwe.mitre.org/data/definitions/XXX.html)
- [OWASP A##:####](https://owasp.org/Top10/)

---

## Post-Testing

### Results Analysis

1. **Vulnerability Summary**
   - Count by severity
   - Count by category
   - Exploitability assessment

2. **Risk Assessment**
   - Calculate risk scores
   - Prioritize remediation
   - Timeline for fixes

3. **Recommendations**
   - Quick fixes (< 1 day)
   - Short-term fixes (< 1 week)
   - Long-term improvements (< 1 month)

### Report Delivery

**Executive Summary (1 page)**
- Severity overview
- Key findings
- Risk level

**Technical Details (10-20 pages)**
- Each vulnerability detailed
- PoCs included
- Screenshots/logs

**Remediation Roadmap**
- Quick wins
- Dependencies
- Timeline
- Testing strategy

### Retesting

After remediation:

1. **Quick Retest** (1-2 days)
   - Verify specific fixes
   - Confirm no regressions

2. **Full Retest** (3-5 days)
   - Run full test suite again
   - Look for new issues
   - Verify defense-in-depth

3. **Sign-Off**
   - Security team approval
   - Business unit approval
   - Deployment approval

---

## Common Attack Scenarios

### Scenario 1: Brute Force Attack
```bash
# Attacker tries to guess share tokens
# Prevention: 404 response (doesn't reveal if valid)
# Prevention: Rate limiting (blocks after N requests)
# Prevention: Share ID hashing (token not stored)

for i in {0..1000000}; do
  token=$(printf "%032x" $i)
  curl -s http://share-service/public/redeem \
    -d "{\"token\":\"$token\"}" | grep -v "Link invalid" && echo "FOUND: $token"
done
```

**Mitigation Verification:**
```bash
# Should get rate limited
# Should get 404 responses
# Should NOT find any valid shares
```

### Scenario 2: Storage Quota Abuse
```bash
# Attacker tries to exhaust storage
# Prevention: Per-license quota
# Prevention: File size limits

for i in {1..100}; do
  large_file=$(python -c "print('A' * (50*1024*1024))")
  base64_content=$(echo -n "$large_file" | base64)
  
  curl -X POST http://share-service/admin/shares \
    -H "Authorization: Bearer attacker-token" \
    -d "{\"content\":\"$base64_content\"}" \
    -H "Content-Length: $((50*1024*1024))"
done
```

**Mitigation Verification:**
```bash
# 1-10 should succeed
# 11+ should fail with 413 or 403
# Quota should be enforced
```

### Scenario 3: Rate Limit Bypass
```bash
# Attacker tries to bypass rate limits
# Prevention: Per-license limit
# Prevention: Global IP limit

# Using distributed IPs
for ip in 203.0.113.{1..100}; do
  curl -s -H "X-Forwarded-For: $ip" \
    http://share-service/admin/shares \
    -H "Authorization: Bearer token"
done
```

**Mitigation Verification:**
```bash
# Global limit should trigger after threshold
# Should return 429 responses
# Should have Retry-After headers
```

---

## Tools & Scripts

### Automated Scanning Script
```bash
#!/bin/bash
# share-service-pentest.sh

TARGET="http://share-service"
REPORT="pentest-report-$(date +%Y%m%d).txt"

echo "Starting Share Service Penetration Test" | tee "$REPORT"
echo "Target: $TARGET" | tee -a "$REPORT"
echo "Date: $(date)" | tee -a "$REPORT"

# Test suite
run_tests() {
  echo "=== Authentication Tests ===" | tee -a "$REPORT"
  test_license_bypass | tee -a "$REPORT"
  
  echo "=== Encryption Tests ===" | tee -a "$REPORT"
  test_encryption | tee -a "$REPORT"
  
  echo "=== Input Validation ===" | tee -a "$REPORT"
  test_injection | tee -a "$REPORT"
  
  echo "=== Rate Limiting ===" | tee -a "$REPORT"
  test_rate_limits | tee -a "$REPORT"
}

test_license_bypass() {
  curl -s -X POST "$TARGET/admin/shares" \
    -d '{"content":"test"}' | grep -q "401" && echo "✓ License required"
}

run_tests
```

---

## Checklist for Penetration Testers

- [ ] Pre-engagement approved
- [ ] Scope documented
- [ ] Environment prepared
- [ ] Tools installed and tested
- [ ] Baseline established
- [ ] Reconnaissance completed
- [ ] Vulnerability assessment done
- [ ] Exploitation verified
- [ ] Evidence collected
- [ ] Vulnerabilities documented
- [ ] PoCs created
- [ ] Report written
- [ ] Results reviewed
- [ ] Retesting scheduled
- [ ] Findings remediated
- [ ] Sign-off obtained

---

## References

- [OWASP Testing Guide](https://owasp.org/www-project-web-security-testing-guide/)
- [NIST Cybersecurity Framework](https://www.nist.gov/cyberframework)
- [PTES (Penetration Testing Execution Standard)](http://www.pentest-standard.org/)
- [CWE Top 25](https://cwe.mitre.org/top25/)
