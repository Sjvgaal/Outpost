# Running chessrep on a home server or NAS

One Docker image serves the app and its API; your courses live in a SQLite file
in `./data`. Every device keeps a full copy too, so the app works offline and
syncs when it can reach the server again.

## What you need

- Docker with Compose on the server (Synology/QNAP "Container Manager", Unraid, or any Linux box).
- **HTTPS.** Safari only installs the app on the iPad home screen, keeps it working
  offline and allows "Log in with Lichess" on an `https://` address. Pick one:
  - **A. Tailscale** (recommended at home): no ports opened on your router; the app is
    only reachable from your own devices. Tailscale provides the certificate.
  - **B. Your own domain** pointing at your home IP, with ports 80 and 443 forwarded
    to the server. Caddy gets the certificate from Let's Encrypt.

## 1. Get the code and create the secrets

```sh
git clone <your repo> chessrep && cd chessrep
mkdir -p secrets data

# App password (stored only as a scrypt hash):
docker compose build chessrep
docker compose run --rm --no-deps chessrep python -m app.passwords > secrets/app_password_hash

# Lichess token for the opening explorer (https://lichess.org/account/oauth/token, no scopes):
printf '%s' 'lip_your_token' > secrets/lichess_token
chmod 600 secrets/*
```

Leave `secrets/lichess_token` empty to run without the explorer (rows then keep book order).

## 2a. With Tailscale

Install Tailscale on the server and enable HTTPS certificates in the Tailscale admin
console (DNS → HTTPS certificates). Then run the app without Caddy, on localhost only:

```sh
# in docker-compose.yml, under chessrep:   ports: ["127.0.0.1:8000:8000"]
docker compose up -d chessrep
sudo tailscale serve --bg --https=443 http://127.0.0.1:8000
```

The app is now at `https://<server-name>.<your-tailnet>.ts.net` on every device in your
tailnet. If only your devices can reach it you may set `AUTH_MODE=none` to skip the app
password (keep the default `password` if you ever share the tailnet).

## 2b. With your own domain

```sh
cp Caddyfile.example Caddyfile      # replace chess.example.com with your host name
docker compose up -d
```

Open `https://your-host-name`. Caddy renews the certificate by itself.

## 3. On the iPad

Open the address in **Safari**, log in, then Share → **Add to Home Screen**. The app opens
full screen, works offline, and the badge in the header shows the sync state
(Synced / Waiting to sync / Offline: saved on this device).

## Moving courses you already have

Browsers keep data per web address, so courses you made at `http://localhost:5173`
(the dev server) don't appear on the new address by themselves. In the old app, use each
course's ⋯ menu → **Export (.chessrep.json)**, then **Import course** in the new one; it
syncs to your other devices from there. Downloaded games stay per device: add your
Lichess/Chess.com accounts again under **My games** (that's a quick re-download).

## Updating

```sh
git pull
docker compose up -d --build
```

## Backups

Everything lives in `./data/chessrep.sqlite3`. For a consistent copy while it runs:

```sh
sqlite3 data/chessrep.sqlite3 ".backup data/backup-$(date +%F).sqlite3"
```

Course exports (`.chessrep.json`) are a good second backup and are easy to diff in git.

## Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `AUTH_MODE` | `password` | `password`, or `none` when only reachable inside Tailscale |
| `APP_PASSWORD_HASH` / `APP_PASSWORD_HASH_FILE` | | scrypt hash from `python -m app.passwords` |
| `LICHESS_TOKEN` / `LICHESS_TOKEN_FILE` | | token for the opening explorer (server-side only) |
| `DATA_DIR` | `/data` | where the database and the session secret live |
| `SESSION_DAYS` | `90` | how long a login lasts |
| `SECURE_COOKIES` | `auto` | `true` behind HTTPS; `auto` follows the request / `X-Forwarded-Proto` |
