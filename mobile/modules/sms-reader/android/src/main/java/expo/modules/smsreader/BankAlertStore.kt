package expo.modules.smsreader

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

/**
 * Native-side storage for bank app notifications (GCB), shared by the listener and the module.
 * Separate from SmsStore so the two kinds never mix:
 * - whether the app wants the listener to keep anything at all ("listening");
 * - a queue of GCB notifications that arrived while the app wasn't reading them, each with an
 *   increasing id so the app acknowledges exactly the ones it saved;
 * - how many were dropped because the queue was full (there's no inbox to recover them from);
 * - when the last one arrived;
 * - short fingerprints of recent ones, so the reconnect catch-up and re-posts don't queue the
 *   same notification again and again.
 *
 * Only notifications from the packages below ever reach this store. Nothing here is logged.
 * Writes use commit(): if Android stops the process right after, a notification that can't be
 * found again later must already be on disk.
 */
internal object BankAlertStore {
  /**
   * The feature flag, native side: false means the listener keeps nothing even before the app is
   * opened after an update. Keep in step with GCB_NOTIFICATIONS in src/lib/flags.ts
   * (true unless that is 'off'); tests/lib/bank-alerts.test.ts checks they agree.
   */
  const val FEATURE_ON = true

  /** "GCB Mobile App" by GCB Bank PLC (Google Play id). The only app whose notifications are kept. */
  val PACKAGES = setOf("com.modefin.gcbui")

  private const val PREFS = "finance_tracker_bank_alerts"
  private const val KEY_LISTENING = "listening"
  private const val KEY_QUEUE = "queue"
  private const val KEY_NEXT_ID = "next_id"
  private const val KEY_MISSED = "missed"
  private const val KEY_LAST_SEEN = "last_seen_at"
  private const val KEY_RECENT = "recent"
  private const val MAX_QUEUE = 500
  private const val MAX_RECENT = 300
  /** Same text within this long is the same notification (matches the app's 36-hour rule). */
  private const val RECENT_WINDOW_MS = 36L * 60 * 60 * 1000

  /** Whether the listener is connected to Android right now (in this process). */
  @Volatile var connected = false

  fun isAllowed(packageName: String?): Boolean = packageName != null && packageName in PACKAGES

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  @Synchronized
  fun setListening(context: Context, on: Boolean) {
    prefs(context).edit().putBoolean(KEY_LISTENING, on).commit()
  }

  fun isListening(context: Context): Boolean = FEATURE_ON && prefs(context).getBoolean(KEY_LISTENING, false)

  /**
   * Queue one notification unless the same one was queued in the last 36 hours.
   * Returns true when it was queued.
   */
  @Synchronized
  fun enqueue(context: Context, alert: JSONObject, dedupeKey: String, now: Long): Boolean {
    val p = prefs(context)
    val recent = JSONArray(p.getString(KEY_RECENT, "[]"))
    val fingerprint = sha256(dedupeKey)
    val keptRecent = JSONArray()
    var seen = false
    for (i in 0 until recent.length()) {
      val r = recent.getJSONObject(i)
      if (now - r.optLong("t") > RECENT_WINDOW_MS) continue
      if (r.optString("f") == fingerprint) seen = true
      keptRecent.put(r)
    }
    if (seen) {
      p.edit().putString(KEY_RECENT, keptRecent.toString()).commit()
      return false
    }
    keptRecent.put(JSONObject().put("f", fingerprint).put("t", now))
    val trimmedRecent = JSONArray()
    for (i in maxOf(0, keptRecent.length() - MAX_RECENT) until keptRecent.length()) trimmedRecent.put(keptRecent.get(i))

    val id = p.getLong(KEY_NEXT_ID, 1L)
    alert.put("id", id)
    val queue = JSONArray(p.getString(KEY_QUEUE, "[]"))
    queue.put(alert)
    val dropped = maxOf(0, queue.length() - MAX_QUEUE)
    val trimmed = JSONArray()
    for (i in dropped until queue.length()) trimmed.put(queue.get(i))

    p.edit()
      .putString(KEY_RECENT, trimmedRecent.toString())
      .putString(KEY_QUEUE, trimmed.toString())
      .putLong(KEY_NEXT_ID, id + 1)
      .putInt(KEY_MISSED, p.getInt(KEY_MISSED, 0) + dropped)
      .putLong(KEY_LAST_SEEN, now)
      .commit()
    return true
  }

  /** Read the queue without clearing it; the app acknowledges after it has saved them. */
  @Synchronized
  fun peek(context: Context): JSONArray = JSONArray(prefs(context).getString(KEY_QUEUE, "[]"))

  /** Remove every alert up to and including `lastId` (the ones the app saved). Later ones stay. */
  @Synchronized
  fun ackUpTo(context: Context, lastId: Long) {
    val p = prefs(context)
    val arr = JSONArray(p.getString(KEY_QUEUE, "[]"))
    val rest = JSONArray()
    for (i in 0 until arr.length()) {
      val o = arr.getJSONObject(i)
      if (o.optLong("id") > lastId) rest.put(o)
    }
    p.edit().putString(KEY_QUEUE, rest.toString()).commit()
  }

  /** Forget the queue, the missed count, the last-seen time and the fingerprints. */
  @Synchronized
  fun clear(context: Context) {
    prefs(context).edit()
      .remove(KEY_QUEUE)
      .remove(KEY_MISSED)
      .remove(KEY_LAST_SEEN)
      .remove(KEY_RECENT)
      .commit()
  }

  private fun sha256(s: String): String =
    MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

  fun missed(context: Context): Int = prefs(context).getInt(KEY_MISSED, 0)

  fun lastSeenAt(context: Context): Long = prefs(context).getLong(KEY_LAST_SEEN, 0L)
}
