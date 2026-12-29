import { PrismaClient } from '@prisma/client';

export interface LicenseCheckResult {
  valid: boolean;
  error?: string;
  license?: {
    plan: string;
    status: string;
    expiresAt?: Date;
    maxShares: number;
    maxFileSizeMb: number;
    maxStorageGb: number;
    currentStorageGb: number;
    availableStorageGb: number;
    shareCount: number;
  };
}

export interface RateLimitCheckResult {
  allowed: boolean;
  error?: string;
  remaining?: number;
  resetAt?: Date;
}

export class ShareLicenseService {
  private prisma: PrismaClient;
  private rateLimitCache: Map<string, { count: number; resetAt: number }> = new Map();

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
    this.startRateLimitCleanup();
  }

  /**
   * Verify if an owner key has a valid license for creating shares
   */
  async checkLicense(ownerKey: string): Promise<LicenseCheckResult> {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
      include: {
        shares: {
          where: { revokedAt: null },
        },
      },
    });

    if (!license) {
      return {
        valid: false,
        error: 'Licencja nie znaleziona dla tego konta.',
      };
    }

    // Check status
    if (license.status !== 'active') {
      return {
        valid: false,
        error: `Licencja jest ${license.status === 'suspended' ? 'wstrzymana' : 'nieaktywna'}.`,
      };
    }

    // Check expiration
    if (license.expiresAt && new Date() > license.expiresAt) {
      return {
        valid: false,
        error: 'Licencja wygasła.',
      };
    }

    // Check share count
    if (license.shares.length >= license.maxShares) {
      return {
        valid: false,
        error: `Osiągnięto limit liczby udostępnień (${license.maxShares}).`,
      };
    }

    const availableStorageGb = license.maxStorageGb - license.currentStorageGb;
    if (availableStorageGb <= 0) {
      return {
        valid: false,
        error: `Osiągnięto limit przestrzeni dyskowej (${license.maxStorageGb} GB).`,
      };
    }

    return {
      valid: true,
      license: {
        plan: license.plan,
        status: license.status,
        expiresAt: license.expiresAt || undefined,
        maxShares: license.maxShares,
        maxFileSizeMb: license.maxFileSizeMb,
        maxStorageGb: license.maxStorageGb,
        currentStorageGb: license.currentStorageGb,
        availableStorageGb,
        shareCount: license.shares.length,
      },
    };
  }

  /**
   * Check rate limiting for an owner key
   */
  async checkRateLimit(ownerKey: string): Promise<RateLimitCheckResult> {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
    });

    if (!license) {
      return {
        allowed: false,
        error: 'Licencja nie znaleziona.',
      };
    }

    const now = Date.now();
    let limiter = this.rateLimitCache.get(ownerKey);

    if (!limiter) {
      limiter = { count: 0, resetAt: now + license.rateLimitWindow * 1000 };
      this.rateLimitCache.set(ownerKey, limiter);
    }

    // Reset window if expired
    if (now > limiter.resetAt) {
      limiter.count = 0;
      limiter.resetAt = now + license.rateLimitWindow * 1000;
    }

    if (limiter.count >= license.rateLimit) {
      return {
        allowed: false,
        error: 'Limit prośb został osiągnięty. Spróbuj ponownie później.',
        remaining: 0,
        resetAt: new Date(limiter.resetAt),
      };
    }

    limiter.count++;

    return {
      allowed: true,
      remaining: license.rateLimit - limiter.count,
      resetAt: new Date(limiter.resetAt),
    };
  }

  /**
   * Check if a file size is within the license limits
   */
  async checkFileSize(ownerKey: string, fileSizeBytes: number): Promise<{ allowed: boolean; error?: string }> {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
    });

    if (!license) {
      return { allowed: false, error: 'Licencja nie znaleziona.' };
    }

    const fileSizeMb = fileSizeBytes / (1024 * 1024);

    if (fileSizeMb > license.maxFileSizeMb) {
      return {
        allowed: false,
        error: `Plik przekracza limit rozmiaru (${license.maxFileSizeMb} MB).`,
      };
    }

    const availableStorageGb = license.maxStorageGb - license.currentStorageGb;
    const fileSizeGb = fileSizeBytes / (1024 * 1024 * 1024);

    if (fileSizeGb > availableStorageGb) {
      return {
        allowed: false,
        error: `Niewystarczająca ilość dostępnego miejsca. Dostępne: ${availableStorageGb.toFixed(2)} GB.`,
      };
    }

    return { allowed: true };
  }

  /**
   * Register a new share and update storage usage
   */
  async registerShare(
    ownerKey: string,
    shareId: string,
    fileSizeBytes: number,
    mimeType: string,
    hasPin: boolean = false,
    singleUse: boolean = false,
    expirySeconds: number = 7 * 24 * 60 * 60,
  ) {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
    });

    if (!license) {
      throw new Error('Licencja nie znaleziona.');
    }

    const fileSizeGb = fileSizeBytes / (1024 * 1024 * 1024);
    const newStorageGb = license.currentStorageGb + fileSizeGb;

    if (newStorageGb > license.maxStorageGb) {
      throw new Error('Niewystarczająca ilość miejsca do magazynowania.');
    }

    const expiresAt = new Date(Date.now() + expirySeconds * 1000);

    // Create share and update license storage atomically
    await this.prisma.$transaction([
      this.prisma.shareRecord.create({
        data: {
          id: shareId,
          licenseId: license.id,
          storageRef: `s3://${shareId}`, // Placeholder, actual storage ref set by share-service
          fileSizeBytes,
          mimeType,
          hasPin,
          singleUse,
          expiresAt,
          keyVersion: 1,
        },
      }),
      this.prisma.shareLicense.update({
        where: { ownerKey },
        data: {
          currentStorageGb: newStorageGb,
        },
      }),
      this.prisma.shareAuditLog.create({
        data: {
          licenseId: license.id,
          shareId,
          eventType: 'SHARE_CREATED',
          details: JSON.stringify({
            fileSizeBytes,
            mimeType,
            expiresAt: expiresAt.toISOString(),
          }),
        },
      }),
    ]);
  }

  /**
   * Revoke a share and free up storage
   */
  async revokeShare(shareId: string) {
    const share = await this.prisma.shareRecord.findUnique({
      where: { id: shareId },
      include: { license: true },
    });

    if (!share) {
      throw new Error('Udostępnienie nie znalezione.');
    }

    if (share.revokedAt) {
      return; // Already revoked
    }

    const fileSizeGb = share.fileSizeBytes / (1024 * 1024 * 1024);
    const newStorageGb = Math.max(0, share.license.currentStorageGb - fileSizeGb);

    await this.prisma.$transaction([
      this.prisma.shareRecord.update({
        where: { id: shareId },
        data: { revokedAt: new Date() },
      }),
      this.prisma.shareLicense.update({
        where: { id: share.licenseId },
        data: { currentStorageGb: newStorageGb },
      }),
      this.prisma.shareAuditLog.create({
        data: {
          licenseId: share.licenseId,
          shareId,
          eventType: 'SHARE_REVOKED',
        },
      }),
    ]);
  }

  /**
   * Revoke a license and all its shares
   */
  async revokeLicense(ownerKey: string, reason: string = 'Manual revocation') {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
      include: { shares: { where: { revokedAt: null } } },
    });

    if (!license) {
      throw new Error('Licencja nie znaleziona.');
    }

    await this.prisma.$transaction([
      this.prisma.shareRecord.updateMany({
        where: {
          licenseId: license.id,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      }),
      this.prisma.shareLicense.update({
        where: { ownerKey },
        data: {
          status: 'revoked',
          currentStorageGb: 0,
        },
      }),
      this.prisma.shareAuditLog.create({
        data: {
          licenseId: license.id,
          eventType: 'LICENSE_REVOKED',
          details: reason,
        },
      }),
    ]);
  }

  /**
   * Clean up expired shares and return storage
   */
  async cleanupExpiredShares() {
    const now = new Date();

    // Get all expired shares grouped by license
    const expiredShares = await this.prisma.shareRecord.findMany({
      where: {
        expiresAt: { lte: now },
        revokedAt: null,
      },
      include: { license: true },
    });

    for (const share of expiredShares) {
      const fileSizeGb = share.fileSizeBytes / (1024 * 1024 * 1024);
      const newStorageGb = Math.max(0, share.license.currentStorageGb - fileSizeGb);

      await this.prisma.$transaction([
        this.prisma.shareRecord.update({
          where: { id: share.id },
          data: { revokedAt: now },
        }),
        this.prisma.shareLicense.update({
          where: { id: share.licenseId },
          data: { currentStorageGb: newStorageGb },
        }),
      ]);
    }

    return expiredShares.length;
  }

  /**
   * Log an audit event
   */
  async logAuditEvent(
    ownerKey: string,
    eventType: string,
    shareId?: string,
    details?: Record<string, any>,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
    });

    if (!license) {
      return;
    }

    await this.prisma.shareAuditLog.create({
      data: {
        licenseId: license.id,
        shareId,
        eventType,
        details: details ? JSON.stringify(details) : undefined,
        ipAddress,
        userAgent,
      },
    });
  }

  /**
   * Start periodic cleanup of expired shares
   */
  private startRateLimitCleanup() {
    // Clean up expired rate limit entries every 5 minutes
    setInterval(() => {
      const now = Date.now();
      for (const [key, limiter] of this.rateLimitCache.entries()) {
        if (now > limiter.resetAt + 60000) {
          // Keep for 1 minute after expiry
          this.rateLimitCache.delete(key);
        }
      }
    }, 5 * 60 * 1000);

    // Clean up expired shares every hour
    setInterval(() => {
      this.cleanupExpiredShares().catch((error) => {
        console.error('Error cleaning up expired shares:', error);
      });
    }, 60 * 60 * 1000);
  }
}

export default ShareLicenseService;
