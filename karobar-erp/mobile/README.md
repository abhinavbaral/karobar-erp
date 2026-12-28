# Karobar Khata mobile app (React Native / Expo)

One app for the people who work on the phone. Each person picks their name once; the tabs depend on their role.

**Salesman:** My day, Orders, Money, Shops, Reports, Stock (unchanged).

- **My day:** today's route, check in at each shop, record the outcome, take an order, check out.
- **Orders, Money, Shops, Reports, Stock:** his orders and their approval route, collections and expenses, shop balances and dues, his targets and reports, stock search without buying costs.

**Owner and supervisor:** Today, Approve, Dues, Stock, Office.

- **Today:** sales, collections and new orders today, what is waiting for you, receivables and over-60-day dues, each salesman's visits, orders and collections.
- **Approve:** orders at your approval step (change quantities, reject with a reason, approve; the supervisor can also ask the owner) and the store keeper's stock out / stock back requests. The owner also sees what is waiting on the supervisor and can decide it. The tab shows how many are waiting.
- **Dues:** every shop by what it owes, over 60 days or over limit, filter by salesman.
- **Stock:** same search, plus average cost.
- **Office:** the whole office web app inside the app (purchase, L/C, accounts, reports, settings). Enter the address where it is hosted once. Until the backend is live it keeps its own data, like a separate PC.

Billing and the store keeper are not in the app: they work on the office PC.

Other details:
- A notification bell lists what needs you. Tapping one opens the order.
- Light, dark or phone setting. "Switch person" is in the initials menu.
- The Android back button closes a sheet, then goes back a page, then returns to the first tab, then leaves the app.

## Shared logic

The app does not copy the office app's rules. It imports them from `../shared`:
- `shared/store/store.jsx` holds every action. `saveDoc`, `checkIn` and the rest run the same code in both apps.
- `shared/store/calc.js`, `route.js`, `stock.js` and `seed.js`, plus `shared/lib/format.js` and `bs.js`, are shared too.

Bikram Sambat dates, the credit and discount limits, and the approval route are therefore identical in both apps.
`metro.config.js` makes this work: it watches the repo root but resolves packages only from this folder's `node_modules`.
Keep `mobile/` inside the same git repo as `shared/`. EAS uploads the whole repo and builds from this folder.

## Build the APK with EAS (no Android Studio needed)

One-time setup:

```
npm install -g eas-cli
eas login                 # your expo.dev account (free)
cd mobile
npm install
eas init                  # links the project to your Expo account, adds the projectId to app.json
```

Each build:

```
cd mobile
npm run build:apk         # = eas build -p android --profile preview
```

EAS builds on Expo's servers. Gradle and the Android SDK are not needed on your PC. When the build finishes, you get a link and a QR code. Open it on the phone to install the APK.
The first build asks to create an Android keystore: let EAS create and keep it. Every future update must be signed with the same key.

- `npm run build:play` makes an `.aab` for the Play Store (profile `production`).
- For each update, raise `version` and `android.versionCode` in `app.json`.

## Try it without building

```
cd mobile
npm install
npx expo start            # scan the QR code with the Expo Go app (if Expo Go supports this SDK), or press w for a browser
```

## Data (important)

Until the backend exists, all data stays on the phone (AsyncStorage) and starts from the demo data. As a result:
- orders taken on a phone do not reach the office, and nothing from the office reaches the phone;
- uninstalling the app or clearing its data wipes everything on it.

Use this build to try the flow on real phones. It is not ready to take live orders until the backend is in place. When the backend arrives, the store's `persist` / `initialState` hooks are where sync plugs in. Screens and rules stay as they are.
