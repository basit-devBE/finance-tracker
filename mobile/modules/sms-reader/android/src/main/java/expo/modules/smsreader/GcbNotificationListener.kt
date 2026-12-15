package expo.modules.smsreader

import android.app.Notification
import android.os.Process
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject

/**
 * Android hands a notification listener every app's notifications. This one keeps only the GCB
 * app's (BankAlertStore.PACKAGES) and returns at once for everything else: other apps'
 * notifications are never read past their package name, stored, counted or logged.
 *
 * Declared disabled in the manifest. The app enables it only when the feature flag and the
 * user's switch are both on, and disables it again otherwise (SmsReaderModule.setListenerEnabled).
 */
class GcbNotificationListener : NotificationListenerService() {

  /** (Re)connected: pick up GCB notifications still in the shade from while it wasn't listening. */
  override fun onListenerConnected() {
    super.onListenerConnected()
    BankAlertStore.connected = true
    val active = try {
      activeNotifications
    } catch (e: Exception) {
      null // can throw if the connection drops again straight away
    } ?: return
    var queued = false
    for (sbn in active) queued = keep(sbn) || queued
    if (queued) SmsReaderModule.notifyBankAlert()
  }

  override fun onListenerDisconnected() {
    BankAlertStore.connected = false
    super.onListenerDisconnected()
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn != null && keep(sbn)) SmsReaderModule.notifyBankAlert()
  }

  /** Queue it if it's a GCB notification with text. Returns true when something was queued. */
  private fun keep(sbn: StatusBarNotification): Boolean {
    // The package check comes first: nothing else about another app's notification is read.
    if (!BankAlertStore.isAllowed(sbn.packageName)) return false
    // Feature flag off, or the app switched listening off (it may still be bound for a moment).
    if (!BankAlertStore.isListening(this)) return false
    if (sbn.user != Process.myUserHandle()) return false // work profile or another user
    val n = sbn.notification ?: return false
    if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return false
    if (n.flags and Notification.FLAG_ONGOING_EVENT != 0) return false

    val extras = n.extras ?: return false
    // The short text is often cut off; the expanded ("big") text has the whole message.
    val big = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim()
    val short = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim()
    val text = if (!big.isNullOrEmpty()) big else short
    if (text.isNullOrEmpty()) return false
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim() ?: ""

    val now = System.currentTimeMillis()
    // When the app says it happened. postTime changes every time the app re-posts it.
    val at = if (n.`when` > 0) n.`when` else now
    // Android 15+ may hide "sensitive" notifications (one-time codes) from listeners like this.
    // Only the English wording is recognised; other languages show up as unreadable text.
    val redacted = REDACTED.any { text.equals(it, ignoreCase = true) }

    val alert = JSONObject()
      .put("package", sbn.packageName)
      .put("title", title)
      .put("when", at)
      .put("seenAt", now)
      .put("redacted", redacted)
    if (!redacted) alert.put("text", text)

    val dedupeKey = if (redacted) "redacted\u0000${sbn.key}\u0000$at" else "${sbn.packageName}\u0000$text"
    return BankAlertStore.enqueue(this, alert, dedupeKey, now)
  }

  companion object {
    /** What Android shows in place of a hidden notification's text (English system language). */
    private val REDACTED = listOf("Sensitive notification content hidden")
  }
}
