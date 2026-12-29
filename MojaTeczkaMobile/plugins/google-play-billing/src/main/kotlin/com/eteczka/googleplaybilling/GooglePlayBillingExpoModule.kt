package com.eteczka.googleplaybilling

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import android.app.Activity

class GooglePlayBillingExpoModule : Module() {
  private var billingModule: GooglePlayBillingModule? = null
  private val activity: Activity?
    get() = appContext.currentActivity

  override fun definition() = ModuleDefinition {
    Name("GooglePlayBilling")

    OnCreate {
      billingModule = GooglePlayBillingModule(appContext.reactContext ?: return@OnCreate)
    }

    OnDestroy {
      billingModule?.destroy()
      billingModule = null
    }

    AsyncFunction("initialize") { promise: com.facebook.react.bridge.Promise ->
      try {
        billingModule?.reconnect()
        promise.resolve(mapOf("initialized" to true))
      } catch (e: Exception) {
        promise.reject("INIT_ERROR", e.message, e)
      }
    }

    AsyncFunction("querySubscriptionDetails") { skus: List<String>, promise: com.facebook.react.bridge.Promise ->
      billingModule?.querySubscriptionDetails(
        skuList = skus,
        onSuccess = { details ->
          promise.resolve(com.facebook.react.bridge.Arguments.makeNativeMap(details))
        },
        onError = { error ->
          promise.reject("QUERY_ERROR", error)
        }
      ) ?: promise.reject("NOT_INITIALIZED", "Billing module not initialized")
    }

    AsyncFunction("launchPurchaseFlow") { subscriptionId: String, promise: com.facebook.react.bridge.Promise ->
      activity?.let {
        billingModule?.launchPurchaseFlow(
          activity = it,
          subscriptionId = subscriptionId,
          onError = { error ->
            promise.reject("PURCHASE_ERROR", error)
          }
        )
      } ?: promise.reject("NO_ACTIVITY", "Activity not available")
    }

    AsyncFunction("acknowledgePurchase") { purchaseToken: String, promise: com.facebook.react.bridge.Promise ->
      billingModule?.acknowledgePurchase(
        purchaseToken = purchaseToken,
        onSuccess = {
          promise.resolve(mapOf("acknowledged" to true))
        },
        onError = { error ->
          promise.reject("ACK_ERROR", error)
        }
      ) ?: promise.reject("NOT_INITIALIZED", "Billing module not initialized")
    }

    AsyncFunction("queryPurchaseHistory") { promise: com.facebook.react.bridge.Promise ->
      billingModule?.queryPurchaseHistory(
        onSuccess = { history ->
          promise.resolve(com.facebook.react.bridge.Arguments.makeNativeArray(history))
        },
        onError = { error ->
          promise.reject("HISTORY_ERROR", error)
        }
      ) ?: promise.reject("NOT_INITIALIZED", "Billing module not initialized")
    }

    Events("onPurchase", "onStateChange")

    OnActivityResult { activity, requestCode, resultCode, data ->
      billingModule?.reconnect()
    }

    OnActivityResume {
      billingModule?.reconnect()
    }

    OnActivityDestroy {
      billingModule?.destroy()
    }
  }
}
