# Plan: read GCB app notifications (behind a feature flag)

Status: **draft, revision 3** (after QA round 1 and the owner's answers; not approved; no code yet). Owner asked on 2026-12-15.

## 1. Why

GCB sends no SMS when you send money from the GCB app (e.g. bank → MTN MoMo). It only posts an
app notification:

> GCB · *Dear JOHN KOFI DOE, GHS 20.00 was debited from your account 101\*\*\*\*\*\*\*123 and
> credited to MTN Mobile Money number, 0241234567, AMA MENSAH. Transaction ID:
> T261215150000000000, Date: 15-Dec-2026. No staff of GCB will call you for your OTP, PIN or
> Password details. Stay safe!*

(Made-up names, numbers and IDs. The real sample stays out of the repo.)

Today the GCB account is manual (spec §8 parks GCB card-debit SMS separately). This plan lets
Pebble pick these notifications up the way it picks up MoMo SMS: on the phone, no network,
into Review.

## 2. What stays true

- **No network.** Nothing is sent anywhere. README's "no network requests" stays true.
- **Only GCB is kept.** Android hands a notification listener *every* app's notifications. The
  native listener checks the package against a **hard-coded** GCB package name
  (`com.modefin.gcbui`, the "GCB Mobile App" by GCB Bank PLC on Google Play) first and returns
  immediately for anything else: not stored, not counted, not logged, not passed to JS. There is
  no "which apps posted" list, even in test builds.
- **Notification text is never written to logs** (native or JS), same as SMS today.
- **OTP / PIN notifications keep no text** (spec §2.5 rule).
- **Off unless the owner turns it on**, three times over: the feature flag (§3), the user's own
  switch, and Android's notification access.

## 3. Feature flag

There's no flag system yet. Add the simplest one that works offline:

- `src/lib/flags.ts` exports constants, changed by PR:
  `export const GCB_NOTIFICATIONS: 'off' | 'labs' | 'on' = 'labs';`
  A plain constant works the same in dev builds (JS from Metro), preview and production, and
  needs no env inlining. Tests can import an override helper.
- Meaning:
  - **off**: no UI, nothing reads the notification queue, and at every app start Pebble
    **switches the native listener off and clears its queue** (§3.1).
  - **labs**: **Settings → Labs** appears with "GCB app notifications (experimental)". Nothing
    changes for anyone who doesn't open it.
  - **on**: the normal **Settings → Read GCB notifications** row, and a setup prompt when a GCB
    account exists.
- Release path: 1.0.3 ships with `labs` (the owner tries it on a real release build); a later
  release flips it to `on`. If it misbehaves, a release with `off` turns it off for everyone
  on update.

### 3.1 Native kill switch
- The listener service is declared in the module manifest with `android:enabled="false"`,
  `exported="true"`, `permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"` and
  the `android.service.notification.NotificationListenerService` intent filter. Disabled, it
  isn't listed in Android's Notification access screen.
- The app enables the component (`setComponentEnabledSetting`, `DONT_KILL_APP`) only when the
  flag isn't `off` **and** the user's switch is on, then `requestRebind`.
- Component state survives app updates, so the check runs **at every app start**: flag `off`
  or switch off → disable the component and clear the queue.
- Disabling hides Pebble from the list, but Android keeps the earlier grant: turning it back on
  later binds again without asking. So "turn off" in Phase 3 first offers Android's access
  screen (to remove access) and only then hides the listener; the wording must not claim access
  can be removed while Pebble is hidden from that list.
- A flag-`off` build also resets the user's switch, so a later build with the flag back on
  never resumes listening by itself.
- The native side has its own copy of the flag (`BankAlertStore.FEATURE_ON`, checked against
  `flags.ts` by a test) and a "listening" switch the app sets: the listener keeps nothing when
  either is off, even before the app is opened after an update.

## 4. How it works

```
GCB app posts a notification
  → GcbNotificationListener.onNotificationPosted (native)
      package != GCB package? return.   own app / group summary / other user profile? return.
      text = getCharSequence(EXTRA_BIG_TEXT) ?: getCharSequence(EXTRA_TEXT)
      redacted placeholder ("Sensitive notification content hidden")? queue as redacted, no text
      time = notification.when (falls back to first-seen time; NOT postTime, which changes on re-post)
      enqueue {title, text, when, key} in its own SharedPreferences queue
      tell JS if it's running (onBankAlertArrived)
  → syncBankAlerts(db)   (own function, own gate; §4.1)
      peek → save with provider 'gcb', channel 'notification' → ack
      → existing inbox: routing, self-transfer, match, Review, auto-add
      → refreshNotifications (Pebble's reminders), loadInbox
```

- **Catch-up:** there's no notification history. When the listener (re)connects
  (`onListenerConnected`) it reads `getActiveNotifications()` so anything still in the shade is
  picked up. Anything swiped away while Pebble wasn't listening is lost; the settings screen says
  so and shows "Last GCB notification: …".
- **Queue cap:** if the queue hits its cap (500) the oldest is dropped *and a counter is kept*;
  the settings screen shows "N GCB notifications were missed" so it isn't silent.
- **Repeats:** apps re-post the same notification (updates, reconnect, the catch-up). The
  36-hour same-text rule and the unique `(provider, provider_txn_id)` index drop them (checked
  in QA). GCB's "Transaction ID" is `provider_txn_id`.

### 4.1 Its own sync and gates
`syncSms` stops early unless SMS reading is on and permitted (`sync.ts:80-87`), and the "messages
to review" reminder counts only when `sms_enabled` is on (`db/notifications.ts:42-46`). So:
- New `src/features/bankAlerts/sync.ts` → `syncBankAlerts(db)`, gated on flag ≠ off +
  `bank_alerts_enabled = '1'` + listener access. Same triggers as `syncSms` (start, foreground,
  arrival event), and the same collapse-overlapping-runs pattern.
- After saving: `autoAddFromInbox` / `loadInbox`, then `refreshNotifications`, exactly as
  `syncSms` does.
- The reminder's pending count gates on "any capture source on" (SMS or bank alerts).
- Code lives under `bankAlerts`, not `notifications` (that folder is Pebble's own reminders).

## 5. Data changes (schema v3)

GCB notifications go into `sms_messages` (it already holds *captured messages*; copying the
whole inbox for one bank would be worse):

- `provider` CHECK gains `'gcb'`.
- New `channel TEXT NOT NULL DEFAULT 'sms' CHECK (channel IN ('sms','notification'))`.
- `sender` is the literal `'GCB app'` for notifications (shown in Review), not the package name.
- **Migration 3 rebuilds the table** (SQLite can't change a CHECK in place). It's the first
  rebuild in this codebase, so: create `sms_messages_new`, `INSERT … SELECT` with **explicit
  column lists**, drop, rename, recreate the three indexes, in the migration's one transaction.
  No table references `sms_messages`, so it's safe with `foreign_keys = ON` (checked in QA).
- It runs for every user whatever the flag (it's harmless), including restored backups.
- Tests: migrate a v2 database **with data** (and a real v2 backup file) and compare rows.
- `transactions.source` stays `'sms'` (meaning "captured automatically") for entries made from a
  notification. Adding a value would mean rebuilding `transactions`, which other tables and its
  own fee rows reference: not worth the risk. Details and CSV export read the linked message's
  `channel` instead: "From SMS" / "From GCB app".
- **Spec updates in the same PR:** §2.5, §3.9 step 1, §4 SQL (the schema test requires
  `schema.ts` to match `docs/data-model.md` §4 exactly), §8.

### 5.1 Code that assumes MTN/Telecel, MoMo or an SMS sender (all must change)
- `saveCapturedSms` (`db/sms.ts:55`) gets the provider from the sender and drops unknowns →
  take an explicit `provider` and `channel` for bank alerts.
- `parsedColumns`, `reparseOldSms` row type, `parseSms` (`smsParser.ts:573`), `SmsRow.provider`.
- `loadInbox` and `evaluateForAccount` (`smsInbox.ts:349, 399`): `kind === 'momo' && provider ===`
  → "active accounts of this provider".
- Review: the no-account banner text ("wallet … SIM isn't set", `review.tsx:227`) and the
  unreadable list's sender label (`review.tsx:211`).
- Settings → SMS: stats and "latest" list filter to `channel = 'sms'` (no GCB text there, no
  per-SIM counts for notifications). Settings subtitle text (`settings/index.tsx:129`).
- Details (`transaction/[id].tsx:182`) and CSV export: "From GCB app" from the message's channel.

## 6. Parser and routing

- `src/lib/gcbParser.ts` (pure, tested): the format above → `direction 'out'`, `amount`,
  `counterparty` (title-cased), `counterpartyNumber`, `counterpartyNetwork 'mtn'`,
  `providerTxnId`, `hint 'other_network'`, `fee 0`, `feeStated true`, `balanceAfter null`,
  **`occurredAt null`** (the text has a date but no time; midnight would put a same-day transfer
  before the account's opening time and hide it, `smsInbox.ts:418`. The arrival time is used).
- Login/OTP/promo notifications → `not_money` (`secret` for OTP/PIN). A redacted placeholder →
  `unrecognised` with no text kept. **Changed in Phase 2:** hidden notifications aren't saved at
  all, only counted (`bank_alerts_hidden`, shown on the Phase 3 screen). Android hides OTP-like
  ones, so a Review card for each would mostly be login codes; a real transfer GCB showed hidden
  would still show up in the count.
- Anything else → `unrecognised` (shown in Review) until a rule is added.
- `parseSms(provider, body)` dispatches `'gcb'`, so re-parsing works unchanged.
- **Routing** goes through the existing `routeSms` with the active GCB accounts (v2 dropped the
  one-account-per-provider index, so two GCB accounts are possible → Review asks). None →
  `no_account`: "Add your GCB account to track these".
- **Self-transfers to your own MoMo:** the GCB side matches your wallet by phone number (§3.9
  step 3). The MTN "received" SMS is recognised as coming from GCB only by the reference tail
  "…from GCB Bank" (`smsParser.ts:116`, `smsInbox.ts:186`). The wording MTN uses for a transfer
  *started in the GCB app*: the owner confirmed it's the usual "Payment received … from
  <OWNER NAME> … Reference: <OWNER NAME> ,1234xxxx5678,GIPS Transfer from GCB Bank", a format the
  parser already reads (`tests/lib/sms-parser.test.ts:40`), giving network `gcb bank` → the GCB
  account (`smsInbox.ts:186`). So both halves point at each other and `otherHalf` links whichever
  arrives second. Still tested in both orders, including MTN-first-added-as-income.
- Balance check (§3.10) and unstated-fee logic already skip rows without `balance_after`.

## 7. Permission and setup

- Notification access isn't a runtime permission. The app enables the component **first**, then
  opens `ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS` for it (Android 11+), falling back to the
  list screen on `ActivityNotFoundException` (some phone makers lack it). On return it checks
  `NotificationManagerCompat.getEnabledListenerPackages`.
- **Restricted settings:** for apps installed from a browser or file manager (how users get
  Pebble), Android 13+ greys out the access switch until App info → ⋮ → **Allow restricted
  settings**; Android 15 widens this. If access is still off after the first try, the screen
  shows those steps. `adb`/`expo run` installs don't trigger it, so testing uses a browser
  install.
- **Android 15+ hides "sensitive" notifications** (OTP-like) from ordinary listeners; they
  arrive as "Sensitive notification content hidden". GCB's text mentions "OTP, PIN or
  Password", so it might be flagged. **Phase 1 go/no-go:** does the full text arrive on the
  owner's phone? If not, this feature can't work as planned and we stop there.
- Before sending people to Android's screen, ours says: "Android will warn that Pebble can read
  all notifications. Pebble keeps only the GCB app's and ignores every other one on the spot.
  Nothing leaves your phone."
- **Phone makers that kill background work** may disconnect the listener: the last-seen line
  and the missed counter make gaps visible; reconnect catch-up limits the damage.

## 8. Open questions (for the owner)

1. ~~GCB app package name~~ **Answered:** `com.modefin.gcbui` ("GCB Mobile App", GCB Bank PLC),
   from its Google Play listing. Phase 1 confirms it's the one installed on the owner's phone.
2. **Other GCB formats** (money received, bills, airtime, card, failed transfers): needed before
   Phase 2 adds rules. Send screenshots like the first; names and numbers get replaced.
3. ~~The MTN SMS when GCB sends to your own MoMo~~ **Answered:** "received from" the owner's
   name, like other GCB transfers (§6).
4. **GCB card-debit SMS** (spec §8): out of scope; if both channels ever report one payment, the
   shared transaction ID dedupes it.

## 8b. Phase 1 phone result (2026-12-16)

**Go.** On the owner's phone (development build installed from the browser), a real GCB transfer
arrived in the queue with its **full text**, from package `com.modefin.gcbui`; Android did not
hide it. Second format seen, same wording with another network:
"…credited to **Telecel Cash** number, PHONE, NAME. Transaction ID: T#, Date: #-Dec-#…".
The parser must take the network from that phrase (MTN Mobile Money, Telecel Cash, and likely
AT Money). The matching Telecel "received" SMS was captured by the existing SMS path as usual.
No notification text appeared in the dev server log.

## 9. Phases (one at a time; independent QA after each; owner's go before the next)

**Phase 1: flag + native listener + go/no-go**
- `flags.ts`; the listener service and its queue in `modules/sms-reader` (new files), hard-coded
  GCB package, disabled by default; JS API: `hasNotificationAccess`, `openNotificationAccess`,
  `setListenerEnabled`, `peekBankQueue`, `ackBankQueue`, `missedCount`, `onBankAlertArrived`.
- Start-up check (§3.1) that switches it off when the flag is `off` or the switch is off.
- Test-build screen under Settings → Developer: switch on, grant access, show queued GCB
  notifications as anonymised templates (no real names/numbers on screen or in logs).
- **Done when**, on the owner's Pixel 6 with a build installed from the browser:
  a real GCB transfer arrives in the queue **with its full text** (go/no-go); no other app's
  notification is stored; flipping `flags.ts` to `off` removes Pebble from the access list after
  the next start and empties the queue.

**Phase 2: storage, parser, Review**
- Migration 3 (+ spec §2.5/§3.9/§4), `saveCapturedSms` changes, `gcbParser.ts`, routing and
  inbox changes (§5.1), `syncBankAlerts`, reminder gate.
- Tests: migration from v2 with data and a real v2 backup; parser fixtures (made up); routing
  with 0/1/2 GCB accounts; self-transfer with the MTN SMS in either order and MTN-first-as-income;
  repeats and re-posts; OTP keeps no text; redacted placeholder; Settings → SMS shows no GCB rows.
- **Done when:** a GCB transfer appears in Review on the right account with the right person, and
  sending to your own MoMo ends up as one transfer whichever message comes first.

**Phase 3: Labs UI, setup and wording**
- Settings → Labs (flag `labs`) / normal row (flag `on`), the access walkthrough, restricted
  settings steps, last-seen line, missed counter, turning off disables the component.
- README, website and in-app privacy text updated.
- **Done when:** a fresh browser install of a `labs` production build can be set up by following
  the screens alone, and turning it off removes Pebble from the access list.

## 10. QA round 1 (revision 1 → 2)

An independent reviewer checked revision 1 against the code and Android docs. Changes made:
own sync and gates instead of riding on `syncSms` (blocker); routing through `routeSms` because
v2 allows several accounts per provider; `occurredAt null` (date without time); the full list of
code that assumes MTN/Telecel (§5.1); flag `off` actively disables the listener at every start;
no package-name discovery list, GCB package hard-coded; Android 15 sensitive-notification
redaction as a Phase 1 go/no-go; flag as a constant (EAS env doesn't reach dev-client builds and
needs static access); restricted-settings testing via a browser install, detail-settings
fallback, enable before opening; migration is the first table rebuild, with explicit columns and
the spec §4 update the schema test needs; self-transfer linking unproven until the MTN wording
is known; `notification.when` instead of `postTime`; missed-notification counter; `bankAlerts`
naming.

## 11. Phase 2 build + QA

Built: migration 3, `parseGcb`, `saveBankAlerts`, GCB routing, `syncBankAlerts` (start,
foreground, arrival), reminder gate, Review/Details/CSV wording. An independent QA pass found
12 points; fixed:
- **Double counts:** "Same one" could turn an unrelated income into the transfer (now only an
  entry whose own message names this account as yours); "Add all" with both halves waiting made
  two transfers (self-transfers left out of Add all, and adding a transfer whose other half was
  just recorded links instead); the owner's own name was learnt as one account and sent the next
  transfer the wrong way (never learnt, and old ones ignored).
- **OTP rule:** the safety line and a date made unknown money formats look like OTPs and lost
  their text; an OTP naming an amount kept its text. Now the safety line, dates, amounts and
  masked account numbers are taken out before looking for a code next to an OTP word.
- Transaction IDs with dashes are read whole; one under 4 characters isn't trusted.
- Hidden notifications are counted (§6); old GCB rows are re-parsed by their own sync; "From the
  GCB app" only when the notification made the entry, not when it matched one later.
- Left as planned: GCB fees aren't in the notification, so none are recorded and the GCB
  balance may drift by any fee (the owner can adjust it). Not unit-tested: `syncBankAlerts`
  itself (React Native module), checked on the phone instead.

### 11b. Phase 2 phone result (2026-12-16): works
On the owner's Pixel 6 (dev build, JavaScript reloaded): migration 3 ran on real data, a GCB app
transfer was saved from the queue into the inbox (`[gcb] sync: queued 1, new 1`) and showed in
Review, and the owner confirmed the changes worked. The Metro log had no errors and no
notification text (counts only).

## 12. Phase 3 build + QA

Built: Settings → Labs row (flag `labs`; a Payments row when `on`) showing On / Off / Finish
setup; `settings/gcb-alerts.tsx` with the switch, the note before Android's warning, the access
step and the restricted-settings steps, Connecting / Listening, last seen, missed and hidden
counts, a GCB-account prompt, and turning off. README privacy text.

QA found no blockers; fixed:
- Restricted-settings steps now start with tapping the greyed switch once (Android only offers
  "Allow restricted settings" after that), and name the detail page's "Allow notification access".
  The steps can be opened any time ("Switch greyed out?").
- Access Android keeps after "Turn off" is said plainly; "Remove access" switches the listener on
  just for the visit so Pebble is in Android's list, and is offered again while access remains.
- "Connecting…" re-checks every 2 s for 30 s, and mentions battery saving.
- Turn-off choices depend on whether access exists; "Try again" reports a second failure;
  turning on again with access kept says listening starts at once; "Check now" removed (the
  queue empties on arrival); GCB-account prompt matches routing (bank, GCB); stale loads and
  timers handled; a dropped re-run in `applyBankAlertsState` fixed.
- Left: between "Remove access" and coming back, the native side may still queue a GCB
  notification; it's emptied on return (native `setListening(false)` would need a new build).

**Deferred to the 1.0.3 release PR:** the website (it deploys from `main` on merge, before the
APK exists). **Before flipping the flag to `on`:** the setup prompt when a GCB account exists (§3).
