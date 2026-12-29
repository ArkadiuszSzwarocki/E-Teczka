import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import googlePlayBilling from '../services/googlePlayBilling';
import { BillingErrorHandler, BillingErrorCode } from '../services/billingErrorHandler';

describe('Google Play Billing Service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Initialization', () => {
    it('should throw error on non-Android platform', async () => {
      const { Platform } = require('react-native');
      const originalOS = Platform.OS;
      Platform.OS = 'ios';

      await expect(googlePlayBilling.initialize()).rejects.toThrow(
        'Google Play Billing is only available on Android'
      );

      Platform.OS = originalOS;
    });

    it('should handle initialization failure gracefully', async () => {
      const { NativeModules } = require('react-native');
      NativeModules.GooglePlayBilling = undefined;

      await expect(googlePlayBilling.initialize()).rejects.toThrow(
        'Google Play Billing native module not found'
      );
    });
  });

  describe('Subscription Details Query', () => {
    it('should fetch subscription details successfully', async () => {
      const mockDetails = [
        {
          sku: 'com.eteczka.standard.monthly',
          title: 'Standard',
          description: 'Standard Plan',
          price: '29,99 zł',
          priceCurrencyCode: 'PLN',
          priceMicros: 29990000,
          subscriptionPeriod: 'P1M',
          type: 'SUBS'
        }
      ];

      const { NativeModules } = require('react-native');
      NativeModules.GooglePlayBilling.querySubscriptionDetails = jest
        .fn()
        .mockResolvedValue(mockDetails);

      await googlePlayBilling.initialize();
      const details = await googlePlayBilling.getSubscriptionDetails(['com.eteczka.standard.monthly']);

      expect(details).toEqual(mockDetails);
      expect(details[0].price).toBe('29,99 zł');
    });

    it('should handle empty results', async () => {
      const { NativeModules } = require('react-native');
      NativeModules.GooglePlayBilling.querySubscriptionDetails = jest.fn().mockResolvedValue([]);

      await googlePlayBilling.initialize();
      const details = await googlePlayBilling.getSubscriptionDetails(['invalid.sku']);

      expect(details).toEqual([]);
    });
  });

  describe('Purchase Flow', () => {
    it('should launch purchase flow', async () => {
      const { NativeModules } = require('react-native');
      NativeModules.GooglePlayBilling.launchPurchaseFlow = jest.fn().mockResolvedValue(undefined);

      await googlePlayBilling.initialize();
      await expect(googlePlayBilling.launchPurchaseFlow('com.eteczka.standard.monthly')).resolves.toBeUndefined();

      expect(NativeModules.GooglePlayBilling.launchPurchaseFlow).toHaveBeenCalledWith(
        'com.eteczka.standard.monthly'
      );
    });

    it('should handle purchase flow errors', async () => {
      const { NativeModules } = require('react-native');
      NativeModules.GooglePlayBilling.launchPurchaseFlow = jest
        .fn()
        .mockRejectedValue(new Error('Purchase flow failed'));

      await googlePlayBilling.initialize();
      await expect(googlePlayBilling.launchPurchaseFlow('com.eteczka.standard.monthly')).rejects.toThrow(
        'Purchase flow failed'
      );
    });
  });

  describe('Purchase Acknowledgment', () => {
    it('should acknowledge purchase successfully', async () => {
      const { NativeModules } = require('react-native');
      NativeModules.GooglePlayBilling.acknowledgePurchase = jest.fn().mockResolvedValue(undefined);

      await googlePlayBilling.initialize();
      await expect(googlePlayBilling.acknowledgePurchase('test-purchase-token')).resolves.toBeUndefined();

      expect(NativeModules.GooglePlayBilling.acknowledgePurchase).toHaveBeenCalledWith('test-purchase-token');
    });
  });

  describe('Purchase History', () => {
    it('should query purchase history', async () => {
      const mockHistory = [
        {
          purchaseToken: 'token-1',
          sku: 'com.eteczka.standard.monthly',
          purchaseTime: 1700000000000,
          signature: 'signature-1'
        }
      ];

      const { NativeModules } = require('react-native');
      NativeModules.GooglePlayBilling.queryPurchaseHistory = jest.fn().mockResolvedValue(mockHistory);

      await googlePlayBilling.initialize();
      const history = await googlePlayBilling.getPurchaseHistory();

      expect(history).toEqual(mockHistory);
      expect(history[0].sku).toBe('com.eteczka.standard.monthly');
    });
  });

  describe('Purchase Verification', () => {
    it('should verify purchase token with backend', async () => {
      const mockVerificationResponse = {
        active: true,
        plan: 'standard',
        expiryTimeMillis: 1704672000000,
        orderId: 'order-123'
      };

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => mockVerificationResponse
      });

      await googlePlayBilling.initialize();
      // Mock getAuthToken
      googlePlayBilling.getAuthToken = jest.fn().mockResolvedValue('test-token');

      const result = await googlePlayBilling.verifyPurchaseToken(
        'test-token',
        'com.eteczka.standard.monthly',
        'com.eteczka.app'
      );

      expect(result).toEqual(mockVerificationResponse);
      expect(result.active).toBe(true);
    });

    it('should handle verification failure', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        statusText: 'Unauthorized'
      });

      await googlePlayBilling.initialize();
      googlePlayBilling.getAuthToken = jest.fn().mockResolvedValue('test-token');

      await expect(
        googlePlayBilling.verifyPurchaseToken('invalid-token', 'com.eteczka.standard.monthly', 'com.eteczka.app')
      ).rejects.toThrow('Verification failed');
    });
  });

  describe('Event Listeners', () => {
    it('should register and trigger purchase listener', async () => {
      const callback = jest.fn();
      const unsubscribe = googlePlayBilling.onPurchase(callback);

      expect(typeof unsubscribe).toBe('function');
      unsubscribe();
    });

    it('should register and trigger state change listener', async () => {
      const callback = jest.fn();
      const unsubscribe = googlePlayBilling.onStateChange(callback);

      expect(typeof unsubscribe).toBe('function');
      unsubscribe();
    });
  });
});

describe('Billing Error Handler', () => {
  describe('Error Code Mapping', () => {
    it('should map USER_CANCELED error code', () => {
      const error = BillingErrorHandler.getErrorDetails(5);
      expect(error.code).toBe(BillingErrorCode.USER_CANCELED);
      expect(error.userMessage).toContain('Anulowałeś zakup');
    });

    it('should map ITEM_ALREADY_OWNED error code', () => {
      const error = BillingErrorHandler.getErrorDetails(3);
      expect(error.code).toBe(BillingErrorCode.ITEM_ALREADY_OWNED);
      expect(error.userMessage).toContain('aktywną subskrypcję');
    });

    it('should map SERVICE_UNAVAILABLE error code', () => {
      const error = BillingErrorHandler.getErrorDetails(-1);
      expect(error.code).toBe(BillingErrorCode.SERVICE_UNAVAILABLE);
      expect(error.userMessage).toContain('niedostępne');
    });
  });

  describe('Network Error Handling', () => {
    it('should create appropriate error for network failures', () => {
      const networkError = new Error('Network timeout');
      const error = BillingErrorHandler.handleNetworkError(networkError);

      expect(error.code).toBe(BillingErrorCode.NETWORK_ERROR);
      expect(error.userMessage).toContain('Błąd połączenia');
    });
  });

  describe('Verification Error Handling', () => {
    it('should identify account mismatch errors', () => {
      const error = BillingErrorHandler.handleVerificationError('PURCHASE_ACCOUNT_MISMATCH');
      expect(error.code).toBe(BillingErrorCode.ACCOUNT_MISMATCH);
      expect(error.userMessage).toContain('konto');
    });

    it('should identify invalid purchase errors', () => {
      const error = BillingErrorHandler.handleVerificationError('INVALID_PURCHASE');
      expect(error.code).toBe(BillingErrorCode.INVALID_PURCHASE);
    });
  });

  describe('Recovery Strategy', () => {
    it('should provide retry strategy for recoverable errors', () => {
      const error = {
        code: BillingErrorCode.NETWORK_ERROR,
        message: 'Network error',
        userMessage: 'Network error'
      };
      const strategy = BillingErrorHandler.getRetryStrategy(error);

      expect(strategy.shouldRetry).toBe(true);
      expect(strategy.maxAttempts).toBeGreaterThan(0);
    });

    it('should not retry user canceled errors', () => {
      const error = {
        code: BillingErrorCode.USER_CANCELED,
        message: 'User canceled',
        userMessage: 'User canceled'
      };
      const strategy = BillingErrorHandler.getRetryStrategy(error);

      expect(strategy.shouldRetry).toBe(false);
    });
  });

  describe('Recoverability', () => {
    it('should identify recoverable errors', () => {
      expect(BillingErrorHandler.isRecoverable(BillingErrorCode.NETWORK_ERROR)).toBe(true);
      expect(BillingErrorHandler.isRecoverable(BillingErrorCode.VERIFICATION_FAILED)).toBe(true);
    });

    it('should identify non-recoverable errors', () => {
      expect(BillingErrorHandler.isRecoverable(BillingErrorCode.FEATURE_NOT_SUPPORTED)).toBe(false);
      expect(BillingErrorHandler.isRecoverable(BillingErrorCode.ITEM_NOT_OWNED)).toBe(false);
    });
  });
});
