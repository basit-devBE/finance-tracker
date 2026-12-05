package expo.modules.smsreader

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import org.json.JSONObject

/**
 * Gets every incoming SMS from Android, keeps only allow-listed senders (MTN MoMo, Telecel
 * Cash) and queues them. If the app is open, it's told straight away; otherwise the app picks
 * the queue up next time it starts. Nothing else is read or kept.
 */
class SmsReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
    val parts = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
    if (parts.isEmpty()) return
    val sender = parts[0].originatingAddress
    if (!SmsStore.isAllowed(context, sender)) return

    // A long message arrives in parts; join them in order.
    val body = parts.joinToString("") { it.messageBody ?: "" }
    // Which SIM: the documented extra, with the older "subscription" key as a fallback.
    val subId = intent.getIntExtra(
      "android.telephony.extra.SUBSCRIPTION_INDEX",
      intent.getIntExtra("subscription", -1),
    )
    val message = JSONObject()
      .put("address", sender ?: "")
      .put("body", body)
      // When the phone got it (like the inbox's DATE column), not the network's send time,
      // which can be hours off or in another timezone: both copies must look the same.
      .put("date", System.currentTimeMillis())
      .put("subscriptionId", subId)
    val slot = SmsStore.slotFor(context, subId)
    if (slot != null) message.put("simSlot", slot)

    SmsStore.enqueue(context, message)
    SmsReaderModule.notifyArrived()
  }
}
