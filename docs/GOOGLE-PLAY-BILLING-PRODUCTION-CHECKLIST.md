# Google Play Billing - Production Deployment Checklist

**Project:** E-Teczka Google Play Billing Integration  
**Version:** 1.0.0  
**Date:** ___________  
**Approved By:** ___________

---

## Pre-Deployment (2-3 weeks before launch)

### Configuration & Credentials
- [ ] Service account JSON generated in Google Cloud Console
- [ ] Service account has Android Publisher API access
- [ ] Service account added to Google Play Console
- [ ] Service account JSON Base64 encoded
- [ ] Encryption key generated (32 bytes hex): `openssl rand -hex 32`
- [ ] All encryption keys backed up securely
- [ ] Admin billing token generated: `openssl rand -hex 32`
- [ ] All tokens/keys stored in secure vault (not .env file)

### Google Play Setup
- [ ] App registered in Google Play Console
- [ ] All subscription product IDs created:
  - [ ] com.eteczka.standard.monthly
  - [ ] com.eteczka.premium.monthly
  - [ ] com.eteczka.family.monthly
  - [ ] com.eteczka.business.monthly
- [ ] All subscriptions published (not in draft)
- [ ] Test accounts configured (at least 2)
- [ ] License testing accounts verified
- [ ] RTDN Pub/Sub topic created (if enabling webhooks)
- [ ] RTDN endpoint configured in Google Play Console

### Android App Preparation
- [ ] Package name matches Google Play Console: `com.eteczka.app`
- [ ] Google Play Billing Library 7+ added to build.gradle
- [ ] App signing certificate configured
- [ ] SHA-256 fingerprint registered in Google Play Console
- [ ] BillingClient initialization tested in development
- [ ] Purchase UI implemented and styled
- [ ] Error messages translated to Polish
- [ ] Network timeout handling implemented
- [ ] Offline fallback behavior implemented

### Backend Code Review
- [ ] Google Play verification endpoint implemented: `/api/central-account/google-play/verify`
- [ ] Webhook receiver implemented: `/api/billing/google-play/rtdn`
- [ ] Admin API implemented: `/admin/billing/...`
- [ ] All endpoints require authentication
- [ ] Rate limiting implemented on billing endpoints
- [ ] Error handling covers all edge cases
- [ ] Logging configured for all billing operations
- [ ] Code reviewed by: ___________

### Database Preparation
- [ ] Database backup procedure tested and documented
- [ ] Tables created on staging: account_purchases, account_billing_events
- [ ] All indices created and verified
- [ ] Foreign keys verified
- [ ] Table sizes estimated for capacity planning
- [ ] Automated archival process for old events configured
- [ ] Database user created with appropriate permissions
- [ ] Replication to backup database tested (if applicable)

### Security Audit
- [ ] Service account key rotation policy documented
- [ ] Encryption key rotation policy documented
- [ ] Admin token rotation policy documented
- [ ] No credentials in source code
- [ ] HTTPS required for all API endpoints
- [ ] API authentication implemented
- [ ] SQL injection prevention verified
- [ ] Input validation on all endpoints
- [ ] Token validation and expiration implemented
- [ ] Security review completed by: ___________

---

## Testing (1-2 weeks before launch)

### Unit Tests
- [ ] Google Play verification service unit tests pass
- [ ] Admin API unit tests pass
- [ ] Error handler unit tests pass
- [ ] All tests pass: `npm test`
- [ ] Code coverage > 80%

### Integration Tests
- [ ] Database integration tests pass with real database
- [ ] Google Play API integration tests pass with sandbox
- [ ] Purchase flow integration test passed
- [ ] Webhook processing tests pass
- [ ] Admin API tests pass with authentication

### Manual Testing - Purchase Flow
- [ ] Android app installed on test device
- [ ] User can log in and see billing screen
- [ ] User can see subscription plans with prices
- [ ] Purchase initiates without crashing
- [ ] Purchase completes successfully (using test account)
- [ ] Backend receives and verifies purchase token
- [ ] Database updated with purchase data
- [ ] User sees "Subscription Active" in app
- [ ] Plan switches to premium/family/business

### Manual Testing - Renewal
- [ ] Wait 15-20 minutes (or mock time advance)
- [ ] Renewal refresh triggered
- [ ] Subscription remains active
- [ ] Expiry date extended
- [ ] New billing event created in database

### Manual Testing - Error Scenarios
- [ ] Invalid purchase token: Gets "PURCHASE_NOT_VERIFIED" error
- [ ] Wrong account: Gets "PURCHASE_ACCOUNT_MISMATCH" error
- [ ] Network timeout: Shows friendly error message, allows retry
- [ ] Expired subscription: Downgrade to free plan
- [ ] Canceled subscription: Plan shows as free, billing event recorded
- [ ] Admin override: Can set plan to premium/free via admin API

### Performance Testing
- [ ] Verification latency: < 2 seconds average
- [ ] Verification latency: < 5 seconds at p99
- [ ] Database query time: < 500ms for account_purchases queries
- [ ] 100 concurrent purchase verifications: All complete within timeout
- [ ] Database connection pooling verified (20+ connections)

### Load Testing
- [ ] 1000 purchases/hour sustained
- [ ] 100 concurrent purchase verifications
- [ ] Database handles load without locking
- [ ] No memory leaks in backend service

### Staging Environment
- [ ] Code deployed to staging
- [ ] All environment variables configured
- [ ] Database migrated on staging
- [ ] Testing in staging with real Google Play API (sandbox)
- [ ] Monitoring/alerting tested on staging

---

## Deployment (Day of Launch)

### Pre-Flight Checks (1 hour before)
- [ ] All team members present and available
- [ ] Runbook printed/available: /docs/GOOGLE-PLAY-BILLING-TROUBLESHOOTING.md
- [ ] Rollback procedure reviewed: /docs/GOOGLE-PLAY-BILLING-DEPLOYMENT.md
- [ ] Database backup completed
- [ ] Database backup verified (can restore from it)
- [ ] SSL certificates valid (not expiring within 30 days)
- [ ] Monitoring dashboards live and accessible
- [ ] Alert thresholds verified
- [ ] Support team briefed on new feature
- [ ] Support team has troubleshooting guide

### Backend Deployment
- [ ] Code pulled from main branch
- [ ] All tests pass: `npm test`
- [ ] Environment variables applied to production
- [ ] Service restarted: `systemctl restart billing-service` or `docker-compose restart`
- [ ] Service health check passes: `curl https://backend.example.com/health`
- [ ] Webhook endpoint responding: `curl https://backend.example.com/api/billing/google-play/rtdn`
- [ ] Verification endpoint responding: `curl https://backend.example.com/api/central-account/google-play/verify`
- [ ] Logs show no errors after restart

### Database Deployment
- [ ] Database migration script created: `/migrations/001-billing-tables.sql`
- [ ] Migration script tested on staging
- [ ] Migration script backed up
- [ ] Migration script applied to production
- [ ] All tables created and verified:
  ```sql
  SHOW TABLES LIKE 'account_%';
  ```
- [ ] All indices present and verified:
  ```sql
  SHOW INDEXES FROM account_purchases;
  ```

### Android App Release
- [ ] APK/AAB signed with correct certificate
- [ ] App version incremented (versionCode, versionName)
- [ ] Release notes prepared
- [ ] AAB uploaded to Google Play Console
- [ ] Release notes published in English and Polish
- [ ] Release type: Internal testing (start here)
- [ ] Deploy 10% to Beta channel
- [ ] Wait 30 minutes, monitor for crashes
- [ ] If no issues, expand to 50% Beta
- [ ] Wait 1 hour, monitor for crashes
- [ ] If no issues, promote to Production

### Production Validation (First Hour)
- [ ] No spike in error rate (should be near 0%)
- [ ] No crash reports in Google Play Console
- [ ] Verification latency normal (< 2 seconds)
- [ ] Database performance normal
- [ ] No alerts triggered

### Production Validation (First Day)
- [ ] At least 5 successful purchases made by test accounts
- [ ] All test purchases appear in database
- [ ] Renewal process ran successfully
- [ ] Billing events recorded correctly
- [ ] Admin API working (can query subscriptions)
- [ ] No customer complaints
- [ ] Error rate remains < 1%

---

## Post-Deployment: Week 1

### Daily Monitoring
- [ ] Error rate: < 0.5%
- [ ] Verification latency: average < 2s, p99 < 5s
- [ ] Active subscriptions: growing (not declining)
- [ ] Database size: growing linearly (not exponentially)
- [ ] Support tickets: none related to billing

### End of Week 1
- [ ] Review all error logs
- [ ] Review all support tickets
- [ ] Review all metrics and trends
- [ ] Decide: Continue in production or rollback?
  - [ ] Continue (expected issues resolved)
  - [ ] Rollback (critical issues found)

### Week 2: Monitor & Optimize
- [ ] Gradually increase Android app rollout to 100% if no issues
- [ ] Monitor RTDN webhook processing (if enabled)
- [ ] Collect user feedback on billing experience
- [ ] Adjust monitoring thresholds based on observed behavior
- [ ] Document any issues and resolutions

### After 2 Weeks
- [ ] All users on production version
- [ ] Billing feature stable and tested
- [ ] No major incidents
- [ ] Ready for iOS implementation (if applicable)

---

## Success Criteria

### Must Have (Go/No-Go Decision)
- [ ] At least 10 successful purchases confirmed
- [ ] All purchases verified with backend
- [ ] No data loss in database
- [ ] No customers charged twice
- [ ] Error rate < 1%
- [ ] No critical security issues
- [ ] Support team confident in handling issues

### Should Have (Nice to Have)
- [ ] Error rate < 0.1%
- [ ] Verification latency < 1 second average
- [ ] 50+ active subscriptions from real users
- [ ] Zero support tickets about billing
- [ ] Renewal process verified with real subscriptions

### Nice to Have
- [ ] RTDN webhooks processing real-time events
- [ ] Admin dashboard operational
- [ ] Advanced analytics and reporting

---

## Rollback Plan

If critical issues occur:

### Immediate Actions (< 5 minutes)
- [ ] Stop processing new purchases:
  ```bash
  export CENTRAL_GOOGLE_PLAY_PRODUCTS='{}' # Disables new purchases
  ```
- [ ] Alert team: Slack #billing-critical
- [ ] Determine: Can we fix without rollback?

### Partial Rollback (5-30 minutes)
- [ ] Revert environment variables
- [ ] Restart backend service
- [ ] Re-test purchase flow

### Full Rollback (30+ minutes)
- [ ] Revert code to previous commit
- [ ] Redeploy backend
- [ ] Restore database from backup (if data corruption)
- [ ] Re-deploy Android app to previous version

### Post-Rollback
- [ ] Root cause analysis
- [ ] Fix the issue
- [ ] Re-test thoroughly
- [ ] Schedule new deployment attempt

---

## Sign-Off

**Technical Lead:** _____________ Date: _______

**Product Manager:** _____________ Date: _______

**Operations Lead:** _____________ Date: _______

**Security Lead:** _____________ Date: _______

---

## Deployment Timeline

- **T-7 days:** Final testing complete, sign-off gathered
- **T-1 day:** Database backup, pre-flight checks, team briefing
- **T: 0** Launch day, backend deployment 10:00 AM UTC
- **T+30 min:** Android app to beta (10%)
- **T+1 hour:** Android app to beta (50%)
- **T+2 hours:** Android app to production (100%)
- **T+24 hours:** Post-deployment review meeting

---

## Contact Information

**On-Call Engineer:** ___________  
**Backup On-Call:** ___________  
**Product Manager:** ___________  
**Support Lead:** ___________  

**Emergency Escalation:** #billing-critical (Slack)

---

## References

- Main Documentation: GOOGLE-PLAY-BILLING.md
- Deployment Guide: GOOGLE-PLAY-BILLING-DEPLOYMENT.md
- Troubleshooting: GOOGLE-PLAY-BILLING-TROUBLESHOOTING.md
- Runbook: /docs/billing-runbook.md
- Code: /backend/routes/googlePlayWebhook.ts, adminBilling.ts
- Tests: /backend/test/google-play-billing.integration.test.ts

**Last Updated:** [Date]  
**Next Review:** [Date + 3 months]
