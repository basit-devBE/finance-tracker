package expo.modules.smsreader

import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.provider.Telephony
import android.service.notification.NotificationListenerService
import android.telephony.SubscriptionManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference

class SmsReaderModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No React context")

  override fun definition() = ModuleDefinition {
    Name("SmsReader")

    /** Fired when an allow-listed SMS arrives while the app is running. Payload: none; call drainQueue(). */
    Events("onSmsArrived", "onBankAlertArrived")

    OnCreate { current = WeakReference(this@SmsReaderModule) }
    OnDestroy { if (current?.get() === this@SmsReaderModule) current = null }

    AsyncFunction("setAllowList") { senders: List<String> ->
      SmsStore.setAllowList(context, senders)
    }

    /** Messages the receiver queued (app closed or busy). Not cleared until ackQueue. */
    AsyncFunction("peekQueue") {
      val arr = SmsStore.peek(context)
      (0 until arr.length()).map { i ->
        val o = arr.getJSONObject(i)
        Bundle().apply {
          putString("address", o.optString("address"))
          putString("body", o.optString("body"))
          putDouble("date", o.optLong("date").toDouble())
          putInt("subscriptionId", o.optInt("subscriptionId", -1))
          if (o.has("simSlot")) putInt("simSlot", o.getInt("simSlot"))
        }
      }
    }

    /** The app saved the first `count` queued messages: drop them. */
    AsyncFunction("ackQueue") { count: Int ->
      SmsStore.ack(context, count)
    }

    /**
     * Allow-listed messages in the inbox received after `sinceMs` (catch-up scan), oldest first,
     * at most `limit`. Other senders are skipped in the query loop and never returned.
     */
    AsyncFunction("readInbox") { sinceMs: Double, limit: Int ->
      val allow = SmsStore.allowList(context)
      val out = mutableListOf<Bundle>()
      if (allow.isEmpty()) return@AsyncFunction out
      val slots = mutableMapOf<Int, Int?>() // one SubscriptionManager lookup per SIM, not per row
      val uri: Uri = Telephony.Sms.Inbox.CONTENT_URI
      val projection = arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE, Telephony.Sms.SUBSCRIPTION_ID)
      context.contentResolver.query(
        uri, projection, "${Telephony.Sms.DATE} > ?", arrayOf(sinceMs.toLong().toString()), "${Telephony.Sms.DATE} ASC",
      )?.use { c ->
        val iAddr = c.getColumnIndexOrThrow(Telephony.Sms.ADDRESS)
        val iBody = c.getColumnIndexOrThrow(Telephony.Sms.BODY)
        val iDate = c.getColumnIndexOrThrow(Telephony.Sms.DATE)
        val iSub = c.getColumnIndex(Telephony.Sms.SUBSCRIPTION_ID)
        while (c.moveToNext() && out.size < limit) {
          val address = c.getString(iAddr)
          if (SmsStore.normalize(address) !in allow) continue
          val subId = if (iSub >= 0) c.getInt(iSub) else -1
          out.add(Bundle().apply {
            putString("address", address)
            putString("body", c.getString(iBody) ?: "")
            putDouble("date", c.getLong(iDate).toDouble())
            putInt("subscriptionId", subId)
            slots.getOrPut(subId) { SmsStore.slotFor(context, subId) }?.let { putInt("simSlot", it) }
          })
        }
      }
      out
    }

    /**
     * Business sender IDs (names with letters, never phone numbers) in the inbox and how many
     * messages each sent. Used once to confirm the MoMo sender names; no message text is read.
     */
    AsyncFunction("listSenders") {
      val counts = linkedMapOf<String, Int>()
      context.contentResolver.query(
        Telephony.Sms.Inbox.CONTENT_URI, arrayOf(Telephony.Sms.ADDRESS), null, null, null,
      )?.use { c ->
        val i = c.getColumnIndexOrThrow(Telephony.Sms.ADDRESS)
        while (c.moveToNext()) {
          val a = c.getString(i) ?: continue
          if (a.none { it.isLetter() }) continue // a person's number: skip
          counts[a] = (counts[a] ?: 0) + 1
        }
      }
      counts.entries.sortedByDescending { it.value }.take(40).map { (address, n) ->
        Bundle().apply {
          putString("address", address)
          putInt("count", n)
        }
      }
    }

    // ---------- GCB app notifications (feature flag GCB_NOTIFICATIONS) ----------

    /** Whether the user has given Pebble notification access in Android's settings. */
    AsyncFunction("hasNotificationAccess") {
      hasNotificationAccess(context)
    }

    /** Whether the listener is switched on: its component (declared off) and its keep-anything switch. */
    AsyncFunction("isListenerEnabled") {
      BankAlertStore.isListening(context) &&
        context.packageManager.getComponentEnabledSetting(listenerComponent(context)) ==
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED
    }

    /**
     * Switch the listener component on or off. Off: Android unbinds it and Pebble leaves the
     * Notification access list (the user's earlier grant is kept by Android). On: ask Android to
     * connect it again if access was already granted.
     */
    AsyncFunction("setListenerEnabled") { enabled: Boolean ->
      val component = listenerComponent(context)
      // Off: stop keeping anything at once, even while Android still has it bound.
      if (!enabled) BankAlertStore.setListening(context, false)
      context.packageManager.setComponentEnabledSetting(
        component,
        if (enabled) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
        PackageManager.DONT_KILL_APP,
      )
      if (enabled) BankAlertStore.setListening(context, true)
      if (enabled && hasNotificationAccess(context)) {
        try {
          NotificationListenerService.requestRebind(component)
        } catch (e: Exception) {
          // Not bound yet is fine: Android binds it on its own once access is granted.
        }
      }
      Unit
    }

    /**
     * Open Android's notification access screen: Pebble's own page where Android has one
     * (Android 11+), else the list. The listener must be enabled first or it isn't listed.
     */
    AsyncFunction("openNotificationAccess") {
      val component = listenerComponent(context)
      val detail = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
          .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, component.flattenToString())
      } else {
        null
      }
      val list = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
      startSettings(detail, list)
    }

    /** Open Pebble's App info page (for "Allow restricted settings" on sideloaded installs). */
    AsyncFunction("openAppInfo") {
      val info = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
      startSettings(info, Intent(Settings.ACTION_SETTINGS))
    }

    /** Queued GCB notifications, oldest first. Not cleared until ackBankQueue. */
    AsyncFunction("peekBankQueue") {
      val arr = BankAlertStore.peek(context)
      (0 until arr.length()).map { i ->
        val o = arr.getJSONObject(i)
        Bundle().apply {
          putString("package", o.optString("package"))
          putString("title", o.optString("title"))
          if (o.has("text")) putString("text", o.optString("text"))
          putDouble("when", o.optLong("when").toDouble())
          putDouble("seenAt", o.optLong("seenAt").toDouble())
          putBoolean("redacted", o.optBoolean("redacted"))
          putDouble("id", o.optLong("id").toDouble())
        }
      }
    }

    /** The app saved every queued notification up to and including `lastId`: drop them. */
    AsyncFunction("ackBankQueue") { lastId: Double ->
      BankAlertStore.ackUpTo(context, lastId.toLong())
    }

    /** Forget every queued GCB notification and the counters (feature or switch turned off). */
    AsyncFunction("clearBankQueue") {
      BankAlertStore.clear(context)
    }

    /** How many were dropped because the queue was full, and when the last one arrived (0 = never). */
    AsyncFunction("bankAlertStatus") {
      Bundle().apply {
        putInt("missed", BankAlertStore.missed(context))
        putDouble("lastSeenAt", BankAlertStore.lastSeenAt(context).toDouble())
        putBoolean("connected", BankAlertStore.connected)
      }
    }

    /** The phone's active SIMs: slot, network and (if Android shares it) the number. */
    AsyncFunction("getSims") {
      val sm = context.getSystemService(SubscriptionManager::class.java)
      val list = try {
        sm?.activeSubscriptionInfoList ?: emptyList()
      } catch (e: SecurityException) {
        emptyList()
      }
      list.map { info ->
        Bundle().apply {
          putInt("slot", info.simSlotIndex)
          putInt("subscriptionId", info.subscriptionId)
          putString("carrier", info.carrierName?.toString() ?: "")
          putString("displayName", info.displayName?.toString() ?: "")
        }
      }
    }
  }

  /** Open the first settings screen the phone has. False if none could be opened. */
  private fun startSettings(preferred: Intent?, fallback: Intent): Boolean {
    val activity = appContext.currentActivity
    val launcher: Context = activity ?: context
    for (intent in listOfNotNull(preferred, fallback)) {
      if (activity == null) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        launcher.startActivity(intent)
        return true
      } catch (e: ActivityNotFoundException) {
        // Some phone makers leave out the detail page: try the next one.
      } catch (e: SecurityException) {
        // Same.
      }
    }
    return false
  }

  companion object {
    @Volatile private var current: WeakReference<SmsReaderModule>? = null

    fun listenerComponent(context: Context) = ComponentName(context, GcbNotificationListener::class.java)

    fun hasNotificationAccess(context: Context): Boolean {
      val component = listenerComponent(context)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return false
        return nm.isNotificationListenerAccessGranted(component)
      }
      val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: return false
      return enabled.split(":").any { ComponentName.unflattenFromString(it) == component }
    }

    /** Called by the listener. Safe when the app isn't running (no module = no-op). */
    fun notifyBankAlert() {
      val module = current?.get() ?: return
      try {
        module.sendEvent("onBankAlertArrived", Bundle())
      } catch (e: Exception) {
        // JS not ready yet; the alert is in the queue and is picked up on the next sync.
      }
    }

    /** Called by the receiver. Safe when the app isn't running (no module = no-op). */
    fun notifyArrived() {
      val module = current?.get() ?: return
      try {
        module.sendEvent("onSmsArrived", Bundle())
      } catch (e: Exception) {
        // JS not ready yet; the message is in the queue and will be picked up on next sync.
      }
    }
  }
}
