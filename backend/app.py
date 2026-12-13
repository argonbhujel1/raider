import os
import math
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
database_url = os.getenv("DATABASE_URL", "sqlite:///traffic_radar.db")
if database_url.startswith("postgres://"):
    database_url = database_url.replace("postgres://", "postgresql://", 1)
app.config.update(SQLALCHEMY_DATABASE_URI=database_url, SQLALCHEMY_TRACK_MODIFICATIONS=False)
db = SQLAlchemy(app)
CORS(app, resources={r"/api/*": {"origins": [x.strip() for x in os.getenv("CORS_ORIGINS", "*").split(",") if x.strip()] or "*"}})

API_KEY = os.getenv("API_KEY", "").strip()
BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "").strip()
TOMTOM_API_KEY = os.getenv("TOMTOM_API_KEY", "").strip()
CRON_SECRET = os.getenv("CRON_SECRET", "").strip()


def now():
    return datetime.now(timezone.utc)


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


def telegram_send(message):
    if not (BOT_TOKEN and CHAT_ID):
        return False, "Telegram credentials are not configured"
    try:
        response = requests.post(
            f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage",
            json={"chat_id": CHAT_ID, "text": message, "parse_mode": "HTML", "disable_web_page_preview": True},
            timeout=10,
        )
        payload = response.json()
        if response.ok and payload.get("ok"):
            return True, None
        return False, str(payload.get("description", "Telegram API rejected message"))[:300]
    except (requests.RequestException, ValueError) as exc:
        return False, str(exc)[:300]


@app.get("/health")
def health():
    return jsonify(status="ok", service="uucc-traffic-radar")


@app.get("/api/traffic/tiles/<int:z>/<int:x>/<int:y>.png")
def traffic_tile(z, x, y):
    if not TOMTOM_API_KEY:
        return jsonify(error="Traffic provider is not configured. Set TOMTOM_API_KEY."), 503
    if z < 0 or z > 18 or x < 0 or y < 0 or x >= 2 ** z or y >= 2 ** z:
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
def get_alert_settings():
    cfg = db.session.get(TrafficAlertConfig, 1)
    if not cfg:
        return jsonify(configured=False, enabled=False, radius_m=5000, severe_ratio=0.40)
    return jsonify(
        configured=True, enabled=cfg.enabled, latitude=cfg.latitude, longitude=cfg.longitude,
        radius_m=cfg.radius_m, severe_ratio=cfg.severe_ratio,
        last_alert_at=cfg.last_alert_at.isoformat() if cfg.last_alert_at else None,
    )


@app.post("/api/traffic/alert-settings")
@admin_required
def save_alert_settings():
    data = request.get_json(silent=True) or {}
    try:
        lat, lon = float(data["latitude"]), float(data["longitude"])
        radius, ratio = int(data.get("radius_m", 5000)), float(data.get("severe_ratio", 0.40))
    except (KeyError, TypeError, ValueError):
        return jsonify(error="Latitude, longitude, radius and threshold are required"), 400
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return jsonify(error="Invalid coordinates"), 400
    if not 500 <= radius <= 20000:
        return jsonify(error="Radius must be between 500 and 20000 metres"), 400
    if not 0.1 <= ratio <= 0.7:
        return jsonify(error="Severe threshold must be between 0.1 and 0.7"), 400
    cfg = db.session.get(TrafficAlertConfig, 1) or TrafficAlertConfig(id=1)
    cfg.latitude, cfg.longitude, cfg.radius_m = lat, lon, radius
    cfg.severe_ratio, cfg.enabled, cfg.updated_at = ratio, bool(data.get("enabled", True)), now()
    db.session.add(cfg)
    db.session.commit()
    return jsonify(ok=True, message="Fixed traffic alert area saved", enabled=cfg.enabled)


@app.post("/api/telegram/test")
@admin_required
def telegram_test():
    ok, error = telegram_send("✅ <b>UUCC Traffic Radar connected</b>\nTelegram notifications are configured successfully.")
    if not ok:
        return jsonify(ok=False, error=error), 502
    return jsonify(ok=True, message="Test message sent to Telegram")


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

    lat_step = (cfg.radius_m / 1000.0) / 111.0
    lon_step = (cfg.radius_m / 1000.0) / max(20.0, 111.0 * math.cos(math.radians(cfg.latitude)))
    points = [
        (cfg.latitude, cfg.longitude),
        (cfg.latitude + lat_step, cfg.longitude),
        (cfg.latitude - lat_step, cfg.longitude),
        (cfg.latitude, cfg.longitude + lon_step),
        (cfg.latitude, cfg.longitude - lon_step),
    ]
    segments = []
    for lat, lon in points:
        try:
            response = requests.get(
                "https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json",
                params={"key": TOMTOM_API_KEY, "point": f"{lat:.6f},{lon:.6f}", "unit": "kmph"},
                timeout=8,
            )
            response.raise_for_status()
            flow = (response.json() or {}).get("flowSegmentData", {})
            current = float(flow.get("currentSpeed", 0))
            free = float(flow.get("freeFlowSpeed", 0))
            confidence = float(flow.get("confidence", 0))
            if free > 0 and confidence >= 0.35:
                segments.append({
                    "ratio": current / free, "confidence": confidence,
                    "closed": bool(flow.get("roadClosure", False)),
                    "current": current, "free": free,
                })
        except (requests.RequestException, ValueError, TypeError):
            continue

    if not segments:
        return jsonify(ok=False, error="No reliable traffic-flow data returned; no alert was sent"), 502

    severe = [s for s in segments if s["closed"] or s["ratio"] <= cfg.severe_ratio]
    is_severe = len(severe) >= 2 or (len(segments) == 1 and len(severe) == 1)
    last_alert = cfg.last_alert_at
    if last_alert and last_alert.tzinfo is None:
        last_alert = last_alert.replace(tzinfo=timezone.utc)
    cooldown_passed = not last_alert or (now() - last_alert).total_seconds() >= 1800
    sent = False

    if is_severe and cooldown_passed:
        average_ratio = sum(s["ratio"] for s in severe) / len(severe)
        message = "\n".join([
            "🚨 <b>UUCC NEARBY TRAFFIC ALERT</b>",
            "<b>Severe congestion detected in your saved area.</b>",
            f"Severely affected sampled roads: <b>{len(severe)} / {len(segments)}</b>",
            f"Average speed vs free flow: <b>{average_ratio * 100:.0f}%</b>",
            f"Monitoring radius: <b>{cfg.radius_m / 1000:g} km</b>",
            f"Map: https://www.google.com/maps?q={cfg.latitude:.6f},{cfg.longitude:.6f}",
            f"Checked: {now().strftime('%Y-%m-%d %H:%M UTC')}",
        ])
        sent, error = telegram_send(message)
        if not sent:
            return jsonify(ok=False, error=error or "Telegram notification failed", severe=True), 502
        cfg.last_alert_at = now()

    cfg.last_severe, cfg.updated_at = is_severe, now()
    db.session.add(cfg)
    db.session.commit()
    return jsonify(
        ok=True, severe=is_severe, alert_sent=sent,
        sampled_segments=len(segments), severe_segments=len(severe), cooldown_minutes=30,
    )


@app.before_request
def initialize_tables():
    if not getattr(app, "_tables_ready", False):
        db.create_all()
        app._tables_ready = True


if __name__ == "__main__":
    app.run(debug=os.getenv("FLASK_DEBUG") == "1")
