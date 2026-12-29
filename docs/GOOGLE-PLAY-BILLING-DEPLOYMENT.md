# Google Play Billing - Production Deployment Guide

## Overview

This guide covers deploying Google Play Billing integration from development to production. This includes Android app setup, backend configuration, database migration, and monitoring setup.

**Estimated Deployment Time:** 2-3 hours
**Requires:** Google Play Console admin access, AWS/backend admin access, database access

---

## Phase 1: Google Play Console Setup (30 minutes)

### 1.1 Service Account Creation

1. **Go to Google Cloud Console**
   - URL: https://console.cloud.google.com
   - Select your project (or create a new one)

2. **Enable Android Publisher API**
   - Navigation menu → APIs & Services → Library
   - Search for "Android Publisher API"
   - Click "Enable"

3. **Create Service Account**
   - APIs & Services → Credentials
   - Create Credentials → Service Account
   - Name: `google-play-billing-service`
   - Description: "Service for E-Teczka Google Play Billing verification"
   - Click "Create and Continue"

4. **Grant Permissions**
   - Role: Editor (for now; could restrict to custom role later)
   - Click "Continue" → "Done"

5. **Create Service Account Key**
   - Click on the created service account
   - Keys tab → Add Key → Create new key
   - Format: JSON
   - Download the JSON file (keep it secure!)

6. **Link to Google Play Console**
   - Go to Google Play Console: https://play.google.com/console
   - Settings → Users and permissions → Invite user
   - Paste the service account email from JSON
   - Assign role: "Admin (all permissions)"

### 1.2 Prepare Service Account JSON

```bash
# Base64 encode the downloaded JSON (keep spaces minimal)
cat service-account-key.json | base64 -w0 > service-account-key.b64
cat service-account-key.b64

# Copy the output - this goes in environment variables
```

### 1.3 App Configuration in Google Play Console

1. **Register Product IDs**
   - Monetize → In-app products → Subscriptions
   - Create subscriptions matching your plans:
     - `com.eteczka.standard.monthly` → Standard Plan
     - `com.eteczka.premium.monthly` → Premium Plan
     - `com.eteczka.family.monthly` → Family Plan
     - `com.eteczka.business.monthly` → Business Plan
   - Set prices and renewal periods
   - Publish each subscription

2. **Configure App Signing**
   - Settings → App integrity
   - Note the SHA-256 fingerprint (you'll need this for Android build)

3. **Set Up RTDN (Optional but Recommended)**
   - Settings → Developer account
   - Cloud Pub/Sub topic → Create or select topic
   - Configure notification endpoint:
     - Delivery type: Push
     - Endpoint: `https://your-backend.example.com/api/billing/google-play/rtdn`

---

## Phase 2: Android App Build & Release (1 hour)

### 2.1 Prepare Android App

1. **Update Package Name**
   - In `app.gradle`: `applicationId = "com.eteczka.app"`
   - Ensure this matches Google Play Console

2. **Configure BillingClient**
   - Ensure `build.gradle` includes:
     ```gradle
     dependencies {
       implementation "com.google.android.play:core:1.10.3"
     }
     ```

3. **Sign APK/AAB**
   - Build signed APK or AAB
   - Use the same signing key registered in Google Play Console

4. **Test In-App Purchases**
   - Add test accounts in Google Play Console
   - Settings → License Testing → Add tester accounts
   - Deploy to testers (alpha/beta track)

### 2.2 Publish to Google Play

1. **Upload to Internal Testing**
   - Testing → Internal testing
   - Upload AAB file
   - Set version name/code
   - Create test link
   - Test on real device

2. **Promote to Beta**
   - Internal testing → Promote to beta
   - Set percentage (start with 10-20%)
   - Add release notes mentioning billing

3. **Monitor Crash Reports**
   - Quality → Crashes & ANRs
   - Fix any new crashes before full rollout

4. **Promote to Production**
   - Beta → Promote to production
   - Review changes
   - Publish

---

## Phase 3: Backend Configuration (45 minutes)

### 3.1 Environment Variables

**Central Account Server** (`.env`):
```bash
# Google Play Configuration
CENTRAL_GOOGLE_PLAY_PACKAGE=com.eteczka.app
CENTRAL_GOOGLE_PLAY_SERVICE_ACCOUNT=<base64-encoded-json-from-2.1>
CENTRAL_GOOGLE_PLAY_PRODUCTS='{"com.eteczka.standard.monthly":"standard","com.eteczka.premium.monthly":"premium","com.eteczka.family.monthly":"family","com.eteczka.business.monthly":"business"}'

# Encryption
CENTRAL_BILLING_ENCRYPTION_KEY=<32-bytes-hex-string>
# Generate: openssl rand -hex 32
```

**Local Backend** (`.env`):
```bash
# Central Account Server URL
MOJATECZKA_CENTRAL_ACCOUNT_URL=https://central-accounts.example.com

# Admin Billing API
ADMIN_BILLING_TOKEN=<secure-random-token>
# Generate: openssl rand -hex 32

# RTDN (optional)
CENTRAL_GOOGLE_PLAY_RTDN_ENABLED=true
```

### 3.2 Database Migration

1. **Create Tables** (if not existing):
   ```sql
   -- Central Account Server database
   CREATE TABLE account_purchases (
     token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
     account_id BIGINT UNSIGNED NOT NULL,
     token_encrypted TEXT NOT NULL,
     product_id VARCHAR(150) NOT NULL,
     package_name VARCHAR(200) NOT NULL,
     plan VARCHAR(16) NOT NULL,
     active BOOLEAN NOT NULL,
     valid_until BIGINT NOT NULL,
     order_id VARCHAR(200) NULL,
     checked_at BIGINT NOT NULL,
     FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
   ) ENGINE=InnoDB;

   CREATE TABLE account_billing_events (
     id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
     account_id BIGINT UNSIGNED NOT NULL,
     plan VARCHAR(16) NOT NULL,
     status VARCHAR(64) NOT NULL,
     order_id VARCHAR(200) NULL,
     valid_until BIGINT NOT NULL,
     occurred_at BIGINT NOT NULL,
     FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
   ) ENGINE=InnoDB;

   CREATE INDEX idx_account_purchases_account ON account_purchases(account_id);
   CREATE INDEX idx_account_purchases_active ON account_purchases(active, checked_at);
   CREATE INDEX idx_billing_events_account ON account_billing_events(account_id);
   ```

2. **Verify Tables**:
   ```sql
   SHOW TABLES LIKE 'account_%';
   DESCRIBE account_purchases;
   DESCRIBE account_billing_events;
   ```

### 3.3 Test Backend Verification

```bash
# Test the verification endpoint
curl -X POST https://your-backend.example.com/api/central-account/google-play/verify \
  -H "Authorization: Bearer YOUR_DEVICE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "packageName": "com.eteczka.app",
    "subscriptionId": "com.eteczka.standard.monthly",
    "purchaseToken": "TEST_TOKEN"
  }'

# Expected response (error because test token):
# {"error":"PURCHASE_NOT_VERIFIED"}
```

---

## Phase 4: Testing & Validation (45 minutes)

### 4.1 Purchase Flow Testing

1. **Create Test Account in Google Play Console**
   - Settings → License Testing
   - Add account email (use test@gmail.com or similar)
   - Wait up to 24 hours for activation

2. **Install App on Test Device**
   - Sign in with test account
   - Don't use production accounts yet

3. **Execute Purchase Flow**
   - Open billing screen
   - Tap on a subscription
   - Complete purchase (won't actually charge test accounts)
   - Verify "Purchase successful" message

4. **Verify Backend**
   - Check database:
     ```sql
     SELECT * FROM account_purchases
     WHERE account_id = YOUR_TEST_ACCOUNT_ID
     ORDER BY checked_at DESC LIMIT 1;
     ```
   - Should have: active=1, plan matches, valid_until in future

5. **Test Renewal**
   - In Central Account Server: call `verify.refreshDue()`
   - Wait 15-20 minutes (or mock time in tests)
   - Check if purchase refreshed: `checked_at` updated

### 4.2 Error Scenarios

**Test each error case:**

1. **Invalid Token**
   - Send: purchaseToken: "invalid"
   - Expect: "PURCHASE_NOT_VERIFIED"

2. **Account Mismatch**
   - Purchase with account A
   - Verify with account B
   - Expect: "PURCHASE_ACCOUNT_MISMATCH"

3. **Network Timeout**
   - Temporarily block Google API
   - Try purchase
   - Expect: Graceful error message

4. **Expired Subscription**
   - Wait for test subscription to expire (1 hour in test mode)
   - Re-verify
   - Expect: active=false

### 4.3 Admin API Testing

```bash
# List subscriptions
curl -H "Authorization: Bearer ADMIN_TOKEN" \
  https://your-backend.example.com/admin/billing/subscriptions

# Get stats
curl -H "Authorization: Bearer ADMIN_TOKEN" \
  https://your-backend.example.com/admin/billing/stats

# Override plan
curl -X POST -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"accountId":123,"plan":"premium"}' \
  https://your-backend.example.com/admin/billing/plan-override
```

---

## Phase 5: Monitoring & Alerting (30 minutes)

### 5.1 Set Up Metrics

Configure monitoring for:

1. **Purchase Verification Latency**
   - Alert if p99 > 5000ms
   - Alert if p95 > 3000ms

2. **Error Rates**
   - Alert if `PURCHASE_NOT_VERIFIED` rate > 1% per hour
   - Alert if `ACCOUNT_MISMATCH` rate > 0.1% per hour

3. **Renewal Success Rate**
   - Alert if < 95% over last hour
   - Alert if offline mode activated (Google API unreachable)

4. **Active Subscriptions**
   - Track: active_subscriptions_total (by plan)
   - Alert if sudden drop > 10% from baseline

### 5.2 Log Monitoring

Configure log aggregation (ELK, CloudWatch, etc.):

```
# Errors to watch for:
"PURCHASE_NOT_VERIFIED"
"PURCHASE_ACCOUNT_MISMATCH"
"BILLING_NOT_CONFIGURED"
"Google API rate limit exceeded"
"Database connection failed"
```

### 5.3 Dashboards

Create dashboard showing:
- Real-time active subscriptions by plan
- Purchase verification latency (p50, p95, p99)
- Error rate by type
- Renewal success rate
- Revenue (if integrated with payment data)
- Admin actions (overrides, refunds)

---

## Phase 6: Production Deployment Checklist

### Pre-Deployment (Runway)

- [ ] Service account JSON generated and Base64 encoded
- [ ] All environment variables documented and secured
- [ ] Database tables created and indices added
- [ ] Database backed up
- [ ] SSL certificates valid for endpoints
- [ ] Encryption key generated and backed up
- [ ] Admin token generated and distributed securely

### Testing Complete

- [ ] Purchase flow tested end-to-end with real device
- [ ] All error scenarios tested
- [ ] Renewal tested (wait 20 minutes or mock)
- [ ] Network failure handling tested
- [ ] Database transactions tested for race conditions
- [ ] Admin API tested and secured

### Deployment Ready

- [ ] Backend deployed with new code
- [ ] Environment variables configured
- [ ] Database migration applied
- [ ] Android app released to beta
- [ ] RTDN webhook endpoint responding
- [ ] Monitoring dashboards live
- [ ] Alert thresholds set

### Go-Live

- [ ] Announce feature to users
- [ ] Android app released to production
- [ ] Monitor error rate for 1 hour (should be near 0%)
- [ ] Check purchases in database (should start appearing)
- [ ] Monitor renewal process (run after 20 min)
- [ ] Support team ready for questions

### Day 1 Post-Launch

- [ ] No major errors reported
- [ ] Active subscriptions growing as expected
- [ ] Verification latency < 5 seconds
- [ ] No customer complaints about billing
- [ ] Database performance acceptable

---

## Rollback Procedures

If critical issues arise:

### Option 1: Disable Billing (Minimal)
```bash
# Stop processing purchases but keep existing subscriptions active
export CENTRAL_GOOGLE_PLAY_PRODUCTS='{}' # Disables new purchases
export ADMIN_BILLING_TOKEN='' # Disables admin API
```

### Option 2: Revert Code
```bash
# Revert backend to previous commit
git revert <commit-hash>
npm run build
npm run deploy

# Re-deploy Android app to beta for testing
# Then rollback production app release via Google Play Console
```

### Option 3: Full Rollback
1. Stop processing purchases (disable billing)
2. Revert database changes (restore from backup)
3. Revert Android app (unpublish from production, revert to previous)
4. Post-incident review

---

## Post-Deployment: First Week

### Daily Checks
- Error rate remains < 0.5%
- Average verification latency < 2 seconds
- Active subscriptions growing (not declining)
- Database size growing linearly (not exponentially)

### Weekly Tasks
- Review purchase verification logs
- Verify renewal process ran successfully
- Check RTDN events being received (if enabled)
- Monitor refund requests

### After 1 Week
- Increase Android release from beta to production (if no issues)
- Enable additional monitoring and alerting
- Consider enabling RTDN webhooks for real-time updates

---

## Troubleshooting Common Issues

### "BILLING_NOT_CONFIGURED"
**Cause:** Environment variables not set  
**Fix:** Verify `CENTRAL_GOOGLE_PLAY_SERVICE_ACCOUNT` and `CENTRAL_GOOGLE_PLAY_PACKAGE` are set

### "PURCHASE_NOT_VERIFIED"
**Cause:** Invalid token or service account permissions  
**Fix:** 
- Verify service account has Android Publisher permission
- Verify token is fresh (not expired)
- Check Google API quota

### "PURCHASE_ACCOUNT_MISMATCH"
**Cause:** User switched Gmail accounts  
**Fix:**Encourage user to sign in with the same Gmail account used for purchase

### High Verification Latency
**Cause:** Google API rate limiting or network issues  
**Fix:**
- Check Google API quota usage
- Verify network connectivity to Google API
- Consider caching recent verifications

### Database Growing Too Fast
**Cause:** Too many billing events being recorded  
**Fix:**
- Archive old events (older than 90 days)
- Increase cleanup frequency
- Monitor query performance

---

## Security Considerations

1. **Encryption Key Management**
   - Rotate encryption key every 90 days
   - Store in secure key management system (AWS KMS, HashiCorp Vault, etc.)
   - Never commit to source control

2. **Service Account Key**
   - Rotate every 90 days
   - Revoke old keys immediately
   - Use separate service account for staging/production

3. **Admin Token**
   - Rotate every 30 days
   - Distribute only to authorized admins
   - Log all admin API access

4. **Database Access**
   - Use separate database user for billing service (read-only where possible)
   - Enable encryption at rest
   - Regular backups with encryption

5. **API Endpoints**
   - Use HTTPS only
   - Implement rate limiting
   - Require authentication for all billing endpoints

---

## Support & Escalation

**Billing Issues Channel:** #billing-issues (Slack)  
**On-Call Rotation:** See runbook  
**Escalation:** Contact Google Play Support via console

---

## References

- [Google Android Publisher API v3](https://developers.google.com/android-publisher)
- [Google Play Billing Library](https://developer.android.com/google/play/billing)
- [Real-Time Developer Notifications](https://developer.android.com/google/play/billing/rtdn-reference)
- [Google Play Console Help](https://support.google.com/googleplay/android-developer)
