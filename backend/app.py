import os
import math
import html
import secrets
from datetime import datetime, timezone, timedelta
from functools import wraps

import requests
from dotenv import load_dotenv
from flask import Flask, jsonify, request, Response
from flask_cors import CORS
from flask_sqlalchemy import SQLAlchemy

load_dotenv()
app = Flask(__name__)
database_url = os.getenv("DATABASE_URL", "sqlite:///nearby_radar.db")
if database_url.startswith("postgres://"):
    database_url = database_url.replace("postgres://", "postgresql://", 1)
app.config.update(SQLALCHEMY_DATABASE_URI=database_url, SQLALCHEMY_TRACK_MODIFICATIONS=False)
db = SQLAlchemy(app)
CORS(app, resources={r"/api/*": {"origins": [x.strip() for x in os.getenv("CORS_ORIGINS", "*").split(",") if x.strip()] or "*"}})

API_KEY = os.getenv("API_KEY", "")
TTL = int(os.getenv("DEVICE_TTL_SECONDS", "180"))
BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "").strip()
TOMTOM_API_KEY = os.getenv("TOMTOM_API_KEY", "").strip()
CRON_SECRET = os.getenv("CRON_SECRET", "").strip()
NOTIFICATION_MODE = "both"


def now():
    return datetime.now(timezone.utc)


class Device(db.Model):
    id = db.Column(db.String(80), primary_key=True)
    label = db.Column(db.String(80), nullable=False, default="Participating phone")
    consented = db.Column(db.Boolean, nullable=False, default=False)
    active = db.Column(db.Boolean, nullable=False, default=True)
    last_seen = db.Column(db.DateTime(timezone=True), nullable=False, default=now)


class Location(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    device_id = db.Column(db.String(80), db.ForeignKey("device.id"), nullable=False, index=True)
    latitude = db.Column(db.Float, nullable=False)
    longitude = db.Column(db.Float, nullable=False)
    accuracy_m = db.Column(db.Float)
    recorded_at = db.Column(db.DateTime(timezone=True), nullable=False, default=now)


class RadarPresence(db.Model):
    device_id = db.Column(db.String(80), db.ForeignKey("device.id"), primary_key=True)
    inside = db.Column(db.Boolean, nullable=False, default=False)
    last_distance_m = db.Column(db.Float)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=now)


class RadarSummaryState(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    last_sent_at = db.Column(db.DateTime(timezone=True))


class TrafficAlertConfig(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    latitude = db.Column(db.Float, nullable=False)
    longitude = db.Column(db.Float, nullable=False)
    radius_m = db.Column(db.Integer, nullable=False, default=5000)
    severe_ratio = db.Column(db.Float, nullable=False, default=0.40)
    enabled = db.Column(db.Boolean, nullable=False, default=True)
    last_alert_at = db.Column(db.DateTime(timezone=True))
    last_severe = db.Column(db.Boolean, nullable=False, default=False)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=now)


def admin_required(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        supplied = request.headers.get("X-API-Key", "")
        if not API_KEY or not secrets.compare_digest(supplied, API_KEY):
            return jsonify(error="Unauthorized"), 401
        return fn(*args, **kwargs)
    return wrapped


def distance_m(a, b, c, d):
    radius = 6371000
    p1, p2 = math.radians(a), math.radians(c)
    dp, dl = math.radians(c - a), math.radians(d - b)
    value = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(value))


def telegram_send(text):
    if not (BOT_TOKEN and CHAT_ID):
        return False, "Telegram credentials are not configured"
    try:
        response = requests.post(
            f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage",
            json={"chat_id": CHAT_ID, "text": text, "parse_mode": "HTML", "disable_web_page_preview": True},
            timeout=8,
        )
        payload = response.json()
        if response.ok and payload.get("ok"):
            return True, None
        return False, str(payload.get("description", "Telegram API rejected message"))[:300]
    except (requests.RequestException, ValueError) as exc:
        return False, str(exc)[:300]


def latest_location(device_id):
    return Location.query.filter_by(device_id=device_id).order_by(Location.recorded_at.desc()).first()


def snapshot(device, loc, meters):
    return {
        "device_id": device.id, "label": device.label,
        "latitude": loc.latitude, "longitude": loc.longitude,
        "accuracy_m": loc.accuracy_m, "distance_m": round(meters, 1),
        "last_seen": device.last_seen.isoformat(), "recorded_at": loc.recorded_at.isoformat(),
        "source": "consented_gps",
    }


def send_presence(event, item, reason=None):
    title = "📍 <b>Phone entered your radar</b>" if event == "entered" else "🚶 <b>Phone left your radar</b>"
    lines = [title, "Device: " + html.escape(item.get("label", "Participating phone")),
             f"Distance: <b>{item.get('distance_m', '—')} m</b>"]
    if item.get("latitude") is not None and item.get("longitude") is not None:
        lat, lon = item["latitude"], item["longitude"]
        lines += [f"GPS: <code>{lat:.6f}, {lon:.6f}</code>",
                  f"Map: https://www.google.com/maps?q={lat:.6f},{lon:.6f}"]
    if item.get("accuracy_m") is not None:
        lines.append(f"Accuracy: ±{round(item['accuracy_m'])} m")
    if reason:
        lines.append("Status: " + html.escape(reason))
    return telegram_send("\n".join(lines))


def scan(centers, radius):
    cutoff = now() - timedelta(seconds=TTL)
    devices = Device.query.filter(Device.consented.is_(True), Device.active.is_(True), Device.last_seen >= cutoff).all()
    found = {}
    for device in devices:
        loc = latest_location(device.id)
        if loc is None:
            continue
        meters = min(distance_m(c["latitude"], c["longitude"], loc.latitude, loc.longitude) for c in centers)
        if meters <= radius:
            found[device.id] = snapshot(device, loc, meters)
    return found


@app.get("/health")
def health():
    return jsonify(status="ok", service="nearby-radar-api")


@app.get("/api/traffic/tiles/<int:z>/<int:x>/<int:y>.png")
def traffic_tile(z, x, y):
    """Proxy TomTom traffic-flow tiles so the provider key stays server-side."""
    if not TOMTOM_API_KEY:
        return jsonify(error="Traffic provider is not configured. Set TOMTOM_API_KEY."), 503
    if z < 0 or z > 18 or x < 0 or y < 0 or x >= (2 ** z) or y >= (2 ** z):
        return jsonify(error="Invalid tile coordinates"), 400
    url = f"https://api.tomtom.com/traffic/map/4/tile/flow/relative0-dark/{z}/{x}/{y}.png"
    try:
        upstream = requests.get(url, params={"key": TOMTOM_API_KEY, "tileSize": 256}, timeout=10)
        if not upstream.ok:
            return jsonify(error=f"Traffic provider returned {upstream.status}"), 502
        return Response(upstream.content, mimetype="image/png", headers={"Cache-Control": "public, max-age=45"})
    except requests.RequestException:
        return jsonify(error="Traffic provider is temporarily unavailable"), 502


@app.get("/api/traffic/alert-settings")
@admin_required
def traffic_alert_settings():
    cfg = db.session.get(TrafficAlertConfig, 1)
    if not cfg:
        return jsonify(configured=False, enabled=False, radius_m=5000, severe_ratio=0.40)
    return jsonify(configured=True, enabled=cfg.enabled, latitude=cfg.latitude,
                   longitude=cfg.longitude, radius_m=cfg.radius_m,
                   severe_ratio=cfg.severe_ratio, last_alert_at=cfg.last_alert_at.isoformat() if cfg.last_alert_at else None)


@app.post("/api/traffic/alert-settings")
@admin_required
def save_traffic_alert_settings():
    data = request.get_json(silent=True) or {}
    try:
        lat, lon = float(data["latitude"]), float(data["longitude"])
        radius = int(data.get("radius_m", 5000))
        ratio = float(data.get("severe_ratio", 0.40))
    except (KeyError, TypeError, ValueError):
        return jsonify(error="Latitude, longitude, radius and threshold are required"), 400
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return jsonify(error="Invalid coordinates"), 400
    if radius < 500 or radius > 20000:
        return jsonify(error="Radius must be between 500 and 20000 metres"), 400
    if ratio < 0.1 or ratio > 0.7:
        return jsonify(error="Severe threshold must be between 0.1 and 0.7"), 400
    cfg = db.session.get(TrafficAlertConfig, 1) or TrafficAlertConfig(id=1)
    cfg.latitude, cfg.longitude, cfg.radius_m = lat, lon, radius
    cfg.severe_ratio, cfg.enabled, cfg.updated_at = ratio, bool(data.get("enabled", True)), now()
    db.session.add(cfg)
    db.session.commit()
    return jsonify(ok=True, message="Fixed traffic alert area saved", enabled=cfg.enabled,
                   latitude=lat, longitude=lon, radius_m=radius, severe_ratio=ratio)


@app.post("/api/cron/traffic-check")
def scheduled_traffic_check():
    supplied = request.headers.get("Authorization", "").replace("Bearer ", "", 1)
    if not CRON_SECRET or not secrets.compare_digest(supplied, CRON_SECRET):
        return jsonify(error="Unauthorized scheduler"), 401
    cfg = db.session.get(TrafficAlertConfig, 1)
    if not cfg or not cfg.enabled:
        return jsonify(ok=True, skipped=True, reason="Traffic alerts are not configured or disabled")
    if not TOMTOM_API_KEY:
        return jsonify(error="TOMTOM_API_KEY is not configured"), 503
    # Sample the centre and four points within the configured radius.
    lat_step = (cfg.radius_m / 1000.0) / 111.0
    lon_step = (cfg.radius_m / 1000.0) / max(20.0, 111.0 * math.cos(math.radians(cfg.latitude)))
    sample_points = [
        (cfg.latitude, cfg.longitude),
        (cfg.latitude + lat_step, cfg.longitude),
        (cfg.latitude - lat_step, cfg.longitude),
        (cfg.latitude, cfg.longitude + lon_step),
        (cfg.latitude, cfg.longitude - lon_step),
    ]
    segments = []
    for lat, lon in sample_points:
        try:
            upstream = requests.get(
                "https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json",
                params={"key": TOMTOM_API_KEY, "point": f"{lat:.6f},{lon:.6f}", "unit": "kmph"},
                timeout=8,
            )
            if upstream.status_code == 404:
                continue
            upstream.raise_for_status()
            flow = (upstream.json() or {}).get("flowSegmentData", {})
            current, free = float(flow.get("currentSpeed", 0)), float(flow.get("freeFlowSpeed", 0))
            confidence = float(flow.get("confidence", 0))
            if free > 0 and confidence >= 0.35:
                segments.append({
                    "current_speed": current, "free_flow_speed": free,
                    "ratio": current / free, "confidence": confidence,
                    "closed": bool(flow.get("roadClosure", False)),
                    "latitude": lat, "longitude": lon,
                })
        except (requests.RequestException, ValueError, TypeError):
            continue
    if not segments:
        return jsonify(ok=False, error="No reliable traffic-flow segments returned; no alert was sent"), 502
    severe = [s for s in segments if s["closed"] or s["ratio"] <= cfg.severe_ratio]
    is_severe = len(severe) >= 2 or (len(segments) == 1 and len(severe) == 1)
    previous = bool(cfg.last_severe)
    now_utc = now()
    last_alert = cfg.last_alert_at
    if last_alert and last_alert.tzinfo is None:
        last_alert = last_alert.replace(tzinfo=timezone.utc)
    cooldown_passed = not last_alert or (now_utc - last_alert).total_seconds() >= 30 * 60
    should_alert = is_severe and (not previous or cooldown_passed)
    sent = False
    if should_alert:
        avg_ratio = sum(s["ratio"] for s in severe) / len(severe)
        lines = [
            "🚨 <b>UUCC NEARBY TRAFFIC ALERT</b>",
            "<b>Severe congestion detected in your saved area.</b>",
            f"Severely affected sampled roads: <b>{len(severe)} / {len(segments)}</b>",
            f"Average speed vs free flow: <b>{avg_ratio * 100:.0f}%</b>",
            f"Monitoring radius: <b>{cfg.radius_m / 1000:g} km</b>",
            f"Map: https://www.google.com/maps?q={cfg.latitude:.6f},{cfg.longitude:.6f}",
            f"Checked: {now_utc.strftime('%Y-%m-%d %H:%M UTC')}",
        ]
        sent, error = telegram_send("\n".join(lines))
        if not sent:
            return jsonify(ok=False, error=error or "Telegram notification failed", severe=True), 502
        cfg.last_alert_at = now_utc
    cfg.last_severe, cfg.updated_at = is_severe, now_utc
    db.session.add(cfg)
    db.session.commit()
    return jsonify(ok=True, severe=is_severe, alert_sent=sent, sampled_segments=len(segments),
                   severe_segments=len(severe), cooldown_minutes=30)

@app.post("/api/devices/register")
def register():
    data = request.get_json(silent=True) or {}
    device_id = str(data.get("device_id", ""))[:80]
    if len(device_id) < 16:
        return jsonify(error="Invalid device_id"), 400
    device = db.session.get(Device, device_id) or Device(id=device_id)
    device.label, device.consented, device.active, device.last_seen = "Participating phone", True, True, now()
    db.session.add(device)
    db.session.commit()
    return jsonify(ok=True, device_id=device.id)


@app.post("/api/location/update")
def update_location():
    data = request.get_json(silent=True) or {}
    device_id = str(data.get("device_id", ""))[:80]
    try:
        lat, lon = float(data["latitude"]), float(data["longitude"])
        accuracy = float(data.get("accuracy_m", 0))
    except (KeyError, TypeError, ValueError):
        return jsonify(error="Valid latitude and longitude required"), 400
    if not (-90 <= lat <= 90 and -180 <= lon <= 180 and 0 <= accuracy <= 100000):
        return jsonify(error="Coordinates or accuracy out of range"), 400
    device = db.session.get(Device, device_id)
    if not device or not device.consented or not device.active:
        return jsonify(error="Device is not registered with active consent"), 403
    device.last_seen = now()
    db.session.add(Location(device_id=device_id, latitude=lat, longitude=lon, accuracy_m=accuracy))
    db.session.commit()
    return jsonify(ok=True)


@app.post("/api/devices/heartbeat")
def heartbeat():
    data = request.get_json(silent=True) or {}
    device = db.session.get(Device, str(data.get("device_id", ""))[:80])
    if not device or not device.consented or not device.active:
        return jsonify(error="Device not registered"), 403
    device.last_seen = now()
    db.session.commit()
    return jsonify(ok=True)


@app.post("/api/consent/revoke")
def revoke():
    data = request.get_json(silent=True) or {}
    device = db.session.get(Device, str(data.get("device_id", ""))[:80])
    if device:
        device.consented, device.active = False, False
        db.session.commit()
    return jsonify(ok=True)


@app.get("/api/devices/nearby")
@admin_required
def nearby():
    try:
        lat, lon = float(request.args["lat"]), float(request.args["lon"])
        radius = min(max(float(request.args.get("radius_m", 100)), 1), 5000)
    except (KeyError, ValueError):
        return jsonify(error="lat and lon are required"), 400
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return jsonify(error="Invalid center coordinates"), 400
    found = scan([{"latitude": lat, "longitude": lon}], radius)
    return jsonify(center={"latitude": lat, "longitude": lon}, radius_m=radius,
                   count=len(found), devices=list(found.values()), refreshed_at=now().isoformat(),
                   note="Only actively participating, consented devices are included.")


@app.post("/api/radar/scan")
@admin_required
def radar_scan():
    data = request.get_json(silent=True) or {}
    centers = data.get("centers")
    if not isinstance(centers, list) or not 1 <= len(centers) <= 2:
        return jsonify(error="Provide one or two radar centers"), 400
    clean = []
    for center in centers:
        try:
            lat, lon = float(center["latitude"]), float(center["longitude"])
        except (KeyError, TypeError, ValueError):
            return jsonify(error="Each center needs valid latitude and longitude"), 400
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            return jsonify(error="Center coordinates out of range"), 400
        clean.append({"name": str(center.get("name", "Radar center"))[:50], "latitude": lat, "longitude": lon})
    try:
        radius = min(max(float(data.get("radius_m", 100)), 1), 5000)
    except (TypeError, ValueError):
        return jsonify(error="Invalid radius"), 400

    found = scan(clean, radius)
    previous = {row.device_id: row for row in RadarPresence.query.all()}
    current_ids = set(found)
    event_alerts = 0
    for device_id, item in found.items():
        state = previous.get(device_id)
        if state is None or not state.inside:
            send_presence("entered", item)
            event_alerts += 1
        state = state or RadarPresence(device_id=device_id)
        state.inside, state.last_distance_m, state.updated_at = True, item["distance_m"], now()
        db.session.add(state)

    for device_id, state in previous.items():
        if state.inside and device_id not in current_ids:
            device, loc = db.session.get(Device, device_id), latest_location(device_id)
            recent = device and device.consented and device.active and device.last_seen
            if recent and recent.tzinfo is None:
                recent = recent.replace(tzinfo=timezone.utc)
            reporting = bool(recent and recent >= now() - timedelta(seconds=TTL) and loc)
            if reporting:
                meters = min(distance_m(c["latitude"], c["longitude"], loc.latitude, loc.longitude) for c in clean)
                item, reason = snapshot(device, loc, meters), "Outside configured radius"
            else:
                item, reason = {"label": "Participating phone", "distance_m": state.last_distance_m}, "Stopped sharing or went offline"
            send_presence("left", item, reason)
            event_alerts += 1
            state.inside, state.updated_at = False, now()
            db.session.add(state)
    db.session.commit()

    summary = db.session.get(RadarSummaryState, 1)
    last_sent = summary.last_sent_at if summary else None
    if last_sent and last_sent.tzinfo is None:
        last_sent = last_sent.replace(tzinfo=timezone.utc)
    due = not last_sent or (now() - last_sent).total_seconds() >= 55
    if BOT_TOKEN and CHAT_ID and due:
        lines = ["📡 <b>Nearby Radar · 60-second report</b>",
                 f"Inside {radius:g} m: <b>{len(found)}</b> participating phone(s)"]
        for i, item in enumerate(sorted(found.values(), key=lambda x: x["distance_m"])[:20], 1):
            lines.append(f"{i}. {html.escape(item['label'])} — {item['distance_m']} m · <code>{item['latitude']:.6f}, {item['longitude']:.6f}</code>")
        if len(found) > 20:
            lines.append(f"…and {len(found)-20} more")
        lines.append(f"Centers checked: {len(clean)} · {now().strftime('%Y-%m-%d %H:%M:%S UTC')}")
        ok, error = telegram_send("\n".join(lines))
        telegram_status, telegram_error = ("sent", None) if ok else ("error", error)
        if ok:
            summary = summary or RadarSummaryState(id=1)
            summary.last_sent_at = now()
            db.session.add(summary)
            db.session.commit()
    elif BOT_TOKEN and CHAT_ID:
        telegram_status, telegram_error = "throttled", None
    else:
        telegram_status, telegram_error = "not_configured", "Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID on Render"

    return jsonify(ok=True, count=len(found), devices=sorted(found.values(), key=lambda x: x["distance_m"]),
                   radius_m=radius, centers=clean, event_alerts=event_alerts,
                   telegram_status=telegram_status, telegram_error=telegram_error,
                   notification_mode=NOTIFICATION_MODE, refreshed_at=now().isoformat())


@app.post("/api/telegram/test")
@admin_required
def telegram_test():
    ok, error = telegram_send("✅ <b>Nearby Radar connected</b>\nTelegram notifications are configured successfully. Mode: <b>both</b>.")
    if not ok:
        return jsonify(ok=False, error=error), 502
    return jsonify(ok=True, message="Test message sent to Telegram")


@app.get("/api/telegram/status")
@admin_required
def telegram_status():
    return jsonify(configured=bool(BOT_TOKEN and CHAT_ID), mode=NOTIFICATION_MODE)


@app.get("/api/devices/stats")
@admin_required
def stats():
    cutoff = now() - timedelta(seconds=TTL)
    online = Device.query.filter(Device.consented.is_(True), Device.active.is_(True), Device.last_seen >= cutoff).count()
    total = Device.query.filter(Device.consented.is_(True)).count()
    return jsonify(online=online, registered=total, ttl_seconds=TTL)


@app.before_request
def initialize_tables():
    if not getattr(app, "_tables_ready", False):
        db.create_all()
        app._tables_ready = True


if __name__ == "__main__":
    app.run(debug=os.getenv("FLASK_DEBUG") == "1")
