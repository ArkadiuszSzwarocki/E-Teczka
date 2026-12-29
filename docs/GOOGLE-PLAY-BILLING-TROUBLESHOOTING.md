# Google Play Billing - Troubleshooting Guide

## Overview

This guide helps resolve common issues with Google Play Billing integration.

**Before Starting:**
- Check application logs for error messages
- Note the error code if available
- Gather account ID and purchase token
- Record the timestamp of the issue

---

## Error Code Reference

| Error | Meaning | Resolution |
|-------|---------|-----------|
| BILLING_NOT_CONFIGURED | Missing environment variables | Check `.env` file, verify Google credentials |
| PURCHASE_NOT_VERIFIED | Google API rejected the token | Verify token is valid, check service account permissions |
| PURCHASE_ACCOUNT_MISMATCH | Account doesn't match purchase | Ensure user logged into same Gmail account |
| INVALID_PURCHASE | Invalid input data | Verify subscriptionId in product mapping |
| SERVICE_UNAVAILABLE | Google Play Services unavailable | Check internet connection, retry after 60s |
| USER_CANCELED | User canceled purchase | Expected behavior, no action needed |
| ITEM_ALREADY_OWNED | User already has subscription | Show existing subscription UI instead |

---

## Troubleshooting by Issue

### Issue: Purchase Fails with "BILLING_NOT_CONFIGURED"

**Symptoms:**
- User attempts purchase
- Error: "BILLING_NOT_CONFIGURED"
- Affects all users

**Root Cause:**
Environment variables not set on backend or central account server

**Diagnosis:**
```bash
# Check backend
echo $CENTRAL_GOOGLE_PLAY_PACKAGE
echo $CENTRAL_GOOGLE_PLAY_SERVICE_ACCOUNT
echo $CENTRAL_GOOGLE_PLAY_PRODUCTS

# Should print values, not empty

# Check logs
grep "BILLING_NOT_CONFIGURED" app.log | tail -10
```

**Resolution:**
1. SSH into backend server
2. Edit `.env` file:
   ```bash
   CENTRAL_GOOGLE_PLAY_PACKAGE=com.eteczka.app
   CENTRAL_GOOGLE_PLAY_SERVICE_ACCOUNT=<base64-encoded-json>
   CENTRAL_GOOGLE_PLAY_PRODUCTS='{"com.eteczka.standard.monthly":"standard"...}'
   ```
3. Restart backend service:
   ```bash
   systemctl restart billing-service
   # or
   docker-compose restart backend
   ```
4. Test endpoint:
   ```bash
   curl -X POST https://backend.example.com/api/central-account/google-play/verify \
     -H "Authorization: Bearer TEST" \
     -H "Content-Type: application/json" \
     -d '{"packageName":"com.eteczka.app","subscriptionId":"invalid","purchaseToken":"test"}'
   ```

---

### Issue: "PURCHASE_NOT_VERIFIED" for Valid Token

**Symptoms:**
- Purchase completed on device
- Verification returns "PURCHASE_NOT_VERIFIED"
- Error occurs for all users

**Root Cause:**
- Service account doesn't have permissions
- Token is invalid/malformed
- Google API rate limiting

**Diagnosis:**
```bash
# Check service account permissions in Google Cloud Console
# Go to: IAM & Admin → Service Accounts
# Should have "Editor" or "Android Publisher" role

# Check if Google API is enabled
# Go to: APIs & Services → Library
# Search "Android Publisher API"
# Should show "API enabled"

# Check service account JSON format
# Should have: "type": "service_account", "auth_uri", "token_uri"

# Test API access directly
curl -X GET \
  -H "Authorization: Bearer $(gcloud auth application-default print-access-token)" \
  https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.eteczka.app/purchases/subscriptionsv2/tokens/SAMPLE_TOKEN
```

**Resolution:**
1. **Verify Service Account**
   - Go to Google Cloud Console → IAM & Admin
   - Find service account email
   - Check it has "Editor" role
   - If not: grant role and wait 5 minutes

2. **Verify API Enabled**
   - Go to APIs & Services → Library
   - Search "Android Publisher API"
   - Click "Enable" if not already enabled
   - Wait 2-3 minutes for activation

3. **Re-generate Service Account Key**
   - In Google Cloud Console, find service account
   - Delete old keys
   - Create new JSON key
   - Base64 encode and update `.env`

4. **Test Again**
   - Restart backend
   - Try purchase flow again
   - Should now work

---

### Issue: "PURCHASE_ACCOUNT_MISMATCH"

**Symptoms:**
- Purchase works for one user
- Another user trying to use same purchase token gets error
- Or: User switches Gmail account and billing breaks

**Root Cause:**
- Purchase associated with different Google account
- User logged into app with one account, purchased with another

**Diagnosis:**
```bash
# In database
SELECT account_id, public_id FROM accounts WHERE id = YOUR_ACCOUNT_ID;

# Get purchase token from logs
grep "purchaseToken" /var/log/billing.log | head -1

# Verify account match
# The error message proves account IDs don't match
```

**Resolution:**

1. **For Single User:**
   - Have user log out and clear app data
   - Log back in with the Gmail account that made the purchase
   - Verify purchase again

2. **For Multiple Users:**
   - Check if users are accidentally sharing accounts
   - Recommend each user use unique Gmail account
   - Each purchase is locked to the Google account that made it

3. **If User Switched Accounts:**
   - Explain that purchases are tied to Gmail account
   - Offer to override plan in admin console:
     ```bash
     curl -X POST -H "Authorization: Bearer ADMIN_TOKEN" \
       -H "Content-Type: application/json" \
       -d '{"accountId":123,"plan":"premium"}' \
       https://backend.example.com/admin/billing/plan-override
     ```

---

### Issue: Subscription Shows as "Free" After Purchase

**Symptoms:**
- User completes purchase successfully
- App shows "Purchase successful"
- But plan still shows as "Free"
- In database: active=1, valid_until is in future

**Root Cause:**
- Backend failed to update `account_plans` table
- Admin plan override is preventing update
- Race condition in transaction

**Diagnosis:**
```sql
-- Check purchase was stored
SELECT * FROM account_purchases
WHERE account_id = YOUR_ACCOUNT_ID
ORDER BY checked_at DESC
LIMIT 1;

-- Check if admin plan is blocking it
SELECT * FROM account_plans
WHERE account_id = YOUR_ACCOUNT_ID;

-- Should have: source='google_play', not 'admin'
```

**Resolution:**

1. **If Admin Plan Override Exists:**
   - Admin plan has higher priority
   - To use Google Play subscription instead:
     ```bash
     curl -X POST -H "Authorization: Bearer ADMIN_TOKEN" \
       -H "Content-Type: application/json" \
       -d '{"accountId":123,"plan":"free"}' \
       https://backend.example.com/admin/billing/plan-override
     ```
   - Then system will switch to Google Play plan

2. **If Race Condition:**
   - Manually trigger refresh:
     ```bash
     # In database
     UPDATE account_purchases SET checked_at=0
     WHERE account_id = YOUR_ACCOUNT_ID;
     ```
   - Restart backend to trigger refresh
   - Wait 15-20 seconds for refresh to complete

3. **If Transaction Failed:**
   - Check database logs for errors
   - Verify foreign keys exist
   - Re-run verification for the purchase:
     ```bash
     curl -X POST https://backend.example.com/api/central-account/google-play/verify \
       -H "Authorization: Bearer USER_TOKEN" \
       -H "Content-Type: application/json" \
       -d '{"packageName":"com.eteczka.app","subscriptionId":"...","purchaseToken":"..."}'
     ```

---

### Issue: Renewal Not Happening

**Symptoms:**
- Subscription is active
- Expiry date is in past
- Plan still shows as active
- Subscription should auto-renew

**Root Cause:**
- Renewal hasn't run yet (runs every 15-20 minutes)
- Google API returned expired subscription
- Renewal process failed silently

**Diagnosis:**
```sql
-- Check subscription status
SELECT plan, active, valid_until, checked_at
FROM account_purchases
WHERE account_id = YOUR_ACCOUNT_ID;

-- valid_until should be in future
-- If in past and active=1, renewal hasn't run

-- Check events
SELECT status, occurred_at FROM account_billing_events
WHERE account_id = YOUR_ACCOUNT_ID
ORDER BY occurred_at DESC
LIMIT 10;

-- Should see SUBSCRIPTION_RENEWED events
```

**Resolution:**

1. **Wait for Renewal Cycle**
   - Renewal runs every 15-20 minutes
   - If expired < 20 min ago, wait and check again
   - Expected: `active` stays 1, `valid_until` moves forward

2. **Trigger Manual Refresh**
   ```bash
   # In backend code, call:
   billingService.refreshDue();
   
   # Or via database:
   UPDATE account_purchases SET checked_at=0
   WHERE account_id = YOUR_ACCOUNT_ID;
   ```

3. **If Renewal Fails**
   - Check logs for "PURCHASE_NOT_VERIFIED" errors
   - May indicate Google API permission issue (see that troubleshooting section)
   - Check subscription status in Google Play Console:
     - Open: https://play.google.com/console
     - Monetize → Subscriptions → View billing cycles
     - Confirm subscription hasn't been canceled by user

4. **If Canceled by User**
   - In Google Play Console, check subscription status
   - If status is "Canceled", user manually canceled
   - Downgrade plan to free in system:
     ```bash
     curl -X POST -H "Authorization: Bearer ADMIN_TOKEN" \
       -H "Content-Type: application/json" \
       -d '{"accountId":123,"plan":"free"}' \
       https://backend.example.com/admin/billing/plan-override
     ```

---

### Issue: High Latency on Purchase Verification

**Symptoms:**
- Purchase verification takes > 5 seconds
- Users complain about slow purchase flow
- API response times increasing over time

**Root Cause:**
- Google API rate limiting
- Database query slow (missing index)
- Network latency to Google

**Diagnosis:**
```bash
# Check API latency
curl -w "@curl-format.txt" -X POST \
  https://backend.example.com/api/central-account/google-play/verify \
  ... (see format in logs)

# Check database indices
# In database:
SHOW INDEXES FROM account_purchases;
SHOW INDEXES FROM account_billing_events;

# Should have index on (account_id, active, checked_at)

# Check error rate
grep "PURCHASE" app.log | tail -100 | grep -c "ERROR"
```

**Resolution:**

1. **Add Database Indices** (if missing):
   ```sql
   CREATE INDEX idx_account_purchases_active 
   ON account_purchases(active, checked_at);
   
   CREATE INDEX idx_account_purchases_account
   ON account_purchases(account_id);
   ```

2. **Check Google API Quota**
   - Go to Google Cloud Console → APIs & Services → Android Publisher API
   - Check quota usage
   - If near limit, file quota increase request

3. **Implement Caching**
   - Cache verification results for 60-120 seconds
   - Reduces API calls
   - Only verify if cache expired

4. **Optimize Network**
   - Ensure backend can reach Google API (no firewall blocks)
   - Use connection pooling
   - Set appropriate timeouts (10 seconds is default)

---

### Issue: Database Disk Space Growing Rapidly

**Symptoms:**
- Database disk usage increasing rapidly
- After 1 week: 10+ GB used
- Queries slow down

**Root Cause:**
- Too many billing events being recorded
- Duplicate events (not deduped correctly)
- Old data not being archived

**Diagnosis:**
```sql
-- Check table sizes
SELECT 
  TABLE_NAME, 
  ROUND(((data_length + index_length) / 1024 / 1024), 2) AS size_mb
FROM information_schema.TABLES 
WHERE TABLE_SCHEMA = 'your_database'
ORDER BY size_mb DESC;

-- Count events
SELECT COUNT(*) FROM account_billing_events;

-- Check growth rate
SELECT DATE(occurred_at) AS date, COUNT(*) AS events_per_day
FROM account_billing_events
GROUP BY DATE(occurred_at)
ORDER BY date DESC
LIMIT 7;
```

**Resolution:**

1. **Archive Old Events** (older than 90 days):
   ```sql
   -- Backup first!
   BACKUP DATABASE billing TO ...
   
   -- Archive
   INSERT INTO account_billing_events_archive
   SELECT * FROM account_billing_events
   WHERE occurred_at < DATE_SUB(NOW(), INTERVAL 90 DAY);
   
   DELETE FROM account_billing_events
   WHERE occurred_at < DATE_SUB(NOW(), INTERVAL 90 DAY);
   ```

2. **Optimize Storage**:
   ```sql
   -- Analyze tables
   ANALYZE TABLE account_purchases;
   ANALYZE TABLE account_billing_events;
   
   -- Optimize storage
   OPTIMIZE TABLE account_purchases;
   OPTIMIZE TABLE account_billing_events;
   ```

3. **Enable Automatic Cleanup**:
   ```bash
   # Add to cron (runs daily)
   0 2 * * * DELETE FROM account_billing_events 
            WHERE occurred_at < DATE_SUB(NOW(), INTERVAL 90 DAY);
   ```

---

### Issue: "Service Account Not Found" in Google Cloud

**Symptoms:**
- Getting 404 errors from Google API
- Service account JSON looks valid
- Same app was working yesterday

**Root Cause:**
- Service account was deleted
- Service account key was revoked
- Cloud project changed

**Diagnosis:**
```bash
# Check if service account exists
gcloud iam service-accounts list

# Check if key is valid
# Service account key expires after 1 year (or manual revocation)

# Extract key ID from JSON
grep "private_key_id" service-account.json
```

**Resolution:**

1. **Verify Service Account Still Exists**
   - Go to Google Cloud Console → IAM & Admin → Service Accounts
   - Find: `google-play-billing-service@...`
   - If missing: recreate (see deployment guide)

2. **Check Key Expiration**
   - In Google Cloud Console, click service account
   - Keys tab
   - Check "Expiration date"
   - If expired: delete and create new key

3. **Re-create Service Account**:
   ```bash
   gcloud iam service-accounts create google-play-billing-service \
     --display-name="Google Play Billing Service"
   
   gcloud projects add-iam-policy-binding PROJECT_ID \
     --member=serviceAccount:google-play-billing-service@PROJECT_ID.iam.gserviceaccount.com \
     --role=roles/editor
   
   gcloud iam service-accounts keys create service-account-key.json \
     --iam-account=google-play-billing-service@PROJECT_ID.iam.gserviceaccount.com
   
   base64 service-account-key.json > service-account-key.b64
   cat service-account-key.b64  # Copy and paste into .env
   ```

---

## Monitoring & Alerting Setup

### Key Metrics to Watch

1. **Verification Success Rate**
   ```
   Alert if: 95% success rate < 95% (meaning > 5% errors)
   ```

2. **Purchase Verification P95 Latency**
   ```
   Alert if: > 3000ms
   ```

3. **Active Subscriptions Trend**
   ```
   Alert if: Drops > 10% from baseline in 1 hour
   ```

4. **Database Disk Usage**
   ```
   Alert if: > 80% capacity
   ```

### Log Patterns to Monitor

```
# Critical errors
"PURCHASE_NOT_VERIFIED"
"PURCHASE_ACCOUNT_MISMATCH"
"Database connection failed"
"Service account not found"
"Google API rate limit exceeded"

# Warnings
"checked_at > 20 minutes"
"renewal refresh delayed"
"SUBSCRIPTION_IN_GRACE_PERIOD"
```

---

## Escalation Path

**Tier 1 (Support Team):**
- Help user identify account/payment issues
- Verify correct Gmail account is logged in
- Offer plan override for special cases

**Tier 2 (Billing Engineer):**
- Investigate database issues
- Configure service account permissions
- Handle API quota increases

**Tier 3 (DevOps/SRE):**
- Database tuning and backups
- Backend deployment and rollback
- Google Cloud infrastructure changes

**Google Support:**
- Contact via Google Play Console → Help
- For API quota increases
- For service account issues

---

## Quick Checklist for Common Fixes

- [ ] Restart backend service
- [ ] Check `.env` file for all required variables
- [ ] Verify database tables exist and indices created
- [ ] Check Google Play Console for active subscriptions
- [ ] Verify service account has permissions
- [ ] Check application logs for errors
- [ ] Manually trigger renewal with `UPDATE checked_at=0`
- [ ] Verify network connectivity to Google API
- [ ] Check database disk space
- [ ] Review recent deployments for changes

---

## Getting Help

**Internal Issues:**
- Slack: #billing-issues
- Runbook: /docs/billing-runbook.md
- On-call: See rotation

**Google Support:**
- https://play.google.com/console
- Help → Contact Support

**Documentation:**
- Main guide: GOOGLE-PLAY-BILLING.md
- Deployment: GOOGLE-PLAY-BILLING-DEPLOYMENT.md
- API Reference: https://developers.google.com/android-publisher/api-ref
