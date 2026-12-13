# Raider Local Bridge for Windows

This agent runs on a Windows PC with authorized access to the OLT management network. It only makes outbound HTTPS requests to Raider; no inbound port forwarding is required.

## Install

1. Install Python 3.11 or newer on the ISP PC.
2. Open PowerShell in this folder and run:
   py -m pip install -r requirements.txt
   Copy-Item .env.example .env
   notepad .env
3. Fill in the actual Render service URL, a long random bridge token, and the OLT SSH username/password/fingerprint in the local .env file. Do not commit .env.
4. In Render environment variables, set BRIDGE_TOKEN to the same random token. Keep OLT_API_KEY for the dashboard. After testing, remove OLT_USERNAME, OLT_PASSWORD and OLT_HOST_KEY_SHA256 from Render; these belong only on the trusted local PC.
5. Start the agent:
   py raider_bridge_agent.py
6. Open Raider, enter the existing OLT dashboard access key, and press Check Master.

## Optional Windows auto-start

After manual testing, create a Task Scheduler task triggered at user logon. Set Program to the full path of python.exe, Arguments to the full path of raider_bridge_agent.py, and Start in to this folder. Restrict the Windows account and protect the local .env file.

The agent accepts only the fixed read-only ONT information request; it does not accept arbitrary shell commands. Keep this PC on the trusted ISP management network. The OLT must be reachable from this PC.

The Render SQLite job queue is ephemeral: pending jobs can be lost during a deploy/restart. The agent automatically reconnects and resumes polling. The PC must be on for OLT checks to work.

This legacy OLT offers weak SSH algorithms. This compatibility mode is only for an isolated management network; upgrade OLT firmware/SSH algorithms when possible.
