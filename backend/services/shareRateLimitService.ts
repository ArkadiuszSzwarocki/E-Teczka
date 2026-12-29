/**
 * Share Service Rate Limiting Service
 * Implements sliding window rate limiting with Redis support and in-memory fallback
 */

export interface RateLimitConfig {
  requestsPerWindow: number;
  windowSeconds: number;
  keyPrefix?: string;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
  retryAfter?: number; // seconds
}

interface TokenBucket {
  count: number;
  resetTime: number;
}

/**
 * In-memory rate limit implementation using sliding window algorithm
 */
export class InMemoryRateLimiter {
  private buckets: Map<string, TokenBucket> = new Map();
  private config: RateLimitConfig;

  constructor(config: RateLimitConfig) {
    this.config = {
      keyPrefix: 'ratelimit:',
      ...config,
    };

    // Cleanup expired entries every 5 minutes
    this.startCleanupInterval();
  }

  /**
   * Check if a key is allowed to perform an action
   */
  checkLimit(key: string): RateLimitCheckResult {
    const now = Date.now();
    const fullKey = `${this.config.keyPrefix}${key}`;
    let bucket = this.buckets.get(fullKey);

    // Initialize or reset bucket if window expired
    if (!bucket || now >= bucket.resetTime) {
      bucket = {
        count: 1,
        resetTime: now + this.config.windowSeconds * 1000,
      };
      this.buckets.set(fullKey, bucket);
      return {
        allowed: true,
        remaining: this.config.requestsPerWindow - 1,
        resetAt: new Date(bucket.resetTime),
      };
    }

    // Check if limit exceeded
    if (bucket.count >= this.config.requestsPerWindow) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: new Date(bucket.resetTime),
        retryAfter: Math.ceil((bucket.resetTime - now) / 1000),
      };
    }

    // Increment counter
    bucket.count++;

    return {
      allowed: true,
      remaining: this.config.requestsPerWindow - bucket.count,
      resetAt: new Date(bucket.resetTime),
    };
  }

  /**
   * Get current limit status without incrementing
   */
  getStatus(key: string): RateLimitCheckResult {
    const now = Date.now();
    const fullKey = `${this.config.keyPrefix}${key}`;
    const bucket = this.buckets.get(fullKey);

    if (!bucket || now >= bucket.resetTime) {
      return {
        allowed: true,
        remaining: this.config.requestsPerWindow,
        resetAt: new Date(now + this.config.windowSeconds * 1000),
      };
    }

    return {
      allowed: bucket.count < this.config.requestsPerWindow,
      remaining: Math.max(0, this.config.requestsPerWindow - bucket.count),
      resetAt: new Date(bucket.resetTime),
      retryAfter:
        bucket.count >= this.config.requestsPerWindow
          ? Math.ceil((bucket.resetTime - now) / 1000)
          : undefined,
    };
  }

  /**
   * Reset limit for a key
   */
  reset(key: string): void {
    const fullKey = `${this.config.keyPrefix}${key}`;
    this.buckets.delete(fullKey);
  }

  /**
   * Clear all limits
   */
  clear(): void {
    this.buckets.clear();
  }

  private startCleanupInterval(): void {
    setInterval(() => {
      const now = Date.now();
      const keysToDelete: string[] = [];

      for (const [key, bucket] of this.buckets.entries()) {
        // Keep for 1 minute after expiry for status checks
        if (now > bucket.resetTime + 60000) {
          keysToDelete.push(key);
        }
      }

      for (const key of keysToDelete) {
        this.buckets.delete(key);
      }
    }, 5 * 60 * 1000); // Run every 5 minutes
  }
}

/**
 * Redis-backed rate limiter for distributed systems
 * Requires Redis client to be passed in
 */
export class RedisRateLimiter {
  private redisClient: any;
  private config: RateLimitConfig;

  constructor(redisClient: any, config: RateLimitConfig) {
    this.redisClient = redisClient;
    this.config = {
      keyPrefix: 'ratelimit:',
      ...config,
    };
  }

  /**
   * Check if a key is allowed using sliding window
   */
  async checkLimit(key: string): Promise<RateLimitCheckResult> {
    const now = Date.now();
    const fullKey = `${this.config.keyPrefix}${key}`;
    const windowStart = now - this.config.windowSeconds * 1000;

    // Redis Lua script for atomic sliding window check
    const luaScript = `
      local key = KEYS[1]
      local now = tonumber(ARGV[1])
      local window_start = tonumber(ARGV[2])
      local limit = tonumber(ARGV[3])
      local ttl = tonumber(ARGV[4])
      
      -- Remove old entries outside window
      redis.call('ZREMRANGEBYSCORE', key, 0, window_start)
      
      -- Count requests in current window
      local count = redis.call('ZCARD', key)
      
      if count < limit then
        -- Add current request
        redis.call('ZADD', key, now, now)
        redis.call('EXPIRE', key, ttl)
        return {1, limit - count - 1, ttl}
      else
        return {0, 0, ttl}
      end
    `;

    const result = await this.redisClient.eval(
      luaScript,
      1,
      fullKey,
      now.toString(),
      windowStart.toString(),
      this.config.requestsPerWindow.toString(),
      (this.config.windowSeconds + 60).toString() // TTL with buffer
    );

    const [allowed, remaining, ttl] = result;
    const resetTime = now + this.config.windowSeconds * 1000;

    return {
      allowed: allowed === 1,
      remaining: remaining,
      resetAt: new Date(resetTime),
      retryAfter:
        allowed === 0 ? Math.ceil((resetTime - now) / 1000) : undefined,
    };
  }

  /**
   * Get current limit status without incrementing
   */
  async getStatus(key: string): Promise<RateLimitCheckResult> {
    const now = Date.now();
    const fullKey = `${this.config.keyPrefix}${key}`;
    const windowStart = now - this.config.windowSeconds * 1000;

    const count = await this.redisClient.zcount(fullKey, windowStart, now);
    const resetTime = now + this.config.windowSeconds * 1000;

    return {
      allowed: count < this.config.requestsPerWindow,
      remaining: Math.max(0, this.config.requestsPerWindow - count),
      resetAt: new Date(resetTime),
      retryAfter:
        count >= this.config.requestsPerWindow
          ? Math.ceil((resetTime - now) / 1000)
          : undefined,
    };
  }

  /**
   * Reset limit for a key
   */
  async reset(key: string): Promise<void> {
    const fullKey = `${this.config.keyPrefix}${key}`;
    await this.redisClient.del(fullKey);
  }

  /**
   * Clear all rate limit keys
   */
  async clear(): Promise<void> {
    const pattern = `${this.config.keyPrefix}*`;
    const keys = await this.redisClient.keys(pattern);
    if (keys.length > 0) {
      await this.redisClient.del(...keys);
    }
  }
}

/**
 * Factory for creating rate limiters with automatic fallback
 */
export class RateLimiterFactory {
  static create(config: RateLimitConfig, redisClient?: any) {
    if (redisClient) {
      return new RedisRateLimiter(redisClient, config);
    }
    return new InMemoryRateLimiter(config);
  }
}

/**
 * Pre-configured rate limit tiers for different plans
 */
export const RATE_LIMIT_TIERS = {
  free: {
    requestsPerWindow: 10,
    windowSeconds: 60, // 10 requests per minute
  },
  pro: {
    requestsPerWindow: 100,
    windowSeconds: 60, // 100 requests per minute
  },
  enterprise: {
    requestsPerWindow: 1000,
    windowSeconds: 60, // 1000 requests per minute
  },
} as const;

/**
 * Get rate limit config for a plan
 */
export function getShareLimitConfig(plan: string): RateLimitConfig {
  const tierConfig = RATE_LIMIT_TIERS[plan as keyof typeof RATE_LIMIT_TIERS];
  if (!tierConfig) {
    // Default to free tier
    return RATE_LIMIT_TIERS.free;
  }
  return tierConfig;
}
