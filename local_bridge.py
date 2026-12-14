#!/usr/bin/env python3
"""Raider Local Bridge — loopback-only, read-only router reachability probe."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
import ipaddress, json, re, urllib.request, urllib.error

ALLOWED_ORIGIN = "https://raider-140l.onrender.com"
HOST = "127.0.0.1"
PORT = 8765

class Handler(BaseHTTPRequestHandler):
    server_version = "RaiderLocalBridge/1.0"
    def send_json(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
        self.send_header("Vary", "Origin")
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        origin = self.headers.get("Origin")
        if origin == ALLOWED_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Vary", "Origin")
        super().end_headers()

    def do_OPTIONS(self):
        if self.headers.get("Origin") != ALLOWED_ORIGIN:
            self.send_error(403)
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()

    def do_GET(self):
        if self.headers.get("Origin") != ALLOWED_ORIGIN:
            self.send_json(403, {"ok": False, "error": "Origin not allowed"})
            return
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            self.send_json(200, {"ok": True, "service": "Raider Local Bridge", "version": "1.0"})
            return
        if parsed.path != "/router/probe":
            self.send_json(404, {"ok": False, "error": "Not found"})
            return
        gateway = parse_qs(parsed.query).get("gateway", ["192.168.100.1"])[0].strip()
        try:
            ip = ipaddress.ip_address(gateway)
            if ip.version != 4 or not ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast:
                raise ValueError("Gateway must be a private IPv4 address on your LAN")
        except ValueError as exc:
            self.send_json(400, {"ok": False, "error": str(exc)})
            return
        url = "http://" + str(ip) + "/"
        req = urllib.request.Request(url, headers={"User-Agent": "Raider-Local-Bridge/1.0", "Accept": "text/html,*/*"})
        try:
            with urllib.request.urlopen(req, timeout=5) as response:
                raw = response.read(512000)
                status = response.status
                headers = response.headers
                final_url = response.geturl()
        except urllib.error.HTTPError as exc:
            raw = exc.read(512000)
            status = exc.code
            headers = exc.headers
            final_url = url
        except Exception as exc:
            self.send_json(200, {"ok": True, "reachable": False, "gateway": str(ip), "error": type(exc).__name__ + ": " + str(exc)[:180]})
            return
        html = raw.decode("utf-8", errors="replace")
        title_match = re.search(r"<title[^>]*>(.*?)</title>", html, re.I | re.S)
        title = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", title_match.group(1))).strip()[:120] if title_match else ""
        server = headers.get("Server", "")
        auth = headers.get("WWW-Authenticate", "")
        looks_login = bool(re.search(r"type\s*=\s*['\"]password['\"]|login|用户名|密码", html, re.I))
        self.send_json(200, {
            "ok": True, "reachable": True, "gateway": str(ip), "http_status": status,
            "title": title or "Router web interface responded",
            "server": server[:100], "authentication_header": bool(auth),
            "login_page_detected": looks_login, "final_url": final_url
        })

    def log_message(self, fmt, *args):
        print("[Raider Bridge] " + (fmt % args))

if __name__ == "__main__":
    print("Raider Local Bridge running at http://127.0.0.1:8765")
    print("Keep this window open. Only Raider's official site origin is allowed.")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
