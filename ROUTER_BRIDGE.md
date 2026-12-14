# Raider Local Bridge (Windows)

This is a local, read-only connectivity helper for your own Huawei HG8145V5 router.

## Start
1. Connect this Windows PC to the same home router (Wi-Fi or LAN).
2. Install Python 3 if it is not already installed.
3. Double-click `start_local_bridge.bat`.
4. Keep the black terminal window open.
5. Open https://raider-140l.onrender.com, go to **Router devices**, click **Check Windows Bridge**, then **Probe router**.

Default gateway is prefilled as `192.168.100.1`; change it if your network uses another gateway.

## Security boundaries
- The bridge binds only to `127.0.0.1`; it is not exposed to your LAN or the internet.
- It accepts browser requests only from `https://raider-140l.onrender.com`.
- It only probes a private IPv4 gateway and reads the router's HTTP landing page.
- It does not accept/store router passwords, change settings, or scan arbitrary internet hosts.
- Do not share router credentials in chat.

## Current limitation
This is the first-stage connectivity probe, not the full Huawei login integration. HG8145V5 firmware/ISP variants use different authentication and data endpoints. Connected-device and optical-power readings must be implemented only after the router's actual interface/API is inspected and confirmed to expose them. A phone cannot use a bridge bound to the PC's loopback address; this initial version is for Raider opened on the same Windows PC.
