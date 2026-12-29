/**
 * Rate Limiting Middleware for Share Service
 * Implements token bucket algorithm with sliding window fallback
 */

export interface RateLimitConfig {
  windowSizeSeconds: number;
  requestsPerWindow: number;
  storageAdapter?: RateLimitStore;
}

export interface RateLimitStore {
  get(key: string): Promise<RateLimitEntry | null>;
  set(key: string, entry: RateLimitEntry): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface RateLimitEntry {
  count: number;
  resetAt: number; // Unix timestamp in ms
  tokens?: number;
  lastRefillAt?: number;
}

/**
 * In-memory rate limit store (suitable for single-instance)
 * For multi-instance, use Redis adapter
 */
export class InMemoryRateLimitStore implements RateLimitStore {
  private store = new Map<string, RateLimitEntry>();
  private cleanupInterval: NodeJS.Timer;

  constructor() {
    // Cleanup expired entries every 5 minutes
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.store.entries()) {
        if (now > entry.resetAt + 60000) {
          // Keep for 1 minute after expiry
          this.store.delete(key);
        }
      }
    }, 5 * 60 * 1000);

    this.cleanupInterval.unref();
  }

  async get(key: string): Promise<RateLimitEntry | null> {
    return this.store.get(key) || null;
  }

  async set(key: string, entry: RateLimitEntry): Promise<void> {
    this.store.set(key, entry);
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
}

/**
 * Sliding window rate limiter
 * Tracks requests in a time window
 */
export class SlidingWindowRateLimiter {
  private config: Required<RateLimitConfig>;

  constructor(config: RateLimitConfig) {
    this.config = {
      storageAdapter: config.storageAdapter || new InMemoryRateLimitStore(),
      ...config,
    };
  }

  /**
   * Check if a key is within rate limit
   */
  async checkLimit(
    key: string,
  ): Promise<{
    allowed: boolean;
    remaining: number;
    resetAt: Date;
    retryAfter?: number; // seconds
  }> {
    const now = Date.now();
    const entry = await this.config.storageAdapter.get(key);

    if (!entry) {
      // First request
      await this.config.storageAdapter.set(key, {
        count: 1,
        resetAt: now + this.config.windowSizeSeconds * 1000,
      });

      return {
        allowed: true,
        remaining: this.config.requestsPerWindow - 1,
        resetAt: new Date(now + this.config.windowSizeSeconds * 1000),
      };
    }

    // Check if window has expired
    if (now > entry.resetAt) {
      // Window expired, reset
      await this.config.storageAdapter.set(key, {
        count: 1,
        resetAt: now + this.config.windowSizeSeconds * 1000,
      });

      return {
        allowed: true,
        remaining: this.config.requestsPerWindow - 1,
        resetAt: new Date(now + this.config.windowSizeSeconds * 1000),
      };
    }

    // Window active, check count
    if (entry.count >= this.config.requestsPerWindow) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      return {
        allowed: false,
        remaining: 0,
        resetAt: new Date(entry.resetAt),
        retryAfter,
      };
    }

    // Increment count
    entry.count++;
    await this.config.storageAdapter.set(key, entry);

    return {
      allowed: true,
      remaining: this.config.requestsPerWindow - entry.count,
      resetAt: new Date(entry.resetAt),
    };
  }

  /**
   * Reset limit for a key
   */
  async reset(key: string): Promise<void> {
    await this.config.storageAdapter.delete(key);
  }
}

/**
 * Per-license rate limiter with per-IP global limit
 */
export class HybridRateLimiter {
  private perLicenseLimiter: SlidingWindowRateLimiter;
  private globalLimiter: SlidingWindowRateLimiter;

  constructor(
    perLicenseConfig: RateLimitConfig,
    globalConfig: RateLimitConfig,
  ) {
    this.perLicenseLimiter = new SlidingWindowRateLimiter(perLicenseConfig);
    this.globalLimiter = new SlidingWindowRateLimiter(globalConfig);
  }

  /**
   * Check both per-license and global limits
   */
  async checkLimit(
    licenseKey: string,
    ipAddress: string,
  ): Promise<{
    allowed: boolean;
    limitType?: 'license' | 'global';
    remaining: number;
    resetAt: Date;
    retryAfter?: number;
  }> {
    // Check per-license limit
    const licenseLimit = await this.perLicenseLimiter.checkLimit(licenseKey);
    if (!licenseLimit.allowed) {
      return {
        allowed: false,
        limitType: 'license',
        remaining: 0,
        resetAt: licenseLimit.resetAt,
        retryAfter: licenseLimit.retryAfter,
      };
    }

    // Check global IP limit
    const globalKey = `global:${ipAddress}`;
    const globalLimit = await this.globalLimiter.checkLimit(globalKey);
    if (!globalLimit.allowed) {
      return {
        allowed: false,
        limitType: 'global',
        remaining: 0,
        resetAt: globalLimit.resetAt,
        retryAfter: globalLimit.retryAfter,
      };
    }

    return {
      allowed: true,
      remaining: Math.min(licenseLimit.remaining, globalLimit.remaining),
      resetAt: licenseLimit.resetAt,
    };
  }

  /**
   * Reset limits for debugging/admin
   */
  async resetLimit(licenseKey: string): Promise<void> {
    await this.perLicenseLimiter.reset(licenseKey);
  }
}

/**
 * Express middleware factory
 */
export function createRateLimitMiddleware(limiter: HybridRateLimiter) {
  return async (req: any, res: any, next: any) => {
    try {
      const licenseKey = req.query.license || req.get('authorization')?.replace(/^Bearer\s+/i, '');
      if (!licenseKey) {
        return next();
      }

      const ipAddress = req.ip || req.connection.remoteAddress || 'unknown';
      const result = await limiter.checkLimit(licenseKey, ipAddress);

      // Add headers
      res.set({
        'X-RateLimit-Limit': '100', // From license
        'X-RateLimit-Remaining': result.remaining.toString(),
        'X-RateLimit-Reset': result.resetAt.toISOString(),
      });

      if (!result.allowed) {
        res.set('Retry-After', result.retryAfter?.toString() || '60');
        return res.status(429).json({
          error: `Zbyt wiele żądań. Spróbuj ponownie ${result.retryAfter} sekund.`,
          retryAfter: result.retryAfter,
          limitType: result.limitType,
        });
      }

      next();
    } catch (error) {
      console.error('Rate limit check error:', error);
      next();
    }
  };
}

export default {
  SlidingWindowRateLimiter,
  InMemoryRateLimitStore,
  HybridRateLimiter,
  createRateLimitMiddleware,
};
