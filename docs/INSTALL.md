# Karobar Khata — installation and setup

| Part | Who uses it | Folder |
|---|---|---|
| Web page (books + business screens) | Any browser | `web/`: `npm run build:web` |
| Mobile app (Android) | Salesmen, owner, supervisor | `mobile/` |
| PC app (Windows), same screens as the web page | Office PCs | `pc/`: `npm run pc:win` makes the installer |
| Backend (Supabase) | All apps | `server/` (not built yet) |

All apps share the same business logic (`shared/`). Right now data lives on each device (browser storage / phone storage). The backend that will share data between them is not built yet, so a salesman's order does not reach the office PC until it is.

---

## 1. What to install first (once per computer)

| Tool | Version | Get it |
|---|---|---|
| Node.js | 20 or newer (LTS) | https://nodejs.org — "LTS" installer, keep "Add to PATH" ticked |
| Git (optional) | any | https://git-scm.com — needed only for Render hosting |

Check in a new terminal (Command Prompt / PowerShell on Windows):

```
node -v     # v20.x or higher
npm -v
```

---

## 2. Web app

### Quick way
- **Windows:** double-click `scripts/setup-windows.bat`
- **Mac / Linux:** `sh scripts/setup.sh`

It checks Node, installs packages for both apps and builds the web app. Then:

- `scripts/start-windows.bat` (or `npm start` from the project folder) → open **http://localhost:8080**

### By hand

From the project folder:

```
npm run setup        # once, and after every zip that changes a package.json (installs web/, pc/ and mobile/)
npm run demo         # while developing, sample company → http://localhost:5173 (reloads on save)
npm run build:web    # makes web/dist-web/ (the web page)
npm start            # serves the web page + exchange rates → http://localhost:8080
npm run pc           # PC app, reloads on save
npm run pc:win       # Windows installer → pc/release
```

### Use it from other devices in the office
Run `npm start` on one PC, find its IP (`ipconfig` on Windows, e.g. 192.168.1.20) and open `http://192.168.1.20:8080` on the other device on the same Wi-Fi. Allow Node through Windows Firewall when it asks. Note: each device keeps its own data until the backend exists.

### Host it online (Render, free plan)
1. Put the project on GitHub (private repo is fine).
2. Render → New → Blueprint → pick the repo. It reads `render.yaml`: builds from `web/` with `npm ci && npm run build:web`, then `npm start`, Node 20.
3. Render gives a `https://karobar-khata.onrender.com` style link. Free plan sleeps after ~15 minutes idle; the first open after that takes ~30–60 s.

### First run
The software starts **blank**: no company details, items, customers, vendors, banks, salesmen, bills or journals. The cockpit shows a getting-started list:
1. Settings → company name, short name, PAN, address, VAT, INR rate
2. Settings → bank accounts (with opening balances)
3. Inventory → items (opening stock), stock groups, godowns
4. Sales → customers · Purchase → vendors (with bank details for the PI)
5. Salesmen → add each salesman (they then appear in the phone app)

- Sidebar → **Viewing as** switches role (Owner, Supervisor, Store, Billing, Accountant).
- Settings → **Data**: *Clear everything* (back to blank) or *Load demo data* (the sample company with one fully received Brakes India import, to show clients).

---

## 3. Mobile app (Android): salesman, owner, supervisor

### Try it on a phone (no build)
1. Install **Expo Go** from the Play Store on the phone.
2. On the PC:
   ```
   cd mobile
   npm install
   npx expo start
   ```
3. Scan the QR code with Expo Go. Phone and PC must be on the same Wi-Fi.
   - "Failed to download remote update": run `npx expo start --tunnel`, or turn off mobile data and VPN on the phone, and allow Node through the Windows Firewall.

### Make the APK (to install without Expo Go)
APKs are built on Expo's servers (EAS) — no Android Studio needed.

```
npm install -g eas-cli
cd mobile
eas login                 # free account at expo.dev
eas build:configure       # first time only; keep the Android package np.karobarkhata.salesman
npm run build:apk         # preview profile → .apk
```

When the build finishes (10–20 min) EAS shows a link and QR code. Open it on the phone, download the APK and allow "Install unknown apps" for the browser.

For the Play Store: `npm run build:play` makes an `.aab`.

### Permissions on the phone
- **Location** — asked at first check-in; GPS is saved with each visit. Choose "While using the app".
- Light/dark follows the phone setting.

---

## 4. Updating from a zip

1. Copy the zip's folders over the project (same structure).
2. Delete any files named in `REMOVE.txt` (if the zip has one).
3. If the zip has `package.json`: run `npm install` in `web/` — and in `mobile/` if its package.json changed.
4. `npm run build` then `npm start` (or let Render redeploy after you push).
5. Commit with the one line in `COMMIT.txt`.

---

## 5. Problems

| Problem | Fix |
|---|---|
| `'node' is not recognized` | Reinstall Node with "Add to PATH", open a new terminal |
| `Run "npm run build" first` at localhost:8080 | Run `npm run build` |
| Port 8080 in use | `set PORT=8090 && npm start` (Windows) / `PORT=8090 npm start` |
| Blank page after an update | Hard refresh (Ctrl+Shift+R) |
| PDF buttons do nothing | Run `npm run setup` (adds jspdf) and build again |
| Want the sample company back | Settings → Data → Load demo data |
| Expo: metro can't find `../shared` | Run `npx expo start -c` from inside `mobile` |
