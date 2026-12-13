import os, time, uuid, socket, hashlib, base64, secrets, logging
import requests
import paramiko
from dotenv import load_dotenv

load_dotenv()
BASE = os.getenv("RAIDER_URL", "").rstrip("/")
TOKEN = os.getenv("BRIDGE_TOKEN", "").strip()
HOST = os.getenv("OLT_HOST", "").strip()
PORT = int(os.getenv("OLT_SSH_PORT", "22"))
USERNAME = os.getenv("OLT_USERNAME", "").strip()
PASSWORD = os.getenv("OLT_PASSWORD", "")
FINGERPRINT = os.getenv("OLT_HOST_KEY_SHA256", "").strip()
POLL = max(3, int(os.getenv("POLL_SECONDS", "5")))
AGENT_ID = os.getenv("BRIDGE_AGENT_ID", socket.gethostname() + "-" + uuid.getnode().to_bytes(6, "big").hex())
VERSION = "1.0.0"

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("raider-bridge")

def run_readonly():
    if not all((HOST, USERNAME, PASSWORD, FINGERPRINT)):
        raise RuntimeError("Set OLT_HOST, OLT_USERNAME, OLT_PASSWORD and OLT_HOST_KEY_SHA256 in local .env")
    sock = socket.create_connection((HOST, PORT), timeout=8)
    transport = paramiko.Transport(sock)
    try:
        # Legacy-only compatibility for this isolated, older OLT. Upgrade its SSH stack when possible.
        options = transport.get_security_options()
        options.kex = ("diffie-hellman-group1-sha1", "diffie-hellman-group-exchange-sha1")
        options.key_types = ("ssh-rsa",)
        options.ciphers = ("aes128-cbc",)
        options.digests = ("hmac-sha1",)
        transport.start_client(timeout=8)
        key = transport.get_remote_server_key()
        digest = base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode("ascii").rstrip("=")
        if not secrets.compare_digest("SHA256:" + digest, FINGERPRINT):
            raise paramiko.SSHException("OLT SSH host fingerprint mismatch")
        transport.auth_password(USERNAME, PASSWORD, fallback=False)
        if not transport.is_authenticated():
            raise paramiko.AuthenticationException("OLT authentication failed")
        channel = transport.open_session(timeout=8)
        channel.get_pty(width=220, height=1000)
        channel.invoke_shell()
        channel.settimeout(1.0)

        def read_quiet(max_seconds=8, quiet_seconds=1.2):
            chunks, started, last = [], time.monotonic(), time.monotonic()
            while time.monotonic() - started < max_seconds:
                if channel.recv_ready():
                    chunk = channel.recv(65535).decode("utf-8", errors="replace")
                    chunks.append(chunk)
                    last = time.monotonic()
                    if "---- More" in chunk or "More:" in chunk or "Press 'Q' to break" in chunk:
                        channel.send(" ")
                elif time.monotonic() - last >= quiet_seconds:
                    break
                else:
                    time.sleep(0.12)
            return "".join(chunks)

        read_quiet(3, 0.8)
        for cmd in ("enable", "config"):
            channel.send(cmd + "\n")
            read_quiet(5, 1.0)
        channel.send("display ont info 0 all\n")
        output = read_quiet(28, 1.5).replace("\x00", "").strip()
        if not output:
            raise RuntimeError("OLT connected but returned no CLI output")
        return output[:50000]
    finally:
        transport.close()
        sock.close()

def main():
    if not BASE or not TOKEN:
        raise SystemExit("Set RAIDER_URL and BRIDGE_TOKEN in .env")
    session = requests.Session()
    session.headers.update({"Authorization": "Bearer " + TOKEN, "Content-Type": "application/json"})
    log.info("Raider Local Bridge started on %s", socket.gethostname())
    while True:
        try:
            r = session.post(BASE + "/api/bridge/poll", json={"agent_id": AGENT_ID, "version": VERSION}, timeout=20)
            r.raise_for_status()
            job = r.json().get("job")
            if job:
                jid = job["id"]
                log.info("Executing fixed read-only ONT query: %s", jid)
                try:
                    payload = {"job_id": jid, "agent_id": AGENT_ID, "output": run_readonly()}
                except Exception as exc:
                    payload = {"job_id": jid, "agent_id": AGENT_ID, "error": str(exc)[:500]}
                done = session.post(BASE + "/api/bridge/result", json=payload, timeout=20)
                done.raise_for_status()
                log.info("Job %s reported: %s", jid, done.json().get("status"))
            time.sleep(POLL)
        except KeyboardInterrupt:
            log.info("Bridge stopped")
            break
        except Exception as exc:
            log.warning("Bridge request failed: %s", str(exc)[:200])
            time.sleep(10)

if __name__ == "__main__":
    main()
