# vpsdash (Kuro)

Small web console for monitoring and managing a single VPS: services (restart/deploy/rollback), 90 days of CPU, memory, disk
and per-service history, live processes, journal search, alerts with editable thresholds and mutes, backups with restore and
off-site copy, app deploys built on your own machine, pull-and-deploy for the project behind each domain, subdomains + aliases with HTTPS, certificate and uptime monitoring, bandwidth, firewall/updates overview, git
projects, a web terminal and Claude Code sessions. `Ctrl/⌘ K` jumps to any page or service. Zero-dependency Node server (`server.js` + modules) with a React/Vite frontend in `web/`.

## Setup
```bash
cp config.example.json config.json && chmod 600 config.json
node server.js passwd '<password, 8+ chars>'
(cd web && npm ci && npm run build)
node server.js            # listens on 127.0.0.1:4100; put nginx/HTTPS in front
```
Needs Node 22+, passwordless `sudo` for systemctl/nginx/certbot/ufw reads, `python3` + `tmux` for the terminal, `rsync` to deploy static sites.
The reverse proxy must forward websocket upgrades (`Upgrade`/`Connection` headers) for `/api/terminal`.
Runtime state lives in `data/` (gitignored).

## Signing in with a passkey
After you sign in with the password, the dashboard offers once per device to set up a passkey, so next time a fingerprint, face or screen lock is
enough. Add, see and remove passkeys under **Security → Passkeys**; removing one also signs out the browsers that used it. The password always
keeps working.

Passkeys need HTTPS and a domain name, and belong to the address they were made on: after moving the dashboard to another domain, sign in with
the password and add new ones. The server only stores public keys (`data/passkeys.json`).

## Claude Code on the VPS
**Terminal → Claude** (also on every project card and in `Ctrl/⌘ K`) starts [Claude Code](https://code.claude.com/docs) in a folder you pick, anywhere
inside the home directory, optionally with a first message or continuing the folder's last conversation. Each one is a normal background terminal
named `claude-<folder>`: it keeps working when you close the browser, and you can run several at once, memory permitting. Claude Code has to be
installed for the dashboard's user; it asks you to sign in, and to trust a new folder, in the terminal itself.

Terminals survive a restart of the dashboard only if the user has a systemd session at boot: `sudo loginctl enable-linger <user>`.

## Deploy the project behind a domain
**Domains → Projects** lists every domain nginx serves here, the project behind it and whether its git remote has newer commits (checked every
5 minutes while the page is open). **Pull and deploy** puts the newest version live. How depends on the project:

| Project | What happens |
| --- | --- |
| Service with a `deployApp` in `config.json` | `vpsctl deploy` pulls, builds and restarts it |
| App from a runner (see below) | the runner builds the newest pushed commit of the default branch |
| Any other service, or a folder of static files | press **Link project** once and choose its git checkout and build command |

A linked project is pulled (fast-forward only), built, migrated if you set a migration command, and then its service restarts, or its build output
is copied to the folder nginx serves. If the build, the restart or the health check fails, the previous commit goes back live; migrations are not
undone. The service's database is backed up first if it has backups set up. Copying doesn't delete files the new build no longer has. Links are
kept in `data/sites.json`; the checkout must be inside the home directory and on a branch that follows `origin`.

## Build on your Mac, run on the VPS
Works like GitLab Runner: a small agent on your Mac (or a Linux machine) builds your web apps and uploads the result; the VPS installs it,
switches over and checks that it answers. The Mac only makes outgoing connections, so it needs no port forwarding.

```
Mac: git checkout → build → pack ──HTTPS──▶ VPS: unpack → install → release → switch → health check
                                                                               └─ fails? previous release comes back
```

### Install the runner
Needs Node 20+ (`brew install node`) and a dashboard reachable over HTTPS.

1. In the dashboard open **Apps → Add runner**, copy the command and run it in a terminal on the Mac:
   ```bash
   curl -fsSL https://dash.example.com/cli/install.sh | sh -s -- --url https://dash.example.com --token vdr_…
   ```
   It installs the `vpsdash` command (no sudo), registers the machine and starts a background agent at login (launchd; a systemd user
   service on Linux). The token works once and expires after an hour.
2. Check it with `vpsdash status`.

The **Apps** page shows each runner's specs (model, processor, graphics, memory, system) and its current CPU, memory and disk use, sent every
10 seconds, also during a build. A runner installed before this existed needs `vpsdash update` once.
To stop it, run `vpsdash stats off` on the runner; deploys keep working, and `vpsdash stats on` brings it back.

### Deploy an app
```bash
cd ~/code/my-app
vpsdash deploy
```
This builds the folder, uncommitted changes included, and deploys it. The first time it also detects Node, Python or Go and writes
`vpsdash.json` with the commands it will use. If the app needs secrets such as `DATABASE_URL` to start, or you want to check the commands first,
run `vpsdash init` instead, set the secrets under **Apps → Environment**, then `vpsdash deploy`. After the first deploy, the app is a normal service: logs, metrics,
domains with HTTPS (**Services → Domains**), backups and alerts all work.

The **Deploy** button in the dashboard makes the runner build a pushed branch, tag or commit in a clean copy, without touching your working
folder. Commit and push `vpsdash.json` for this.

### vpsdash.json
```jsonc
{
  "app": "shop",
  "build": "npm ci && npm run build",     // on the Mac
  "install": "npm ci --omit=dev",         // on the VPS: a Mac's node_modules does not run on Linux, so it is never uploaded
  "database": "postgres",                 // or "sqlite"; leave out if the app needs none
  "migrate": "npx prisma migrate deploy", // on the VPS, after a backup and before switching over
  "start": "npm start",                   // on the VPS; must listen on $PORT
  "health": "/",                          // must answer 2xx/3xx, or false to skip
  "persist": ["data"],                    // folders that survive deploys (SQLite, uploads)
  "exclude": ["docs"]                     // extra paths not to upload
}
```
The file is plain JSON; leave the comments out. `.env`, `.env.local` and `.env.*.local` are never uploaded. A git-ignored `.env.production` is
used for the build on the Mac, for values like `VITE_*` or `NEXT_PUBLIC_*`, but not uploaded either.

### Databases and migrations
With `"database"` set, the first deploy creates a database for the app and passes its address as `$DATABASE_URL` (for SQLite also the plain path
as `$DATABASE_PATH`). Each app gets its own PostgreSQL database and login, reachable only on the server itself. PostgreSQL has to be installed
once: **Apps → Install PostgreSQL**. To use a database elsewhere, set your own `DATABASE_URL` under **Environment**; it always wins.

`"migrate"` runs on every deploy: backup, migrate, then switch to the new version. If the backup or migration fails, the running version stays
live. Migrations are not undone by a rollback, so keep them compatible with the previous release; to go back, restore the backup under
**Services → Backups**. **Apps → Database** shows the address and can run the migrations by hand.

`vpsdash init` recognises Prisma, Drizzle, Knex, Django, Alembic and a `db:migrate` script. New databases are backed up daily.

To load existing data into PostgreSQL, open a tunnel (`ssh -L 5433:127.0.0.1:5432 you@server`) and pipe a dump through it:
`pg_dump --no-owner --no-acl "$OLD_URL" | psql "postgresql://…@127.0.0.1:5433/…"`.

### Backend services
Anything that listens on `$PORT` works, with or without a frontend. Point `health` at a path that answers 200, since APIs often return 404 on `/`.
```jsonc
// Python (FastAPI)
{ "app": "api", "install": "python3 -m venv .venv && .venv/bin/pip install -r requirements.txt", "start": ".venv/bin/uvicorn main:app --port $PORT", "health": "/docs" }
// Go: cross-compiled on the Mac
{ "app": "api", "build": "CGO_ENABLED=0 GOOS=linux GOARCH=$VPSDASH_ARCH go build -o server .", "start": "./server", "health": "/healthz" }
// Worker without a port: only checks that the process stays up
{ "app": "worker", "build": "npm ci && npm run build", "install": "npm ci --omit=dev", "start": "node dist/worker.js", "health": false }
```

### Commands
| Command | |
| --- | --- |
| `vpsdash deploy [name]` | build this folder and deploy it; sets the project up the first time |
| `vpsdash init [name]` | only set up: link this folder and write `vpsdash.json` |
| `vpsdash apps` | list the apps on the server |
| `vpsdash status` | connection, background agent and linked projects |
| `vpsdash stats on` / `off` | send this machine's specs and load to the dashboard, or stop |
| `vpsdash install` / `uninstall` | start or remove the background agent |
| `vpsdash run` | run the agent in the foreground |
| `vpsdash update` | get the latest version from the dashboard |
| `vpsdash set-url <url>` | the dashboard moved to another address |
| `vpsdash unlink <name>` | stop building an app on this machine |
| `vpsdash unregister` | disconnect this machine |

### Releases and rollback
If the health check fails, the previous release comes back automatically (migrations are not undone). The last 4
releases are kept; switch between them under **Apps → Releases**. Apps live in `~/apps` (`appsDir` in `config.json`) and run as the systemd
unit `vpsdash-app-<name>`.

### Troubleshooting
- **Runner offline:** run `vpsdash status`, then look at `~/.vpsdash/runner.log` (Linux: `journalctl --user -u vpsdash-runner`).
  `vpsdash install` restarts the agent. A sleeping Mac is offline.
- **Works with `vpsdash deploy` but not from the dashboard:** macOS keeps background programs out of Documents, Desktop and Downloads. Move the
  project elsewhere, e.g. `~/code`, and run `vpsdash init` there again.
- **`npm` or another tool is not found in dashboard deploys:** the agent keeps the PATH from when it was installed; run `vpsdash install` again.
- **Health check failed:** the app must listen on `$PORT`, and the `health` path must answer 2xx or 3xx. The deploy output includes the app's log.
- **Frontend-only sites** need a start command too, e.g. a small static file server.

### Trust
A registered runner can run code on the VPS as the dashboard's user, so only register machines you trust. The other way round the dashboard
sends no commands; it can only ask the Mac to build a project you linked there, at a ref from that project's own `origin`.

## Versions & releases
The app version lives in `package.json` (semver) and is shown at the bottom of the sidebar, e.g. `v0.1.0`
(`v0.1.0+3 · abc1234` when running 3 commits past the tag, `*` for uncommitted edits; hover for details).

```bash
npm run release:patch   # or release:minor / release:major / node scripts/release.js 1.2.3 [--push] [--dry-run]
```
This bumps `package.json` + `web/package.json`, commits "Release vX.Y.Z" and creates an annotated tag.
Push with `git push origin main && git push origin vX.Y.Z` (or pass `--push`), then rebuild the UI and restart the service.
