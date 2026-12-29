import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { PrismaClient } from '@prisma/client';
import ShareLicenseService from '../services/shareLicenseService';

describe('ShareLicenseService', () => {
  let prisma: PrismaClient;
  let licenseService: ShareLicenseService;
  let testLicenseId: number;
  let testOwnerKey = `test-owner-${Date.now()}`;

  before(async () => {
    prisma = new PrismaClient();
    licenseService = new ShareLicenseService(prisma);

    // Create test license
    const license = await prisma.shareLicense.create({
      data: {
        ownerKey: testOwnerKey,
        plan: 'pro',
        status: 'active',
        maxShares: 50,
        maxFileSizeMb: 100,
        maxStorageGb: 10,
        rateLimit: 100,
        rateLimitWindow: 3600,
        expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      },
    });
    testLicenseId = license.id;
  });

  after(async () => {
    await prisma.shareAuditLog.deleteMany({ where: { licenseId: testLicenseId } });
    await prisma.shareRecord.deleteMany({ where: { licenseId: testLicenseId } });
    await prisma.shareLicense.delete({ where: { id: testLicenseId } });
    await prisma.$disconnect();
  });

  describe('License Verification', () => {
    it('should verify a valid active license', async () => {
      const result = await licenseService.checkLicense(testOwnerKey);
      assert.strictEqual(result.valid, true);
      assert.strictEqual(result.license?.status, 'active');
      assert.strictEqual(result.license?.plan, 'pro');
    });

    it('should reject non-existent license', async () => {
      const result = await licenseService.checkLicense('non-existent-key');
      assert.strictEqual(result.valid, false);
      assert.ok(result.error);
    });

    it('should reject expired license', async () => {
      const expiredOwnerKey = `expired-${Date.now()}`;
      await prisma.shareLicense.create({
        data: {
          ownerKey: expiredOwnerKey,
          plan: 'free',
          status: 'active',
          expiresAt: new Date(Date.now() - 1000), // Expired
        },
      });

      const result = await licenseService.checkLicense(expiredOwnerKey);
      assert.strictEqual(result.valid, false);
      assert.ok(result.error?.includes('wygasł'));

      await prisma.shareLicense.delete({ where: { ownerKey: expiredOwnerKey } });
    });

    it('should reject suspended license', async () => {
      const suspendedOwnerKey = `suspended-${Date.now()}`;
      await prisma.shareLicense.create({
        data: {
          ownerKey: suspendedOwnerKey,
          plan: 'free',
          status: 'suspended',
        },
      });

      const result = await licenseService.checkLicense(suspendedOwnerKey);
      assert.strictEqual(result.valid, false);

      await prisma.shareLicense.delete({ where: { ownerKey: suspendedOwnerKey } });
    });
  });

  describe('Share Count Limits', () => {
    it('should reject creating share when at max limit', async () => {
      const limitedOwnerKey = `limited-${Date.now()}`;
      const license = await prisma.shareLicense.create({
        data: {
          ownerKey: limitedOwnerKey,
          plan: 'free',
          maxShares: 1,
          maxStorageGb: 100,
        },
      });

      // Create one share to reach limit
      await prisma.shareRecord.create({
        data: {
          id: `share-${Date.now()}`,
          licenseId: license.id,
          storageRef: 's3://test',
          fileSizeBytes: 1024,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      const result = await licenseService.checkLicense(limitedOwnerKey);
      assert.strictEqual(result.valid, false);
      assert.ok(result.error?.includes('limit'));

      await prisma.shareRecord.deleteMany({ where: { licenseId: license.id } });
      await prisma.shareLicense.delete({ where: { id: license.id } });
    });
  });

  describe('File Size Limits', () => {
    it('should allow file within size limit', async () => {
      const result = await licenseService.checkFileSize(testOwnerKey, 50 * 1024 * 1024); // 50 MB
      assert.strictEqual(result.allowed, true);
    });

    it('should reject file exceeding size limit', async () => {
      const result = await licenseService.checkFileSize(testOwnerKey, 200 * 1024 * 1024); // 200 MB > 100 MB limit
      assert.strictEqual(result.allowed, false);
      assert.ok(result.error?.includes('przekracza'));
    });

    it('should check storage quota', async () => {
      // Fill up most of the quota
      const result = await licenseService.checkFileSize(testOwnerKey, 9.5 * 1024 * 1024 * 1024); // 9.5 GB
      assert.strictEqual(result.allowed, true);

      // Adding 2 GB should fail
      const result2 = await licenseService.checkFileSize(testOwnerKey, 2 * 1024 * 1024 * 1024); // 2 GB
      assert.strictEqual(result2.allowed, false);
    });
  });

  describe('Share Registration and Revocation', () => {
    it('should register a share and update storage', async () => {
      const shareId = `test-share-${Date.now()}`;
      const fileSizeBytes = 10 * 1024 * 1024; // 10 MB

      await licenseService.registerShare(
        testOwnerKey,
        shareId,
        fileSizeBytes,
        'application/pdf',
        false,
        false,
        3600,
      );

      const license = await prisma.shareLicense.findUnique({
        where: { ownerKey: testOwnerKey },
      });

      assert.ok(license?.currentStorageGb > 0);

      const share = await prisma.shareRecord.findUnique({
        where: { id: shareId },
      });
      assert.ok(share);
      assert.strictEqual(share?.fileSizeBytes, fileSizeBytes);

      await prisma.shareRecord.delete({ where: { id: shareId } });
    });

    it('should revoke a share and free storage', async () => {
      const shareId = `revoke-share-${Date.now()}`;
      const fileSizeBytes = 20 * 1024 * 1024; // 20 MB

      await licenseService.registerShare(testOwnerKey, shareId, fileSizeBytes, 'application/pdf');

      const licenseBefore = await prisma.shareLicense.findUnique({
        where: { ownerKey: testOwnerKey },
      });
      const storageBefore = licenseBefore?.currentStorageGb || 0;

      await licenseService.revokeShare(shareId);

      const licenseAfter = await prisma.shareLicense.findUnique({
        where: { ownerKey: testOwnerKey },
      });
      const storageAfter = licenseAfter?.currentStorageGb || 0;

      assert.ok(storageAfter < storageBefore);

      const share = await prisma.shareRecord.findUnique({
        where: { id: shareId },
      });
      assert.ok(share?.revokedAt);
    });

    it('should revoke all shares when revoking license', async () => {
      const revokeOwnerKey = `revoke-license-${Date.now()}`;
      const license = await prisma.shareLicense.create({
        data: {
          ownerKey: revokeOwnerKey,
          plan: 'pro',
          maxStorageGb: 100,
        },
      });

      const share1Id = `share-revoke-1-${Date.now()}`;
      const share2Id = `share-revoke-2-${Date.now()}`;

      await prisma.shareRecord.createMany({
        data: [
          {
            id: share1Id,
            licenseId: license.id,
            storageRef: 's3://test1',
            fileSizeBytes: 10 * 1024 * 1024,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
          {
            id: share2Id,
            licenseId: license.id,
            storageRef: 's3://test2',
            fileSizeBytes: 20 * 1024 * 1024,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        ],
      });

      await licenseService.revokeLicense(revokeOwnerKey, 'Test revocation');

      const shares = await prisma.shareRecord.findMany({
        where: { licenseId: license.id },
      });

      for (const share of shares) {
        assert.ok(share.revokedAt);
      }

      const updatedLicense = await prisma.shareLicense.findUnique({
        where: { id: license.id },
      });
      assert.strictEqual(updatedLicense?.status, 'revoked');

      await prisma.shareAuditLog.deleteMany({ where: { licenseId: license.id } });
      await prisma.shareRecord.deleteMany({ where: { licenseId: license.id } });
      await prisma.shareLicense.delete({ where: { id: license.id } });
    });
  });

  describe('Rate Limiting', () => {
    it('should allow requests within rate limit', async () => {
      const result1 = await licenseService.checkRateLimit(testOwnerKey);
      assert.strictEqual(result1.allowed, true);

      const result2 = await licenseService.checkRateLimit(testOwnerKey);
      assert.strictEqual(result2.allowed, true);
    });

    it('should track remaining requests', async () => {
      const result = await licenseService.checkRateLimit(testOwnerKey);
      assert.ok(result.remaining !== undefined);
      assert.ok(result.remaining > 0);
    });
  });

  describe('Audit Logging', () => {
    it('should log audit events', async () => {
      const shareId = `audit-share-${Date.now()}`;
      await licenseService.logAuditEvent(
        testOwnerKey,
        'TEST_EVENT',
        shareId,
        { test: true },
        '127.0.0.1',
        'Mozilla/5.0',
      );

      const logs = await prisma.shareAuditLog.findMany({
        where: {
          licenseId: testLicenseId,
          eventType: 'TEST_EVENT',
        },
      });

      assert.ok(logs.length > 0);
      assert.strictEqual(logs[0].shareId, shareId);
      assert.strictEqual(logs[0].ipAddress, '127.0.0.1');
    });
  });

  describe('Share Cleanup', () => {
    it('should cleanup expired shares', async () => {
      const expiredShareId = `expired-share-${Date.now()}`;
      const expiryTime = new Date(Date.now() - 1000); // Already expired

      await prisma.shareRecord.create({
        data: {
          id: expiredShareId,
          licenseId: testLicenseId,
          storageRef: 's3://expired',
          fileSizeBytes: 5 * 1024 * 1024,
          expiresAt: expiryTime,
        },
      });

      const cleanedCount = await licenseService.cleanupExpiredShares();
      assert.ok(cleanedCount > 0);

      const share = await prisma.shareRecord.findUnique({
        where: { id: expiredShareId },
      });
      assert.ok(share?.revokedAt);
    });
  });
});
