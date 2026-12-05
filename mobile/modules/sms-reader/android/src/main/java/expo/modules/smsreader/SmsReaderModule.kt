package expo.modules.smsreader

import android.content.Context
import android.net.Uri
import android.os.Bundle
import android.provider.Telephony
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
    Events("onSmsArrived")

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

  companion object {
    @Volatile private var current: WeakReference<SmsReaderModule>? = null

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
