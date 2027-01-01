# Putting Karobar Khata online for a client to try

The web app is a static site (HTML + JS). Any static host works. Right now each person's data stays in their own
browser (no backend yet), so a client trying it starts with blank software and nothing they type reaches you.

## Option A — Netlify Drop (5 minutes, free, no account needed to start)
1. Unzip `karobar-khata-website.zip` (or run `npm run build:web` and use the `web/dist-web` folder).
2. Open https://app.netlify.com/drop and drag the unzipped folder onto the page.
3. You get a link like `https://random-name.netlify.app` — send it to the client.
4. Sign up (free) to keep the site, rename it (`karobar-khata.netlify.app`) or add your own domain.
   To update later: drag the new folder onto the site's **Deploys** page.

## Option B — Render (live exchange rates, deploys from GitHub)
Uses `render.yaml` in this project (Node 20, `npm ci && npm run build:web`, then `npm start`).
1. Push the project to a GitHub repo (private is fine).
2. https://render.com → New → Blueprint → pick the repo.
3. Every push to GitHub redeploys. The free plan sleeps after ~15 minutes idle (first open then takes ~30–60 s).
The Express server also serves live NRB exchange rates; on Netlify the cockpit shows the last saved rates instead.

## Own domain (e.g. erp.easternauto.com.np or karobar.abhinavbaral.com.np)
Both hosts: Site settings → Domains → add the domain, then add the CNAME record they show at your DNS provider.
HTTPS is free and automatic.

## Before sending the link, tell the client
- It starts **blank**: Settings → Company, then bank accounts, items, customers, vendors, salesmen (the cockpit lists the steps).
- **Settings → Data → Load demo data** shows a full sample company, including one fully received import, to see how it works.
- Data is kept **in that browser only** — another computer or phone won't see it, and clearing browsing data deletes it.
  Use the same browser each time. Real multi-user use needs the backend (next phase).
- **Viewing as** (bottom of the sidebar) switches between Owner, Supervisor, Store, Billing and Accountant.
