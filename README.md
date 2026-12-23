# vpsdash (Kuro)

Small web console for monitoring and managing a single VPS: services (restart/deploy/rollback), 90 days of CPU, memory, disk
and per-service history, live processes, journal search, alerts with editable thresholds and mutes, backups with restore and
off-site copy, subdomains + aliases with HTTPS, certificate and uptime monitoring, bandwidth, firewall/updates overview, git
projects and a web terminal. `Ctrl/⌘ K` jumps to any page or service. Zero-dependency Node server (`server.js` + modules) with a React/Vite frontend in `web/`.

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

## Versions & releases
The app version lives in `package.json` (semver) and is shown at the bottom of the sidebar, e.g. `v0.1.0`
(`v0.1.0+3 · abc1234` when running 3 commits past the tag, `*` for uncommitted edits; hover for details).

```bash
npm run release:patch   # or release:minor / release:major / node scripts/release.js 1.2.3 [--push] [--dry-run]
```
This bumps `package.json` + `web/package.json`, commits "Release vX.Y.Z" and creates an annotated tag.
Push with `git push origin main && git push origin vX.Y.Z` (or pass `--push`), then rebuild the UI and restart the service.
