import React from 'react';
import {
  View,
  ScrollView,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  Linking,
  Platform
} from 'react-native';
import { Button } from '../components/Button';
import { Text } from '../components/Text';
import googlePlayBilling, { SubscriptionDetail, BillingState } from '../services/googlePlayBilling';

interface PlanOption {
  id: string;
  label: string;
  sku: string;
}

const PLAN_OPTIONS: PlanOption[] = [
  { id: 'standard', label: 'Standard', sku: 'com.eteczka.standard.monthly' },
  { id: 'premium', label: 'Premium', sku: 'com.eteczka.premium.monthly' },
  { id: 'family', label: 'Rodzinny', sku: 'com.eteczka.family.monthly' },
  { id: 'business', label: 'Firmowy', sku: 'com.eteczka.business.monthly' }
];

export const BillingPurchaseScreen = () => {
  const [loading, setLoading] = React.useState(true);
  const [purchasing, setPurchasing] = React.useState<string | null>(null);
  const [subscriptions, setSubscriptions] = React.useState<SubscriptionDetail[]>([]);
  const [billingState, setBillingState] = React.useState<BillingState>({ connected: false });
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    initializeBilling();
  }, []);

  const initializeBilling = async () => {
    try {
      setLoading(true);
      setError(null);

      // Initialize billing service
      await googlePlayBilling.initialize();

      // Query subscription details
      const skuList = PLAN_OPTIONS.map(plan => plan.sku);
      const details = await googlePlayBilling.getSubscriptionDetails(skuList);
      setSubscriptions(details);

      // Listen for state changes
      const unsubscribe = googlePlayBilling.onStateChange((state: BillingState) => {
        setBillingState(state);
        if (!state.connected) {
          setError('Błąd połączenia z Google Play. Sprawdź połączenie internetowe.');
        } else {
          setError(null);
        }
      });

      return () => unsubscribe();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nie udało się załadować opcji subskrypcji';
      setError(message);
      console.error('Billing initialization error:', err);
    } finally {
      setLoading(false);
    }
  };

  const handlePurchase = async (subscription: SubscriptionDetail) => {
    try {
      setPurchasing(subscription.sku);
      setError(null);

      // Launch the purchase flow
      await googlePlayBilling.launchPurchaseFlow(subscription.sku);

      // Listen for the purchase completion
      const unsubscribe = googlePlayBilling.onPurchase(async (purchase) => {
        try {
          if (purchase.error) {
            setError(purchase.debugMessage || 'Zakup nie powiódł się');
            return;
          }

          if (purchase.purchaseToken) {
            // Verify the purchase with backend
            const verification = await googlePlayBilling.verifyPurchaseToken(
              purchase.purchaseToken,
              subscription.sku,
              'com.eteczka.app' // Replace with actual package name
            );

            if (verification.active) {
              setError(null);
              // Show success feedback
              Alert.alert(
                'Sukces',
                `Subskrypcja ${subscription.title} jest teraz aktywna`,
                [{ text: 'OK', onPress: () => navigation.goBack() }]
              );
            } else {
              setError('Weryfikacja zakupu nie powiodła się');
            }
          }
        } catch (verifyError) {
          const message = verifyError instanceof Error ? verifyError.message : 'Błąd weryfikacji';
          setError(`Błąd weryfikacji zakupu: ${message}`);
        } finally {
          unsubscribe();
          setPurchasing(null);
        }
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nie udało się uruchomić przepływu zakupu';
      setError(message);
      setPurchasing(null);
    }
  };

  if (!billingState.connected && !loading) {
    return (
      <View style={styles.container}>
        <Text style={styles.errorText}>
          Google Play Billing niedostępny. Upewnij się, że masz zainstalowane Google Play Services.
        </Text>
        <Button onPress={initializeBilling} style={styles.button}>
          <Text style={styles.buttonText}>Spróbuj ponownie</Text>
        </Button>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container}>
      <Text style={styles.title}>Wybierz plan subskrypcji</Text>

      {error && (
        <View style={styles.errorContainer}>
          <Text style={styles.errorText}>{error}</Text>
          <Button
            onPress={() => setError(null)}
            style={styles.dismissButton}
          >
            <Text style={styles.buttonText}>Zamknij</Text>
          </Button>
        </View>
      )}

      {loading ? (
        <View style={styles.loaderContainer}>
          <ActivityIndicator size="large" color="#007AFF" />
        </View>
      ) : (
        <FlatList
          scrollEnabled={false}
          data={subscriptions}
          keyExtractor={(item) => item.sku}
          renderItem={({ item }) => (
            <View style={styles.planCard}>
              <Text style={styles.planTitle}>{item.title}</Text>
              <Text style={styles.planDescription}>{item.description}</Text>
              <Text style={styles.planPrice}>{item.price}</Text>
              {item.subscriptionPeriod && (
                <Text style={styles.planPeriod}>Okres: {item.subscriptionPeriod}</Text>
              )}
              <Button
                onPress={() => handlePurchase(item)}
                disabled={purchasing !== null}
                style={[
                  styles.purchaseButton,
                  purchasing === item.sku && styles.purchaseButtonLoading
                ]}
              >
                {purchasing === item.sku ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.buttonText}>Zasubskrybuj</Text>
                )}
              </Button>
            </View>
          )}
        />
      )}

      <View style={styles.footer}>
        <Text style={styles.footerText}>
          Subskrypcje będą odnawiane automatycznie. Możesz anulować w ustawieniach Google Play.
        </Text>
        <Button
          onPress={() => Linking.openURL('https://play.google.com/store/account/subscriptions')}
          style={styles.linkButton}
        >
          <Text style={styles.linkText}>Zarządzaj subskrypcjami</Text>
        </Button>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 16,
    backgroundColor: '#FFF'
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: 16,
    color: '#000'
  },
  errorContainer: {
    backgroundColor: '#FFE5E5',
    borderRadius: 8,
    padding: 12,
    marginBottom: 16,
    borderLeftWidth: 4,
    borderLeftColor: '#E74C3C'
  },
  errorText: {
    color: '#C0392B',
    fontSize: 14,
    marginBottom: 8
  },
  dismissButton: {
    backgroundColor: '#C0392B',
    borderRadius: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignSelf: 'flex-start'
  },
  loaderContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 300
  },
  planCard: {
    backgroundColor: '#F9F9F9',
    borderRadius: 8,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E0E0E0'
  },
  planTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#000',
    marginBottom: 8
  },
  planDescription: {
    fontSize: 14,
    color: '#666',
    marginBottom: 12
  },
  planPrice: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#007AFF',
    marginBottom: 4
  },
  planPeriod: {
    fontSize: 12,
    color: '#999',
    marginBottom: 12
  },
  purchaseButton: {
    backgroundColor: '#007AFF',
    borderRadius: 6,
    paddingVertical: 12,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center'
  },
  purchaseButtonLoading: {
    opacity: 0.6
  },
  buttonText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '600'
  },
  footer: {
    marginTop: 32,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: '#E0E0E0'
  },
  footerText: {
    fontSize: 12,
    color: '#999',
    marginBottom: 12,
    textAlign: 'center'
  },
  linkButton: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: '#007AFF',
    borderRadius: 6,
    paddingVertical: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center'
  },
  linkText: {
    color: '#007AFF',
    fontSize: 14,
    fontWeight: '600'
  }
});
