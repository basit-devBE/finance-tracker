# Data model: Finance Tracker

Status: **revision 4**: Phase 0 spec (3 QA rounds) plus clarifications from the Phase 2 build and QA (§6).
Scope: everything the app stores on the phone, and the rules for every number it shows.
The screen designs this matches are in `.chat/canvases/finance-tracker/screens/`.

---

## 1. Ground rules

| Rule | Decision |
|---|---|
| Where data lives | One SQLite file on the phone (`finance.db`). No server. Android auto-backup is **off** (`allowBackup=false`), so the file is never uploaded silently. |
| Currency | Ghana cedi only (GHS, shown as `GH₵`). |
| Money | **Whole pesewas** (integers; GH₵1.00 = 100). Never decimals. |
| Amount sign | Always **positive**. Direction comes from `kind`. |
| Time | Unix milliseconds (UTC). Days and periods are worked out in the phone's local time zone. |
| Dates on manual entries | The user picks a **day**. The time is set to *now* for today, and to 12:00 for other days. |
| IDs | `INTEGER PRIMARY KEY` (rowid; no AUTOINCREMENT). |
| Connection setup | On **every** database open, before anything else: `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;`. These are not part of migrations, because SQLite ignores or rejects them inside a transaction. |
| Versioning | `PRAGMA user_version` = schema version. Each migration runs in its own transaction, in order. |
| Integrity | As many rules as possible are enforced **by the database** (constraints, composite foreign keys, triggers). The rest live in the data layer, with tests. |

---

## 2. Tables

### 2.1 `accounts`
| Column | Type | Notes |
|---|---|---|
| id | INTEGER PK | |
| name | TEXT | "MTN MoMo" |
| kind | TEXT | `momo` · `bank` · `cash` · `other` |
| provider | TEXT? | `mtn` · `telecel` · `at` · `gcb` · null. Matches SMS to the account. |
| sim_slot | INTEGER? | Mobile money only: which SIM in this phone the wallet's messages arrive on (0 = SIM 1, 1 = SIM 2). *Added in schema v2.* |
| phone_number | TEXT? | The user's own number on this wallet, normalised to `0XXXXXXXXX`. Used to recognise **transfers to yourself** in SMS. |
| holder_name | TEXT? | The name this wallet or bank account is registered under (MTN and Telecel may spell it differently). Falls back to `settings.owner_name`. |
| initial, color | TEXT | Tile letter and palette token (`honey` · `coral` · `sky` · `lime` · `violet` · `mint`). |
| opening_balance | INTEGER ≥ 0 | Pesewas. What the user typed. |
| opening_at | INTEGER | The moment that balance was true (when the account was added, unless edited). |
| sort_order | INTEGER | |
| archived_at | INTEGER? | Archived accounts are hidden from pickers but keep their history. |
| created_at, updated_at | INTEGER | |

- **Several accounts per provider are allowed** (e.g. two MTN numbers). Schema v1 allowed only one; v2 drops that rule.
- At most **one active account per SIM slot** (partial unique index): a SIM carries one wallet.
- Active account **names are unique** (ignoring case), so two MTN wallets can be told apart everywhere. Enforced in code, not by an index, so a v1 database with clashing names still upgrades; editing such an account asks for a new name.

### 2.2 `categories`
| Column | Type | Notes |
|---|---|---|
| id | INTEGER PK | |
| name, emoji, color | TEXT | |
| kind | TEXT | `expense` · `income` |
| description | TEXT? | "Trotro, Bolt, fuel" |
| system_key | TEXT?, unique | See below. |
| hidden | INTEGER 0/1 | Hidden from pickers and from all totals (only the adjustment categories). |
| sort_order | INTEGER | |
| archived_at | INTEGER? | |
| created_at | INTEGER | |

`UNIQUE (id, kind)` lets other tables enforce "category kind matches" with a composite foreign key.

System categories can be renamed and recoloured, but not archived or deleted:

| system_key | Default | kind | Purpose |
|---|---|---|---|
| `fees` | 🧾 Fees & charges | expense | Every fee and E-levy row |
| `sending` | ↗️ Sending | expense | Default for "sent" SMS |
| `received` | ↙️ Received | income | Default for "received" SMS |
| `adjustment_out` | ⚖️ Balance adjustment | expense | Balance fixes, **hidden=1** |
| `adjustment_in` | ⚖️ Balance adjustment | income | Balance fixes, **hidden=1** |

Seeded on first launch:
- **Expense:** Food 🍗 honey · Transport 🚌 sky · Airtime & data 📶 lime · Bills 💡 coral · Sending ↗️ violet · Fun 🎉 violet · Fees & charges 🧾 sky · Shopping 🛍️ honey · Health ❤️ coral
- **Names are unique** (ignoring case) among active, visible categories of the same kind. An archived category's name can be reused.
- **Income:** Salary 💼 mint · Received ↙️ mint · Gift 🎁 honey · Other income ✨ violet
- **Hidden:** the two adjustment categories

List icons always come from the **category**. There are no per-transaction icons.

### 2.3 `transactions`: confirmed money movements only
| Column | Type | Notes |
|---|---|---|
| id | INTEGER PK | |
| kind | TEXT | `expense` · `income` · `transfer` |
| amount | INTEGER > 0 | Pesewas |
| account_id | FK accounts | Expense/transfer: money leaves here. Income: money arrives here. |
| to_account_id | FK accounts? | Transfers only. Must differ from `account_id`. |
| category_id | FK? | Required for expense/income, null for transfers. **Kind must match** (composite FK). |
| occurred_at | INTEGER | |
| payee | TEXT? | "Akosua Mensah" (from SMS, or edited in Details) |
| note | TEXT? | The text box on the Add screen |
| parent_id | FK transactions? CASCADE | Set only on **fee rows** (§3.3). |
| source | TEXT | `manual` · `sms` |
| created_at, updated_at | INTEGER | |

- **Title in lists:** payee → note → category name ("Transfer" for transfers).
- The link to SMS goes the other way: **many messages → one transaction** (`sms_messages.transaction_id`). A self-transfer can carry both its "sent" and its "received" SMS.
- Messages waiting in Review are **not** transactions, so they never affect totals.

### 2.4 `budgets`
| Column | Type | Notes |
|---|---|---|
| id | INTEGER PK | |
| category_id | FK, unique | With `kind` fixed to `'expense'`, enforced by composite FK. Hidden/system adjustment categories are refused by a trigger. |
| amount | INTEGER > 0 | Pesewas per period |
| warn_pct | INTEGER? | 50–100, default 80. Null = no warning. |
| rollover | 0/1 | |
| created_at, updated_at | INTEGER | |

### 2.4b `budget_periods`: frozen per-period history
| Column | Type | Notes |
|---|---|---|
| budget_id | FK budgets, CASCADE | |
| period_start | INTEGER | Start of the period |
| amount | INTEGER > 0 | The budget amount **for that period** |
| carry | INTEGER ≥ 0 | Rollover brought into that period, fixed when the period opened |
| PRIMARY KEY | (budget_id, period_start) | |

- A row is **opened** the first time the app needs a budget's figures for a period. On app start, it opens every period since the last row, in order.
- Editing a budget's amount updates `budgets.amount` **and the current period's row only**. Closed periods never change, so raising an amount or switching rollover on later can't rewrite the past.

### 2.5 `sms_messages`
Only messages from **allow-listed senders** are ever read or stored. Confirmed on the owner's phone in Phase 7: **`MobileMoney`** (MTN MoMo) and **`T-CASH`** (Telecel Cash; older messages say `T Cash`, compared without spaces or punctuation). Promo senders such as `MTN`, `MTNGhana`, `Telecel` and `Telecel-FBB` are ignored. Every other SMS is ignored and never touched.

Since schema v3 the table also holds **GCB app notifications** (`docs/plans/gcb-notifications.md`; behind the `GCB_NOTIFICATIONS` flag and the user's `bank_alerts_enabled` switch). Only notifications from the GCB app (`com.modefin.gcbui`) are kept; every other app's are ignored on the spot. They're stored with `provider = 'gcb'`, `channel = 'notification'`, `sender = 'GCB app'` and no SIM, and go through the same parsing, routing and Review as SMS. Settings → SMS counts and lists only `channel = 'sms'`.

| Column | Type | Notes |
|---|---|---|
| id | INTEGER PK | |
| sender | TEXT | Sender ID |
| body | TEXT? | Full text. **Set to null only for OTP/PIN messages**. Other `not_money` messages (promos, notices, echoes) keep their text so a later parser can still read one that was misfiled. |
| received_at | INTEGER | |
| sim_slot | INTEGER? | Which SIM it arrived on: 0 = SIM 1, 1 = SIM 2, null if unknown. Android reports a **subscription ID** (on the live broadcast and in the inbox's `sub_id`), not the slot; capture maps it with `SubscriptionManager.getActiveSubscriptionInfo(id).getSimSlotIndex()` and stores null if that fails (e.g. an old message from a SIM since removed). |
| fingerprint | TEXT **unique** | Hash of `sender + body + local day of received_at` (for a notification, `received_at` is the notification's own time). There's no exact timestamp, because the live receiver and the inbox scan report slightly different times. A genuinely repeated message on another day is still kept. On top of the fingerprint, a message with the same provider and text as one stored **within 36 hours** is treated as the same message (the receiver and the scan can land either side of midnight). The receiver records when the phone got the message, like the inbox does, not the network's send time. |
| provider | TEXT? | `mtn` · `telecel` · `gcb` (v3) |
| channel | TEXT | `sms` (default) · `notification` (v3: a GCB app notification) |
| parser_version | INTEGER | Rows below the current version are re-parsed: those still `pending`, and those the parser set aside as `not_money`. Never rows turned into entries, or messages the user chose to ignore. |
| parse_status | TEXT | `parsed` · `unrecognised` · `not_money` |
| direction | TEXT? | `in` · `out` |
| amount, fee, elevy | INTEGER? | Pesewas |
| balance_after | INTEGER? | The wallet balance after this payment. For MTN, the **Current Balance** (Available Balance is ignored). |
| counterparty | TEXT? | Name, title-cased ("Akosua Mensah") |
| counterparty_number | TEXT? | Normalised `0XXXXXXXXX`, when the text includes it (Telecel "sent to 024… - NAME") |
| counterparty_network | TEXT? | e.g. "MTN MOBILE MONEY" → `mtn` |
| reference | TEXT? | MTN "Reference: 1" |
| provider_txn_id | TEXT? | "95311183223", or Telecel's leading ID |
| occurred_at | INTEGER? | From the text if present, else `received_at` |
| review_status | TEXT | `pending` · `added` · `matched` · `ignored` · `deleted` · `no_account` · `duplicate` |
| transaction_id | FK transactions? SET NULL | Required when `added` or `matched` (CHECK). |
| created_at | INTEGER | |

`UNIQUE (provider, provider_txn_id) WHERE provider_txn_id IS NOT NULL`: the database refuses the same payment twice. The app inserts with `INSERT OR IGNORE`.

### 2.6 `payee_rules`: learnt categories
| Column | Type | Notes |
|---|---|---|
| id | INTEGER PK | |
| payee_key | TEXT | Lower-cased, trimmed payee |
| kind | TEXT | `expense` · `income` |
| category_id | FK, CASCADE | Composite FK, so kind matches |
| updated_at | INTEGER | |

`UNIQUE (payee_key, kind)`: Akosua can be "Sending" when you pay her and "Gift" when she pays you.

A rule is learnt when an entry is created, or when an edit changes its category, kind or payee (editing only the amount or time teaches nothing). It is **not** learnt when an SMS entry keeps the category its reference suggested (§3.9 step 5): one person can be paid for different things, so "food" this time says nothing about her usual. "Kept" means the category is the suggested one when the entry is added, even if the user switched away and back. Correcting only the payee's name on an entry does teach its category to the corrected name (accepted: rare, and it's the name the user chose).

### 2.6b `counterparty_accounts`: learnt self-transfers
| Column | Type | Notes |
|---|---|---|
| counterparty_key | TEXT | Lower-cased counterparty name or number from the SMS (e.g. "gcb bank", "0240000000") |
| account_id | FK accounts, CASCADE | The user's own account it means |
| PRIMARY KEY | (counterparty_key) | |

Saved whenever the user taps **"This was a transfer to/from …"**, so the same counterparty is suggested as a transfer next time. This is how MoMo↔GCB transfers get recognised, since the bank shows up by name rather than by number.

### 2.7 `settings` (key → text)
| Key | Default | Meaning |
|---|---|---|
| `onboarding_done` | `0` | |
| `owner_name` | — | The user's own name as it appears on MoMo ("KWAME …"). Received SMS **from yourself** are recognised as transfers. Asked for on the Allow SMS screen. |
| `month_start_day` | `1` | 1–28 |
| `sms_opt_in` | `0` | Tapped **Allow SMS access** during onboarding. No Android permission is granted yet; Phase 7 asks for it when SMS reading arrives, and only then sets `sms_enabled`. |
| `sms_enabled` | `0` | |
| `sms_enabled_at` | — | When SMS was switched on. Auto-add never applies to older messages. |
| `sms_auto_add` | `0` | |
| `sms_auto_add_at` | — | When auto-add was last switched on. Messages already waiting stay in Review. |
| `sms_last_scan_at` | — | |
| `bank_alerts_enabled` | `0` | GCB app notifications switched on (only offered while the `GCB_NOTIFICATIONS` flag isn't `off`). |
| `bank_alerts_hidden` | `0` | How many GCB notifications arrived with their text hidden by Android ("sensitive content", most likely OTPs). Counted, not saved or shown in Review. |
| `app_lock` | `0` | |
| `last_backup_at` | — | |
| `notif_asked` | — | `1` once the notification permission has been asked for (after onboarding). |
| `notif_daily` | on | Cash check-in. Each `notif_*` switch is on unless set to `0`. |
| `notif_daily_hour` | `20` | 18–22. |
| `notif_review` | on | Messages to review. |
| `notif_weekly` | on | Sunday summary. |
| `notif_month` | on | New budget month. |

---

## 3. Rules and calculations

### 3.1 Budget period
- With `month_start_day = d`, a period runs from 00:00 on day d to 00:00 on day d of the next month (exclusive). d is 1–28.
- A period is **named after the month containing its last day**. With d = 25, the period 25 Nov to 24 Dec is "December". With d = 1, it's simply the calendar month.

### 3.2 Account balance (computed, never stored)
Over transactions with `occurred_at >= opening_at`, as **signed sums by kind**:
```
balance = opening_balance
        + Σ income       where account_id    = A   (includes adjustment_in)
        − Σ expense      where account_id    = A   (includes fee rows and adjustment_out)
        − Σ transfer     where account_id    = A
        + Σ transfer     where to_account_id = A
```
Unlike §3.5, the balance **includes** adjustments: they exist to move the balance.

- **Back-dated entries:** an entry dated before `opening_at` is already part of the typed opening balance, so it doesn't change the balance. It still counts in spending totals for its period. The Add and Details screens say so ("Before you added this account, so its balance won't change").

### 3.3 Fees and E-levy
- Each non-zero fee is its **own expense row** in Fees & charges, with `parent_id` set to the main transaction, and the same account and time. One row per fee type.
- A trigger enforces it: a fee row must be an expense in `fees`, on the parent's account (for a transfer, the **source** account).
- Fee rows are deleted with their parent. They're shown inside the parent's Details, not as separate Activity rows. They **do** count in Spent and in the Fees & charges budget.
- When a parent's account or date changes, its fee rows move with it (trigger for the account, data layer for the date).
- If an entry with fees is converted to another kind (e.g. transfer → income), its fee rows stay with it, on its `account_id`.

### 3.4 Transfers
- Money between two of the user's own accounts is **not spending or income**. It's excluded from budgets and In/Out/Kept. A transfer fee is a fee row, so that fee is spending.

### 3.5 Spending and income (per period)
- **Spent** = expense rows (including fee rows) in the period, excluding hidden categories.
- **Income** = income rows in the period, excluding hidden categories.
- **Kept** = Income − Spent (can be negative).

### 3.6 Budgets
Using the frozen rows in `budget_periods` (§2.4b):
```
when period p opens:
  covered(p−1) = a row exists for p−1 AND the budget was created on or before the start of p−1
  carry(p)     = rollover AND covered(p−1)
                   ? min(amount, max(0, row(p−1).amount + row(p−1).carry − spent(p−1)))
                   : 0
  → stored in row(p); never recalculated
limit(p)  = row(p).amount + row(p).carry
left(p)   = limit(p) − spent(p)                      (negative = over)
status    = over     if spent > limit
            warning  if warn_pct set and spent × 100 ≥ warn_pct × limit
            ok
```
- **Carry compounds** through the stored rows, but is **capped at one month's amount**. Food at 900 can never start a month above 1,800.
- **No carry from a partly-covered period.** A budget created on 10 Dec, or on 30 Nov, carries nothing out of that first period.
- **Raising an amount or switching rollover on** affects only the current period onwards. Periods the app never opened (the phone wasn't used that month) are filled in with the **old** settings before the change is saved.
- **Switching rollover on in the first 3 days** of a period (the grace window) carries last period's leftover into this one, still capped. Switching it on later starts carrying from the next period.
- **"Covered" means the whole period:** a budget created any time on a period's **first day** counts as covering it. One created later in the month doesn't.
- **Changing the start day** (e.g. 1 → 25) resets carry. The new periods don't line up with the old rows, so the first new period starts with carry 0. Budgets themselves stay visible throughout.
- **Grace window:** the current row's carry is recalculated whenever figures load, until **3 days** into the period. Late-confirmed SMS from the last evening of the old period are still counted. After that it's frozen.
- Spending added to a closed period after the grace window doesn't change carry already fixed.
- Overspending is never carried.
- Bar colours: ok = mint · warning = honey · over = coral.
- **Home's overall bar** uses the same colours for Spent vs Plan: honey from 80% of the plan, coral past it. (Pebble's mood is separate; it also weighs pace.)
- **Over-budget tip** on Home shows only when the whole plan is used up (mood `over`). Single budgets that are over show on the Budgets tab.
- **Plan** = Σ limit(p) over all budgets. **Left** = Plan − total Spent (§3.5). Unbudgeted spending uses up the plan too.
- **Wording:** Left is "left in your plan" / "left to spend", never just "left", so it isn't mistaken for money in the accounts. Spending in categories without a budget is named ("You spent GH₵100 on Sending, outside your budgets") on Home, Budgets (with a row per category) and the transaction's Details.
- **Days to go** = whole days after today until the period ends ("Last day" on the final day).
- **Per day** = floor(Left ÷ max(days to go, 1)) in whole cedis, shown only if Left > 0.
- **"You usually spend about X"** (Edit budget) = the average Spent in that category over the last 3 complete periods with at least one transaction, rounded to GH₵10. Hidden if there's no history.
- **No budgets:** Home shows Spent only, plus the "Set a monthly budget" prompt.

### 3.7 Pebble's mood
```
pace  = days elapsed including today ÷ days in period
ratio = Spent ÷ Plan
```
Checked top to bottom:
| Mood | When |
|---|---|
| **okay** | No budgets, or day 1–3 of the period with nothing spent |
| **over** | ratio > 1 (spent past the plan) |
| **worried** | ratio > pace + 0.10, **or** any single budget is over |
| **happy** | ratio < pace − 0.10 |
| **okay** | otherwise |

The mascot-moods mockup text will be updated to match this.

### 3.8 Insights
- **One tab only:** Month. Arrows ‹ › browse earlier months. The Week/Year tabs in the mockup are dropped to keep it simple.
- **Spent per month:** current + previous 5 periods.
- **In / Out / Kept:** §3.5.
- **Where it went:** Spent by category, largest first. Shares use largest-remainder rounding, so they add up to exactly 100%.
- **Comparison line:** Spent this period so far vs the previous period up to the same point (same days *and* time of day), capped at the previous period's end. Past months compare whole months. If the previous month had no spending at all, Pebble says there's nothing to compare with yet.
- **Browsing** remembers the month itself, not "N months back", so the view doesn't shift when a new month starts.

### 3.9 SMS → transaction
1. **Arrives** (live) or is **found** by the catch-up scan. Messages from non-allow-listed senders are skipped.
   - **Catch-up scan** runs on app start, on returning to the app, and when the receiver reports a new message. It reads the inbox from `sms_last_scan_at` (minus 10 minutes of overlap; repeats are dropped by fingerprint). The **first** scan starts at the earliest account's `opening_at`: older payments are already in the opening balances.
   - The live receiver keeps only allow-listed senders and queues them natively, so a message that arrives while the app is closed is picked up on next start.
   - Messages are parsed when saved (Phase 7 rows, saved before the parser existed, have `parser_version` 0 and are re-parsed on the next sync).
   - **GCB app notifications** (schema v3, flag and switch on) are queued natively by the notification listener and saved by their own sync (`features/bankAlerts/sync.ts`) on app start, on returning to the app, and when one arrives. Notifications Android hid as "sensitive" have no text and are dropped. GCB's format ("GHS X was debited from your account … and credited to <network> number, <phone>, <NAME>. Transaction ID: …") gives money out with the person, number and network; its date has no time, so the arrival time is used. OTPs keep no text; other notices are `not_money`. Routing uses the active GCB accounts (none → `no_account`; two → Review asks). Details and CSV export show "From the GCB app" / `gcb_app` from the linked message's `channel`, while `transactions.source` stays `sms`.
   - **Order:** OTP and failure messages are set aside first; then the payment rules run; only if none matches are the notice/echo rules and the promo guess (no transaction ID and no balance figure) applied. A real payment that also warns "never share your OTP" still counts.
   - **Echoes:** some payments produce two SMS (MTN airtime: "Your payment … to MTN AIRTIME" + "successfully purchased … Airtime"; XtraCash: "received/transferred" + "Payout/Your repayment …"). Only the first of each pair is money; the echo is `not_money`.
   - **MoMo Boost / XtraBalance:** a draw ("You have used X GHS … from MoMo Boost") is money **in** (the overdraft covers a payment); "An amount X GHS has been repaid" is money out (access fee included). Together they net to what really left the wallet.
   - **Date:** taken from the text; if it's more than 2 days from when the SMS arrived it's treated as a misread and the arrival time is used. (A message that arrives days late, e.g. the SIM was off, gets its arrival time; the balance check corrects any drift.)
   - Messages dated before an account's `opening_at` stay out of Review even before routing runs.
   - A message dated **before the account's `opening_at`** (e.g. read by the test-build "read the last 7 days" button) is already part of the opening balance: when routed to that account, it's set to `ignored` automatically and never offered in Review.
2. **Parsed first, then inserted** with `INSERT OR IGNORE`, so a repeat (same fingerprint, or same provider transaction ID) is dropped by the database.
   - **Re-parsing** a message with a newer parser (in time order): if the transaction ID it finds already belongs to another message, the row is set to `duplicate` and its ID left empty.
   - **Which account** (schema v2), among the provider's active accounts:
     1. If the message's SIM is known, **drop accounts set to a different SIM** (they can't be it). If one left is set to that SIM, that's the account.
     2. If exactly one account is left, that one (e.g. the only wallet, or the only one still "Not sure").
     3. If several are left, the one whose expected balance fits the balance stated in the message (balance before ± amount, §3.10).
     4. Otherwise Review asks "Which MTN account was this?".
   - If **none** is left (the SIM is known and every wallet on this network is set to another SIM), the message is `no_account`, listed as "Add your other MTN wallet". It never falls back to a wallet on another SIM.
   - **Setting or changing an account's SIM** re-runs these steps for its provider's messages still `pending` or `no_account`, like adding an account does.
   - If the provider has **no active account**, the message is set to `no_account`. It isn't counted in Review's badge, and is listed under "Add an MTN MoMo account to track these". **When that account is added**, those messages go back through steps 3–5.
3. **Self-transfer detection.** It's a transfer to or from yourself if any of these hold:
   - `counterparty_number` equals one of your accounts' `phone_number`;
   - the counterparty name matches an account's `holder_name` or `owner_name` (case-insensitive);
   - the counterparty is in `counterparty_accounts`.

   Before suggesting anything, the app **looks for the other half of the transfer**: a transfer with the same amount, on the same or previous day, that has no message on this side linked yet.
   - For **`out`**, that's a transfer **from** this account.
   - For **`in`**, that's a transfer **into** this account.

   If it finds one **whose other side is the account the message names as yours**, the message is linked to it (`matched`, not shown in Review). The search covers the previous, same and next day (transfers cross midnight). A transfer that only matches on amount and day, for a message that doesn't look like a transfer to yourself, is never linked automatically: Review shows it as "Looks like you already added this" (step 4) and the user decides. This works whichever message arrives first, and when the transfer was entered by hand. As with "Same one", the message's fee and E-levy rows are added if the transfer has none.

   Otherwise the message is suggested as a **Transfer** (out: from this account to the matched one; in: into this account). The user picks the other account if it's unknown.

   If instead the other half was **added earlier as income (or spending) on the other account** from that account's own message (e.g. MTN's "received … from GCB Bank" added as income before the GCB notification came), Review shows it as "Looks like you already added this" and **Same one** turns that entry into the transfer, so it's counted once. Never done automatically, and never auto-added. Offered only when that earlier message itself names this account as yours (by number, your name with the network or bank, or "from GCB Bank"): a friend's payment of the same amount is never offered. Adding a transfer whose other half was recorded meanwhile links the message to it instead of adding it again, and **Add all** leaves transfers to yourself out (both halves are often waiting together). The owner's own name is never learnt as a counterparty (it's on every self-transfer, whichever account).
4. **Manual-entry match.** Looks for a manual transaction on the same account, same amount, same **day**, of a matching shape (`out` ↔ expense or transfer-out, `in` ↔ income or transfer-in), not already linked to a message.
   - If found, Review shows "Looks like you already added this".
   - **Same one** links the message (`matched`), copies the message's exact time onto the entry, and adds the message's fee rows if the entry had none.
   - **Add anyway** creates a new one.
5. Otherwise the message is **`pending`** in Review, with a suggested category, in this order:
   1. **The reference** (`src/lib/referenceCategory.ts`), when it points to exactly one category of the right kind:
      - only the part someone typed: cross-network and bank references ("NAME ,0201234567,food from VODAFONE", "NAME,PHONE,food") are read for "food", without the name, number or network tail;
      - one of the user's category names, as a whole word, any case, singular or plural ("food", "For food", "Church offering"). If several names match, the one matching the most words wins ("data bundle" → a "Data bundle" category over "Airtime & data"); a tie is no guess. A name match always beats an everyday word;
      - spending only: everyday words for the starter categories, looked up by the category's current name (chop/waakye/lunch → Food; trotro/bolt/fare/fuel → Transport; data/bundle → Airtime & data; rent/ECG/bill → Bills; pharmacy/hospital → Health; clothes/shoes → Shopping; party/movie → Fun). Not "light", "water", "lab" or "bag" alone: "light soup" is Food, "pure water" and "lab fees" get no guess;
      - never: "Fees & charges" by name ("school fees" isn't a MoMo charge), filler ("1", "-", "momo", "payment"), "NAME,PHONE,…" references, anything over 60 characters, or a reference naming two categories ("food and transport").
   2. **The person**: `payee_rules` (payee, kind).
   3. **The kind of payment**: airtime/bundle → Airtime & data, loan repayment → Bills, merchant → Shopping, other `out` → Sending; interest/loan → Other income, other `in` → Received.

   Review shows why under the category while it's still the suggested one: *From the reference "food"* or *Like last time with Akosua Mensah*. The entry's note is the typed part of the reference when it has meaningful words or is a long number (a meter or student ID, 6+ digits); filler like "1" isn't kept.
6. **Unstated fees.** Some formats take a charge without mentioning it (Telecel withdrawals, found by the Phase 8a balance check). The parser marks them `feeStated: false` (not stored: Review re-parses the kept text). When such a message is added and the account's balance just before is known, fee = balance before − amount − balance after; it's kept only if it's fee-sized (> 0 and ≤ 3% of the amount or ≤ GH₵2) and stored as a normal fee row.
7. **Add it** creates the transaction plus fee rows (`added`). **Ignore** → `ignored`. **"This was a transfer to/from…"** is available in Review and in Details for SMS-created expenses and income. It converts the entry and remembers the counterparty (§2.6b).
8. **Auto-add** (if on) applies only to messages that arrived **live** (saved within 15 minutes of arriving, so never ones found by a catch-up scan) **after the switch was turned on** (`sms_auto_add_at`), fully parsed, with a known wallet and category, and not matching anything in step 3 or 4. It runs after a sync, never just from opening a screen. A message with an unstated fee is auto-added only when its fee can be worked out (step 6). Messages found by the scan always go to Review.
9. **Editing** an SMS-created transaction is allowed (amount, account, category…). The message keeps its original text.
10. **Deleting** an SMS-created transaction marks its message(s) `deleted`, so a re-scan never brings them back.

### 3.10 Balance check (SMS vs app)
- Only for the **newest `added` or `matched`** message per account that has `balance_after` and `occurred_at >= opening_at`. Messages still in Review aren't in the balance yet, so they're never compared.
- Compared with the computed balance (§3.2) up to that message's time.
- **Not compared while an earlier message waits:** if any message for that wallet's network dated at or before the checked one is still in Review (or waiting for a wallet), there's no check and no Fix, because adding it later would make the fix count it twice.
- **Owner's choice (2026-12-05): balances follow the SMS automatically.** Whenever a message is added, linked ("Same one" or automatically), or the inbox runs, any wallet whose check differs gets the correcting adjustment at once (noted "Balance updated to match your MTN MoMo SMS"), never counted as spending. The "Balance differs … Fix it" card remains only as a fallback.
- If they differ, the account shows "Balance differs by GH₵x". **Fix it** adds an adjustment row at `max(message time, opening_at)`, so it always lands where the balance counts it. A newer message replaces the check.

### 3.11 Deleting things
| Item | Behaviour |
|---|---|
| Transaction | Hidden at once, with a 5-second **Undo** snackbar. The real delete happens only when the snackbar closes, so Undo restores everything exactly (fee rows, SMS links). On delete, in one transaction: linked messages → `deleted`, then the row is removed (fee rows cascade). **This order is required:** the database refuses to delete a transaction that still has `added`/`matched` messages. Edits such as "convert to transfer" are therefore done **in place** (UPDATE), never as delete-and-reinsert. |
| Account | Deleted if it has no transactions, otherwise archived (its learnt `counterparty_accounts` rules are removed). |
| Category | Deleted if no transactions use it (its budget and payee rules go with it, CASCADE). Otherwise archived, and its budget and payee rules are removed. System categories: neither. |
| Archived items | Can't be **chosen** for new entries or moved onto by an edit. Existing entries that use them stay fully editable (e.g. fixing a note). |
| Budget | Deleted. |

### 3.12 Backup, restore, export
- **Backup (as built, Phase 9):** a snapshot of the whole database (`serializeAsync`, which includes the WAL), taken with the app's queue held so no half-finished transaction can be in it. Its header is marked as a normal rollback-journal database (the live one runs in WAL mode, which an in-memory copy can't open). Optionally encrypted with a passphrase. Shared as a `.ftbackup` file through the share sheet (Drive, Files, …); the cache copy is deleted afterwards, and leftovers are swept.
- **Restore:**
  1. Pick the file; the picker's cache copy is deleted once read. Decrypt if locked (a wrong passphrase or damage is detected by GCM).
  2. Open it in memory; `PRAGMA integrity_check` and `foreign_key_check`; it must have the app's tables; `user_version` ≤ what this app supports, otherwise refuse ("Update the app first"); older versions are migrated in memory.
  3. Show what's in it (accounts, transactions, newest entry) and ask before replacing.
  4. With the queue held, copy it over the live database with SQLite's backup API (one write transaction: a failure leaves the data unchanged), then reload the app.
- **Local backup too:** a "Save backup file" option writes the same snapshot to the phone's Downloads (via the share sheet). It works without Google, and it survives a reinstall signed with a different key.
- **Signing key:** Drive's private app folder is tied to the app's package name and signing key. The release keystore is created once in Phase 9, kept safe, and reused for every build.
- **Encryption of backups:** *decided (owner, 2026-12-05):* **optional passphrase**, off by default. When on, the backup is encrypted (AES-256-GCM, key from the passphrase with PBKDF2-SHA256); the app warns that a forgotten passphrase means the backup can't be restored.
- **Drive backup:** *decided:* the backup file comes first (Phase 9); automatic Drive backup is added later, once a Google Cloud project is set up.
- **CSV export:** transactions with date, kind, amount (GH₵ decimal), account, to-account, category, payee, note, source. A confirmation warns that the file isn't protected.

### 3.14 Notifications (local only)
Scheduled on the phone with no push server, and nothing is sent anywhere. The app's code doesn't run while it's closed, so the whole plan (`lib/notificationPlan.ts`) is rebuilt on app start, on coming back, on going to the background, and when the last of any overlapping SMS syncs finishes. Nothing is scheduled before onboarding or without permission. While the app is open, reminders stay silent.
- **Cash check-in** (Reminders): every evening at `notif_daily_hour`, 14 evenings ahead. Tonight's is skipped if hand-added spending (an expense) is already dated today. The wording rotates. A tap opens Add.
- **Messages to review** (Reminders): only when SMS reading or GCB notifications are on and messages are waiting, at 18:00 and at least 2 h after the plan is made (otherwise 18:00 the next day). It shows the count. A tap opens Review.
- **Your week** (Summaries): Sundays at 19:00, the next 3 Sundays. The figures ("GH₵X spent since Monday, mostly on Food") are quoted only when they were read within 24 h of that Sunday; otherwise the wording is general. A tap opens Insights.
- **New month** (Summaries): 08:00 on the first day of the next budget month (this month's, if it's before 08:00 on its first day). A tap opens Budgets, or New budget when there are none.
- **Lock screen:** Summaries are SECRET (never shown on the lock screen). Reminders are PRIVATE and carry no amounts or names.
- **Times are approximate:** there's no exact-alarm permission, so Android may defer a notification to save battery.
- **Later:** payment captured (native, from the SMS receiver), and budget warning / over budget.

### 3.13 Rounding
- Money is shown with 2 decimals, except per-day, "usually spend" and the Insights comparison figures (whole cedis).
- Percentages are rounded with largest-remainder within a breakdown, and with normal rounding elsewhere.

---

## 4. SQL (schema v1, then v2, then v3)

Connection setup (every open, outside migrations):
```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
```

Migration 1 (in one transaction):
```sql
CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('momo','bank','cash','other')),
  provider TEXT CHECK (provider IN ('mtn','telecel','at','gcb')),
  phone_number TEXT,
  holder_name TEXT,
  initial TEXT NOT NULL,
  color TEXT NOT NULL,
  opening_balance INTEGER NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  opening_at INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX accounts_active_provider ON accounts(provider)
  WHERE provider IS NOT NULL AND archived_at IS NULL;

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL,
  color TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income')),
  description TEXT,
  system_key TEXT UNIQUE,
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (id, kind)
);
CREATE TRIGGER category_system_no_delete BEFORE DELETE ON categories
WHEN OLD.system_key IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'system categories cannot be deleted');
END;

CREATE TABLE transactions (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income','transfer')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  to_account_id INTEGER REFERENCES accounts(id),
  category_id INTEGER,
  occurred_at INTEGER NOT NULL,
  payee TEXT,
  note TEXT,
  parent_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','sms')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (category_id, kind) REFERENCES categories(id, kind),
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK (
    (kind = 'transfer' AND to_account_id IS NOT NULL AND to_account_id <> account_id
       AND category_id IS NULL AND parent_id IS NULL)
    OR
    (kind <> 'transfer' AND to_account_id IS NULL AND category_id IS NOT NULL)
  )
);
CREATE INDEX tx_occurred      ON transactions(occurred_at);
CREATE INDEX tx_kind_occurred ON transactions(kind, occurred_at);
CREATE INDEX tx_cat_occurred  ON transactions(category_id, occurred_at);
CREATE INDEX tx_account       ON transactions(account_id);
CREATE INDEX tx_to_account    ON transactions(to_account_id);
CREATE INDEX tx_parent        ON transactions(parent_id);

-- Fee rows: expense, in the 'fees' category, on the parent's (source) account.
CREATE TRIGGER tx_fee_row_check_ins BEFORE INSERT ON transactions
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'fee row must be an expense in fees on the parent account')
  WHERE NEW.kind <> 'expense'
     OR NEW.category_id IS NOT (SELECT id FROM categories WHERE system_key = 'fees')
     OR NEW.account_id IS NOT (SELECT account_id FROM transactions WHERE id = NEW.parent_id)
     OR (SELECT parent_id FROM transactions WHERE id = NEW.parent_id) IS NOT NULL;
END;
CREATE TRIGGER tx_fee_row_check_upd BEFORE UPDATE ON transactions
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'fee row must be an expense in fees on the parent account')
  WHERE NEW.kind <> 'expense'
     OR NEW.category_id IS NOT (SELECT id FROM categories WHERE system_key = 'fees')
     OR NEW.account_id IS NOT (SELECT account_id FROM transactions WHERE id = NEW.parent_id)
     OR (SELECT parent_id FROM transactions WHERE id = NEW.parent_id) IS NOT NULL;
END;
-- A row that has fee rows can't itself become a fee row.
CREATE TRIGGER tx_parent_not_nested BEFORE UPDATE OF parent_id ON transactions
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'a parent cannot become a fee row')
  WHERE EXISTS (SELECT 1 FROM transactions WHERE parent_id = NEW.id);
END;
-- Fee rows follow their parent when its (source) account changes.
CREATE TRIGGER tx_fee_rows_follow_parent AFTER UPDATE OF account_id ON transactions
WHEN NEW.parent_id IS NULL AND NEW.account_id IS NOT OLD.account_id
BEGIN
  UPDATE transactions SET account_id = NEW.account_id, updated_at = NEW.updated_at
  WHERE parent_id = NEW.id;
END;

CREATE TABLE sms_messages (
  id INTEGER PRIMARY KEY,
  sender TEXT NOT NULL,
  body TEXT,
  received_at INTEGER NOT NULL,
  sim_slot INTEGER,
  fingerprint TEXT NOT NULL UNIQUE,
  provider TEXT CHECK (provider IN ('mtn','telecel')),
  parser_version INTEGER NOT NULL,
  parse_status TEXT NOT NULL CHECK (parse_status IN ('parsed','unrecognised','not_money')),
  direction TEXT CHECK (direction IN ('in','out')),
  amount INTEGER, fee INTEGER, elevy INTEGER, balance_after INTEGER,
  counterparty TEXT,
  counterparty_number TEXT,
  counterparty_network TEXT,
  reference TEXT,
  provider_txn_id TEXT,
  occurred_at INTEGER,
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','added','matched','ignored','deleted','no_account','duplicate')),
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  CHECK (review_status NOT IN ('added','matched') OR transaction_id IS NOT NULL)
);
CREATE UNIQUE INDEX sms_provider_txn ON sms_messages(provider, provider_txn_id)
  WHERE provider_txn_id IS NOT NULL;
CREATE INDEX sms_review ON sms_messages(review_status);
CREATE INDEX sms_transaction ON sms_messages(transaction_id);

CREATE TABLE budgets (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind = 'expense'),
  amount INTEGER NOT NULL CHECK (amount > 0),
  warn_pct INTEGER CHECK (warn_pct BETWEEN 50 AND 100),
  rollover INTEGER NOT NULL DEFAULT 0 CHECK (rollover IN (0,1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (category_id, kind) REFERENCES categories(id, kind) ON DELETE CASCADE
);
CREATE TRIGGER budget_not_hidden BEFORE INSERT ON budgets
BEGIN
  SELECT RAISE(ABORT, 'no budgets on hidden categories')
  WHERE (SELECT hidden FROM categories WHERE id = NEW.category_id) = 1;
END;
CREATE TRIGGER budget_not_hidden_upd BEFORE UPDATE OF category_id ON budgets
BEGIN
  SELECT RAISE(ABORT, 'no budgets on hidden categories')
  WHERE (SELECT hidden FROM categories WHERE id = NEW.category_id) = 1;
END;

CREATE TABLE budget_periods (
  budget_id INTEGER NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  period_start INTEGER NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  carry INTEGER NOT NULL DEFAULT 0 CHECK (carry >= 0),
  PRIMARY KEY (budget_id, period_start)
);

CREATE TABLE counterparty_accounts (
  counterparty_key TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE payee_rules (
  id INTEGER PRIMARY KEY,
  payee_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income')),
  category_id INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (payee_key, kind),
  FOREIGN KEY (category_id, kind) REFERENCES categories(id, kind) ON DELETE CASCADE
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

PRAGMA user_version = 1;
```

Migration 2 (several wallets per provider, told apart by SIM):
```sql
DROP INDEX IF EXISTS accounts_active_provider;
ALTER TABLE accounts ADD COLUMN sim_slot INTEGER CHECK (sim_slot IN (0, 1));
CREATE UNIQUE INDEX accounts_active_sim ON accounts(sim_slot)
  WHERE sim_slot IS NOT NULL AND archived_at IS NULL;
PRAGMA user_version = 2;
```

Migration 3 (GCB app notifications, kept with the SMS: provider `gcb` and a `channel` column). SQLite can't change a CHECK in place, so the table is rebuilt with explicit column lists. No table references `sms_messages`, so this is safe with foreign keys on:
```sql
DROP INDEX IF EXISTS sms_provider_txn;
DROP INDEX IF EXISTS sms_review;
DROP INDEX IF EXISTS sms_transaction;
CREATE TABLE sms_messages_v3 (
  id INTEGER PRIMARY KEY,
  sender TEXT NOT NULL,
  body TEXT,
  received_at INTEGER NOT NULL,
  sim_slot INTEGER,
  fingerprint TEXT NOT NULL UNIQUE,
  provider TEXT CHECK (provider IN ('mtn','telecel','gcb')),
  channel TEXT NOT NULL DEFAULT 'sms' CHECK (channel IN ('sms','notification')),
  parser_version INTEGER NOT NULL,
  parse_status TEXT NOT NULL CHECK (parse_status IN ('parsed','unrecognised','not_money')),
  direction TEXT CHECK (direction IN ('in','out')),
  amount INTEGER, fee INTEGER, elevy INTEGER, balance_after INTEGER,
  counterparty TEXT,
  counterparty_number TEXT,
  counterparty_network TEXT,
  reference TEXT,
  provider_txn_id TEXT,
  occurred_at INTEGER,
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','added','matched','ignored','deleted','no_account','duplicate')),
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  CHECK (review_status NOT IN ('added','matched') OR transaction_id IS NOT NULL)
);
INSERT INTO sms_messages_v3
  (id, sender, body, received_at, sim_slot, fingerprint, provider, channel, parser_version, parse_status,
   direction, amount, fee, elevy, balance_after, counterparty, counterparty_number, counterparty_network,
   reference, provider_txn_id, occurred_at, review_status, transaction_id, created_at)
SELECT id, sender, body, received_at, sim_slot, fingerprint, provider, 'sms', parser_version, parse_status,
   direction, amount, fee, elevy, balance_after, counterparty, counterparty_number, counterparty_network,
   reference, provider_txn_id, occurred_at, review_status, transaction_id, created_at
FROM sms_messages;
DROP TABLE sms_messages;
ALTER TABLE sms_messages_v3 RENAME TO sms_messages;
CREATE UNIQUE INDEX sms_provider_txn ON sms_messages(provider, provider_txn_id)
  WHERE provider_txn_id IS NOT NULL;
CREATE INDEX sms_review ON sms_messages(review_status);
CREATE INDEX sms_transaction ON sms_messages(transaction_id);
PRAGMA user_version = 3;
```

`transactions` is created before `sms_messages`. Forward references would work in SQLite anyway, but this order reads naturally.

---

## 5. Known differences from the mockups (to update)
1. **Home (normal):** Pebble is shown *happy* with 78% spent on day 18 and Fun over budget. Under §3.7 that's **worried**. The mockup gets new numbers or the worried face.
2. **Mascot moods:** the text changes to match §3.7. Worried = "ahead of pace, or a budget is over". Over = "spent past the plan".
3. **Insights:** the Week/Month/Year tabs are replaced with a month switcher (‹ December ›).
4. **Activity:** the 🛒 and 🚕 icons become the category icons (🍗, 🚌).
5. **Allow SMS:** "Nothing leaves your phone" becomes "Your messages never leave your phone", because backup is a separate, opt-in feature. The screen also asks for the owner's MoMo name, and the account screens ask for each wallet's phone number.
6. **Review:** gains "This was a transfer to…" and the "Looks like you already added this" state.

---

## 6. QA review (revision 1 → 2)
An independent QA agent reviewed revision 1 against the requirements and all 17 mockups, and ran the SQL. It found **5 blockers**. All are fixed above:

| Finding | Fix |
|---|---|
| SMS transfers between own accounts counted as spending + income | §3.9 step 3, `phone_number`, `owner_name`, many-to-one SMS links |
| Backup copied a WAL database unsafely | §3.12: `VACUUM INTO`, WAL cleanup, version guard |
| `adjustment_in` double-counted in balance | §3.2 rewritten as signed sums by kind |
| Balance check and fix broken for messages before `opening_at` | §3.10 |
| Rollover over-carried for new budgets and didn't compound | §3.6 `active(p)` + compounding |

Also fixed:
- Pragmas moved out of the migration.
- Category kind enforced by composite FKs.
- Fee rules enforced by triggers.
- Category-delete cascades.
- `payee_rules` made per kind.
- Fingerprint without timestamp, plus a unique index on provider transaction ID.
- Missing SMS fields added.
- Period naming fixed, comparison-length cap, "usually spend" defined.
- Mood rules made consistent.
- Same-day manual matching.
- Allow-list-only SMS reading, `allowBackup=false`, null bodies for non-money messages.
- Integer `warn_pct` maths and rounding rules, indexes, delete-undo, `no_account` status, auto-add limited to new messages.

### QA round 2 (revision 2 → 3)
A re-review confirmed 14 of the 19 findings fixed and the SQL clean. It found **one new blocker**: compounding rollover combined with "edits apply to past periods" could inflate limits (raising Food to 1,500 after a year gave a limit of 8,700). Fixes:

| Finding | Fix |
|---|---|
| Rollover inflation (blocker) | `budget_periods` stores each period's amount and carry when it opens. Carry is capped at one month's amount, and only fully covered periods count (§2.4b, §3.6). |
| "Sent" side of a transfer didn't look for an existing transfer | §3.9 step 3 looks for the other half in both directions. |
| Bank transfers not recognised; one owner name | `holder_name` per account plus learnt `counterparty_accounts` |
| Balance check compared messages still in Review | Only `added`/`matched` messages. "Same one" copies the SMS time. |
| Trigger gaps (nesting on update, fee rows not following parent, budget moved to hidden category, system categories deletable) | Four triggers added. |
| Parse-then-insert order, re-parse conflicts | §3.9 steps 1–2, `duplicate` status |
| Restore safety, signing key | `integrity_check`, `.prev` rollback, local backup file, pinned keystore |
| Undo vs real delete | Delete deferred until the snackbar closes |
| Nits | Period naming wording, `no_account` re-processing, CHECK that `added`/`matched` has a transaction, day-based fingerprint |

### QA round 3 (final)
Verdict: **ready for Phase 2.** All round-2 items fixed. Three minor should-fixes were folded in:
- Self-transfer matches add the SMS fees.
- Carry has a 3-day grace window.
- The delete order is required, and edits are made in place.

Also added: a CHECK so a row can't be its own parent. Remaining tiny gaps are paths the data layer never takes (clearing `system_key`, hiding a category that has a budget, carry > amount, counterparty rules on archived accounts). They'll be covered by data-layer checks and tests in Phase 2.

### Phase 2 build + QA (revision 4)
Building the data layer and its QA review turned up gaps in the rules, not in the SQL (unchanged). They're settled in §3.3, §3.6 and §3.11:
- Start-day changes reset carry instead of hiding budgets.
- Missed periods keep their old settings.
- Rollover switched on during the grace window.
- First-day creation counts as covering the period.
- Fee rows when an entry's kind changes.
- Archived items only refused when newly chosen.

## 7. Open question for the owner
- ~~Encrypt backups with a passphrase?~~ Decided: optional passphrase (§3.12).

## 8. Later (parked by the owner)
- **GCB app notifications** are being added behind a feature flag (`docs/plans/gcb-notifications.md`): transfers made in the GCB app, which sends no SMS for them.
- **GCB card debits by SMS.** The owner's phone has messages from sender `GCB Bank` (73 found in Phase 7): debits from the GCB card. Not read for now (GCB stays manual). Adding it later means: allow-list `GCB Bank`, a GCB parser, and routing to the GCB account. The owner may need to adjust alert settings with GCB first.
- **"Don't count this category"** (from the Phase 5 research): let a category, e.g. rent or savings, stay out of the monthly plan, as Monzo and Copilot allow.
