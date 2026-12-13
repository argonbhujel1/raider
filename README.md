# Nearby Radar

Consent-based nearby-device presence dashboard. It does not discover every phone in an area. Only devices that open this site, explicitly grant location permission, and share a location are shown.

## Single-project Vercel deployment

The frontend and Flask API are served by the same Vercel project. Neon PostgreSQL stores participant and alert state; Telegram sends entry/exit alerts and periodic summaries.

1. Import `argonbhujel1/raider` into Vercel.
2. Set **Root Directory** to the repository root (leave it as `./`; do not select `backend` or `frontend`).
3. Framework preset: **Other** (or let Vercel detect the Python function).
4. Add these Environment Variables for Production (and Preview if needed):
   - `DATABASE_URL` — Neon PostgreSQL connection string (include `sslmode=require`).
   - `TELEGRAM_BOT_TOKEN` — token from @BotFather.
   - `TELEGRAM_CHAT_ID` — destination chat ID; open the bot and send `/start` first.
   - `API_KEY` — a long, random secret used to protect dashboard/admin endpoints.
5. Click Deploy. The Vercel Python Function is `api/index.py`; root `vercel.json` routes the frontend and API through Flask.
6. Open the deployed URL, enter the same `API_KEY` in Dashboard API Key, choose a radar center, and test Telegram.

No Render service or separate frontend project is required. Do not put secrets in `frontend/config.js` or commit them to GitHub.

## Telegram mode: both

The backend sends instant enter/leave alerts when the radar scan detects a transition, plus a summary no more frequently than once per 55 seconds while the dashboard is actively scanning. The dashboard must remain open for scans to occur; Vercel does not run a permanent background worker or guarantee a scan every minute when nobody visits the site.

## Privacy and limits

Only explicitly consented participants are included. A phone appears only after its user opens the site, accepts the consent checkbox, grants browser GPS permission, and shares location. Device IDs are random browser IDs, not IMEI or serial numbers. Browser geolocation updates generally require the page to remain active; mobile OS background restrictions apply. Passive Wi-Fi/Bluetooth discovery of arbitrary phones is not implemented.
