import express from 'express';
import { PrismaClient } from '@prisma/client';

export interface AdminBillingStats {
  totalSubscribers: number;
  activeSubscriptions: number;
  revenueThisMonth: number;
  subscriptionsByPlan: Record<string, number>;
  expiringSoon: Array<{ accountId: number; plan: string; expiresAt: Date }>;
}

/**
 * Admin billing API for subscription and refund management.
 * Requires admin authentication.
 */
export function createAdminBillingRouter(prisma: PrismaClient) {
  const router = express.Router();

  // Middleware: Verify admin access
  const requireAdmin = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const adminToken = req.headers.authorization?.split(' ')[1];
    if (adminToken !== process.env.ADMIN_BILLING_TOKEN) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    next();
  };

  router.use(requireAdmin);

  /**
   * List all subscriptions with filtering
   * GET /admin/billing/subscriptions?plan=standard&active=true&limit=50&offset=0
   */
  router.get('/subscriptions', async (request, response) => {
    try {
      const { plan, active, limit = '50', offset = '0' } = request.query;
      const take = Math.min(parseInt(limit as string), 1000);
      const skip = parseInt(offset as string);

      const where: any = {};

      if (active !== undefined) {
        where.active = active === 'true';
      }

      if (plan) {
        where.plan = plan;
      }

      const [subscriptions, total] = await Promise.all([
        prisma.accountPurchases.findMany({
          where,
          include: { account: { select: { id: true, publicId: true, email: true } } },
          take,
          skip,
          orderBy: { validUntil: 'desc' }
        }),
        prisma.accountPurchases.count({ where })
      ]);

      response.json({
        subscriptions: subscriptions.map(sub => ({
          accountId: sub.account.id,
          accountPublicId: sub.account.publicId,
          email: sub.account.email,
          plan: sub.plan,
          active: sub.active,
          validUntil: sub.validUntil,
          orderId: sub.orderId,
          productId: sub.productId,
          checkedAt: sub.checkedAt
        })),
        total,
        limit: take,
        offset: skip
      });
    } catch (error) {
      console.error('[Admin Billing] Error listing subscriptions:', error);
      response.status(500).json({ error: 'Failed to list subscriptions' });
    }
  });

  /**
   * Get subscription details for a specific account
   * GET /admin/billing/subscriptions/:accountId
   */
  router.get('/subscriptions/:accountId', async (request, response) => {
    try {
      const accountId = parseInt(request.params.accountId);

      const [subscriptions, billingHistory, currentPlan] = await Promise.all([
        prisma.accountPurchases.findMany({
          where: { accountId },
          orderBy: { checkedAt: 'desc' }
        }),
        prisma.accountBillingEvents.findMany({
          where: { accountId },
          orderBy: { occurredAt: 'desc' },
          take: 50
        }),
        prisma.accountPlans.findUnique({
          where: { accountId }
        })
      ]);

      response.json({
        accountId,
        subscriptions,
        billingHistory,
        currentPlan
      });
    } catch (error) {
      console.error('[Admin Billing] Error getting subscription details:', error);
      response.status(500).json({ error: 'Failed to get subscription details' });
    }
  });

  /**
   * Process a refund for a purchase
   * POST /admin/billing/refund
   * Body: { accountId, orderIds: string[], reason: string }
   */
  router.post('/refund', async (request, response) => {
    try {
      const { accountId, orderIds, reason } = request.body;

      if (!accountId || !orderIds || !Array.isArray(orderIds) || orderIds.length === 0) {
        return response.status(400).json({ error: 'Missing required fields: accountId, orderIds[]' });
      }

      // Find purchases by order IDs
      const purchases = await prisma.accountPurchases.findMany({
        where: {
          accountId,
          orderId: { in: orderIds }
        },
        include: { account: true }
      });

      if (purchases.length === 0) {
        return response.status(404).json({ error: 'No purchases found for the given order IDs' });
      }

      // Create refund requests (would integrate with Google Play Refund API)
      const refunds = await Promise.all(
        purchases.map(purchase =>
          createRefundRequest(prisma, {
            accountId: purchase.accountId,
            orderId: purchase.orderId || '',
            subscriptionId: purchase.productId,
            reason: reason || 'Admin refund',
            initiatedBy: 'admin'
          })
        )
      );

      // Mark purchases as inactive
      await prisma.accountPurchases.updateMany({
        where: { accountId, orderId: { in: orderIds } },
        data: { active: false }
      });

      // Record refund events
      for (const purchase of purchases) {
        await recordRefundEvent(prisma, purchase.accountId, purchase.plan, purchase.orderId || '');
      }

      response.json({
        refundsCreated: refunds.length,
        refunds
      });
    } catch (error) {
      console.error('[Admin Billing] Error processing refund:', error);
      response.status(500).json({ error: 'Failed to process refund' });
    }
  });

  /**
   * Override/set an admin plan for an account
   * POST /admin/billing/plan-override
   * Body: { accountId, plan: "standard|premium|family|business"|"free", validUntil?: ISO8601 }
   */
  router.post('/plan-override', async (request, response) => {
    try {
      const { accountId, plan, validUntil } = request.body;

      if (!accountId || !plan) {
        return response.status(400).json({ error: 'Missing required fields: accountId, plan' });
      }

      const validPlans = ['free', 'standard', 'premium', 'family', 'business'];
      if (!validPlans.includes(plan)) {
        return response.status(400).json({ error: `Invalid plan. Must be one of: ${validPlans.join(', ')}` });
      }

      const updatedPlan = await prisma.accountPlans.upsert({
        where: { accountId },
        create: {
          accountId,
          plan,
          status: plan === 'free' ? 'inactive' : 'active',
          source: 'admin',
          validUntil: validUntil ? new Date(validUntil) : null,
          updatedAt: new Date()
        },
        update: {
          plan,
          status: plan === 'free' ? 'inactive' : 'active',
          source: 'admin',
          validUntil: validUntil ? new Date(validUntil) : null,
          updatedAt: new Date()
        }
      });

      // Record audit event
      await recordAdminActionEvent(prisma, accountId, 'PLAN_OVERRIDE', {
        plan,
        validUntil,
        adminToken: 'redacted'
      });

      response.json({
        success: true,
        updatedPlan
      });
    } catch (error) {
      console.error('[Admin Billing] Error overriding plan:', error);
      response.status(500).json({ error: 'Failed to override plan' });
    }
  });

  /**
   * Get billing statistics
   * GET /admin/billing/stats
   */
  router.get('/stats', async (request, response) => {
    try {
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

      const [totalSubscribers, activeSubscriptions, billingEvents] = await Promise.all([
        prisma.accountPurchases.findMany({
          select: { accountId: true },
          distinct: ['accountId']
        }),
        prisma.accountPurchases.count({
          where: { active: true, validUntil: { gt: now } }
        }),
        prisma.accountBillingEvents.findMany({
          where: { occurredAt: { gte: monthStart } }
        })
      ]);

      // Count by plan
      const subscriptionsByPlan = await prisma.accountPurchases.groupBy({
        by: ['plan'],
        where: { active: true, validUntil: { gt: now } },
        _count: true
      });

      // Find expiring soon (within 7 days)
      const expiringLimit = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      const expiringSoon = await prisma.accountPurchases.findMany({
        where: {
          active: true,
          validUntil: { gte: now, lte: expiringLimit }
        },
        select: { accountId: true, plan: true, validUntil: true },
        orderBy: { validUntil: 'asc' }
      });

      const stats: AdminBillingStats = {
        totalSubscribers: totalSubscribers.length,
        activeSubscriptions,
        revenueThisMonth: calculateRevenueThisMonth(billingEvents),
        subscriptionsByPlan: subscriptionsByPlan.reduce(
          (acc, row) => ({
            ...acc,
            [row.plan]: row._count
          }),
          {}
        ),
        expiringSoon: expiringSoon.slice(0, 10)
      };

      response.json(stats);
    } catch (error) {
      console.error('[Admin Billing] Error calculating stats:', error);
      response.status(500).json({ error: 'Failed to calculate stats' });
    }
  });

  return router;
}

/**
 * Create a refund request (would call Google Play Refund API)
 */
async function createRefundRequest(
  prisma: PrismaClient,
  request: {
    accountId: number;
    orderId: string;
    subscriptionId: string;
    reason: string;
    initiatedBy: string;
  }
) {
  // This would call Google Play's refund API
  // For now, just record the request

  return {
    orderId: request.orderId,
    status: 'requested',
    createdAt: new Date(),
    reason: request.reason
  };
}

/**
 * Record a refund event
 */
async function recordRefundEvent(
  prisma: PrismaClient,
  accountId: number,
  plan: string,
  orderId: string
) {
  const eventId = `refund:${accountId}:${orderId}:${Date.now()}`;

  await prisma.accountBillingEvents.create({
    data: {
      id: eventId,
      accountId,
      plan,
      status: 'REFUND_ISSUED',
      orderId,
      validUntil: new Date(),
      occurredAt: new Date()
    }
  });
}

/**
 * Record admin action for audit
 */
async function recordAdminActionEvent(
  prisma: PrismaClient,
  accountId: number,
  action: string,
  details: any
) {
  const eventId = `admin:${accountId}:${action}:${Date.now()}`;

  await prisma.accountBillingEvents.create({
    data: {
      id: eventId,
      accountId,
      plan: 'admin',
      status: `ADMIN_${action}`,
      orderId: null,
      validUntil: new Date(),
      occurredAt: new Date()
    }
  });
}

/**
 * Calculate revenue this month
 */
function calculateRevenueThisMonth(events: any[]): number {
  // This would aggregate actual revenue from billing events
  // For now, placeholder
  return 0;
}
