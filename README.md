# Raider — Network Intelligence PWA

Raider is a Progressive Web App for browser-based internet speed testing, public-IP/ISP lookup, and a manual Wi-Fi field log. It replaces the former traffic/phone-tracking product.

## What it can and cannot do on iPhone

- Speed test measures the connection from the current browser to the configured Raider API.
- ISP lookup identifies the public IP/provider seen by the browser using ipwho.is.
- The Wi-Fi finder is a manual field log. On iPhone, open Settings → Wi-Fi, inspect networks shown by iOS, then record SSID, qualitative signal, security, channel and optional externally obtained RSSI.
- iOS Safari/PWA does not expose an API for scanning all nearby Wi-Fi SSIDs or reading Wi-Fi RSSI/dBm. Raider does not fake these values.
- iOS does not guarantee JavaScript/background tasks continue every minute after the PWA is closed.

## Server-side Telegram monitoring

The scheduled monitor measures the hosting server's internet connection (not the iPhone's connection), including the server's public IP, ISP/organization, location, Cloudflare latency and a small download-throughput sample. It sends a Telegram report every time the protected endpoint is called.

### Backend environment variables

Configure on the backend hosting service:

- `TELEGRAM_BOT_TOKEN` — token from Telegram @BotFather.
- `TELEGRAM_CHAT_ID` — destination chat ID. Start the bot first.
- `CRON_SECRET` — long random secret for the scheduler endpoint.

No Dashboard API Key is used or required.

### One-minute scheduler

For a one-minute schedule, create a cron-job.org job with a 60-second interval. Configure it as follows:

- Method: `POST`
- URL: `https://YOUR-BACKEND-HOST/api/monitor/check`
- Header: `Authorization: Bearer YOUR_CRON_SECRET`
- Header: `Content-Type: application/json`
- Body: `{}`

Use UTC or your preferred timezone. A scheduler must support a one-minute interval. GitHub Actions scheduled workflows are not a reliable one-minute scheduler and are not used for this requirement. Keep the CRON_SECRET private.

### Frontend configuration

Edit `frontend/config.js` and set `API_BASE_URL` to the deployed backend URL. Deploy the frontend directory as the Vercel project root.

### iPhone installation

1. Open the deployed HTTPS website in Safari.
2. Tap Share.
3. Choose Add to Home Screen.
4. Launch Raider from the Home Screen.

## Speed test notes

The test sends/downloads data to the configured Raider backend. Results are device-to-backend measurements, not a universal ISP speed certification. Hosting region, server capacity, Wi-Fi quality, mobile coverage and routing affect results.

## Privacy

Manual Wi-Fi records are stored in localStorage on the current browser/device. ISP lookup sends a request to ipwho.is. Speed-test traffic goes to the configured Raider API. Server Telegram reports include the hosting server's public IP and provider information.
