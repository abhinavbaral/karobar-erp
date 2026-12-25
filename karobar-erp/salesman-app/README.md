# Karobar Salesman (React Native / Expo)

The salesman's phone app: one role, four tabs.

- **My day:** start and end the trip (odometer), check in at each shop on today's route, record the outcome, take an order, check out. Google Maps links for one shop or the rest of the route.
- **Orders:** his own sales orders with status filters. Each order shows its parts, totals, the approval route (which step it is waiting on), quantity changes and rejection reasons.
- **Customers:** shops on his routes, with balance, credit limit and age of what they owe (over 60 days, over limit). Call, WhatsApp, map, new order.
- **Stock:** search by part no., name, brand or vehicle. Shows stock per godown, dealer price and MRP. Buying rates and landed costs are not shown.

Other details:
- A notification bell lists rejected orders, quantity changes and invoiced orders. Tapping one opens the order.
- Light, dark or phone setting. "Switch salesman" is in the initials menu.
- The Android back button closes a sheet, then goes back a page, then returns to My day, then leaves the app.

## Shared logic

The app does not copy the office app's rules. It imports them from `../src`:
- `src/store/store.jsx` holds every action. `saveDoc`, `checkIn`, `startTrip` and the rest run the same code in both apps.
- `src/store/calc.js`, `route.js`, `stock.js` and `seed.js`, plus `src/lib/format.js`, `bs.js` and `geo.js`, are shared too.

Bikram Sambat dates, the credit and discount limits, and the approval route are therefore identical in both apps.
`metro.config.js` makes this work: it watches the repo root but resolves packages only from this folder's `node_modules`.
Keep `salesman-app/` inside the same git repo as `src/`. EAS uploads the whole repo and builds from this folder.

## Build the APK with EAS (no Android Studio needed)

One-time setup:

```
npm install -g eas-cli
eas login                 # your expo.dev account (free)
cd salesman-app
npm install
eas init                  # links the project to your Expo account, adds the projectId to app.json
```

Each build:

```
cd salesman-app
npm run build:apk         # = eas build -p android --profile preview
```

EAS builds on Expo's servers. Gradle and the Android SDK are not needed on your PC. When the build finishes, you get a link and a QR code. Open it on the phone to install the APK.
The first build asks to create an Android keystore: let EAS create and keep it. Every future update must be signed with the same key.

- `npm run build:play` makes an `.aab` for the Play Store (profile `production`).
- For each update, raise `version` and `android.versionCode` in `app.json`.

## Try it without building

```
cd salesman-app
npm install
npx expo start            # scan the QR code with the Expo Go app (if Expo Go supports this SDK), or press w for a browser
```

## Data (important)

Until the backend exists, all data stays on the phone (AsyncStorage) and starts from the demo data. As a result:
- orders taken on a phone do not reach the office, and nothing from the office reaches the phone;
- uninstalling the app or clearing its data wipes everything on it.

Use this build to try the flow on real phones. It is not ready to take live orders until the backend is in place. When the backend arrives, the store's `persist` / `initialState` hooks are where sync plugs in. Screens and rules stay as they are.
