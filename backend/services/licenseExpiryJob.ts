import { PrismaClient } from '@prisma/client';

export interface LicenseExpiryJobConfig {
  intervalMs?: number; // Default: 3600000 (1 hour)
  batchSize?: number; // Default: 100
  enableLogging?: boolean; // Default: true
}

/**
 * Service to handle automatic license expiry checks and suspension
 */
export class LicenseExpiryJob {
  private prisma: PrismaClient;
  private intervalMs: number;
  private batchSize: number;
  private enableLogging: boolean;
  private intervalHandle: NodeJS.Timer | null = null;

  constructor(prisma: PrismaClient, config: LicenseExpiryJobConfig = {}) {
    this.prisma = prisma;
    this.intervalMs = config.intervalMs ?? 3600000; // 1 hour default
    this.batchSize = config.batchSize ?? 100;
    this.enableLogging = config.enableLogging !== false;
  }

  /**
   * Start the automatic expiry check job
   */
  start(): void {
    if (this.intervalHandle) {
      this.log('License expiry job already running');
      return;
    }

    this.log('Starting license expiry job');
    this.intervalHandle = setInterval(() => {
      this.checkAndSuspendExpiredLicenses().catch((error) => {
        console.error('Error in license expiry job:', error);
      });
    }, this.intervalMs);

    // Run immediately on start
    this.checkAndSuspendExpiredLicenses().catch((error) => {
      console.error('Error in initial license expiry check:', error);
    });
  }

  /**
   * Stop the automatic expiry check job
   */
  stop(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
      this.log('License expiry job stopped');
    }
  }

  /**
   * Check and suspend expired licenses
   */
  async checkAndSuspendExpiredLicenses(): Promise<{
    checked: number;
    suspended: number;
    errors: number;
  }> {
    const now = new Date();
    const result = { checked: 0, suspended: 0, errors: 0 };

    this.log(`Checking for expired licenses at ${now.toISOString()}`);

    try {
      // Find active licenses that have expired
      let skip = 0;
      let hasMore = true;

      while (hasMore) {
        const expiredLicenses = await this.prisma.shareLicense.findMany({
          where: {
            status: 'active',
            expiresAt: {
              lte: now,
            },
          },
          select: {
            id: true,
            ownerKey: true,
            expiresAt: true,
            plan: true,
          },
          take: this.batchSize,
          skip,
        });

        if (expiredLicenses.length === 0) {
          hasMore = false;
          break;
        }

        result.checked += expiredLicenses.length;

        // Process each expired license
        for (const license of expiredLicenses) {
          try {
            await this.suspendLicense(license.id, license.ownerKey);
            result.suspended++;
          } catch (error) {
            console.error(`Error suspending license ${license.ownerKey}:`, error);
            result.errors++;
          }
        }

        skip += this.batchSize;
      }

      this.log(
        `License expiry check complete: checked=${result.checked}, suspended=${result.suspended}, errors=${result.errors}`
      );
    } catch (error) {
      console.error('Fatal error during license expiry check:', error);
      throw error;
    }

    return result;
  }

  /**
   * Suspend a single license and log the action
   */
  private async suspendLicense(licenseId: number, ownerKey: string): Promise<void> {
    await this.prisma.$transaction([
      // Update license status to suspended
      this.prisma.shareLicense.update({
        where: { id: licenseId },
        data: {
          status: 'suspended',
          updatedAt: new Date(),
        },
      }),
      // Create audit log entry
      this.prisma.shareAuditLog.create({
        data: {
          licenseId,
          eventType: 'LICENSE_EXPIRED_AUTO_SUSPENDED',
          details: JSON.stringify({
            reason: 'License expiry date reached',
            suspendedAt: new Date().toISOString(),
          }),
        },
      }),
    ]);

    this.log(`License suspended for account ${ownerKey}`);
  }

  /**
   * Manually suspend a license (e.g., for account closure or violations)
   */
  async manuallyRevokeLicense(ownerKey: string, reason: string): Promise<void> {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
      include: {
        shares: {
          where: { revokedAt: null },
        },
      },
    });

    if (!license) {
      throw new Error(`License not found for owner key: ${ownerKey}`);
    }

    // Revoke all active shares
    const shareIds = license.shares.map((s) => s.id);

    await this.prisma.$transaction([
      // Update license status
      this.prisma.shareLicense.update({
        where: { id: license.id },
        data: {
          status: 'suspended',
          updatedAt: new Date(),
        },
      }),
      // Revoke all shares
      this.prisma.shareRecord.updateMany({
        where: { id: { in: shareIds } },
        data: { revokedAt: new Date() },
      }),
      // Create audit log
      this.prisma.shareAuditLog.create({
        data: {
          licenseId: license.id,
          eventType: 'LICENSE_MANUALLY_REVOKED',
          details: JSON.stringify({
            reason,
            revokedAt: new Date().toISOString(),
            shareCount: shareIds.length,
          }),
        },
      }),
    ]);

    this.log(`License manually revoked for account ${ownerKey}: ${reason}`);
  }

  /**
   * Renew a suspended license
   */
  async renewLicense(ownerKey: string, newExpiryDate: Date): Promise<void> {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
    });

    if (!license) {
      throw new Error(`License not found for owner key: ${ownerKey}`);
    }

    await this.prisma.$transaction([
      this.prisma.shareLicense.update({
        where: { id: license.id },
        data: {
          status: 'active',
          expiresAt: newExpiryDate,
          currentStorageGb: 0, // Reset storage usage on renewal
          updatedAt: new Date(),
        },
      }),
      this.prisma.shareAuditLog.create({
        data: {
          licenseId: license.id,
          eventType: 'LICENSE_RENEWED',
          details: JSON.stringify({
            newExpiresAt: newExpiryDate.toISOString(),
            renewedAt: new Date().toISOString(),
          }),
        },
      }),
    ]);

    this.log(`License renewed for account ${ownerKey}, expires at ${newExpiryDate.toISOString()}`);
  }

  /**
   * Get detailed license expiry status
   */
  async getLicenseExpiryStatus(): Promise<{
    totalLicenses: number;
    activeLicenses: number;
    suspendedLicenses: number;
    expiringSoon: Array<{
      ownerKey: string;
      plan: string;
      expiresAt: Date;
      daysUntilExpiry: number;
    }>;
  }> {
    const now = new Date();
    const thirtyDaysFromNow = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const [totalCount, activeCount, suspendedCount, expiringSoon] = await Promise.all([
      this.prisma.shareLicense.count(),
      this.prisma.shareLicense.count({ where: { status: 'active' } }),
      this.prisma.shareLicense.count({ where: { status: 'suspended' } }),
      this.prisma.shareLicense.findMany({
        where: {
          status: 'active',
          expiresAt: {
            lte: thirtyDaysFromNow,
            gte: now,
          },
        },
        select: {
          ownerKey: true,
          plan: true,
          expiresAt: true,
        },
        orderBy: { expiresAt: 'asc' },
        take: 100,
      }),
    ]);

    return {
      totalLicenses: totalCount,
      activeLicenses: activeCount,
      suspendedLicenses: suspendedCount,
      expiringSoon: expiringSoon.map((license) => ({
        ownerKey: license.ownerKey,
        plan: license.plan,
        expiresAt: license.expiresAt!,
        daysUntilExpiry: Math.ceil((license.expiresAt!.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)),
      })),
    };
  }

  private log(message: string): void {
    if (this.enableLogging) {
      console.log(`[ShareLicenseExpiry] ${message}`);
    }
  }
}
