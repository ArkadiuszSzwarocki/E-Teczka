# Cloudflare Turnstile Configuration - Central Accounts Service

## Overview

Cloudflare Turnstile is a bot-detection service that protects authentication endpoints from abuse. The Central Accounts Service integrates Turnstile to prevent:
- Brute force login attempts
- Credential stuffing attacks
- Account enumeration attacks
- Automated registration abuse

## Setup Instructions

### Step 1: Create Turnstile Site in Cloudflare Dashboard

1. Log in to [Cloudflare Dashboard](https://dash.cloudflare.com)
2. Navigate to **Account Home** → **Turnstile**
3. Click **Create Site**
4. Enter configuration:
   - **Site name**: `MojaTeczka Central Accounts`
   - **Domains**: `accounts.example.com` (production), `localhost:3001` (development)
   - **Mode**: "Managed" (Cloudflare decides challenge type)
   - **Bot Fight Mode**: Enable for stricter bot detection

### Step 2: Obtain Site and Secret Keys

After site creation, you'll receive:
- **Site Key**: Public, included in HTML/JS
- **Secret Key**: Private, used for server-side verification

**Store securely**:
```env
# central-accounts/.env
CENTRAL_TURNSTILE_SITE_KEY=1x00000000000000000000AA
CENTRAL_TURNSTILE_SECRET_KEY=2x0000000000000000000000000000000000000
```

### Step 3: Configure Protected Endpoints

The following endpoints are protected by Turnstile:
- `POST /register` - Account registration
- `POST /login` - Account login
- `POST /resend-verification` - Resend verification email
- `POST /request-password-reset` - Password reset request

**Flow**:
```
Client
  ↓ [GET /public-config]
  ← [site key, etc.]
  ↓ [GET Turnstile script]
  ← [https://challenges.cloudflare.com/turnstile/v0/api.js]
  ↓ [render Turnstile widget]
  ← [user solves challenge or passes check]
  ↓ [POST /login with token]
  ↓ [Server verifies token with Cloudflare]
  ← [success or 400/403]
```

### Step 4: Verify Configuration in Service

```bash
cd central-accounts

# Check .env has both keys
grep CENTRAL_TURNSTILE ./env

# Test with npm
npm test -- httpApp.test.js  # Should include Turnstile tests

# Start service
npm start
# Output should include: "Turnstile configured for /register, /login, etc."
```

## Implementation Details

### Request Flow

1. **Client requests public config**:
   ```javascript
   GET /public-config
   
   Response:
   {
     "turnstileSiteKey": "1x00000000000000000000AA",
     "googleWebClientId": "...",
     "appUrl": "https://app.example.com"
   }
   ```

2. **Client renders Turnstile widget**:
   ```html
   <div class="cf-turnstile" 
     data-sitekey="1x00000000000000000000AA"
     data-theme="light"
   ></div>
   ```

3. **User solves challenge** (automated check or interactive challenge)

4. **Client receives token and submits**:
   ```javascript
   POST /login
   {
     "email": "user@example.com",
     "password": "password",
     "cf_turnstile_response": "0.AXe92...=="  // Turnstile token
   }
   ```

5. **Server verifies token**:
   ```javascript
   // In turnstileGate.js
   const response = await fetch('https://challenges.cloudflare.com/turnstile/site/verify', {
     method: 'POST',
     body: JSON.stringify({
       secret: CENTRAL_TURNSTILE_SECRET_KEY,
       response: req.body.cf_turnstile_response
     })
   });
   
   if (!response.success) return res.status(400).json({ error: 'Bot verification failed' });
   ```

6. **Request proceeds** if verification successful

### Environment-Specific Configuration

**Development** (localhost, testing):
```env
CENTRAL_TURNSTILE_SITE_KEY=1x3764287f000000000000AA  # Test key
CENTRAL_TURNSTILE_SECRET_KEY=2x0000000000000000000...  # Test secret
```

**Staging**:
```env
CENTRAL_TURNSTILE_SITE_KEY=1x1234567890abcdef000AA
CENTRAL_TURNSTILE_SECRET_KEY=2x1234567890abcdef...
# Mode: "Managed" (allow automated checks)
```

**Production**:
```env
CENTRAL_TURNSTILE_SITE_KEY=1x1234567890abcdef000AA
CENTRAL_TURNSTILE_SECRET_KEY=2x1234567890abcdef...
# Mode: "Strict" or "Managed" (depending on attack patterns)
```

## Testing

### Local Testing (Without Real Turnstile)

Use test keys from Cloudflare (always pass):

| Test Token | Behavior |
|------------|----------|
| `XXXXXXX_test_token_XXXXXXX` | Always passes |
| `XXXXXXX_test_sitekey_XXXXXXX` | Always passes (use as site key in dev) |

**Local test flow**:
```env
# .env
CENTRAL_TURNSTILE_SITE_KEY=1x00000000000000000000AA
CENTRAL_TURNSTILE_SECRET_KEY=2x0000000000000000000...

# Or use test mode (if implemented):
CENTRAL_TURNSTILE_MODE=test  # Accepts any token
```

### Unit Tests

```bash
npm test -- turnstileGate.test.js

# Expected tests:
# ✓ accepts valid Turnstile tokens
# ✓ rejects invalid tokens
# ✓ rejects when Turnstile API is down (graceful degradation)
# ✓ enforces rate limits on failed verifications
```

### Integration Tests

```bash
npm test -- integrationTests.test.js

# Expected flow:
# 1. POST /register with valid Turnstile token → 202
# 2. POST /register without token → 400
# 3. POST /register with invalid token → 403
# 4. POST /login after multiple failures → rate limited
```

### Manual Testing in Browser

1. Navigate to `https://accounts.example.com/account`
2. Click "Create Account" or "Login"
3. Turnstile widget should appear
4. Complete the challenge (or auto-pass if human-like behavior detected)
5. Submit form
6. Should succeed without bot detection errors

## Troubleshooting

### "Turnstile widget not loading"

```javascript
// Issue: Script fails to load
// Solution 1: Check CSP headers allow Turnstile
// httpApp.js line ~40
'script-src': '... https://challenges.cloudflare.com/turnstile/v0/api.js'
'frame-src': '... https://challenges.cloudflare.com'

// Solution 2: Verify site key is correct
grep CENTRAL_TURNSTILE_SITE_KEY .env

// Solution 3: Check domain whitelist in Cloudflare dashboard
// Ensure accounts.example.com is whitelisted
```

### "Verification failed" (server-side error)

```bash
# 1. Verify secret key is correct
grep CENTRAL_TURNSTILE_SECRET_KEY .env

# 2. Test Cloudflare API connectivity
curl -X POST https://challenges.cloudflare.com/turnstile/site/verify \
  -d "secret=YOUR_SECRET_KEY&response=test_response"

# 3. Check server logs for detailed error
npm start
# Look for: "[Turnstile] Verification failed: ..."

# 4. Verify token is being sent
# Browser DevTools → Network tab → POST /login
# Check request body has cf_turnstile_response field
```

### "Site not configured" error

```bash
# Issue: Keys missing or empty
# Solution: Ensure .env file exists and has both keys
test -f .env && grep -E "CENTRAL_TURNSTILE_(SITE|SECRET)_KEY=" .env

# If missing:
cp .env.example .env
# Edit .env and add keys from Cloudflare dashboard
```

### Too many false positives (legitimate users blocked)

**Mode adjustment** (in Cloudflare dashboard):
- If in "Strict" mode: Switch to "Managed" mode (more lenient)
- If in "Managed" mode: Check "Bot Fight Mode" toggle
- Whitelist known IPs (office, CI/CD, monitoring systems)

**Rate limit adjustment** (in `httpApp.js`):
```javascript
// If Turnstile failures are affecting legitimate users:
// Increase rate limit threshold before rejecting
const rateLimit = createMariaRateLimiter({
  limit: 20,  // Increased from 10
  windowMs: 15 * 60 * 1000  // 15 minutes
});
```

### "Secret key expired" error

```bash
# Turnstile keys don't expire, but Cloudflare may revoke them
# Solution: Regenerate keys in dashboard
# 1. Cloudflare Dashboard → Turnstile → Site
# 2. Click "Regenerate" on Secret Key
# 3. Update .env
# 4. Restart service:
npm start
```

## Monitoring

### Metrics to Track

```javascript
// Log successful verifications
console.log(`[Turnstile] Verified: ${email} from ${ip}`);

// Log failed verifications
console.warn(`[Turnstile] Failed: ${email} - ${reason}`);
```

### Alerts

| Alert | Threshold | Action |
|-------|-----------|--------|
| Turnstile failures spike | >100/hour | Review attack logs, enable stricter mode |
| Verification timeout | >50ms p99 | Check Cloudflare API status |
| Legitimate user complaints | >10/day | Adjust mode to "Managed" |

### Cloudflare Analytics

Monitor bot detection effectiveness:
1. Cloudflare Dashboard → Turnstile → Site
2. View bot detection rate and challenge completion rate
3. Adjust mode if too many legitimate users are blocked

## Compliance

| Standard | Requirement | Status |
|----------|-------------|--------|
| OWASP | Brute force protection | ✓ |
| PCI-DSS | Account takeover prevention | ✓ |

## References

- Cloudflare Turnstile Docs: https://developers.cloudflare.com/turnstile/
- Implementation: `index.js` (line 48), `httpApp.js` (line 8), `turnstileGate.js`
- Test keys: https://developers.cloudflare.com/turnstile/troubleshooting/
