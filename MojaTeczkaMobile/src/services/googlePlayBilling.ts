import { NativeModules, Platform } from 'react-native';

export interface SubscriptionDetail {
  sku: string;
  title: string;
  description: string;
  price: string;
  priceCurrencyCode: string;
  priceMicros: number;
  subscriptionPeriod: string;
  freeTrialPeriod?: string;
  iconUrl?: string;
  type: string;
}

export interface PurchaseRecord {
  purchaseToken: string;
  sku: string;
  purchaseTime: number;
  signature: string;
}

export interface PurchaseResult {
  purchaseToken?: string;
  orderId?: string;
  sku?: string;
  purchaseTime?: number;
  acknowledged?: boolean;
  isAutoRenewing?: boolean;
  error?: boolean;
  responseCode?: number;
  debugMessage?: string;
}

export interface BillingState {
  connected: boolean;
  responseCode?: number;
  debugMessage?: string;
}

class GooglePlayBillingService {
  private initialized = false;
  private listeners: Map<string, (data: any) => void> = new Map();

  async initialize(): Promise<void> {
    if (this.initialized) return;

    if (Platform.OS !== 'android') {
      throw new Error('Google Play Billing is only available on Android');
    }

    try {
      const { GooglePlayBilling } = NativeModules;
      if (!GooglePlayBilling) {
        throw new Error('Google Play Billing native module not found');
      }

      await GooglePlayBilling.initialize();
      this.initialized = true;
    } catch (error) {
      console.error('Failed to initialize Google Play Billing:', error);
      throw error;
    }
  }

  async getSubscriptionDetails(skuList: string[]): Promise<SubscriptionDetail[]> {
    if (!this.initialized) {
      await this.initialize();
    }

    try {
      const { GooglePlayBilling } = NativeModules;
      const details = await GooglePlayBilling.querySubscriptionDetails(skuList);
      return details || [];
    } catch (error) {
      console.error('Failed to query subscription details:', error);
      throw error;
    }
  }

  async launchPurchaseFlow(subscriptionId: string): Promise<void> {
    if (!this.initialized) {
      await this.initialize();
    }

    try {
      const { GooglePlayBilling } = NativeModules;
      await GooglePlayBilling.launchPurchaseFlow(subscriptionId);
    } catch (error) {
      console.error('Failed to launch purchase flow:', error);
      throw error;
    }
  }

  async acknowledgePurchase(purchaseToken: string): Promise<void> {
    if (!this.initialized) {
      await this.initialize();
    }

    try {
      const { GooglePlayBilling } = NativeModules;
      await GooglePlayBilling.acknowledgePurchase(purchaseToken);
    } catch (error) {
      console.error('Failed to acknowledge purchase:', error);
      throw error;
    }
  }

  async getPurchaseHistory(): Promise<PurchaseRecord[]> {
    if (!this.initialized) {
      await this.initialize();
    }

    try {
      const { GooglePlayBilling } = NativeModules;
      const history = await GooglePlayBilling.queryPurchaseHistory();
      return history || [];
    } catch (error) {
      console.error('Failed to query purchase history:', error);
      throw error;
    }
  }

  /**
   * Verify a purchase token with the backend.
   * This is called after the user completes a purchase to validate it server-side.
   */
  async verifyPurchaseToken(
    purchaseToken: string,
    subscriptionId: string,
    packageName: string
  ): Promise<{ active: boolean; plan: string; expiryTimeMillis: number | null; orderId: string | null }> {
    try {
      const response = await fetch('/api/central-account/google-play/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${await this.getAuthToken()}`
        },
        body: JSON.stringify({
          packageName,
          subscriptionId,
          purchaseToken
        })
      });

      if (!response.ok) {
        throw new Error(`Verification failed: ${response.statusText}`);
      }

      return await response.json();
    } catch (error) {
      console.error('Failed to verify purchase token:', error);
      throw error;
    }
  }

  /**
   * Get the user's authentication token for backend requests.
   * Implement based on your auth system.
   */
  private async getAuthToken(): Promise<string> {
    // TODO: Implement token retrieval based on your auth system
    throw new Error('getAuthToken not implemented');
  }

  /**
   * Register a listener for purchase updates.
   */
  onPurchase(callback: (purchase: PurchaseResult) => void): () => void {
    this.listeners.set('purchase', callback);
    return () => {
      this.listeners.delete('purchase');
    };
  }

  /**
   * Register a listener for connection state changes.
   */
  onStateChange(callback: (state: BillingState) => void): () => void {
    this.listeners.set('stateChange', callback);
    return () => {
      this.listeners.delete('stateChange');
    };
  }

  /**
   * Reconnect to the billing service (called on app resume).
   */
  async reconnect(): Promise<void> {
    if (this.initialized) {
      try {
        const { GooglePlayBilling } = NativeModules;
        await GooglePlayBilling.initialize();
      } catch (error) {
        console.error('Failed to reconnect to billing service:', error);
      }
    }
  }
}

export default new GooglePlayBillingService();
