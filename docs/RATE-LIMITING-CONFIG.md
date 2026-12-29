# Rate Limiting & Abuse Prevention Configuration

## Overview

The Share Service implements a multi-layer rate limiting and abuse prevention system to protect against DoS attacks, quota abuse, and unfair resource usage.

## Architecture

### Three-Layer Protection

1. **Per-License Rate Limiting** — Requests per minute per owner
2. **Global IP-Based Rate Limiting** — Global requests per IP address
3. **Quota Enforcement** — Storage, file size, and share count limits

## Rate Limiting Configuration

### Environment Variables

```bash
# Per-license rate limiting
SHARE_RATE_LIMIT=100                  # Requests per window
SHARE_RATE_LIMIT_WINDOW=3600          # Window size in seconds (1 hour)

# Global IP-based rate limiting
SHARE_GLOBAL_RATE_LIMIT=1000          # Requests per window per IP
SHARE_GLOBAL_RATE_LIMIT_WINDOW=3600   # Window size in seconds

# Rate limit storage backend
SHARE_RATE_LIMIT_STORE=memory         # Options: memory, redis
SHARE_REDIS_URL=redis://localhost:6379
```

### Per-Plan Limits

Customize rate limits per license plan:

```json
{
  "plans": {
    "free": {
      "maxShares": 10,
      "maxFileSizeMb": 50,
      "maxStorageGb": 1,
      "rateLimit": 10,
      "rateLimitWindow": 3600
    },
    "pro": {
      "maxShares": 100,
      "maxFileSizeMb": 500,
      "maxStorageGb": 50,
      "rateLimit": 100,
      "rateLimitWindow": 3600
    },
    "enterprise": {
      "maxShares": 1000,
      "maxFileSizeMb": 5000,
      "maxStorageGb": 500,
      "rateLimit": 500,
      "rateLimitWindow": 3600
    }
  }
}
```

## Quota Limits

### Storage Quota

Storage is allocated per license and tracked in real-time:

```
usedStorage + newFile ≤ maxStorage
```

When quota is exceeded:
- Status Code: **413 Payload Too Large**
- Error: "Niewystarczająca ilość miejsca do magazynowania"

### File Size Limits

Each plan has a maximum file size limit:

```
fileSize ≤ maxFileSizeMb
```

When exceeded:
- Status Code: **413 Payload Too Large**
- Error: "Plik przekracza limit rozmiaru"

### Share Count Limits

Maximum number of active shares per license:

```
activeShares ≤ maxShares
```

When exceeded:
- Status Code: **403 Forbidden**
- Error: "Osiągnięto limit liczby udostępnień"

## Rate Limit Responses

### Rate Limited Response (429)

```json
{
  "error": "Zbyt wiele żądań. Spróbuj ponownie za 45 sekund.",
  "retryAfter": 45,
  "limitType": "license"
}
```

### Response Headers

```
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 23
X-RateLimit-Reset: 2024-01-15T14:30:00Z
Retry-After: 45
```

## Algorithm: Sliding Window

The service uses a sliding window algorithm for rate limiting:

```
1. Request arrives at time T
2. Check if window [T - windowSize, T] contains >= limit requests
3. If yes, reject with 429
4. If no, increment counter and allow
5. When T > window reset time, reset counter
```

**Advantages:**
- Accurate request tracking
- No burst abuse
- Simple implementation
- Deterministic behavior

## Quota Alerts

The API returns quota status with alerts:

```json
{
  "quota": {
    "usedStorageGb": 8.5,
    "maxStorageGb": 10,
    "storagePctUsed": 85,
    "shareCount": 95,
    "maxShares": 100,
    "alerts": [
      {
        "level": "warning",
        "message": "Używasz 85% przydzielonej przestrzeni dyskowej"
      }
    ]
  }
}
```

### Alert Levels

| Level | Trigger | Action |
|-------|---------|--------|
| warning | 80% quota | Notify user to clean up old shares |
| critical | 95% quota | Block new shares, suggest upgrade |

## Abuse Detection

### Patterns Detected

1. **Burst Creation** — Sudden spike in share creation
   - Mitigation: Per-IP rate limit
   - Response: Delay by 429 response

2. **Large File Attacks** — Many large files at max size
   - Mitigation: File size + storage quota check
   - Response: Reject with 413 response

3. **Share Bomb** — Create max number of shares instantly
   - Mitigation: Share count limit per license
   - Response: Reject new shares with 403 response

4. **Distributed Attack** — Requests from many IPs
   - Mitigation: Global IP rate limit
   - Response: Delay individual IPs

### Monitoring

Monitor these metrics for abuse patterns:

```
rate_limit_hits_total{plan="free"} 
rate_limit_hits_total{plan="pro"}
quota_exceeded_total{reason="storage"}
quota_exceeded_total{reason="file_size"}
quota_exceeded_total{reason="share_count"}
```

## Multi-Instance Considerations

### In-Memory Storage (Single Instance)

```typescript
const limiter = new HybridRateLimiter(perLicenseConfig, globalConfig);
// Uses InMemoryRateLimitStore
```

**Limitations:**
- State not shared across instances
- Each instance has separate counters
- Unfair for multi-instance deployments

### Redis Storage (Multi-Instance)

```typescript
const redisStore = new RedisRateLimitStore(redisClient);
const limiter = new HybridRateLimiter(
  { ...perLicenseConfig, storageAdapter: redisStore },
  { ...globalConfig, storageAdapter: redisStore }
);
```

**Benefits:**
- Shared state across instances
- Fair rate limiting
- Accurate quota tracking
- Persistent across restarts

## Best Practices

### For Users

1. **Monitor Quota** — Check quota status regularly
2. **Cleanup Old Shares** — Delete unused shares to free storage
3. **Upgrade Plan** — Upgrade to higher plan if approaching limits
4. **Batch Operations** — Avoid burst creation of shares
5. **Request Optimization** — Use efficient share parameters

### For Operators

1. **Alert Threshold** — Set alerts at 70-80% quota
2. **Cleanup Job** — Run daily cleanup of expired shares
3. **Monitoring** — Monitor rate limit hits and quota exhaustion
4. **DDoS Protection** — Use reverse proxy rate limiting (nginx, CloudFront)
5. **Plan Sizing** — Right-size plans based on typical usage

### For Plans

**Free Plan:**
```
Max Shares:     10
Max File Size:  50 MB
Max Storage:    1 GB
Rate Limit:     10 req/hr
```

**Pro Plan:**
```
Max Shares:     100
Max File Size:  500 MB
Max Storage:    50 GB
Rate Limit:     100 req/hr
```

**Business Plan:**
```
Max Shares:     500
Max File Size:  2 GB
Max Storage:    250 GB
Rate Limit:     300 req/hr
```

**Enterprise Plan:**
```
Max Shares:     Unlimited
Max File Size:  10 GB
Max Storage:    Unlimited
Rate Limit:     1000 req/hr
(Custom per agreement)
```

## Example: Integration

### Setup

```typescript
import { HybridRateLimiter, createRateLimitMiddleware } from './middleware/rateLimiter';
import { InMemoryRateLimitStore } from './middleware/rateLimiter';

// Create limiter
const limiter = new HybridRateLimiter(
  {
    windowSizeSeconds: 3600,
    requestsPerWindow: 100,
    storageAdapter: new InMemoryRateLimitStore(),
  },
  {
    windowSizeSeconds: 3600,
    requestsPerWindow: 1000,
  }
);

// Use middleware
app.use('/admin/shares', createRateLimitMiddleware(limiter));
```

### Monitoring Quota

```typescript
import QuotaService from './services/quotaService';

const quotaService = new QuotaService(prisma);

// Get quota status
const quota = await quotaService.getQuotaStatus(ownerKey);
console.log(`Using ${quota.storagePctUsed.toFixed(1)}% of storage`);

// Get alerts
const alerts = quotaService.getQuotaAlerts(quota);
if (alerts.length > 0) {
  console.log('Quota alerts:', alerts);
}

// Get recommendation
const recommended = await quotaService.getRecommendedPlan(quota);
if (recommended) {
  console.log(`Consider upgrading to: ${recommended}`);
}
```

## Troubleshooting

### "Zbyt wiele żądań" (Rate Limited)

**Cause:** Hit per-license or global rate limit
**Solution:**
1. Wait for window to reset (check `Retry-After` header)
2. Upgrade to higher plan
3. Reduce request frequency

### "Plik przekracza limit rozmiaru"

**Cause:** File size exceeds plan limit
**Solution:**
1. Compress file
2. Split into smaller pieces
3. Upgrade to higher plan

### "Osiągnięto limit liczby udostępnień"

**Cause:** Too many active shares
**Solution:**
1. Delete unused shares
2. Upgrade to higher plan

### "Niewystarczająca ilość miejsca"

**Cause:** Storage quota exhausted
**Solution:**
1. Delete old shares
2. Compress files
3. Upgrade to higher plan

## Security Considerations

1. **Never Disable Rate Limiting** — Always enforce limits
2. **Monitor Anomalies** — Track unusual patterns
3. **Whitelist IPs** — Use for internal/trusted services
4. **Rotate Secrets** — Change API keys regularly
5. **DDoS Mitigation** — Use reverse proxy protection

## References

- [RFC 6585: HTTP Status Code 429](https://tools.ietf.org/html/rfc6585#section-4)
- [Token Bucket Algorithm](https://en.wikipedia.org/wiki/Token_bucket)
- [Sliding Window Rate Limiting](https://stripe.com/blog/rate-limiting)
