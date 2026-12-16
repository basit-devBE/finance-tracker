# Finance Tracker

**A private money tracker for Ghana, on Android.** It reads your MTN MoMo and Telecel Cash payment texts and turns them into transactions automatically, fees included. You set monthly budgets, and Pebble, the app's mascot, tells you how the month is going. There's no account and no server: everything stays on your phone.

![Finance Tracker: SMS payments become transactions, a one-number dashboard with Pebble's moods, and on-device privacy](docs/images/overview.png)

## What it does

- **Reads MoMo texts.** Payment messages from `MobileMoney` (MTN) and `T-CASH` (Telecel Cash) become transactions, with fees split out. Fees that a message doesn't state, like those on Telecel withdrawals, are worked out from the balance.
- **Knows transfers to yourself.** Money moved between your own wallets is recognised by phone number, account name, learned links and both sides' texts, so it isn't counted as spending.
- **Files payments by their reference.** A payment with the reference "food", "trotro" or a category's name goes into that category.
- **GCB app transfers (experimental, Settings → Labs).** GCB sends no text when you send money from its app, only a notification. With notification access, the app reads the GCB app's notifications into Review, and a transfer to your own wallet pairs up with the MoMo text.
- **Tells two SIMs apart.** Two MTN numbers on one phone are kept separate by SIM slot.
- **Budgets and a plan.** Each category can have a monthly budget, and your plan is all of them added up. Spending outside your budgets still counts towards the plan.
- **Insights.** See where the money went and compare it with last month.
- **Safety.** A fingerprint or phone PIN app lock, backup files with an optional passphrase (AES-256-GCM), and CSV export.

Other bank and cash spending (for example, a GCB card) is entered by hand.

## Privacy

- All data lives in a SQLite database in the app's private storage.
- The app makes **no network requests**: no analytics, no crash reporting, no remote updates. Android's automatic cloud backup is turned off.
- SMS messages from senders other than the two networks above are dropped on the phone and never stored. One-time-code messages are never kept.
- With GCB app notifications switched on (off by default), Android gives the app every app's notifications. The native listener keeps only those from the GCB app (`com.modefin.gcbui`) and drops every other one on the spot: not stored, not counted, not logged. Turning the feature off hides the listener; the screen offers Android's access page first so access can be removed too.
- Data only leaves the phone when you save a backup file or export a CSV yourself.

## Getting it

There's no Play Store listing. Google Play restricts apps that read SMS, so the app is installed from an APK ("sideloaded"). Build your own as described below.

## Building it

The project uses Expo SDK 58, React Native, TypeScript and expo-sqlite. SMS reading is a small local native module (`mobile/modules/sms-reader`, Kotlin), so you need a **development build**; Expo Go won't work.

```bash
cd mobile
npm install
npm test            # Node 26+ (the tests use node:sqlite)
npm run typecheck
npm run lint
```

**Run on a phone:** build a development client once, install it, then start Metro:

```bash
npx eas-cli build --profile development --platform android   # or: npx expo run:android
npx expo start --dev-client
```

**Release APK:** `npx eas-cli build --profile production --platform android`

> **Building a fork with EAS?** `mobile/app.json` points at the maintainer's Expo project (`extra.eas.projectId` and `owner`). Remove those two entries and run `npx eas-cli init` to create your own project. Consider changing `android.package` too.

The web preview (`npx expo start --web`) is handy for screens, but it has no SMS. It needs cross-origin isolation headers for expo-sqlite.

## Project layout

| Path | What's in it |
|---|---|
| `mobile/src/app/` | Screens (expo-router) |
| `mobile/src/db/` | Database layer: schema and migrations, transactions, budgets, insights, SMS inbox, backup |
| `mobile/src/lib/` | Pure logic: the SMS parser, reference → category, money, dates, Pebble's messages |
| `mobile/src/features/` | SMS sync, app lock, onboarding, undo |
| `mobile/modules/sms-reader/` | Native SMS receiver and inbox reader (Kotlin) |
| `mobile/tests/` | Node test runner tests (database tests run against node:sqlite) |
| `docs/data-model.md` | The spec: schema, money rules, budgets, the SMS pipeline. Changes to rules land here too. |

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). The most useful contribution is **SMS formats the app doesn't understand yet**, with every personal detail replaced by made-up ones.

## Disclaimer

This is an independent personal project. It isn't affiliated with or endorsed by MTN, Telecel or any bank. It's a budgeting aid, not financial advice. Check important figures against your provider's statement.

## License

[MIT](LICENSE)
