# Rate Limiting Configuration - Central Accounts Service

## Overview

Rate limiting protects the Central Accounts Service from abuse by restricting the number of requests from each client. The service implements two layers of rate limiting:
1. **Email-based rate limit** (accounting operations)
2. **Handoff/authenticated rate limit** (after successful auth)

## Rate Limit Architecture

### Layer 1: Account Operations (Email-Based)

Protects authentication endpoints by rate limiting per email address:

**Protected endpoints**:
- `POST /register` - 10 requests per 15 minutes per email
- `POST /login` - 10 requests per 15 minutes per email
- `POST /resend-verification` - 10 requests per 15 minutes per email
- `POST /request-password-reset` - 10 requests per 15 minutes per email

**Implementation**:
```javascript
// httpApp.js
const accountRateLimit = createMariaRateLimiter({
  pool,
  namespace: 'account',
  limit: 10,
  secret: rateLimitSecret,
  identity: req => {
    // Extract email from request
    return typeof req.body?.email === 'string' 
      ? req.body.email.trim().toLowerCase() 
      : 'invalid';
  }
});

app.use(['/register', '/login', ...], accountRateLimit);
```

**Rate Limit Key** (persistent, used in production):
```env
CENTRAL_RATE_LIMIT_KEY=a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6a7b8c9d0e1f2g3h4i5j6k7l8m9n0
# Must be 64 hex characters (32 bytes)
# If not set, service generates random key (rate limits lost on restart)
```

### Layer 2: Handoff/Authenticated Requests

Protects authenticated endpoints after successful login/auth:

**Protected endpoints**:
- `GET /entitlements` - 100 requests per hour per authenticated user
- `GET /devices` - 100 requests per hour per authenticated user
- `POST /devices` - 10 requests per hour per authenticated user
- `POST /ledger/*` - Varies by operation (reserve: 100/min, settle: 10/min)
- `GET /admin/feedback` - 10 requests per hour per admin
- `PATCH /admin/feedback/:id` - 10 requests per hour per admin

**Implementation**:
```javascript
// mariadb/rateLimit.js
const handoffRateLimit = createMariaRateLimiter({
  pool,
  namespace: 'handoff',
  limit: 100,  // Per hour
  secret: rateLimitSecret,
  identity: req => {
    // Extract authenticated user token
    const token = req.get('authorization')?.replace(/^Bearer /, '');
    return token || 'anonymous';
  }
});

app.use('/entitlements', handoffRateLimit);
app.use('/devices', handoffRateLimit);
```

## Environment-Specific Configuration

### Development

```env
CENTRAL_LISTEN_HOST=127.0.0.1
# Rate limits relaxed for development
# (service may generate random keys on restart)
```

**Limits** (relaxed):
- Account operations: 100 requests per 15 minutes (testing accounts)
- Authenticated: 1000 requests per hour (load testing)

**Testing**:
```bash
# Rate limiting can be disabled in tests
npm test -- httpApp.test.js  # Tests bypass rate limits
```

### Staging

```env
CENTRAL_RATE_LIMIT_KEY=<persistent-key-from-infrastructure>
CENTRAL_LISTEN_HOST=0.0.0.0
CENTRAL_TRUSTED_CLOUDFLARED_IP=<staging-tunnel-ip>
```

**Limits**:
- Account operations: 50 requests per 15 minutes per email
- Authenticated: 200 requests per hour per user

**Monitoring**: Watch for attacks on staging before production deployment.

### Production

```env
CENTRAL_RATE_LIMIT_KEY=<persistent-key-from-vault>
CENTRAL_LISTEN_HOST=0.0.0.0
CENTRAL_TRUSTED_CLOUDFLARED_IP=<prod-tunnel-ip>
```

**Limits**:
- Account operations: 10 requests per 15 minutes per email
- Authenticated: 100 requests per hour per user
- Special operations:
  - Ledger reserve: 100 per minute per user
  - Ledger settle: 10 per minute per user

## Rate Limit Behavior

### How It Works

1. **Request arrives** with email or auth token
2. **Identity extracted** from email or bearer token
3. **Rate limit checked** using HMAC-based identity
4. **If under limit**: Request proceeds
5. **If over limit**: 
   - Response: `429 Too Many Requests`
   - Header: `Retry-After: 60` (seconds until reset)

### Response Format

```json
// When rate limited:
HTTP/1.1 429 Too Many Requests
Retry-After: 60
Content-Type: application/json

{
  "error": "Zbyt wiele żądań. Spróbuj ponownie za godzinę.",
  "retryAfter": 3600
}
```

### HMAC-Based Identity (Privacy-Preserving)

**Key design**: Rate limits don't store email addresses or user IDs.

```javascript
// Email is hashed using HMAC-SHA256
const identity = hmac(CENTRAL_RATE_LIMIT_KEY, 'user@example.com');
// Result: a7f3b2c1...  (hex string)

// Different emails produce different hashes (can't reverse)
// Same email always produces same hash (can be rate limited)
// Leaked hash doesn't reveal email
```

**Benefit**: Rate limit database doesn't contain personal data (GDPR compliance).

## Persistent Rate Limit Key

### Why Required in Production

**Without persistent key**:
- Service restart resets all rate limits
- Attackers can reset their quota by restarting service
- Vulnerable to DDoS attacks timed around deployments

**With persistent key**:
- Rate limits persist across restarts
- Attacker quotas are unaffected by deployments
- Safe for production

### Generating the Key

```bash
# Generate a secure 32-byte (64 hex char) key
openssl rand -hex 32
# Output: a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6a7b8c9d0e1f2g3h4i5j6k7l8m9n0
```

### Storing the Key

**Production deployment**:
1. Generate key in secure vault (HashiCorp Vault, AWS Secrets Manager)
2. Retrieve during service startup
3. Never log or expose the key
4. Rotate every 90 days (invalidates all rate limit history)

```env
# .env (from vault)
CENTRAL_RATE_LIMIT_KEY=<fetched-from-vault-at-startup>
```

**Rotation procedure**:
```bash
# 1. Generate new key
NEW_KEY=$(openssl rand -hex 32)

# 2. Update vault
vault kv put secret/central-accounts rate_limit_key=$NEW_KEY

# 3. Restart service (fetches new key)
systemctl restart central-accounts

# 4. Old rate limits are discarded (attackers reset)
#    But service availability is maintained
```

## Monitoring and Alerting

### Metrics to Track

```javascript
// Log rate limit events
console.log(`[RateLimit] Account: ${email} - attempt ${count}/${limit}`);
console.warn(`[RateLimit] Account: ${email} - LIMITED`);
```

### Alerts

| Alert | Threshold | Action |
|-------|-----------|--------|
| Email-based limit hit | >50 times/hour per email | Block email, investigate |
| Authenticated limit hit | >100 times/hour per user | Block user session, investigate |
| DDoS pattern detected | >1000 unique IPs hitting /login | Enable Cloudflare DDoS protection |

### Dashboard Queries

**Most rate-limited emails** (potential brute force):
```sql
SELECT email, COUNT(*) as attempts
FROM rate_limit_events
WHERE endpoint = '/login' AND is_limited = 1
GROUP BY email
ORDER BY attempts DESC
LIMIT 10;
```

**Rate limits by endpoint** (which endpoints are most stressed):
```sql
SELECT endpoint, COUNT(*) as attempts
FROM rate_limit_events
WHERE timestamp > NOW() - INTERVAL 1 HOUR
GROUP BY endpoint
ORDER BY attempts DESC;
```

## Advanced Configuration

### Customizing Rate Limits Per Endpoint

```javascript
// In httpApp.js
const registerLimit = createMariaRateLimiter({
  limit: 5,  // Stricter for registration
  namespace: 'register'
});

const loginLimit = createMariaRateLimiter({
  limit: 10,  // Standard for login
  namespace: 'login'
});

app.post('/register', registerLimit, ...);
app.post('/login', loginLimit, ...);
```

### Time-Based Backoff

```javascript
// Increase wait time after multiple failures
// (not currently implemented, future enhancement)
//
// After 1st failure: 1 second wait
// After 2nd failure: 2 second wait
// After 3rd failure: 5 second wait
// After 4th failure: 15 second wait (block)
```

### IP-Based Rate Limiting (Fallback)

If email/auth-based limiting is insufficient:

```env
CENTRAL_IP_RATE_LIMIT=100  # Requests per 15 min per IP
# Note: Requires trusting CF-Connecting-IP from Cloudflare Tunnel
```

## Troubleshooting

### "Too Many Requests" Error During Testing

```bash
# Rate limits are too strict
# Option 1: Clear rate limit history (dev only)
npm test -- --no-rate-limit

# Option 2: Use test accounts with different emails
# test1@example.com, test2@example.com, test3@example.com

# Option 3: Wait for window to reset (usually 15 minutes)
sleep 900
npm test
```

### Rate Limits Not Persisting Across Restarts

```bash
# Issue: CENTRAL_RATE_LIMIT_KEY not set
# Check:
grep CENTRAL_RATE_LIMIT_KEY .env
# If empty:
export CENTRAL_RATE_LIMIT_KEY=$(openssl rand -hex 32)
# Update .env and restart
npm start
```

### High False Positive Rate (Legitimate Users Blocked)

```bash
# 1. Check if rate limits are set too strictly
grep "limit:" index.js

# 2. Increase limits if needed
# Edit createMariaRateLimiter call:
// Before: limit: 10
// After: limit: 20

# 3. Monitor Cloudflare Turnstile metrics
# If Turnstile is blocking too many users, adjust mode
```

## Compliance

| Standard | Requirement | Status |
|----------|-------------|--------|
| PCI-DSS | Brute force protection | ✓ |
| OWASP | Automated attack prevention | ✓ |
| GDPR | Personal data minimization (hashed emails) | ✓ |

## References

- Implementation: `mariadb/rateLimit.js`, `httpApp.js` (line 12-15)
- Database schema: `mariadb/001_accounts.sql`
- Testing: `rateLimit.test.js`
