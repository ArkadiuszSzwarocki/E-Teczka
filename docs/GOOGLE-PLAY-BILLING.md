# Google Play Billing Integration - Implementation Status

## Overview

The E-Teczka project implements Google Play in-app subscription billing through a central account server. Subscriptions are managed server-side with periodic validation and synchronization with Google Play API v3.

## Architecture

### System Components

```
Mobile App (MojaTeczkaMobile)
    ↓
  BillingClient (Google Play)
    ↓
Backend (Local Session)
    ↓
Central Account Server
    ↓
Google Android Publisher API v3
    ↓
Database (account_purchases, account_billing_events)
```

### Data Flow

1. **Initial Purchase Flow:**
   - Mobile app: User purchases subscription through Google Play BillingClient
   - Mobile app: Sends purchaseToken to backend via `/api/central-account/google-play/verify`
   - Backend: Forwards verification to central account server
   - Central server: Verifies token with Google API v3
   - Central server: Checks account match via obfuscatedExternalAccountId (SHA-256 hash)
   - Central server: Acknowledges purchase if pending
   - Central server: Updates account_plans table with active subscription
   - Response: Returns {active, plan, expiryTimeMillis, orderId}

2. **Renewal Flow (Server-Side):**
   - Central server runs periodic check every 15-20 minutes
   - Checks all active purchases with checked_at < 15 minutes ago
   - Verifies each with Google API v3
   - Updates account_plans if renewal detected
   - Records events in account_billing_events

3. **Plan Hierarchy:**
   - Business (rank 4) > Family (rank 3) > Premium (rank 2) > Standard (rank 1)
   - Admin-granted plans kept if higher rank or same rank with longer validity
   - Otherwise replaced by highest active Google Play purchase

## Current Implementation Status

### ✅ Implemented Features

#### Central Account Server (`central-accounts/mariadb/playBilling.js`)
- Full Google Play API v3 integration using google-auth-library
- Purchase verification with externalAccountId matching
- Automatic purchase acknowledgment for pending subscriptions
- Server-side token refresh mechanism (15-20 min polling)
- Purchase token encryption using AES-256-GCM
- Linked token tracking (handle token replacements)
- Plan ranking and admin override logic
- Complete audit trail in account_billing_events

#### Database Schema
- `account_purchases` table:
  - token_hash (SHA-256, primary key)
  - account_id, token_encrypted, product_id, package_name
  - plan, active, valid_until, order_id, checked_at

- `account_billing_events` table:
  - id (SHA-256 hash of purchase event)
  - account_id, plan, status, order_id, valid_until, occurred_at
  - Immutable history records

#### Backend Integration (`backend/routes/centralAccount.ts`)
- POST `/google-play/verify` endpoint
- Bearer token authentication
- Requires central account link
- Error handling with meaningful messages

#### Verification Service (`backend/services/googlePlayBilling.ts`)
- Standalone verification utility
- Verifies subscription state via Android Publisher API v3
- Returns active status and expiry time
- Handles grace period and canceled states

#### Testing
- Comprehensive integration test (`central-accounts/mariadb/play-billing.integration.test.js`)
- Tests:
  - Purchase verification and account mismatch detection
  - Automatic acknowledgment
  - Server-side renewal
  - Linked token handling
  - Offline resilience
  - Purchase history queries

### ❌ Not Yet Implemented

#### RTDN (Real-Time Developer Notifications)
- Real-time webhook notifications from Google Play
- Status: Documented as "not required by polling mechanism, not connected"
- Impact: Relies on 15-20 minute polling instead of immediate updates
- Note: Polling mechanism handles most cases, webhooks would improve latency

#### Mobile Client Implementation Details
- No BillingClient code found in search
- Assumed to be in MojaTeczkaMobile/android/ but not committed
- Needs: Purchase flow, token transmission, error handling UI

#### Plan History and Invoice Records
- Purchase history shows no amount/currency data
- Schema supports (amount, currency NULL)
- UI shows "brak kwoty" (no amount) instead of hiding
- No invoice generation implemented

#### Webhook Error Handling
- 503 error when billing not configured
- No retry mechanism for transient failures
- No circuit breaker pattern
- No exponential backoff

#### Production Deployment Guidance
- No deployment checklist
- No configuration migration guide
- No rollback procedures

## Configuration Requirements

### Environment Variables (Backend)

#### For Central Account Server
```
CENTRAL_GOOGLE_PLAY_PACKAGE=com.yourcompany.app
CENTRAL_GOOGLE_PLAY_PRODUCTS={"product_id":"plan_name"}
CENTRAL_GOOGLE_PLAY_SERVICE_ACCOUNT=<base64-encoded-json>
CENTRAL_BILLING_ENCRYPTION_KEY=<32-byte-hex-string>
```

#### For Local Backend Bridge
```
MOJATECZKA_CENTRAL_ACCOUNT_URL=https://central-accounts.example.com
```

### Google Play Configuration

1. **Service Account Setup:**
   - Create service account in Google Cloud Console
   - Grant "Android Publisher" role
   - Download JSON key
   - Encode as Base64: `base64 -w0 key.json`

2. **Product Mapping:**
   - Map Google Play subscription product IDs to plan names
   - Example: `{"com.app.standard":"standard","com.app.premium":"premium"}`
   - Plans supported: "standard", "premium", "family", "business"

3. **External Account Identifier:**
   - Computed server-side as SHA-256(user.public_id)
   - Must match obfuscatedExternalAccountId from Google Play API
   - Prevents purchase spoofing

## Verification Flow (Detailed)

### Input Validation
- packageName must match CENTRAL_GOOGLE_PLAY_PACKAGE
- subscriptionId must be in product mapping and valid plan
- purchaseToken: 1-4000 characters

### Google API Call
```
GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{package}/purchases/subscriptionsv2/tokens/{token}
Authorization: Bearer {access_token}
```

### Response Validation
1. Check externalAccountIdentifiers.obfuscatedExternalAccountId == SHA-256(user.id)
2. Find matching product in lineItems
3. Parse expiryTime from ISO 8601 string
4. Check subscription state against active states
5. If pending acknowledgment, acknowledge immediately

### Active States
- SUBSCRIPTION_STATE_ACTIVE - Normal active subscription
- SUBSCRIPTION_STATE_IN_GRACE_PERIOD - Billing issue, still active
- SUBSCRIPTION_STATE_CANCELED - User canceled, still active until expiry

### Database Transaction
1. Lock account row (FOR UPDATE)
2. Check if token already claimed by another account
3. Insert/update account_purchases
4. Handle linked token if present (mark previous as inactive)
5. Find highest active purchase by plan rank
6. Check if admin plan should be kept
7. Update account_plans
8. Record event in account_billing_events

## Renewal Process

### Trigger
- Runs approximately every 15-20 minutes (server dependent)
- Triggered by `verify.refreshDue()` call

### Selection Criteria
- active = 1 (subscription still active)
- checked_at < now() - 15 minutes (not checked recently)
- valid_until > now() - 7 days (not about to expire)
- Limit 20 per refresh cycle

### Verification
- Decrypt stored purchase token
- Call Google API v3 again
- May get updated expiry, order_id, or renewal events
- Database transaction same as initial verify

### Offline Resilience
- If Google API unreachable, skips that purchase
- Updates checked_at so no retry spam
- Plan remains active until stored expiry

## Testing Guide

### Manual Testing

#### Prerequisites
- Central account server running
- Backend connected to central server
- Test Google Play account
- Test device or emulator with Google Play Services

#### Test Steps

1. **Setup Test Account**
   - Log in to MojaTeczka with test account
   - Verify linked to central account server
   - Verify account ID stored

2. **Purchase Test Subscription**
   - In MojaTeczkaMobile, attempt purchase
   - Use Google Play test subscription
   - Complete purchase flow
   - Note purchaseToken from logs

3. **Verify Purchase**
   - Call backend: POST /api/central-account/google-play/verify
   - Headers: Authorization: Bearer {credential}
   - Body: {packageName, subscriptionId, purchaseToken}
   - Expect: {active: true, plan: "standard", expiryTimeMillis, orderId}

4. **Check Database**
   - Query account_purchases: should have token_hash, encrypted token
   - Query account_plans: should show active Google Play plan
   - Query account_billing_events: should have SUBSCRIPTION_STATE_ACTIVE event

5. **Test Renewal**
   - Wait or advance server time
   - Trigger billing.refreshDue()
   - Verify checked_at updated
   - Subscription remains active

6. **Test Error Cases**
   - Invalid token → PURCHASE_NOT_VERIFIED
   - Wrong account → PURCHASE_ACCOUNT_MISMATCH
   - Invalid product ID → INVALID_PURCHASE
   - Not configured → BILLING_NOT_CONFIGURED

### Automated Tests

Located in: `central-accounts/mariadb/play-billing.integration.test.js`

Run with:
```bash
CENTRAL_MARIADB_INTEGRATION=1 npm test -- play-billing.integration.test.js
```

Requires:
- MariaDB running
- Database connectivity

Tests coverage:
- Account ownership verification
- Plan ranking logic
- Server-side renewal
- Linked token handling
- Offline scenario resilience
- Purchase history

## Known Limitations

1. **RTDN Not Connected**
   - Relies on polling (15-20 min latency)
   - Real-time notifications not implemented
   - Acceptable for most use cases

2. **No Mobile Implementation Details**
   - BillingClient integration not in repo (possibly in private/native code)
   - Assumption: Handled separately in MojaTeczkaMobile

3. **No Invoice System**
   - Purchases don't store actual amounts/currencies
   - History shows "brak kwoty" (no amount)
   - Would require additional invoice tracking

4. **Limited Error Handling**
   - No retry mechanism for transient failures
   - No circuit breaker
   - No exponential backoff
   - 503 error immediately if not configured

5. **No Admin Console Integration**
   - Admin plan override works
   - But no UI to manage Google Play billing
   - No subscription override UI

6. **Security Considerations**
   - Encryption key shared with entitlements (can override)
   - No rate limiting on verify endpoint
   - Token validation only via Google (no local caching)

## Pre-Deployment Checklist

Before deploying Google Play Billing to production:

### Configuration
- [ ] Service account JSON generated and Base64 encoded
- [ ] Product IDs mapped to plan names (standard/premium/family/business)
- [ ] CENTRAL_GOOGLE_PLAY_PACKAGE set to production app package
- [ ] CENTRAL_BILLING_ENCRYPTION_KEY generated (32+ bytes)
- [ ] Encryption key backed up securely
- [ ] Service account email whitelisted in Google Play Console

### Database
- [ ] account_purchases table created and indexed
- [ ] account_billing_events table created
- [ ] Foreign key constraints verified
- [ ] Backup strategy in place
- [ ] Migration script tested

### Application
- [ ] Backend environment variables set
- [ ] Central account server environment variables set
- [ ] SSL/TLS certificates valid
- [ ] API endpoints accessible (check CORS)
- [ ] Error logging configured

### Testing
- [ ] Integration tests pass with real API access
- [ ] Manual purchase flow tested end-to-end
- [ ] Error scenarios tested (network failures, invalid data)
- [ ] Renewal refresh tested (can wait 20 min or mock time)
- [ ] Admin plan override tested

### Monitoring
- [ ] Error rate monitoring configured
- [ ] Verification latency monitoring
- [ ] Database query performance monitored
- [ ] Google API rate limit tracking
- [ ] Alert thresholds set

### Mobile
- [ ] BillingClient initialization verified
- [ ] Purchase token handling tested
- [ ] Error UI messages translated
- [ ] Network timeout handling tested
- [ ] Offline fallback behavior verified

### Documentation
- [ ] Support team trained on billing flow
- [ ] Troubleshooting guide prepared
- [ ] Refund process documented
- [ ] Subscription cancellation flow documented
- [ ] Escalation procedures defined

### Rollback
- [ ] Database backup before migration
- [ ] Rollback procedure documented
- [ ] All-free fallback plan configured
- [ ] Support contact info distributed

## Troubleshooting

### "BILLING_NOT_CONFIGURED"
**Cause:** Missing environment variables
**Fix:** Ensure CENTRAL_GOOGLE_PLAY_PACKAGE, CENTRAL_GOOGLE_PLAY_PRODUCTS, and CENTRAL_GOOGLE_PLAY_SERVICE_ACCOUNT are set

### "PURCHASE_ACCOUNT_MISMATCH"
**Cause:** Purchase associated with different account
**Fix:** Verify user is logged into correct central account

### "PURCHASE_NOT_VERIFIED"
**Cause:** Google API returned error
**Fix:** Check service account permissions, verify token format, check package name

### "INVALID_PURCHASE"
**Cause:** Invalid input data
**Fix:** Verify packageName matches config, subscriptionId in product mapping, purchaseToken valid

### Purchase showing as inactive immediately
**Cause:** Subscription expired or in wrong state
**Fix:** Check subscription expiration in Google Play Console, verify state

### Plan not updating after purchase
**Cause:** Transaction deadlock or admin plan override
**Fix:** Check account_purchases was inserted, verify admin plan rank, check logs for errors

## Related Files

- Core Implementation: `central-accounts/mariadb/playBilling.js`
- Tests: `central-accounts/mariadb/play-billing.integration.test.js`
- Backend Route: `backend/routes/centralAccount.ts`
- Backend Service: `backend/services/googlePlayBilling.ts`
- Entitlements: `backend/services/centralEntitlements.ts`
- Configuration Notes: `central-accounts/PLANY-QNAP.md`
- Database Schema: `central-accounts/mariadb/database.ts`

## Contacts and References

- Google Android Publisher API v3: https://developers.google.com/android-publisher
- Play Billing Library: https://developer.android.com/google/play/billing
- Real-Time Developer Notifications: https://developer.android.com/google/play/billing/getting-started#verify-purchases-in-real-time
