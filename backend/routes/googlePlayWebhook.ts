import express from 'express';
import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';

export interface RTDNPayload {
  version: string;
  packageName: string;
  eventTimeMillis: string;
  subscriptionNotification?: {
    version: string;
    notificationType: number;
    purchaseToken: string;
    subscriptionId: string;
  };
}

/**
 * Google Play Real-Time Developer Notification (RTDN) webhook handler.
 * Receives real-time subscription events and updates local database.
 * 
 * Setup:
 * 1. In Google Play Console: Settings → Developer account → Cloud Pub/Sub topic
 * 2. Set up Pub/Sub to push to this endpoint
 * 3. Configure RTDN_PUSH_NOTIFICATION_TOPIC environment variable
 */
export function createGooglePlayWebhookRouter(prisma: PrismaClient) {
  const router = express.Router();

  /**
   * Handle Pub/Sub push notification
   * POST /api/billing/google-play/rtdn
   * 
   * Request body (Pub/Sub format):
   * {
   *   "message": {
   *     "data": "base64-encoded-json",
   *     "messageId": "12345",
   *     "publishTime": "2024-01-01T00:00:00Z"
   *   },
   *   "subscription": "projects/my-project/subscriptions/my-subscription"
   * }
   */
  router.post('/google-play/rtdn', async (request, response) => {
    try {
      // Verify Pub/Sub message format
      if (!request.body.message || !request.body.message.data) {
        return response.status(400).json({ error: 'Invalid Pub/Sub message format' });
      }

      // Decode base64 data
      const decodedData = Buffer.from(request.body.message.data, 'base64').toString('utf-8');
      const payload = JSON.parse(decodedData) as RTDNPayload;

      // Verify package name matches configured app
      if (payload.packageName !== process.env.CENTRAL_GOOGLE_PLAY_PACKAGE) {
        return response.status(403).json({ error: 'Package name mismatch' });
      }

      // Process subscription notification
      if (payload.subscriptionNotification) {
        const notification = payload.subscriptionNotification;
        const notificationType = notification.notificationType;

        try {
          await processSubscriptionEvent(prisma, {
            packageName: payload.packageName,
            subscriptionId: notification.subscriptionId,
            purchaseToken: notification.purchaseToken,
            eventType: notificationType,
            eventTimeMillis: parseInt(payload.eventTimeMillis)
          });

          // Log successful processing
          console.log(
            `[RTDN] Processed event ${notificationType} for subscription ${notification.subscriptionId}`
          );
        } catch (error) {
          console.error('[RTDN] Error processing subscription event:', error);
          // Still return 200 to prevent retry, but log the error
        }
      }

      // Always return 200 to acknowledge receipt (Pub/Sub will retry on non-2xx)
      return response.json({ success: true });
    } catch (error) {
      console.error('[RTDN] Webhook error:', error);
      return response.status(400).json({ error: 'Invalid request' });
    }
  });

  return router;
}

/**
 * Process different subscription events
 * See: https://developer.android.com/google/play/billing/rtdn-reference
 */
async function processSubscriptionEvent(
  prisma: PrismaClient,
  event: {
    packageName: string;
    subscriptionId: string;
    purchaseToken: string;
    eventType: number;
    eventTimeMillis: number;
  }
) {
  // Event types from Google Play
  // 1: SUBSCRIPTION_RECOVERED
  // 2: SUBSCRIPTION_RENEWED
  // 3: SUBSCRIPTION_CANCELED
  // 4: SUBSCRIPTION_PURCHASED
  // 5: SUBSCRIPTION_ON_HOLD
  // 6: SUBSCRIPTION_IN_GRACE_PERIOD
  // 7: SUBSCRIPTION_RESTARTED
  // 13: SUBSCRIPTION_PRICE_CHANGE_CONFIRMED
  // 14: SUBSCRIPTION_DEFERRED

  switch (event.eventType) {
    case 2: // SUBSCRIPTION_RENEWED
      await handleSubscriptionRenewal(prisma, event);
      break;

    case 3: // SUBSCRIPTION_CANCELED
      await handleSubscriptionCancellation(prisma, event);
      break;

    case 4: // SUBSCRIPTION_PURCHASED
      await handleSubscriptionPurchased(prisma, event);
      break;

    case 1: // SUBSCRIPTION_RECOVERED
    case 7: // SUBSCRIPTION_RESTARTED
      await handleSubscriptionRecovery(prisma, event);
      break;

    case 5: // SUBSCRIPTION_ON_HOLD
    case 6: // SUBSCRIPTION_IN_GRACE_PERIOD
      // These don't require immediate action but could trigger notifications
      console.log(`[RTDN] Subscription ${event.eventType === 5 ? 'on hold' : 'in grace period'}`);
      break;

    default:
      console.log(`[RTDN] Unhandled event type: ${event.eventType}`);
  }
}

/**
 * Handle subscription renewal - update validity period
 */
async function handleSubscriptionRenewal(
  prisma: PrismaClient,
  event: {
    packageName: string;
    subscriptionId: string;
    purchaseToken: string;
    eventTimeMillis: number;
  }
) {
  // Find the account with this purchase token
  const purchase = await prisma.accountPurchases.findUnique({
    where: { tokenHash: hashToken(event.purchaseToken) },
    include: { account: true }
  });

  if (!purchase) {
    console.warn(`[RTDN] Purchase token not found: ${event.purchaseToken}`);
    return;
  }

  // Trigger a verification refresh via central server
  // The renewal has already occurred on Google Play's side
  // We just mark this purchase for immediate re-verification
  await prisma.accountPurchases.update({
    where: { tokenHash: hashToken(event.purchaseToken) },
    data: { checkedAt: 0 } // Force immediate refresh
  });

  // Record the renewal event
  await recordBillingEvent(prisma, purchase.accountId, event.subscriptionId, 'SUBSCRIPTION_RENEWED', event.eventTimeMillis);
}

/**
 * Handle subscription cancellation - mark inactive
 */
async function handleSubscriptionCancellation(
  prisma: PrismaClient,
  event: {
    packageName: string;
    subscriptionId: string;
    purchaseToken: string;
    eventTimeMillis: number;
  }
) {
  const purchase = await prisma.accountPurchases.findUnique({
    where: { tokenHash: hashToken(event.purchaseToken) },
    include: { account: true }
  });

  if (!purchase) {
    console.warn(`[RTDN] Purchase token not found during cancellation`);
    return;
  }

  // Mark as inactive
  await prisma.accountPurchases.update({
    where: { tokenHash: hashToken(event.purchaseToken) },
    data: { active: false }
  });

  // Check if this was the account's active plan
  const activePlan = await prisma.accountPlans.findUnique({
    where: { accountId: purchase.accountId }
  });

  if (activePlan?.source === 'google_play' && activePlan.plan === event.subscriptionId) {
    // Downgrade to free plan if no other active purchases
    const otherActivePurchases = await prisma.accountPurchases.findFirst({
      where: {
        accountId: purchase.accountId,
        active: true,
        tokenHash: { not: hashToken(event.purchaseToken) }
      }
    });

    if (!otherActivePurchases) {
      await prisma.accountPlans.update({
        where: { accountId: purchase.accountId },
        data: {
          plan: 'free',
          status: 'inactive',
          source: 'google_play',
          updatedAt: new Date()
        }
      });
    }
  }

  await recordBillingEvent(
    prisma,
    purchase.accountId,
    event.subscriptionId,
    'SUBSCRIPTION_CANCELED',
    event.eventTimeMillis
  );
}

/**
 * Handle new subscription purchase
 */
async function handleSubscriptionPurchased(
  prisma: PrismaClient,
  event: {
    packageName: string;
    subscriptionId: string;
    purchaseToken: string;
    eventTimeMillis: number;
  }
) {
  // A purchase event means we should re-verify to get the full details
  // This will be caught by the next refresh cycle
  const purchase = await prisma.accountPurchases.findUnique({
    where: { tokenHash: hashToken(event.purchaseToken) }
  });

  if (purchase) {
    // Force immediate refresh
    await prisma.accountPurchases.update({
      where: { tokenHash: hashToken(event.purchaseToken) },
      data: { checkedAt: 0 }
    });
  }

  await recordBillingEvent(
    prisma,
    purchase?.accountId || 0,
    event.subscriptionId,
    'SUBSCRIPTION_PURCHASED',
    event.eventTimeMillis
  );
}

/**
 * Handle subscription recovery (re-enabled after hold/expiration)
 */
async function handleSubscriptionRecovery(
  prisma: PrismaClient,
  event: {
    packageName: string;
    subscriptionId: string;
    purchaseToken: string;
    eventTimeMillis: number;
  }
) {
  const purchase = await prisma.accountPurchases.findUnique({
    where: { tokenHash: hashToken(event.purchaseToken) }
  });

  if (purchase) {
    // Force immediate refresh to get updated details
    await prisma.accountPurchases.update({
      where: { tokenHash: hashToken(event.purchaseToken) },
      data: { checkedAt: 0, active: true }
    });

    await recordBillingEvent(
      prisma,
      purchase.accountId,
      event.subscriptionId,
      'SUBSCRIPTION_RECOVERED',
      event.eventTimeMillis
    );
  }
}

/**
 * Record billing event in audit trail
 */
async function recordBillingEvent(
  prisma: PrismaClient,
  accountId: number,
  subscriptionId: string,
  status: string,
  eventTimeMillis: number
) {
  const eventId = crypto
    .createHash('sha256')
    .update(`${accountId}:${subscriptionId}:${status}:${eventTimeMillis}`)
    .digest('hex');

  try {
    // Plan name from subscription ID
    const planMap = JSON.parse(process.env.CENTRAL_GOOGLE_PLAY_PRODUCTS || '{}');
    const plan = planMap[subscriptionId] || 'unknown';

    await prisma.accountBillingEvents.create({
      data: {
        id: eventId,
        accountId,
        plan,
        status,
        orderId: null,
        validUntil: new Date(eventTimeMillis),
        occurredAt: new Date()
      }
    });
  } catch (error) {
    // Event might already exist, which is fine
    if (!(error instanceof Error) || !error.message.includes('Unique constraint')) {
      console.error('[RTDN] Error recording billing event:', error);
    }
  }
}

/**
 * Hash a purchase token (same as central server)
 */
function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}
