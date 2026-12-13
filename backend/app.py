import os
import math
import secrets
import html
from datetime import datetime, timezone, timedelta
from functools import wraps

import requests
from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import Index

load_dotenv()
app = Flask(__name__)
db_url = os.getenv("DATABASE_URL", "sqlite:///nearby_radar.db")
if db_url.startswith("postgres://"):
    db_url = db_url.replace("postgres://", "postgresql://", 1)
app.config["SQLALCHEMY_DATABASE_URI"] = db_url
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
db = SQLAlchemy(app)

origins = [x.strip() for x in os.getenv("CORS_ORIGINS", "*").split(",") if x.strip()]
CORS(app, resources={r"/api/*": {"origins": origins or "*"}})
TTL = int(os.getenv("DEVICE_TTL_SECONDS", "180"))
API_KEY = os.getenv("API_KEY", "")
TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "").strip()
NOTIFICATION_MODE = "both"


class Device(db.Model):
    id = db.Column(db.String(80), primary_key=True)
    label = db.Column(db.String(80), nullable=False, default="Participating phone")
    consented = db.Column(db.Boolean, nullable=False, default=False)
    active = db.Column(db.Boolean, nullable=False, default=True)
    last_seen = db.Column(db.DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))


class Location(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    device_id = db.Column(db.String(80), db.ForeignKey("device.id"), nullable=False, index=True)
    latitude = db.Column(db.Float, nullable=False)
    longitude = db.Column(db.Float, nullable=False)
    accuracy_m = db.Column(db.Float, nullable=True)
    recorded_at = db.Column(db.DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    __table_args__ = (Index("ix_location_recorded", "recorded_at"),)


class RadarPresence(db.Model):
    device_id = db.Column(db.String(80), db.ForeignKey("device.id"), primary_key=True)
    inside = db.Column(db.Boolean, nullable=False, default=False)
    last_distance_m = db.Column(db.Float, nullable=True)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))


class RadarSummaryState(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    last_sent_at = db.Column(db.DateTime(timezone=True), nullable=True)


def utcnow():
    return datetime.now(timezone.utc)


def is_recent(value, seconds):
    if value is None:
        return False
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value >= utcnow() - timedelta(seconds=seconds)


def admin_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        supplied = request.headers.get("X-API-Key", "")
        if not API_KEY or not secrets.compare_digest(supplied, API_KEY):
            return jsonify(error="Unauthorized"), 401
        return fn(*args, **kwargs)
    return wrapper


def haversine_m(lat1, lon1, lat2, lon2):
    r = 6371000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) ** 2 * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def telegram_configured():
    return bool(TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID)


def telegram_send(message):
    if not telegram_configured():
        return False, "Telegram credentials are not configured"
    url = f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage"
    try:
        response = requests.post(
            url,
            json={"chat_id": TELEGRAM_CHAT_ID, "text": message, "parse_mode": "HTML", "disable_web_page_preview": True},
            timeout=8,
        )
        payload = response.json()
        if response.ok and payload.get("ok"):
            return True, None
        return False, str(payload.get("description", "Telegram API rejected the message"))[:300]
    except requests.RequestException as exc:
        return False, str(exc)[:300]
    except ValueError:
        return False, "Telegram returned an invalid response"


def device_snapshot(device, loc, distance):
    return {
        "device_id": device.id, "label": device.label,
        "latitude": loc.latitude, "longitude": loc.longitude,
        "accuracy_m": loc.accuracy_m, "distance_m": round(distance, 1),
        "last_seen": device.last_seen.isoformat(),
        "recorded_at": loc.recorded_at.isoformat(), "source": "consented_gps",
    }


def latest_location(device_id):
    return Location.query.filter_by(device_id=device_id).order_by(Location.recorded_at.desc()).first()


def send_presence_message(event, item, reason=None):
    safe_label = html.escape(item.get("label") or "Participating phone")
    title = "📍 <b>Phone entered your radar</b>" if event == "entered" else "🚶 <b>Phone left your radar</b>"
    lines = [title, f"Device: {safe_label}", f"Distance: <b>{item.get('distance_m', '—')} m</b>"]
    if item.get("latitude") is not None and item.get("longitude") is not None:
        lines.append(f"GPS: <code>{item['latitude']:.6f}, {item['longitude']:.6f}</code>")
        lines.append(f"Map: https://www.google.com/maps?q={item['latitude']:.6f},{item['longitude']:.6f}")
    if item.get("accuracy_m") is not None:
        lines.append(f"Accuracy: ±{round(item['accuracy_m'])} m")
    if reason:
        lines.append(f"Status: {html.escape(reason)}")
    telegram_send("\n".join(lines))


def scan_centers(centers, radius):
    cutoff = utcnow() - timedelta(seconds=TTL)
    devices = Device.query.filter(
        Device.consented.is_(True), Device.active.is_(True), Device.last_seen >= cutoff
    ).all()
    found = {}
    for device in devices:
        loc = latest_location(device.id)
        if not loc:
            continue
        distance = min(haversine_m(c["latitude"], c["longitude"], loc.latitude, loc.longitude) for c in centers)
        if distance <= radius:
            found[device.id] = device_snapshot(device, loc, distance)
    return found


@app.get("/health")
def health():
    return jsonify(status="ok", service="nearby-radar-api")


@app.post("/api/devices/register")
def register():
    data = request.get_json(silent=True) or {}
    device_id = str(data.get("device_id", ""))[:80]
    if len(device_id) < 16:
        return jsonify(error="Invalid device_id"), 400
    device = db.session.get(Device, device_id) or Device(id=device_id)
    device.label = "Participating phone"
    device.consented = True
    device.active = True
    device.last_seen = utcnow()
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
    device.last_seen = utcnow()
    loc = Location(device_id=device_id, latitude=lat, longitude=lon, accuracy_m=accuracy)
    db.session.add(loc)
    db.session.commit()
    return jsonify(ok=True, recorded_at=loc.recorded_at.isoformat())


@app.post("/api/devices/heartbeat")
def heartbeat():
    data = request.get_json(silent=True) or {}
    device = db.session.get(Device, str(data.get("device_id", ""))[:80])
    if not device or not device.consented or not device.active:
        return jsonify(error="Device not registered"), 403
    device.last_seen = utcnow()
    db.session.commit()
    return jsonify(ok=True)


@app.post("/api/consent/revoke")
def revoke():
    data = request.get_json(silent=True) or {}
    device = db.session.get(Device, str(data.get("device_id", ""))[:80])
    if device:
        device.consented = False
        device.active = False
        db.session.commit()
    return jsonify(ok=True)


@app.get("/api/devices/nearby")
@admin_required
def nearby():
    try:
        center_lat = float(request.args["lat"])
        center_lon = float(request.args["lon"])
        radius = min(max(float(request.args.get("radius_m", 100)), 1), 5000)
    except (KeyError, ValueError):
        return jsonify(error="lat and lon are required"), 400
    if not (-90 <= center_lat <= 90 and -180 <= center_lon <= 180):
        return jsonify(error="Invalid center coordinates"), 400
    found = scan_centers([{"latitude": center_lat, "longitude": center_lon}], radius)
    return jsonify(center={"latitude": center_lat, "longitude": center_lon}, radius_m=radius,
                   count=len(found), devices=list(found.values()), refreshed_at=utcnow().isoformat(),
                   note="Only actively participating, consented devices are included.")


@app.post("/api/radar/scan")
@admin_required
def radar_scan():
    data = request.get_json(silent=True) or {}
    centers = data.get("centers")
    if not isinstance(centers, list) or not centers or len(centers) > 2:
        return jsonify(error="Provide one or two radar centers"), 400
    clean_centers = []
    for center in centers:
        try:
            lat, lon = float(center["latitude"]), float(center["longitude"])
        except (KeyError, TypeError, ValueError):
            return jsonify(error="Each center needs valid latitude and longitude"), 400
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            return jsonify(error="Center coordinates out of range"), 400
        clean_centers.append({"name": str(center.get("name", "Radar center"))[:50], "latitude": lat, "longitude": lon})
    try:
        radius = min(max(float(data.get("radius_m", 100)), 1), 5000)
    except (TypeError, ValueError):
        return jsonify(error="Invalid radius"), 400

    found = scan_centers(clean_centers, radius)
    previous_rows = {p.device_id: p for p in RadarPresence.query.all()}
    current_ids = set(found)
    event_count = 0
    for device_id, item in found.items():
        state = previous_rows.get(device_id)
        if not state or not state.inside:
            send_presence_message("entered", item)
            event_count += 1
        state = state or RadarPresence(device_id=device_id)
        state.inside = True
        state.last_distance_m = item["distance_m"]
        state.updated_at = utcnow()
        db.session.add(state)

    for device_id, state in previous_rows.items():
        if state.inside and device_id not in current_ids:
            device = db.session.get(Device, device_id)
            loc = latest_location(device_id)
            is_reporting = bool(device and device.consented and device.active and is_recent(device.last_seen, TTL))
            if is_reporting and loc:
                distance = min(haversine_m(c["latitude"], c["longitude"], loc.latitude, loc["longitude"]) for c in clean_centers)
                item = device_snapshot(device, loc, distance)
                reason = "Outside configured radius"
            else:
                item = {"label": "Participating phone", "distance_m": state.last_distance_m}
                reason = "Stopped sharing or went offline"
            send_presence_message("left", item, reason)
            event_count += 1
            state.inside = False
            state.updated_at = utcnow()
            db.session.add(state)

    db.session.commit()
    summary_state = db.session.get(RadarSummaryState, 1)
    previous_summary = summary_state.last_sent_at if summary_state else None
    if previous_summary and previous_summary.tzinfo is None:
        previous_summary = previous_summary.replace(tzinfo=timezone.utc)
    summary_due = (not previous_summary or (utcnow() - previous_summary).total_seconds() >= 55)
    if telegram_configured() and summary_due:
        if found:
            lines = ["📡 <b>Nearby Radar · 60-second report</b>", f"Inside {radius:g} m: <b>{len(found)}</b> participating phone(s)"]
            for i, item in enumerate(sorted(found.values(), key=lambda x: x["distance_m"])[:20], 1):
                lines.append(f"{i}. {html.escape(item['label'])} — {item['distance_m']} m · <code>{item['latitude']:.6f}, {item['longitude']:.6f}</code>")
            if len(found) > 20:
                lines.append(f"…and {len(found)-20} more")
        else:
            lines = ["📡 <b>Nearby Radar · 60-second report</b>", f"Inside {radius:g} m: <b>0</b> participating phones."]
        lines.append(f"Centers checked: {len(clean_centers)} · {utcnow().strftime('%Y-%m-%d %H:%M:%S UTC')}")
        ok, error = telegram_send("\n".join(lines))
        telegram_status = "sent" if ok else "error"
        telegram_error = error
        if ok:
            summary_state = summary_state or RadarSummaryState(id=1)
            summary_state.last_sent_at = utcnow()
            db.session.add(summary_state)
            db.session.commit()
    elif telegram_configured():
        telegram_status, telegram_error = "throttled", None
    else:
        telegram_status, telegram_error = "not_configured", "Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID on Render"

    return jsonify(ok=True, count=len(found), devices=sorted(found.values(), key=lambda x: x["distance_m"]),
                   radius_m=radius, centers=clean_centers, event_alerts=event_count,
                   telegram_status=telegram_status, telegram_error=telegram_error,
                   notification_mode=NOTIFICATION_MODE, refreshed_at=utcnow().isoformat())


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
    return jsonify(configured=telegram_configured(), mode=NOTIFICATION_MODE)


@app.get("/api/devices/stats")
@admin_required
def stats():
    cutoff = utcnow() - timedelta(seconds=TTL)
    online = Device.query.filter(Device.consented.is_(True), Device.active.is_(True), Device.last_seen >= cutoff).count()
    total = Device.query.filter(Device.consented.is_(True)).count()
    return jsonify(online=online, registered=total, ttl_seconds=TTL)


@app.before_request
def create_tables():
    if not getattr(app, "_tables_ready", False):
        db.create_all()
        app._tables_ready = True


if __name__ == "__main__":
    app.run(debug=os.getenv("FLASK_DEBUG") == "1")
