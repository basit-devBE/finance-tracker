package expo.modules.smsreader

import android.content.Context
import android.telephony.SubscriptionManager
import org.json.JSONArray
import org.json.JSONObject

/**
 * Small native-side storage shared by the receiver and the module:
 * - the sender allow-list (set from JS), so the receiver can drop every other SMS at once;
 * - a queue of allow-listed messages that arrived while the app wasn't running.
 */
internal object SmsStore {
  private const val PREFS = "finance_tracker_sms"
  private const val KEY_ALLOW = "allow_list"
  private const val KEY_QUEUE = "queue"
  private const val MAX_QUEUE = 500

  /** "T-CASH", "t cash" and "TCash" all compare equal. */
  fun normalize(sender: String?): String = (sender ?: "").lowercase().filter { it.isLetterOrDigit() }

  fun setAllowList(context: Context, senders: List<String>) {
    val arr = JSONArray()
    senders.map(::normalize).filter { it.isNotEmpty() }.distinct().forEach { arr.put(it) }
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_ALLOW, arr.toString()).apply()
  }

  fun allowList(context: Context): Set<String> {
    val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_ALLOW, null) ?: return emptySet()
    val arr = JSONArray(raw)
    return (0 until arr.length()).map { arr.getString(it) }.toSet()
  }

  fun isAllowed(context: Context, sender: String?): Boolean = normalize(sender) in allowList(context)

  @Synchronized
  fun enqueue(context: Context, message: JSONObject) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val arr = JSONArray(prefs.getString(KEY_QUEUE, "[]"))
    arr.put(message)
    // Keep the newest MAX_QUEUE; the catch-up scan recovers anything older from the inbox.
    val trimmed = JSONArray()
    val start = maxOf(0, arr.length() - MAX_QUEUE)
    for (i in start until arr.length()) trimmed.put(arr.get(i))
    prefs.edit().putString(KEY_QUEUE, trimmed.toString()).apply()
  }

  /** Read the queue without clearing it; the app acknowledges after it has saved them. */
  @Synchronized
  fun peek(context: Context): JSONArray =
    JSONArray(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_QUEUE, "[]"))

  /** Remove the first `count` messages (the ones the app saved). Newer arrivals stay. */
  @Synchronized
  fun ack(context: Context, count: Int) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val arr = JSONArray(prefs.getString(KEY_QUEUE, "[]"))
    val rest = JSONArray()
    for (i in minOf(count, arr.length()) until arr.length()) rest.put(arr.get(i))
    prefs.edit().putString(KEY_QUEUE, rest.toString()).apply()
  }

  /** Android reports a subscription ID; the app stores the SIM slot (0 = SIM 1). Null if unknown. */
  fun slotFor(context: Context, subscriptionId: Int): Int? {
    if (subscriptionId < 0) return null
    return try {
      val sm = context.getSystemService(SubscriptionManager::class.java) ?: return null
      val info = sm.getActiveSubscriptionInfo(subscriptionId) ?: return null
      info.simSlotIndex.takeIf { it >= 0 }
    } catch (e: SecurityException) {
      null // READ_PHONE_STATE not granted
    } catch (e: Exception) {
      null
    }
  }
}
