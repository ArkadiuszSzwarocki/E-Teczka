# Share Service Rate Limiting & Abuse Prevention

## Overview

The Share Service implements comprehensive rate limiting and abuse prevention mechanisms to protect the system from unauthorized use and resource exhaustion. All rate limits are enforced **per license** (per ownerKey) and are configurable by plan type.

## Rate Limit Tiers

Rate limits are configured based on the user's subscription plan:

| Plan | Requests/Min | File Size Limit | Storage Limit | Max Shares | Burst Window |
|------|-------------|-----------------|---------------|-----------|--------------|
| **Free** | 10 | 10 MB | 100 MB | 5 | 60 sec |
| **Pro** | 100 | 100 MB | 1 GB | 50 | 60 sec |
| **Enterprise** | 1000 | 500 MB | 10 GB | 500 | 60 sec |

### Storage Quota Enforcement

Each license has a maximum storage quota based on plan. The Share Service tracks storage usage at the license level:

- **Free**: 100 MB total storage
- **Pro**: 1 GB total storage  
- **Enterprise**: 10 GB total storage

When a share is uploaded, its size is immediately deducted from the license's available storage. When a share is revoked or expires, the storage is returned to the pool.

#### Storage Quota Check Flow:

```
1. User attempts to create share
2. Check: file size ≤ max file size per plan
3. Check: file size ≤ remaining quota
4. Create share and deduct from storage
5. If quota exceeded, reject with 429 error
```

### File Size Limits

File size limits prevent large files from consuming resources:

- Configured per plan (10 MB free, 100 MB pro, 500 MB enterprise)
- Checked before file upload begins
- Returns detailed error including max allowed size
- Can be overridden at plan upgrade time

#### File Size Validation:

```
Content-Length header must not exceed:
- Free: 10,485,760 bytes (10 MB)
- Pro: 104,857,600 bytes (100 MB)
- Enterprise: 524,288,000 bytes (500 MB)
```

### Share Count Limits

Each license can have a maximum number of active shares:

- **Free**: 5 shares
- **Pro**: 50 shares
- **Enterprise**: 500 shares

Shares that have been revoked or expired do not count against this limit.

#### Share Count Validation:

```
1. Count active shares (revokedAt = null)
2. If count >= maxShares, reject with 429
3. Response includes: current count, limit
```

## Rate Limiting Implementation

### Sliding Window Algorithm

The Share Service uses a **sliding window** algorithm for rate limiting to prevent abuse while allowing brief bursts of activity:

```
Window Duration: 60 seconds (configurable per plan)

Example (10 requests/minute for Free plan):
  T=0s   : Request 1 ✓ (1/10)
  T=5s   : Request 2 ✓ (2/10)
  T=10s  : Request 3 ✓ (3/10)
  T=55s  : Request 10 ✓ (10/10)
  T=56s  : Request 11 ✗ (Rate limited, retry after 4s)
  T=60s  : Window resets
  T=61s  : Request 11 ✓ (1/10)
```

### Rate Limit Header Responses

All responses include rate limit information in HTTP headers:

```
X-RateLimit-Limit: 10
X-RateLimit-Remaining: 7
X-RateLimit-Reset: 1699564324
X-RateLimit-Window: 60
```

When rate limited (429 response):

```json
{
  "error": "Rate limit exceeded",
  "remaining": 0,
  "resetAt": "2024-11-10T14:32:04Z",
  "retryAfter": 45
}
```

## Admin Override & Exception Handling

### Manual Rate Limit Increase

Administrators can temporarily increase limits for specific licenses:

```bash
# API endpoint (admin only)
POST /admin/share-licenses/{licenseId}/rate-limit-override
{
  "multiplier": 2,  // 2x normal limit
  "expiresAt": "2024-12-01T00:00:00Z"
}
```

### Bulk Upload Handling

For bulk uploads (>50 files), use the `batch` API:

```bash
POST /share-service/batch
Authorization: Bearer {ownerKey}

{
  "shares": [
    { "content": "...", "mimeType": "application/pdf" },
    // ... up to 50 items per batch
  ]
}
```

Batch uploads count as single request for rate limiting purposes but are still subject to storage quota.

## Implementation Details

### Configuration

Share Service uses environment variables for rate limiting configuration:

```bash
# In .env or deployment config
SHARE_SERVICE_RATE_LIMIT_BACKEND=redis|memory  # Default: memory
SHARE_SERVICE_RATE_LIMIT_WINDOW_SECONDS=60     # Default: 60
SHARE_SERVICE_STORAGE_QUOTA_ENABLED=true       # Default: true
SHARE_SERVICE_MAX_FILE_SIZE_MB=100             # Plan-specific override
```

### Redis Backend (Production)

For multi-instance deployments, use Redis for consistent rate limiting across instances:

```typescript
import { createClient } from 'redis';
import { RedisRateLimiter } from './shareRateLimitService';

const redisClient = createClient({ url: 'redis://localhost:6379' });
const limiter = new RedisRateLimiter(redisClient, {
  requestsPerWindow: 100,
  windowSeconds: 60,
});

const result = await limiter.checkLimit('owner-key-123');
```

### In-Memory Backend (Development)

For single-instance or development environments:

```typescript
import { InMemoryRateLimiter } from './shareRateLimitService';

const limiter = new InMemoryRateLimiter({
  requestsPerWindow: 10,
  windowSeconds: 60,
});

const result = limiter.checkLimit('owner-key-123');
```

## Quota Tracking

### Storage Quota Model

```
ShareLicense
├── maxStorageGb: Total quota for plan
├── currentStorageGb: Current usage
└── Shares[]
    ├── fileSizeBytes: Individual share size
    └── revokedAt: When revoked (frees storage)
```

### Real-Time Quota Updates

Storage usage is updated atomically when shares are created/revoked:

```sql
BEGIN TRANSACTION;
  -- Create share
  INSERT INTO ShareRecord (id, fileSizeBytes, licenseId, ...);
  
  -- Update license storage
  UPDATE ShareLicense 
  SET currentStorageGb = currentStorageGb + (fileSizeBytes / 1024/1024/1024)
  WHERE id = licenseId;
  
  -- Log audit event
  INSERT INTO ShareAuditLog (licenseId, eventType, ...);
COMMIT;
```

## Monitoring & Alerts

### Key Metrics

- **Rate Limit Hit Rate**: % of requests rejected due to rate limit
- **Storage Quota Hit Rate**: % of uploads rejected due to quota
- **Average Storage Usage**: By plan tier
- **Peak Burst Activity**: Requests per second

### Alert Thresholds

```
- Alert if any single license exceeds rate limit 50+ times/hour
- Alert if storage quota > 90% for any license
- Alert if bulk uploads (>10/min) detected
```

## Troubleshooting

### "Rate limit exceeded" Error

**Symptoms**: 429 responses with rate limit error

**Solutions**:
1. Check `X-RateLimit-Remaining` header to see remaining requests
2. Use `X-RateLimit-Reset` to know when window resets
3. Implement exponential backoff in client code
4. Request plan upgrade if limits are consistently hit

### "Storage quota exceeded" Error

**Symptoms**: 400 responses with quota error

**Solutions**:
1. Revoke old/unused shares: `DELETE /share-service/{shareId}`
2. Check storage usage: `GET /share-service/status`
3. Request plan upgrade for more storage
4. Implement cleanup of expired shares

### Inconsistent Rate Limiting

**Symptoms**: Rate limit rejected on instance A but allowed on instance B

**Root Cause**: Using in-memory limiter in multi-instance setup

**Solution**: Configure Redis backend for distributed rate limiting

```bash
export SHARE_SERVICE_RATE_LIMIT_BACKEND=redis
export REDIS_URL=redis://redis-cluster:6379
```

## Best Practices

### For Users

1. **Batch uploads** when uploading many files (up to 50/batch)
2. **Stagger requests** if approaching rate limit
3. **Monitor quotas** using the status endpoint
4. **Request upgrades** before hitting limits

### For Administrators

1. **Monitor hit rates** to identify abuse patterns
2. **Set alerts** for accounts consistently hitting limits
3. **Review overrides** quarterly for necessity
4. **Document exceptions** for compliance

### For Developers

1. **Cache responses** for 60+ seconds to respect window
2. **Implement retry logic** with exponential backoff
3. **Handle 429 errors** explicitly in client code
4. **Monitor X-RateLimit headers** for proactive scaling

## Related Documentation

- [Share Service Architecture](./SHARE_SERVICE_ARCHITECTURE.md)
- [License Verification](./SHARE_SERVICE_LICENSE.md)
- [Disaster Recovery](./SHARE_SERVICE_BACKUP.md)
- [Security Audit](./SHARE_SERVICE_SECURITY.md)
