# UUCC Traffic Radar

A global road-traffic map with scheduled Telegram alerts for one saved monitoring area. It uses TomTom traffic-flow data; it does **not** locate nearby phones or require other people to register.

## Deployment

This repository has two Vercel projects:
- Frontend: root directory `frontend`
- Backend: root directory `backend`

### Backend environment variables

Set these on the `nearbyphone1` Vercel project (Production), then redeploy:

- `DATABASE_URL` — Neon PostgreSQL connection string.
- `API_KEY` — long random dashboard/admin key.
- `TELEGRAM_BOT_TOKEN` — token from Telegram's @BotFather.
- `TELEGRAM_CHAT_ID` — your Telegram chat ID; open the bot and send `/start` first.
- `TOMTOM_API_KEY` — TomTom developer API key for flow tiles and flow-segment queries.
- `CRON_SECRET` — long random secret used only by the scheduled checker.

Do not put any of these secrets in frontend files or GitHub commits.

### Scheduled checker (works while the website is closed)

The GitHub Actions workflow `.github/workflows/traffic-alerts.yml` calls the backend every five minutes. Add these repository Actions secrets under **Settings → Secrets and variables → Actions**:

- `RAIDER_API_BASE_URL` = `https://nearbyphone1.vercel.app`
- `RAIDER_CRON_SECRET` = the exact same value as backend `CRON_SECRET`

Generate a secret locally in PowerShell:

```powershell
python -c "import secrets; print(secrets.token_hex(32))"
```

Use the generated value for both secrets. GitHub Actions scheduled runs can be delayed by GitHub; they are not a guaranteed real-time service.

### Configure the monitoring area

1. Open the frontend Vercel URL.
2. Enter the same `API_KEY` configured on the backend.
3. Click the desired point on the map (or enter latitude/longitude).
4. Choose a radius (default 5 km) and severe-traffic threshold.
5. Click **Save area & enable Telegram alerts**.
6. Click **Send Telegram test message** and confirm it arrives.

The backend samples the centre and four points around the saved radius using TomTom Flow Segment Data. A severe alert is sent when multiple samples fall below the configured fraction of free-flow speed (or report a closure). Alerts have a 30-minute cooldown to prevent repeated messages.

## Traffic data limitations

TomTom coverage and confidence vary by road and region. If a road has no reliable traffic-flow data, it is skipped; missing data is never treated as free-flow. The map's traffic layer is for visual context, while the scheduled alerts use speed/free-flow measurements.

## Privacy

The new dashboard does not scan, track, or collect other people's phone locations. Browser geolocation is only used to center the map for the person viewing it; the saved alert centre is selected explicitly by the dashboard operator.
