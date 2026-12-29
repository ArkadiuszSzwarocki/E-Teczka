import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import request from 'supertest';
import { createGooglePlayWebhookRouter } from '../routes/googlePlayWebhook';
import { createAdminBillingRouter } from '../routes/adminBilling';

// Mock Prisma
const mockPrisma = {
  accountPurchases: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  accountPlans: {
    findUnique: jest.fn(),
    update: jest.fn(),
    upsert: jest.fn(),
  },
  accountBillingEvents: {
    findMany: jest.fn(),
    create: jest.fn(),
  },
  accounts: {
    findUnique: jest.fn(),
  },
};

describe('Google Play Billing Integration Tests', () => {
  let app: any;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('RTDN Webhook Receiver', () => {
    beforeEach(() => {
      const express = require('express');
      app = express();
      app.use(express.json());
      app.use(createGooglePlayWebhookRouter(mockPrisma));
    });

    it('should process subscription purchased event', async () => {
      const pubsubMessage = {
        message: {
          data: Buffer.from(
            JSON.stringify({
              version: '1.0',
              packageName: process.env.CENTRAL_GOOGLE_PLAY_PACKAGE || 'com.eteczka.app',
              eventTimeMillis: Date.now().toString(),
              subscriptionNotification: {
                version: '1.0',
                notificationType: 4, // SUBSCRIPTION_PURCHASED
                purchaseToken: 'test-token',
                subscriptionId: 'com.eteczka.standard.monthly',
              },
            })
          ).toString('base64'),
          messageId: '12345',
        },
      };

      mockPrisma.accountPurchases.findUnique.mockResolvedValue({
        accountId: 1,
        productId: 'com.eteczka.standard.monthly',
        active: false,
        checkedAt: 0,
      });

      mockPrisma.accountPurchases.update.mockResolvedValue({});
      mockPrisma.accountBillingEvents.create.mockResolvedValue({});

      const response = await request(app)
        .post('/google-play/rtdn')
        .send(pubsubMessage);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(mockPrisma.accountBillingEvents.create).toHaveBeenCalled();
    });

    it('should handle subscription renewed event', async () => {
      const pubsubMessage = {
        message: {
          data: Buffer.from(
            JSON.stringify({
              version: '1.0',
              packageName: process.env.CENTRAL_GOOGLE_PLAY_PACKAGE || 'com.eteczka.app',
              eventTimeMillis: Date.now().toString(),
              subscriptionNotification: {
                version: '1.0',
                notificationType: 2, // SUBSCRIPTION_RENEWED
                purchaseToken: 'test-token',
                subscriptionId: 'com.eteczka.premium.monthly',
              },
            })
          ).toString('base64'),
          messageId: '12346',
        },
      };

      mockPrisma.accountPurchases.findUnique.mockResolvedValue({
        accountId: 2,
        productId: 'com.eteczka.premium.monthly',
        active: true,
        checkedAt: Date.now(),
      });

      mockPrisma.accountPurchases.update.mockResolvedValue({});
      mockPrisma.accountBillingEvents.create.mockResolvedValue({});

      const response = await request(app)
        .post('/google-play/rtdn')
        .send(pubsubMessage);

      expect(response.status).toBe(200);
      expect(mockPrisma.accountPurchases.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ checkedAt: 0 }),
        })
      );
    });

    it('should handle subscription canceled event', async () => {
      const pubsubMessage = {
        message: {
          data: Buffer.from(
            JSON.stringify({
              version: '1.0',
              packageName: process.env.CENTRAL_GOOGLE_PLAY_PACKAGE || 'com.eteczka.app',
              eventTimeMillis: Date.now().toString(),
              subscriptionNotification: {
                version: '1.0',
                notificationType: 3, // SUBSCRIPTION_CANCELED
                purchaseToken: 'test-token',
                subscriptionId: 'com.eteczka.family.monthly',
              },
            })
          ).toString('base64'),
          messageId: '12347',
        },
      };

      mockPrisma.accountPurchases.findUnique.mockResolvedValue({
        accountId: 3,
        productId: 'com.eteczka.family.monthly',
        active: true,
      });

      mockPrisma.accountPlans.findUnique.mockResolvedValue({
        accountId: 3,
        source: 'google_play',
        plan: 'family',
      });

      mockPrisma.accountPurchases.findFirst.mockResolvedValue(null);
      mockPrisma.accountPurchases.update.mockResolvedValue({});
      mockPrisma.accountPlans.update.mockResolvedValue({});
      mockPrisma.accountBillingEvents.create.mockResolvedValue({});

      const response = await request(app)
        .post('/google-play/rtdn')
        .send(pubsubMessage);

      expect(response.status).toBe(200);
      expect(mockPrisma.accountPlans.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ plan: 'free', status: 'inactive' }),
        })
      );
    });

    it('should reject invalid package name', async () => {
      const pubsubMessage = {
        message: {
          data: Buffer.from(
            JSON.stringify({
              version: '1.0',
              packageName: 'com.different.app',
              eventTimeMillis: Date.now().toString(),
              subscriptionNotification: {
                notificationType: 4,
                purchaseToken: 'test-token',
                subscriptionId: 'com.eteczka.standard.monthly',
              },
            })
          ).toString('base64'),
          messageId: '12348',
        },
      };

      const response = await request(app)
        .post('/google-play/rtdn')
        .send(pubsubMessage);

      expect(response.status).toBe(403);
      expect(response.body.error).toContain('Package name mismatch');
    });

    it('should handle malformed Pub/Sub message', async () => {
      const response = await request(app)
        .post('/google-play/rtdn')
        .send({ invalid: 'message' });

      expect(response.status).toBe(400);
    });
  });

  describe('Admin Billing API', () => {
    beforeEach(() => {
      const express = require('express');
      app = express();
      app.use(express.json());
      
      // Add middleware to verify admin token
      app.use((req: any, res: any, next: any) => {
        const adminToken = req.headers.authorization?.split(' ')[1];
        if (adminToken !== 'valid-admin-token') {
          return res.status(403).json({ error: 'Unauthorized' });
        }
        next();
      });

      app.use(createAdminBillingRouter(mockPrisma));
    });

    it('should list subscriptions with pagination', async () => {
      mockPrisma.accountPurchases.findMany.mockResolvedValue([
        {
          plan: 'standard',
          active: true,
          validUntil: new Date(),
          account: { id: 1, publicId: 'user1', email: 'user@example.com' },
        },
      ]);

      mockPrisma.accountPurchases.count.mockResolvedValue(1);

      const response = await request(app)
        .get('/subscriptions?limit=10&offset=0')
        .set('Authorization', 'Bearer valid-admin-token');

      expect(response.status).toBe(200);
      expect(response.body.subscriptions).toHaveLength(1);
      expect(response.body.total).toBe(1);
    });

    it('should filter subscriptions by plan', async () => {
      mockPrisma.accountPurchases.findMany.mockResolvedValue([
        {
          plan: 'premium',
          active: true,
          validUntil: new Date(),
          account: { id: 2, publicId: 'user2', email: 'premium@example.com' },
        },
      ]);

      mockPrisma.accountPurchases.count.mockResolvedValue(1);

      const response = await request(app)
        .get('/subscriptions?plan=premium')
        .set('Authorization', 'Bearer valid-admin-token');

      expect(response.status).toBe(200);
      expect(mockPrisma.accountPurchases.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ plan: 'premium' }),
        })
      );
    });

    it('should process refund', async () => {
      mockPrisma.accountPurchases.findMany.mockResolvedValue([
        {
          accountId: 1,
          productId: 'com.eteczka.standard.monthly',
          orderId: 'order-123',
          plan: 'standard',
          account: { id: 1, publicId: 'user1' },
        },
      ]);

      mockPrisma.accountPurchases.updateMany.mockResolvedValue({ modifiedCount: 1 });
      mockPrisma.accountBillingEvents.create.mockResolvedValue({});

      const response = await request(app)
        .post('/refund')
        .set('Authorization', 'Bearer valid-admin-token')
        .send({
          accountId: 1,
          orderIds: ['order-123'],
          reason: 'User request',
        });

      expect(response.status).toBe(200);
      expect(response.body.refundsCreated).toBe(1);
      expect(mockPrisma.accountPurchases.updateMany).toHaveBeenCalled();
    });

    it('should override plan', async () => {
      mockPrisma.accountPlans.upsert.mockResolvedValue({
        accountId: 1,
        plan: 'premium',
        source: 'admin',
        status: 'active',
      });

      mockPrisma.accountBillingEvents.create.mockResolvedValue({});

      const response = await request(app)
        .post('/plan-override')
        .set('Authorization', 'Bearer valid-admin-token')
        .send({
          accountId: 1,
          plan: 'premium',
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.updatedPlan.plan).toBe('premium');
    });

    it('should validate plan override input', async () => {
      const response = await request(app)
        .post('/plan-override')
        .set('Authorization', 'Bearer valid-admin-token')
        .send({
          accountId: 1,
          plan: 'invalid-plan',
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('Invalid plan');
    });

    it('should reject unauthorized requests', async () => {
      const response = await request(app)
        .get('/subscriptions')
        .set('Authorization', 'Bearer invalid-token');

      expect(response.status).toBe(403);
    });

    it('should get billing statistics', async () => {
      mockPrisma.accountPurchases.findMany.mockResolvedValue([
        { accountId: 1 },
        { accountId: 2 },
      ]);

      mockPrisma.accountPurchases.count.mockResolvedValue(2);

      mockPrisma.accountPurchases.groupBy.mockResolvedValue([
        { plan: 'standard', _count: 1 },
        { plan: 'premium', _count: 1 },
      ]);

      mockPrisma.accountPurchases.findMany.mockResolvedValueOnce([
        {
          accountId: 1,
          plan: 'premium',
          validUntil: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      ]);

      const response = await request(app)
        .get('/stats')
        .set('Authorization', 'Bearer valid-admin-token');

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('totalSubscribers');
      expect(response.body).toHaveProperty('activeSubscriptions');
      expect(response.body).toHaveProperty('subscriptionsByPlan');
    });
  });

  describe('End-to-End Purchase Flow', () => {
    it('should handle complete purchase to license provisioning', async () => {
      // 1. User makes purchase on device
      const purchaseToken = 'test-purchase-token-123';
      const accountId = 1;
      const subscriptionId = 'com.eteczka.premium.monthly';

      // 2. Backend verifies purchase
      mockPrisma.accountPurchases.findUnique.mockResolvedValue(null);
      mockPrisma.accountPurchases.create.mockResolvedValue({
        tokenHash: 'hashed-token',
        accountId,
        plan: 'premium',
        active: true,
        validUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      });

      // 3. Backend updates account plan
      mockPrisma.accountPlans.upsert.mockResolvedValue({
        accountId,
        plan: 'premium',
        status: 'active',
        source: 'google_play',
      });

      // 4. Backend records billing event
      mockPrisma.accountBillingEvents.create.mockResolvedValue({
        id: 'event-123',
        accountId,
        plan: 'premium',
        status: 'SUBSCRIPTION_STATE_ACTIVE',
      });

      // Verify all operations completed
      expect(mockPrisma.accountPurchases.create).toHaveBeenCalled();
      expect(mockPrisma.accountPlans.upsert).toHaveBeenCalled();
      expect(mockPrisma.accountBillingEvents.create).toHaveBeenCalled();
    });
  });
});
