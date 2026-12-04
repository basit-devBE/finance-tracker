# Finance Tracker: mobile app

Expo (SDK 58) + React Native + TypeScript. Android only, all data stored on the phone.
See the repo root `README.md` for the project overview and `docs/data-model.md` for the data rules.

## Run it on your phone
1. Install **Expo Go** from the Play Store on the phone.
2. Put the phone and the laptop on the same Wi-Fi.
3. In this folder:
   ```bash
   npm install
   npx expo start
   ```
4. Scan the QR code shown in the terminal with Expo Go.

From Phase 7 (SMS capture) the app needs a **development build** instead of Expo Go, because it adds native code.

## Checks (run before every commit)
```bash
npx tsc --noEmit      # types
npx expo lint         # lint
npx expo-doctor       # dependency/config health
```

## Layout
| Path | What |
|---|---|
| `src/app/` | Screens (Expo Router: every file is a route) |
| `src/app/(tabs)/` | The 4 bottom tabs: Home, Activity, Budgets, Insights |
| `src/components/` | Shared UI: `AppText`, `Pebble`, `Screen`, `TabIcon`, … |
| `src/theme/tokens.ts` | Design tokens: the only place colours, sizes and fonts are defined |
| `assets/images/` | App icon layers, splash image, favicon (Pebble artwork) |

## Notes
- Fonts: Hanken Grotesk (headings, numbers) and Geist (text), imported per weight so only the 6 faces used are bundled.
- `react-native-reanimated` / `react-native-worklets` are kept for animations in later phases (Pebble, sheets).
- `android.allowBackup` is `false`: Android's own cloud backup never uploads the database. Backups are the app's own feature (Phase 9).
