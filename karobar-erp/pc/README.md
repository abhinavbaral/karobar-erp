# pc/

The Karobar Khata PC app (Windows). Only the Electron side lives here; the screens are `../web`.

- `electron/main.cjs` — the window, company files (`Documents\Karobar Khata\*.kkdb`, daily backups), printing and PDF
- `electron/preload.cjs` — the `window.karobar` bridge the screens use
- `electron/tally.cjs` — the live link to TallyPrime for importing
- `scripts/copy-web.cjs` — copies `../web/dist` into `dist/` before Electron loads or packs it
- `build/icon.png`, `assets/` — app icon and splash pictures

```powershell
npm install          # also run npm install in ../web
npm run dev          # web dev server + Electron, reloads on save
npm start            # build the screens, then open the app
npm run dist:win     # -> release\Karobar Khata Setup 0.1.0.exe
```
