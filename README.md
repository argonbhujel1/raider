# Nearby Radar

Consent-based nearby-device presence dashboard. It does not discover every phone in an area. Only devices that open this site, explicitly grant location permission, and share a location are shown.

## Architecture
- `frontend/`: static HTML/CSS/JS, deploy to Vercel
- `backend/`: Flask REST API, deploy to Render
- Neon PostgreSQL for device/location/alert state
- Telegram Bot API for instant entry/exit alerts and 60-second summaries

## Deploy backend to Render
- Root directory: `backend`
- Build: `pip install -r requirements.txt`
- Start: `gunicorn app:app`
- Set `DATABASE_URL`, `API_KEY`, `CORS_ORIGINS`, `DEVICE_TTL_SECONDS=180`, `TELEGRAM_BOT_TOKEN`, and `TELEGRAM_CHAT_ID`.

## Deploy frontend to Vercel
- Root directory: `frontend`
- Framework: Other
- Output directory: `.`
- Set the API URL in `config.js` to your Render service URL.

## Telegram mode: both
Create a bot with @BotFather, send `/start` to it, get your Chat ID, and add the bot token and chat ID as Render environment variables. Never expose these secrets in frontend code or GitHub. Use the dashboard's authenticated Telegram test button.

## Privacy and limits
Only explicitly consented participants are included. Device IDs are random browser IDs, not IMEI or serial numbers. Browser geolocation and periodic updates require the participant's permission and generally work only while the page is active; mobile OS background restrictions apply. Coordinates are visible only to the dashboard owner using the API key. Passive Wi-Fi/Bluetooth discovery of arbitrary phones is not implemented.