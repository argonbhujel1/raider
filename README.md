# Raider — Network Intelligence PWA

Raider is a responsive Progressive Web App and Flask API served from one Render web service.

## Deploy
1. Connect `argonbhujel1/raider` on Render using the root `render.yaml`.
2. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`; Render generates `CRON_SECRET`.
3. Deploy the latest commit. The frontend and API share one origin.

## Features
- Device-to-Raider-server download/upload speed test, ping and jitter.
- Live five-second latency monitor, recent jitter estimate and connection quality indicator.
- Local network event history for online/offline and browser connection changes, with CSV export.
- Automatic one-minute Telegram diagnostics reports while the Raider page is open and monitoring is active; reports include latency, jitter, quality score, browser connection estimates and latest local event.
- Browser-reported effective connection type, estimated downlink/RTT and data-saver status when supported.
- Public IP / ISP / organization / city lookup.
- Network-change Telegram alerts while the page is active; mobile browsers can suspend background timers.
- Wi-Fi observation log saved locally in the current browser, with optional Telegram reporting.
- Nepal Time (Asia/Kathmandu, UTC+05:45) timestamps.
- Server-side network probe and protected Telegram monitor endpoint.

## Important browser and network limitations
Live latency and event history are measured or stored on the current device. Browser-reported connection type, downlink and RTT are estimates and are not exposed by every browser. A normal website/PWA cannot perform a full nearby Wi-Fi scan on Android Chrome or iOS Safari. Web pages do not have a standard API to enumerate nearby SSIDs, channels, BSSIDs or radio signal RSSI/dBm. The Wi-Fi field log is therefore manual and does not fabricate scan results.

A cloud-hosted server cannot scan a visitor's private home LAN. Mobile browsers also restrict arbitrary local-network probing and do not expose MAC addresses. Router device discovery requires a supported router-specific API/integration with appropriate local-network access, or a trusted scanner running inside that LAN. Router make/model and firmware are required before selecting an integration. Do not send router administrator credentials to an untrusted site.

## Install
- Android: open the HTTPS site in Chrome → menu → Install app / Add to Home screen.
- iPhone: open the HTTPS site in Safari → Share → Add to Home Screen.

## Telegram
The app sends speed-test, manual Wi-Fi observation and detected public IP/ISP change reports to the configured Telegram chat. IP/ISP checks run at startup, on focus/online, and approximately every 60 seconds while the page is active. They are not guaranteed while the PWA is suspended or closed.

For server-side periodic checks, configure an external scheduler to POST to `/api/monitor/check` with `Authorization: Bearer CRON_SECRET`. These reports describe the Render host's network, not the user's phone.

## Measurement notes
Speed values are measured between the visitor's device and the Raider host. Results depend on host capacity, region, route, device and connection conditions; they are not guaranteed to equal the ISP's advertised line rate.


## Advanced network tools
- Packet-loss estimate and session availability from browser-to-Raider probes (not a continuous ISP-wide uptime SLA).
- Local probe history with CSV export.
- DNS resolution timing via the Raider hosting server.
- Daily Telegram summary while the page is open and foregrounded; mobile browsers may suspend background timers.
- IP/ISP lookup refresh shortcut.
- Route/traceroute is shown as an explicit limitation because the current hosted runtime does not guarantee ICMP/UDP traceroute support. No fake hop results are generated.
- Full nearby Wi-Fi scanning and router LAN device/ONU optical telemetry still require supported router APIs or a local integration; a cloud server cannot directly scan a private home LAN.


## Huawei OLT master check
- Dashboard action calls the fixed read-only CLI command sequence `enable`, `config`, `display ont info 0 all`.
- Configure server-only environment variables: `OLT_HOST`, `OLT_SSH_PORT` (optional, defaults to 22), `OLT_USERNAME`, `OLT_PASSWORD`, `OLT_API_KEY`, and `OLT_HOST_KEY_SHA256`.
- The dashboard user enters `OLT_API_KEY); the OLT password is never sent to the browser. SSH host-key pinning is required.
- This feature does not accept arbitrary hosts or commands. It returns the raw CLI output and does not invent missing ONT counts or optical levels.
- Important: `100.64.0.0/10` is shared address space and is not globally routable. A cloud host such as Render normally cannot connect to an ISP-private OLT on this range unless the hosting network has an authorized private route/VPN. If it cannot, deploy a trusted local bridge inside the OLT management network; do not expose OLT SSH directly to the public internet.
