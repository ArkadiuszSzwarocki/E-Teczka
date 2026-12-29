package com.eteczka.googleplaybilling

import android.app.Activity
import android.content.Context
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.PurchaseHistoryResponseListener
import com.android.billingclient.api.PurchaseHistoryRecord
import com.android.billingclient.api.SkuDetailsParams
import com.android.billingclient.api.AcknowledgePurchaseParams
import com.android.billingclient.api.Purchase
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Google Play Billing module for handling in-app subscriptions and purchases.
 * Integrates with Expo modules API for React Native interoperability.
 */
class GooglePlayBillingModule(context: Context) : PurchasesUpdatedListener {
  private var billingClient: BillingClient? = null
  private val scope = CoroutineScope(Dispatchers.Main)
  private var currentActivity: Activity? = null
  private var purchaseCallback: ((Map<String, Any?>) -> Unit)? = null
  private var stateCallback: ((Map<String, Any>) -> Unit)? = null

  init {
    initializeBillingClient(context)
  }

  /**
   * Initialize BillingClient and establish connection to Google Play Services.
   */
  private fun initializeBillingClient(context: Context) {
    if (billingClient != null) return

    billingClient = BillingClient.newBuilder(context)
      .setListener(this)
      .enablePendingPurchases()
      .build()

    startBillingConnection()
  }

  /**
   * Establish connection to Google Play Billing Service.
   * Triggers stateCallback with connection status.
   */
  private fun startBillingConnection() {
    billingClient?.startConnection(object : BillingClientStateListener {
      override fun onBillingSetupFinished(billingResult: BillingResult) {
        stateCallback?.invoke(mapOf(
          "connected" to (billingResult.responseCode == BillingResponseCode.OK),
          "responseCode" to billingResult.responseCode,
          "debugMessage" to (billingResult.debugMessage ?: "")
        ))
      }

      override fun onBillingServiceDisconnected() {
        stateCallback?.invoke(mapOf(
          "connected" to false,
          "debugMessage" to "Billing service disconnected"
        ))
      }
    })
  }

  /**
   * Reconnect to billing service (called on activity resume).
   */
  fun reconnect() {
    if (billingClient?.isReady == false) {
      startBillingConnection()
    }
  }

  /**
   * Fetch subscription details from Google Play Console.
   */
  fun querySubscriptionDetails(
    skuList: List<String>,
    onSuccess: (List<Map<String, Any?>>) -> Unit,
    onError: (String) -> Unit
  ) {
    scope.launch {
      try {
        if (billingClient?.isReady != true) {
          onError("Billing client not ready")
          return@launch
        }

        val params = SkuDetailsParams.newBuilder()
          .setSkusList(skuList)
          .setType(BillingClient.SkuType.SUBS)
          .build()

        billingClient?.querySkuDetailsAsync(params) { billingResult, skuDetailsList ->
          if (billingResult.responseCode == BillingResponseCode.OK && skuDetailsList != null) {
            val details = skuDetailsList.map { sku ->
              mapOf(
                "sku" to sku.sku,
                "title" to sku.title,
                "description" to sku.description,
                "price" to sku.price,
                "priceCurrencyCode" to sku.priceCurrencyCode,
                "priceMicros" to sku.priceAmountMicros,
                "subscriptionPeriod" to sku.subscriptionPeriod,
                "freeTrialPeriod" to sku.freeTrialPeriod,
                "iconUrl" to sku.iconUrl,
                "type" to sku.type
              )
            }
            onSuccess(details)
          } else {
            onError("Failed to query subscription details: ${billingResult.debugMessage}")
          }
        }
      } catch (e: Exception) {
        onError("Exception querying subscription details: ${e.message}")
      }
    }
  }

  /**
   * Initiate purchase flow for a subscription.
   * Must be called from an Activity context.
   */
  fun launchPurchaseFlow(
    activity: Activity,
    subscriptionId: String,
    onError: (String) -> Unit
  ) {
    scope.launch {
      try {
        if (billingClient?.isReady != true) {
          onError("Billing client not ready")
          return@launch
        }

        currentActivity = activity

        val params = SkuDetailsParams.newBuilder()
          .setSkusList(listOf(subscriptionId))
          .setType(BillingClient.SkuType.SUBS)
          .build()

        billingClient?.querySkuDetailsAsync(params) { billingResult, skuDetailsList ->
          if (billingResult.responseCode == BillingResponseCode.OK && skuDetailsList != null && skuDetailsList.isNotEmpty()) {
            val flowParams = BillingFlowParams.newBuilder()
              .setSkuDetails(skuDetailsList[0])
              .build()

            billingClient?.launchBillingFlow(activity, flowParams)
          } else {
            onError("Could not load subscription details: ${billingResult.debugMessage}")
          }
        }
      } catch (e: Exception) {
        onError("Exception launching purchase flow: ${e.message}")
      }
    }
  }

  /**
   * Acknowledge a purchase (required for subscriptions).
   */
  fun acknowledgePurchase(
    purchaseToken: String,
    onSuccess: () -> Unit,
    onError: (String) -> Unit
  ) {
    scope.launch {
      try {
        if (billingClient?.isReady != true) {
          onError("Billing client not ready")
          return@launch
        }

        val params = AcknowledgePurchaseParams.newBuilder()
          .setPurchaseToken(purchaseToken)
          .build()

        billingClient?.acknowledgePurchase(params) { billingResult ->
          if (billingResult.responseCode == BillingResponseCode.OK) {
            onSuccess()
          } else {
            onError("Failed to acknowledge purchase: ${billingResult.debugMessage}")
          }
        }
      } catch (e: Exception) {
        onError("Exception acknowledging purchase: ${e.message}")
      }
    }
  }

  /**
   * Query purchase history for subscriptions.
   */
  fun queryPurchaseHistory(
    onSuccess: (List<Map<String, Any?>>) -> Unit,
    onError: (String) -> Unit
  ) {
    scope.launch {
      try {
        if (billingClient?.isReady != true) {
          onError("Billing client not ready")
          return@launch
        }

        billingClient?.queryPurchaseHistoryAsync(BillingClient.SkuType.SUBS) { billingResult, purchaseHistoryList ->
          if (billingResult.responseCode == BillingResponseCode.OK && purchaseHistoryList != null) {
            val history = purchaseHistoryList.map { record ->
              mapOf(
                "purchaseToken" to record.purchaseToken,
                "sku" to record.skus.firstOrNull(),
                "purchaseTime" to record.purchaseTime,
                "signature" to record.signature
              )
            }
            onSuccess(history)
          } else {
            onError("Failed to query purchase history: ${billingResult.debugMessage}")
          }
        }
      } catch (e: Exception) {
        onError("Exception querying purchase history: ${e.message}")
      }
    }
  }

  /**
   * Callback when purchases are updated (from BillingClient or external).
   */
  override fun onPurchasesUpdated(billingResult: BillingResult, purchases: MutableList<Purchase>?) {
    if (billingResult.responseCode == BillingResponseCode.OK && purchases != null) {
      for (purchase in purchases) {
        if (purchase.purchaseState == Purchase.PurchaseState.PURCHASED) {
          purchaseCallback?.invoke(mapOf(
            "purchaseToken" to purchase.purchaseToken,
            "orderId" to purchase.orderId,
            "sku" to purchase.skus.firstOrNull(),
            "purchaseTime" to purchase.purchaseTime,
            "acknowledged" to purchase.isAcknowledged,
            "isAutoRenewing" to purchase.isAutoRenewing,
            "responseCode" to billingResult.responseCode
          ))

          if (!purchase.isAcknowledged) {
            acknowledgePurchase(purchase.purchaseToken, {}, { error ->
              stateCallback?.invoke(mapOf(
                "event" to "acknowledgement_failed",
                "error" to error
              ))
            })
          }
        }
      }
    } else {
      purchaseCallback?.invoke(mapOf(
        "error" to true,
        "responseCode" to billingResult.responseCode,
        "debugMessage" to (billingResult.debugMessage ?: "Purchase failed")
      ))
    }
  }

  /**
   * Register a callback for purchase updates.
   */
  fun setPurchaseCallback(callback: (Map<String, Any?>) -> Unit) {
    purchaseCallback = callback
  }

  /**
   * Register a callback for connection state updates.
   */
  fun setStateCallback(callback: (Map<String, Any>) -> Unit) {
    stateCallback = callback
  }

  /**
   * Clean up resources when activity is destroyed.
   */
  fun destroy() {
    billingClient?.endConnection()
    billingClient = null
    currentActivity = null
  }
}
