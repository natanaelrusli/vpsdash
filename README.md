# vpsdash (Kuro)

Small web console for monitoring and managing a single VPS: services (restart/deploy/rollback), backups with restore and
off-site copy, subdomains + aliases with HTTPS, certificate and uptime monitoring, firewall/updates overview, git projects
and a web terminal. Zero-dependency Node server (`server.js` + modules) with a React/Vite frontend in `web/`.

## Setup
```bash
cp config.example.json config.json && chmod 600 config.json
node server.js passwd '<password, 8+ chars>'
(cd web && npm ci && npm run build)
node server.js            # listens on 127.0.0.1:4100; put nginx/HTTPS in front
```
Needs Node 22+, passwordless `sudo` for systemctl/nginx/certbot/ufw reads, `python3` + `tmux` for the terminal.
The reverse proxy must forward websocket upgrades (`Upgrade`/`Connection` headers) for `/api/terminal`.
Runtime state lives in `data/` (gitignored).
