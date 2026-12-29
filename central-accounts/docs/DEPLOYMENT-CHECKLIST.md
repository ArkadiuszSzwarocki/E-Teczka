# Deployment Checklist - Central Accounts Service

## Pre-Deployment Security Checklist (25+ Items)

### Configuration & Secrets (5 items)
- [ ] All required environment variables set in vault/secrets manager
  - [ ] CENTRAL_MARIADB_HOST, PORT, USER, PASSWORD
  - [ ] CENTRAL_GOOGLE_CLIENT_IDS and CENTRAL_GOOGLE_WEB_CLIENT_ID
  - [ ] CENTRAL_TURNSTILE_SITE_KEY and CENTRAL_TURNSTILE_SECRET_KEY
  - [ ] CENTRAL_SMTP_HOST, PORT, USER, PASSWORD, FROM
  - [ ] CENTRAL_VERIFY_URL (must be HTTPS)
  - [ ] CENTRAL_RATE_LIMIT_KEY (32-byte hex, persistent across restarts)
  - [ ] CENTRAL_TRUSTED_CLOUDFLARED_IP (or CENTRAL_TRUSTED_PROXY_IP)
  - [ ] CENTRAL_ENTITLEMENT_PRIVATE_KEY, CENTRAL_CATALOG_ADMIN_TOKEN
- [ ] No secrets in source code, .env.example, or logs
- [ ] Vault access credentials stored in HSM or secure vault
- [ ] Secrets rotated within last 90 days
- [ ] Database credentials differ between dev/staging/production

### Network Security (5 items)
- [ ] Cloudflare Tunnel configured and tested (or HTTPS proxy)
- [ ] Service binds to correct host (127.0.0.1 dev, 0.0.0.0 prod)
- [ ] Service port verified (default 3001)
- [ ] Firewall rules allow only Cloudflare IPs/trusted proxy
- [ ] Database firewall restricts access to service subnet only
- [ ] No direct internet access to database port (3306)
- [ ] TLS certificates valid (not self-signed in prod)
- [ ] Certificate renewal automated (30-day before expiration)

### Database Security (4 items)
- [ ] MariaDB requires SSL for all connections (ssl-mode=REQUIRED)
- [ ] Database passwords meet complexity requirements
- [ ] Application user has minimal required privileges (no CREATE/DROP)
- [ ] Backup user has SELECT+RELOAD only (no UPDATE/DELETE)
- [ ] Admin user restricted to bastion host IP only
- [ ] Read-only user has SELECT only
- [ ] Replication to standby database is healthy (lag <1 second)

### Backup & Recovery (3 items)
- [ ] Daily full backup configured and passing
- [ ] Incremental binary log backups configured and tested
- [ ] Backup encryption verified (GPG-AES256 or similar)
- [ ] Latest full backup restored successfully to test database
- [ ] Recovery time measured and <4 hours
- [ ] Standby database failover tested without data loss

### Authentication & Authorization (4 items)
- [ ] Google OAuth callback URLs verified with Google Console
- [ ] Redirect URI whitelist matches production domains
- [ ] Rate limiting configured for /register, /login, /password-reset
- [ ] Turnstile bot protection enabled on registration/login
- [ ] Email verification required before login
- [ ] Password reset invalidates all sessions on all devices

### Monitoring & Alerting (4 items)
- [ ] Health check endpoint working (`GET /health/live`)
- [ ] Logging configured for security events (failed login, rate limit)
- [ ] Alerting rules configured for:
  - [ ] Service unavailable (>5 min downtime)
  - [ ] Database connection failures
  - [ ] Rate limiter hitting limits (potential attack)
  - [ ] Backup failures
  - [ ] Certificate expiration (30 days before)
- [ ] Monitoring dashboard updated with Central Accounts metrics
- [ ] Log retention policy compliant with regulations (60+ days)

### Load & Performance (3 items)
- [ ] Load testing completed: handles 1000 concurrent users
- [ ] Database connection pool sized appropriately (20-50 connections)
- [ ] Response times <200ms p50, <500ms p99 under load
- [ ] Memory usage <500MB under sustained load
- [ ] Database query performance verified with EXPLAIN

### Security Testing (4 items)
- [ ] Security audit completed by qualified team
- [ ] Penetration testing completed (or scheduled within 30 days)
- [ ] SQL injection testing: all endpoints tested and passing
- [ ] Cross-site scripting (XSS) testing: CSP headers verified
- [ ] Cross-site request forgery (CSRF): token validation working
- [ ] Brute force protection: rate limiting working as expected
- [ ] Session hijacking: TLS enforced, no cookie-based sessions

### Code & Dependencies (3 items)
- [ ] Security code review completed (no hardcoded secrets)
- [ ] Dependencies scanned for vulnerabilities (npm audit, snyk)
- [ ] Node.js version: LTS (current or previous LTS)
- [ ] All test suites passing (unit, integration, security)

### Documentation (2 items)
- [ ] Network isolation documented (NETWORK-ISOLATION.md)
- [ ] Database backup procedures documented (DATABASE-BACKUP.md)
- [ ] Disaster recovery runbook reviewed and up-to-date
- [ ] API documentation published
- [ ] Security audit template completed and filed
- [ ] Deployment notes prepared for ops team

### Compliance & Sign-off (2 items)
- [ ] Security checklist approved by security team
- [ ] Infrastructure team verified network configuration
- [ ] Database team verified backup and replication
- [ ] Product management approved feature set
- [ ] Legal review of privacy/GDPR compliance completed
- [ ] Final deployment approval from service owner

---

## Deployment Steps (Day-Of)

### Pre-Deployment (Approval Phase)

1. **Schedule deployment window**
   - [ ] Notify all stakeholders
   - [ ] Update status page: "Scheduled maintenance"
   - [ ] Timing: Off-peak hours (avoid peak usage)

2. **Final verification checks**
   - [ ] Run all test suites: `npm test`
   - [ ] Verify backup available and restorable
   - [ ] Confirm standby database is healthy
   - [ ] Verify DNS records point to correct IPs

3. **Get sign-off**
   - [ ] Security team: approve security checklist
   - [ ] Infrastructure team: approve network setup
   - [ ] Product team: approve deployment plan

### Deployment (Execution Phase)

4. **Deploy application**
   - [ ] Pull latest code: `git pull origin master`
   - [ ] Install dependencies: `npm ci`
   - [ ] Run migrations: `npm run migrate` (if applicable)
   - [ ] Build application: `npm run build` (if applicable)
   - [ ] Run tests: `npm test`
   - [ ] Start service: `systemctl start central-accounts`

5. **Verify deployment**
   - [ ] Health check passes: `curl https://accounts.example.com/health/live`
   - [ ] Database connectivity: `mysql -h db.internal -u central_app -p -e "SELECT 1"`
   - [ ] Sample login test: Verify email/password login works
   - [ ] Google OAuth test: Verify OAuth callback works
   - [ ] Rate limiting test: Verify rate limiter active

6. **Monitor for issues** (first 30 minutes)
   - [ ] Watch application logs for errors
   - [ ] Monitor database performance
   - [ ] Monitor CPU/Memory usage
   - [ ] Check error rate (should be <0.1%)
   - [ ] Monitor response times

7. **Gradual rollout** (if applicable)
   - [ ] Deploy to 10% of infrastructure first
   - [ ] Wait 10 minutes, monitor metrics
   - [ ] Deploy to 50% of infrastructure
   - [ ] Wait 10 minutes, monitor metrics
   - [ ] Deploy to 100% of infrastructure

### Post-Deployment (Verification Phase)

8. **Final verification**
   - [ ] All endpoints responding normally
   - [ ] Rate limiting not blocking legitimate users
   - [ ] Database replication healthy
   - [ ] Backup completed successfully
   - [ ] No unusual errors in logs

9. **Update status page**
   - [ ] Mark deployment complete
   - [ ] Resume normal monitoring

10. **Document deployment**
    - [ ] Record deployment time and duration
    - [ ] Note any issues encountered
    - [ ] Update deployment runbook based on lessons

---

## Rollback Plan

If deployment fails:

1. **Stop deployed service**
   ```bash
   systemctl stop central-accounts
   ```

2. **Revert to previous version**
   ```bash
   git checkout HEAD~1
   npm ci
   systemctl start central-accounts
   ```

3. **Verify rollback**
   ```bash
   curl https://accounts.example.com/health/live
   # Should return: { "status": "ok" }
   ```

4. **Notify team**
   - [ ] Document reason for rollback
   - [ ] Schedule incident review
   - [ ] Update status page: "Service restored"

5. **Investigate failure**
   - [ ] Review logs from failed deployment
   - [ ] Identify root cause
   - [ ] Update checklist if applicable
   - [ ] Schedule re-deployment

---

## Post-Deployment Review

After successful deployment:

1. **Monitor for 24 hours**
   - [ ] Error rates remain <0.1%
   - [ ] Response times stable
   - [ ] No unexpected alerts

2. **Collect metrics**
   - [ ] Deployment duration: ____ minutes
   - [ ] Issues encountered: (none / list)
   - [ ] Rollback needed: (yes / no)
   - [ ] User-reported issues: (none / list)

3. **Schedule review meeting**
   - [ ] Discuss what went well
   - [ ] Discuss what could improve
   - [ ] Update documentation
   - [ ] Update checklist

4. **Mark deployment complete**
   - [ ] Close deployment ticket
   - [ ] Update release notes
   - [ ] Archive logs

---

## Sign-Off

- [ ] **Security Team**: Approved for production
  - Name: ________________  Date: ____  Signature: ____
  
- [ ] **Infrastructure Team**: Network/DB verified
  - Name: ________________  Date: ____  Signature: ____

- [ ] **Service Owner**: Approved for deployment
  - Name: ________________  Date: ____  Signature: ____

---

## Related Documents

- SECURITY-AUDIT-TEMPLATE.md - Security audit procedures
- LOAD-TESTING-PROCEDURES.md - Load testing methodology
- DISASTER-RECOVERY-RUNBOOK.md - Disaster recovery procedures
- DATABASE-BACKUP.md - Backup and recovery details
