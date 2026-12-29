import { PrismaClient } from '@prisma/client';

export interface QuotaStatus {
  plan: string;
  usedStorageGb: number;
  maxStorageGb: number;
  availableStorageGb: number;
  storagePctUsed: number;
  shareCount: number;
  maxShares: number;
  sharesRemaining: number;
  fileSize: {
    maxMb: number;
  };
}

export class QuotaService {
  constructor(private prisma: PrismaClient) {}

  /**
   * Get current quota status for a license
   */
  async getQuotaStatus(ownerKey: string): Promise<QuotaStatus> {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
      include: {
        shares: {
          where: { revokedAt: null },
        },
      },
    });

    if (!license) {
      throw new Error('Licencja nie znaleziona.');
    }

    const usedStorageGb = license.currentStorageGb;
    const maxStorageGb = license.maxStorageGb;
    const availableStorageGb = maxStorageGb - usedStorageGb;
    const storagePctUsed = (usedStorageGb / maxStorageGb) * 100;
    const shareCount = license.shares.length;
    const maxShares = license.maxShares;
    const sharesRemaining = maxShares - shareCount;

    return {
      plan: license.plan,
      usedStorageGb,
      maxStorageGb,
      availableStorageGb,
      storagePctUsed: Math.min(100, storagePctUsed),
      shareCount,
      maxShares,
      sharesRemaining: Math.max(0, sharesRemaining),
      fileSize: {
        maxMb: license.maxFileSizeMb,
      },
    };
  }

  /**
   * Check if owner can create a new share
   */
  async canCreateShare(ownerKey: string, fileSizeBytes: number): Promise<{ allowed: boolean; reason?: string }> {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
      include: {
        shares: {
          where: { revokedAt: null },
        },
      },
    });

    if (!license) {
      return { allowed: false, reason: 'Licencja nie znaleziona.' };
    }

    // Check share count
    if (license.shares.length >= license.maxShares) {
      return {
        allowed: false,
        reason: `Osiągnięto limit liczby udostępnień (${license.maxShares}).`,
      };
    }

    // Check file size
    const fileSizeMb = fileSizeBytes / (1024 * 1024);
    if (fileSizeMb > license.maxFileSizeMb) {
      return {
        allowed: false,
        reason: `Plik przekracza maksymalny rozmiar (${license.maxFileSizeMb} MB).`,
      };
    }

    // Check storage quota
    const fileSizeGb = fileSizeBytes / (1024 * 1024 * 1024);
    const availableStorageGb = license.maxStorageGb - license.currentStorageGb;
    if (fileSizeGb > availableStorageGb) {
      return {
        allowed: false,
        reason: `Niewystarczająca ilość miejsca do magazynowania. Dostępne: ${availableStorageGb.toFixed(2)} GB.`,
      };
    }

    return { allowed: true };
  }

  /**
   * Allocate storage for a new share
   */
  async allocateStorage(ownerKey: string, fileSizeBytes: number): Promise<void> {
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

    await this.prisma.shareLicense.update({
      where: { ownerKey },
      data: {
        currentStorageGb: newStorageGb,
      },
    });
  }

  /**
   * Deallocate storage from a revoked share
   */
  async deallocateStorage(ownerKey: string, fileSizeBytes: number): Promise<void> {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
    });

    if (!license) {
      throw new Error('Licencja nie znaleziona.');
    }

    const fileSizeGb = fileSizeBytes / (1024 * 1024 * 1024);
    const newStorageGb = Math.max(0, license.currentStorageGb - fileSizeGb);

    await this.prisma.shareLicense.update({
      where: { ownerKey },
      data: {
        currentStorageGb: newStorageGb,
      },
    });
  }

  /**
   * Get quota threshold alerts
   */
  getQuotaAlerts(quota: QuotaStatus): Array<{ level: 'warning' | 'critical'; message: string }> {
    const alerts: Array<{ level: 'warning' | 'critical'; message: string }> = [];

    // Storage quota alerts
    if (quota.storagePctUsed >= 95) {
      alerts.push({
        level: 'critical',
        message: `Podejrzenie: używasz ${quota.storagePctUsed.toFixed(1)}% swojej przydzielonej przestrzeni dyskowej.`,
      });
    } else if (quota.storagePctUsed >= 80) {
      alerts.push({
        level: 'warning',
        message: `Ostrzeżenie: używasz ${quota.storagePctUsed.toFixed(1)}% swojej przydzielonej przestrzeni dyskowej.`,
      });
    }

    // Share count alerts
    const sharePctUsed = (quota.shareCount / quota.maxShares) * 100;
    if (sharePctUsed >= 95) {
      alerts.push({
        level: 'critical',
        message: `Podejrzenie: osiągnąłeś ${sharePctUsed.toFixed(1)}% maksymalnej liczby udostępnień.`,
      });
    } else if (sharePctUsed >= 80) {
      alerts.push({
        level: 'warning',
        message: `Ostrzeżenie: osiągnąłeś ${sharePctUsed.toFixed(1)}% maksymalnej liczby udostępnień.`,
      });
    }

    return alerts;
  }

  /**
   * Upgrade license plan
   */
  async upgradePlan(
    ownerKey: string,
    newPlan: string,
    maxShares: number,
    maxFileSizeMb: number,
    maxStorageGb: number,
  ): Promise<void> {
    const license = await this.prisma.shareLicense.findUnique({
      where: { ownerKey },
    });

    if (!license) {
      throw new Error('Licencja nie znaleziona.');
    }

    await this.prisma.shareLicense.update({
      where: { ownerKey },
      data: {
        plan: newPlan,
        maxShares,
        maxFileSizeMb,
        maxStorageGb,
        updatedAt: new Date(),
      },
    });

    await this.prisma.shareAuditLog.create({
      data: {
        licenseId: license.id,
        eventType: 'PLAN_UPGRADED',
        details: JSON.stringify({
          oldPlan: license.plan,
          newPlan,
          newLimits: { maxShares, maxFileSizeMb, maxStorageGb },
        }),
      },
    });
  }

  /**
   * Calculate recommended plan based on usage
   */
  async getRecommendedPlan(quota: QuotaStatus): Promise<string | null> {
    if (quota.storagePctUsed < 80) {
      return null; // Current plan is fine
    }

    // Recommend upgrade based on usage
    const usedGb = quota.usedStorageGb;
    if (usedGb > 50) {
      return 'enterprise';
    } else if (usedGb > 20) {
      return 'professional';
    } else if (usedGb > 5) {
      return 'business';
    }

    return null;
  }
}

export default QuotaService;
