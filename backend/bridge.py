import os, sqlite3, time, uuid, secrets
from flask import jsonify, request

DB_PATH = os.getenv("BRIDGE_DB_PATH", "/tmp/raider_bridge.sqlite3")
TTL = 180

def db():
    c = sqlite3.connect(DB_PATH, timeout=10)
    c.row_factory = sqlite3.Row
    c.execute("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY,status TEXT,created REAL,updated REAL,output TEXT,error TEXT,agent TEXT)")
    c.execute("CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY,last_seen REAL,version TEXT)")
    c.commit()
    return c

def auth(env):
    expected = os.getenv(env, "").strip()
    supplied = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    return bool(expected and supplied and secrets.compare_digest(expected, supplied))

def register_bridge_routes(app):
    @app.post("/api/olt/master-check")
    def bridge_create_job():
        if not auth("OLT_API_KEY"): return jsonify(error="Unauthorized"), 401
        c=db()
        try:
            c.execute("DELETE FROM jobs WHERE created < ?", (time.time()-TTL,))
            active=c.execute("SELECT id FROM jobs WHERE status IN ('queued','running') AND created > ? LIMIT 1",(time.time()-45,)).fetchone()
            if active: return jsonify(error="An OLT check is already running. Wait for it to finish."),409
            jid=uuid.uuid4().hex; now=time.time()
            c.execute("INSERT INTO jobs VALUES(?,?,?,?,?,?,?)",(jid,"queued",now,now,None,None,None)); c.commit()
            return jsonify(ok=True,job_id=jid,status="queued"),202
        finally: c.close()

    @app.get("/api/olt/master-check/<jid>")
    def bridge_job_status(jid):
        if not auth("OLT_API_KEY"): return jsonify(error="Unauthorized"),401
        c=db()
        try:
            r=c.execute("SELECT * FROM jobs WHERE id=?",(jid,)).fetchone()
            if not r: return jsonify(error="Job not found or expired"),404
            if r["status"] in ("queued","running") and time.time()-r["updated"]>TTL:
                c.execute("UPDATE jobs SET status='failed',error='Bridge agent timed out or went offline',updated=? WHERE id=?",(time.time(),jid));c.commit()
                return jsonify(ok=False,status="failed",error="Bridge agent timed out or went offline"),504
            return jsonify(ok=r["status"]=="completed",status=r["status"],output=r["output"],error=r["error"])
        finally: c.close()

    @app.get("/api/bridge/status")
    def bridge_status():
        if not auth("OLT_API_KEY"): return jsonify(error="Unauthorized"),401
        c=db()
        try:
            r=c.execute("SELECT * FROM agents ORDER BY last_seen DESC LIMIT 1").fetchone()
            online=bool(r and time.time()-r["last_seen"]<40)
            return jsonify(ok=True,online=online,agent_id=r["id"] if r else None,last_seen=r["last_seen"] if r else None,version=r["version"] if r else None)
        finally: c.close()

    @app.post("/api/bridge/poll")
    def bridge_poll():
        if not auth("BRIDGE_TOKEN"): return jsonify(error="Unauthorized bridge agent"),401
        d=request.get_json(silent=True) or {}; aid=str(d.get("agent_id",""))[:80]
        if not aid: return jsonify(error="agent_id required"),400
        c=db()
        try:
            now=time.time()
            c.execute("INSERT INTO agents VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen,version=excluded.version",(aid,now,str(d.get("version",""))[:40]))
            r=c.execute("SELECT id FROM jobs WHERE status='queued' ORDER BY created LIMIT 1").fetchone()
            if r:
                n=c.execute("UPDATE jobs SET status='running',updated=?,agent=? WHERE id=? AND status='queued'",(now,aid,r["id"])).rowcount
                c.commit()
                if n: return jsonify(ok=True,job={"id":r["id"]})
            c.commit();return jsonify(ok=True,job=None)
        finally: c.close()

    @app.post("/api/bridge/result")
    def bridge_result():
        if not auth("BRIDGE_TOKEN"): return jsonify(error="Unauthorized bridge agent"),401
        d=request.get_json(silent=True) or {}; jid=str(d.get("job_id",""))[:64]; aid=str(d.get("agent_id",""))[:80]
        output=str(d.get("output",""))[:50000]; error=str(d.get("error",""))[:500]
        if not jid or not aid or (not output and not error): return jsonify(error="Missing result fields"),400
        c=db()
        try:
            r=c.execute("SELECT status,agent FROM jobs WHERE id=?",(jid,)).fetchone()
            if not r or r["status"]!="running" or r["agent"]!=aid: return jsonify(error="Job or agent mismatch"),404
            status="failed" if error else "completed"
            c.execute("UPDATE jobs SET status=?,output=?,error=?,updated=? WHERE id=?",(status,output or None,error or None,time.time(),jid));c.commit()
            return jsonify(ok=True,status=status)
        finally: c.close()
