/**
 * Billing error handler with user-friendly messages and recovery procedures.
 */

export enum BillingErrorCode {
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
  BILLING_UNAVAILABLE = 'BILLING_UNAVAILABLE',
  ITEM_UNAVAILABLE = 'ITEM_UNAVAILABLE',
  ITEM_ALREADY_OWNED = 'ITEM_ALREADY_OWNED',
  USER_CANCELED = 'USER_CANCELED',
  FEATURE_NOT_SUPPORTED = 'FEATURE_NOT_SUPPORTED',
  DEVELOPER_ERROR = 'DEVELOPER_ERROR',
  ERROR = 'ERROR',
  ITEM_NOT_OWNED = 'ITEM_NOT_OWNED',
  NETWORK_ERROR = 'NETWORK_ERROR',
  VERIFICATION_FAILED = 'VERIFICATION_FAILED',
  ACCOUNT_MISMATCH = 'ACCOUNT_MISMATCH',
  INVALID_PURCHASE = 'INVALID_PURCHASE',
  UNKNOWN = 'UNKNOWN'
}

export interface BillingError {
  code: BillingErrorCode;
  message: string;
  userMessage: string;
  recoveryAction?: () => Promise<void>;
  recoveryLabel?: string;
}

export class BillingErrorHandler {
  /**
   * Map Google Play response codes to user-friendly messages
   */
  static getErrorDetails(responseCode: number, debugMessage?: string): BillingError {
    switch (responseCode) {
      case -1:
        return {
          code: BillingErrorCode.SERVICE_UNAVAILABLE,
          message: 'Service unavailable',
          userMessage: 'Google Play Services niedostępne. Sprawdź połączenie internetowe i spróbuj ponownie.'
        };

      case 1:
        return {
          code: BillingErrorCode.BILLING_UNAVAILABLE,
          message: 'Billing unavailable',
          userMessage: 'Rozliczenia są niedostępne na tym urządzeniu. Upewnij się, że masz zainstalowane Google Play Services.'
        };

      case 2:
        return {
          code: BillingErrorCode.ITEM_UNAVAILABLE,
          message: 'Item unavailable',
          userMessage: 'Ten plan subskrypcji jest chwilowo niedostępny. Spróbuj ponownie za chwilę.'
        };

      case 3:
        return {
          code: BillingErrorCode.ITEM_ALREADY_OWNED,
          message: 'Item already owned',
          userMessage: 'Masz już aktywną subskrypcję tego planu. Zarządzaj nią w ustawieniach Google Play.'
        };

      case 4:
        return {
          code: BillingErrorCode.ITEM_NOT_OWNED,
          message: 'Item not owned',
          userMessage: 'Nie posiadasz subskrypcji do tego produktu.'
        };

      case 5:
        return {
          code: BillingErrorCode.USER_CANCELED,
          message: 'User canceled',
          userMessage: 'Anulowałeś zakup. Jeśli zmienisz zdanie, spróbuj ponownie.',
          recoveryLabel: 'Spróbuj ponownie'
        };

      case 6:
        return {
          code: BillingErrorCode.FEATURE_NOT_SUPPORTED,
          message: 'Feature not supported',
          userMessage: 'Funkcja rozliczeń nie jest obsługiwana na tym urządzeniu.'
        };

      case 7:
        return {
          code: BillingErrorCode.DEVELOPER_ERROR,
          message: 'Developer error',
          userMessage: 'Błąd aplikacji. Skontaktuj się z obsługą aplikacji.',
          debugMessage: debugMessage || 'Developer configuration error'
        };

      case 8:
        return {
          code: BillingErrorCode.ERROR,
          message: 'Error',
          userMessage: 'Błąd podczas przetwarzania zakupu. Spróbuj ponownie.',
          recoveryLabel: 'Spróbuj ponownie'
        };

      default:
        return {
          code: BillingErrorCode.UNKNOWN,
          message: `Unknown error code: ${responseCode}`,
          userMessage: 'Nieznany błąd. Spróbuj ponownie lub skontaktuj się z obsługą.',
          recoveryLabel: 'Spróbuj ponownie'
        };
    }
  }

  /**
   * Handle network-related errors
   */
  static handleNetworkError(error: Error): BillingError {
    return {
      code: BillingErrorCode.NETWORK_ERROR,
      message: error.message,
      userMessage: 'Błąd połączenia. Sprawdź swoją sieć i spróbuj ponownie.',
      recoveryLabel: 'Spróbuj ponownie'
    };
  }

  /**
   * Handle verification errors
   */
  static handleVerificationError(error: string): BillingError {
    if (error.includes('ACCOUNT_MISMATCH')) {
      return {
        code: BillingErrorCode.ACCOUNT_MISMATCH,
        message: 'Account mismatch',
        userMessage: 'Zmieniłeś konto. Upewnij się, że jesteś zalogowany na właściwe konto Gmail.',
        recoveryLabel: 'Zaloguj się ponownie'
      };
    }

    if (error.includes('INVALID_PURCHASE')) {
      return {
        code: BillingErrorCode.INVALID_PURCHASE,
        message: 'Invalid purchase',
        userMessage: 'Zakup nie jest ważny. Spróbuj ponownie lub skontaktuj się z obsługą.'
      };
    }

    if (error.includes('PURCHASE_NOT_VERIFIED')) {
      return {
        code: BillingErrorCode.VERIFICATION_FAILED,
        message: 'Purchase verification failed',
        userMessage: 'Weryfikacja zakupu nie powiodła się. Sprawdź połączenie i spróbuj ponownie.',
        recoveryLabel: 'Spróbuj ponownie'
      };
    }

    return {
      code: BillingErrorCode.VERIFICATION_FAILED,
      message: `Verification error: ${error}`,
      userMessage: 'Błąd weryfikacji. Spróbuj ponownie.'
    };
  }

  /**
   * Check if error is recoverable
   */
  static isRecoverable(errorCode: BillingErrorCode): boolean {
    return [
      BillingErrorCode.SERVICE_UNAVAILABLE,
      BillingErrorCode.USER_CANCELED,
      BillingErrorCode.ERROR,
      BillingErrorCode.NETWORK_ERROR,
      BillingErrorCode.VERIFICATION_FAILED,
      BillingErrorCode.ACCOUNT_MISMATCH
    ].includes(errorCode);
  }

  /**
   * Determine retry strategy based on error
   */
  static getRetryStrategy(error: BillingError): {
    shouldRetry: boolean;
    delayMs: number;
    maxAttempts: number;
  } {
    switch (error.code) {
      case BillingErrorCode.SERVICE_UNAVAILABLE:
      case BillingErrorCode.ITEM_UNAVAILABLE:
        return { shouldRetry: true, delayMs: 3000, maxAttempts: 3 };

      case BillingErrorCode.NETWORK_ERROR:
        return { shouldRetry: true, delayMs: 2000, maxAttempts: 2 };

      case BillingErrorCode.VERIFICATION_FAILED:
        return { shouldRetry: true, delayMs: 1000, maxAttempts: 1 };

      case BillingErrorCode.USER_CANCELED:
      case BillingErrorCode.ACCOUNT_MISMATCH:
        return { shouldRetry: false, delayMs: 0, maxAttempts: 0 };

      default:
        return { shouldRetry: false, delayMs: 0, maxAttempts: 0 };
    }
  }
}
