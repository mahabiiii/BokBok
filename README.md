# BokBok (বকবক)
Anonymous, no-signup, zero-history chat. Node + Socket.IO. Messages live only in RAM while relayed.

## Run
    npm install && ADMIN_PASSWORD=yourSecret npm start
App: http://localhost:3000  Admin: /admin

## Deploy on Render
Push to GitHub, create a Blueprint from `render.yaml`, set `ADMIN_PASSWORD`.
Keep-alive: the server pings its own public URL (`RENDER_EXTERNAL_URL`, auto-set) every 4 min.
For extra safety add a free external pinger (e.g. UptimeRobot) on `/healthz`.

## Notes
- Bans (`bans.json`, `offenses.json`) and filter words (`filter.json`) are the only persisted data (no chat content).
  Render free disks are ephemeral: attach a disk and set `DATA_DIR` to keep them across deploys.
- Bans key on a device ID (cookie + localStorage) and IP. Shared IPs (campus/mobile NAT) can be hit by a permanent IP ban; unban in /admin.
- Ban ladder: 1st offense 1h, 2nd 2h, 3rd permanent. Triggers: 5 profanity hits in a session, or reports from 3 different strangers.
- Media is relayed in memory only (max 10 MB), unlocked at 11 messages in a chat or when the partner agrees.
- For multiple server instances, add the Socket.IO Redis adapter and shared state.
