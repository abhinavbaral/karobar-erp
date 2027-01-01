# Karobar Khata mobile app (React Native / Expo)

The app for salesmen, on the company's cloud (the same data as the office website).

**Sign in:** with the username and password the owner made on the website (People → New login, role Salesman,
"Which salesman"). The login must be linked to a salesman who is on the Salesmen list with the same name.

**Tabs:** My day, Orders, Money, Shops, Reports, Stock.

- **My day:** today's route (or any shop), check in, record the outcome, take an order, check out.
- **Orders:** his orders and where they are on their approval route; rejected or changed orders show in the bell.
- **Money:** collections and expenses; what he is holding until he hands it in.
- **Shops, Reports, Stock:** shop balances and dues, his targets and reports, stock search without buying costs.

Everything goes to the cloud through the same code the website uses (`web/src/sync/sales.js`, `money.js`,
`purchase.js`); `metro.config.js` points their `./cloud.js` at `src/cloud.js` (the phone's sign-in and Supabase
client). Owners, supervisors, billing and the store work on the website. Without internet the app shows its last copy.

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
