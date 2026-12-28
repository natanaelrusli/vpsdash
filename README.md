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

## Build on your Mac, run on the VPS
Works like GitLab Runner: a small agent on your Mac builds your web apps and uploads the result; the VPS installs it, switches over and
checks that it answers. The Mac only makes outgoing connections, so no port forwarding is needed.

1. In the dashboard open **Apps → Add runner** and run the command it shows on the Mac (needs Node 20+). It installs the `vpsdash` command,
   registers the Mac and starts a background agent (launchd; systemd on Linux).
2. In your project: `vpsdash init` detects the framework and writes `vpsdash.json`. Check it, and set secrets under **Apps → Environment**.
3. `vpsdash deploy` builds the folder as it is, uncommitted changes included. Or press **Deploy** in the dashboard: the Mac then builds a
   pushed branch, tag or commit in a clean copy (commit `vpsdash.json` for this).

After the first deploy the app is a normal service: logs, metrics, domains with HTTPS, backups and alerts all work.

```jsonc
{
  "app": "shop",
  "build": "npm ci && npm run build",  // on the Mac
  "install": "npm ci --omit=dev",      // on the VPS: a Mac's node_modules does not run on Linux, so it is never uploaded
  "release": "npx prisma migrate deploy", // on the VPS, before switching over (optional)
  "start": "npm start",                // on the VPS; must listen on $PORT
  "health": "/",                       // must answer 2xx/3xx, or false to skip
  "persist": ["data"],                 // folders that survive deploys (SQLite, uploads)
  "exclude": ["docs"]                  // extra paths not to upload
}
```
If the health check fails, the previous release comes back automatically (database changes from `release` are not undone). The last 4
releases are kept for one-click rollback. Apps live in `~/apps` (`appsDir` in `config.json`) and run as `vpsdash-app-<name>`.

**Trust:** a registered runner can run code on the VPS as the dashboard's user, so only register machines you trust. The other way round the
dashboard sends no commands; it can only ask the Mac to build a project you linked there, at a ref from that project's own `origin`.

## Versions & releases
The app version lives in `package.json` (semver) and is shown at the bottom of the sidebar, e.g. `v0.1.0`
(`v0.1.0+3 · abc1234` when running 3 commits past the tag, `*` for uncommitted edits; hover for details).

```bash
npm run release:patch   # or release:minor / release:major / node scripts/release.js 1.2.3 [--push] [--dry-run]
```
This bumps `package.json` + `web/package.json`, commits "Release vX.Y.Z" and creates an annotated tag.
Push with `git push origin main && git push origin vX.Y.Z` (or pass `--push`), then rebuild the UI and restart the service.
