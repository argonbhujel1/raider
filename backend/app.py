import html
import os
import secrets
import time
from datetime import datetime, timezone

import requests
from flask import Flask, Response, jsonify, request, send_from_directory
from flask_cors import CORS
from dotenv import load_dotenv

load_dotenv()
app = Flask(__name__, static_folder=os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "frontend")), static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 12 * 1024 * 1024
CORS(app, resources={r"/api/*": {"origins": "*"}})

BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "").strip()
CRON_SECRET = os.getenv("CRON_SECRET", "").strip()


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def telegram_send(message):
    if not BOT_TOKEN or not CHAT_ID:
        return False, "Telegram credentials are not configured"
    try:
        r = requests.post(
            f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage",
            json={"chat_id": CHAT_ID, "text": message, "parse_mode": "HTML", "disable_web_page_preview": True},
            timeout=10,
        )
        payload = r.json()
        if r.ok and payload.get("ok"):
            return True, None
        return False, payload.get("description", "Telegram API error")
    except (requests.RequestException, ValueError) as exc:
        return False, str(exc)[:200]


def safe(value, limit=120):
    return html.escape(str("—" if value is None or value == "" else value)[:limit])


def server_network_probe():
    result = {"checked_at": utc_now(), "status": "online", "public_ip": "Unavailable",
              "isp": "Unavailable", "organization": "Unavailable", "location": "Unavailable",
              "download_mbps": None, "latency_ms": None}
    start = time.perf_counter()
    try:
        trace = requests.get("https://www.cloudflare.com/cdn-cgi/trace", timeout=8)
        trace.raise_for_status()
        result["latency_ms"] = round((time.perf_counter() - start) * 1000, 1)
        for line in trace.text.splitlines():
            if line.startswith("ip="):
                result["public_ip"] = line.split("=", 1)[1][:64]
    except requests.RequestException:
        result["status"] = "degraded"
    try:
        info = requests.get("http://ip-api.com/json/", params={"fields": "status,query,isp,org,country,city"}, timeout=5).json()
        if info.get("status") == "success":
            result["public_ip"] = info.get("query") or result["public_ip"]
            result["isp"] = info.get("isp") or "Unavailable"
            result["organization"] = info.get("org") or "Unavailable"
            result["location"] = ", ".join(x for x in [info.get("city"), info.get("country")] if x) or "Unavailable"
    except (requests.RequestException, ValueError):
        pass
    try:
        started = time.perf_counter()
        download = requests.get("https://speed.cloudflare.com/__down", params={"bytes": 256000},
                               timeout=10, headers={"Cache-Control": "no-cache"})
        download.raise_for_status()
        result["download_mbps"] = round((len(download.content) * 8 / max(time.perf_counter() - started, .001)) / 1_000_000, 2)
    except requests.RequestException:
        result["status"] = "degraded"
    return result


@app.get("/")
def root():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/health")
def health():
    return jsonify(status="ok", service="raider-network-intelligence", timestamp=utc_now())


@app.get("/api/ping")
def ping():
    return jsonify(ok=True, timestamp=time.time())


@app.get("/api/speed/download")
def speed_download():
    try:
        size = int(request.args.get("bytes", "5000000"))
    except ValueError:
        return jsonify(error="Invalid byte count"), 400
    if size < 1024 or size > 10 * 1024 * 1024:
        return jsonify(error="Download size must be between 1 KB and 10 MB"), 400
    return Response(secrets.token_bytes(size), mimetype="application/octet-stream",
                    headers={"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache",
                             "Access-Control-Expose-Headers": "Content-Length"})


@app.post("/api/speed/upload")
def speed_upload():
    size = request.content_length or 0
    if size < 1024 or size > 10 * 1024 * 1024:
        return jsonify(error="Upload size must be between 1 KB and 10 MB"), 400
    received = len(request.get_data(cache=False))
    return jsonify(ok=True, received_bytes=received, timestamp=utc_now())


@app.post("/api/report")
def report():
    data = request.get_json(silent=True) or {}
    kind = data.get("type")
    if kind == "speed":
        fields = ["download_mbps", "upload_mbps", "ping_ms", "jitter_ms", "isp", "public_ip", "device"]
        title = "📶 <b>RAIDER · DEVICE SPEED TEST</b>"
        lines = [title] + [f"<b>{safe(k.replace('_', ' ').title())}:</b> {safe(data.get(k))}" for k in fields]
    elif kind == "isp_change":
        fields = ["isp", "organization", "public_ip", "city", "country", "device"]
        title = "🌐 <b>RAIDER · NETWORK / ISP CHANGED</b>"
        lines = [title] + [f"<b>{safe(k.replace('_', ' ').title())}:</b> {safe(data.get(k))}" for k in fields]
    elif kind == "wifi":
        fields = ["ssid", "signal", "security", "channel", "dbm", "notes"]
        title = "📡 <b>RAIDER · WI-FI FIELD RECORD</b>"
        lines = [title] + [f"<b>{safe(k.title())}:</b> {safe(data.get(k))}" for k in fields]
    elif kind == "daily_summary":
        title = "📊 <b>RAIDER · DAILY NETWORK SUMMARY</b>"
        lines = [
            title,
            f"<b>Date (NPT):</b> {safe(data.get('date_npt'))}",
            f"<b>Device:</b> {safe(data.get('device'))}",
            f"<b>Browser probes:</b> {safe(data.get('probes', 0))}",
            f"<b>Successful probes:</b> {safe(data.get('successful', 0))}",
            f"<b>Estimated packet loss:</b> {safe(data.get('packet_loss_pct'), 24)}%",
            f"<b>Average latency:</b> {safe(data.get('avg_latency_ms'))} ms",
            "<i>Summary covers this browser's recorded foreground session, not full-day ISP uptime.</i>",
        ]
    elif kind == "diagnostics":
        title = "📡 <b>RAIDER · 1-MINUTE NETWORK DIAGNOSTICS</b>"
        def metric(key, suffix=""):
            value = data.get(key)
            return "Unavailable" if value is None or value == "" else f"{safe(value)}{suffix}"
        lines = [
            title,
            f"<b>Internet status:</b> {'Online' if data.get('online') else 'Offline'}",
            f"<b>Average latency:</b> {metric('latency_avg_ms', ' ms')}",
            f"<b>Latest latency:</b> {metric('latency_last_ms', ' ms')}",
            f"<b>Jitter:</b> {metric('jitter_ms', ' ms')}",
            f"<b>Connection quality:</b> {metric('quality_score', '/100')}",
            f"<b>Connection type:</b> {safe(data.get('connection_type'))}",
            f"<b>Estimated downlink:</b> {metric('downlink_mbps', ' Mbps')}",
            f"<b>Browser RTT estimate:</b> {metric('browser_rtt_ms', ' ms')}",
            f"<b>Data saver:</b> {'Enabled' if data.get('data_saver') else 'Disabled / not reported'}",
            f"<b>Device:</b> {safe(data.get('device'))}",
            f"<b>Recorded events on device:</b> {metric('event_count')}",
            f"<b>Latest event:</b> {safe(data.get('latest_event'), 220)}",
        ]
    else:
        return jsonify(error="Unsupported report type"), 400
    lines.append(f"<b>Time:</b> {safe(utc_now())}")
    sent, error = telegram_send("\n".join(lines))
    if not sent:
        return jsonify(ok=False, error=error), 502
    return jsonify(ok=True, telegram_sent=True)


@app.get("/api/dns/check")
def dns_check():
    host = request.args.get("host", "example.com").strip().lower()
    if not host or len(host) > 253 or any(c not in "abcdefghijklmnopqrstuvwxyz0123456789.-" for c in host):
        return jsonify(error="Invalid hostname"), 400
    started = time.perf_counter()
    try:
        answers = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
        elapsed = round((time.perf_counter() - started) * 1000, 2)
        addresses = list(dict.fromkeys(item[4][0] for item in answers))[:8]
        return jsonify(ok=True, host=host, response_ms=elapsed, addresses=addresses, checked_at=utc_now())
    except socket.gaierror as exc:
        return jsonify(ok=False, host=host, error=str(exc), response_ms=round((time.perf_counter()-started)*1000,2), checked_at=utc_now()), 502


@app.get("/api/server/probe")
def server_probe():
    return jsonify(server_network_probe())


@app.post("/api/monitor/check")
def monitor_check():
    supplied = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    if not CRON_SECRET or not secrets.compare_digest(supplied, CRON_SECRET):
        return jsonify(error="Unauthorized scheduler"), 401
    probe = server_network_probe()
    if not BOT_TOKEN or not CHAT_ID:
        return jsonify(ok=False, probe=probe, error="Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID"), 503
    down = f'{probe["download_mbps"]} Mbps' if probe["download_mbps"] is not None else "Unavailable"
    message = "\n".join([
        f'{"🟢" if probe["status"] == "online" else "🟠"} <b>RAIDER · SERVER NETWORK REPORT</b>',
        f'<b>Status:</b> {safe(probe["status"].upper())}',
        f'<b>Server ISP:</b> {safe(probe["isp"])}',
        f'<b>Organization:</b> {safe(probe["organization"])}',
        f'<b>Public IP:</b> <code>{safe(probe["public_ip"])}</code>',
        f'<b>Server location:</b> {safe(probe["location"])}',
        f'<b>Server download:</b> {down}',
        f'<b>Latency:</b> {probe["latency_ms"] if probe["latency_ms"] is not None else "Unavailable"} ms',
        f'<b>Checked:</b> {safe(probe["checked_at"])}',
        "<i>Hosting server connection, not the phone Wi-Fi.</i>",
    ])
    sent, error = telegram_send(message)
    if not sent:
        return jsonify(ok=False, probe=probe, error=error), 502
    return jsonify(ok=True, telegram_sent=True, probe=probe)


@app.errorhandler(413)
def too_large(_error):
    return jsonify(error="Payload too large"), 413


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "5000")), debug=os.getenv("FLASK_DEBUG") == "1")
