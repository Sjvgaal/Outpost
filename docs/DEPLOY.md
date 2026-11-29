# Running Outpost on a Raspberry Pi (or another home server)

One Docker image serves the app and its API. Everything people store lives in one SQLite
file in `./data`: user accounts, courses, trainer progress, idea notes, game accounts,
downloaded games and game notes. The Pi downloads everyone's Lichess and Chess.com games
itself (new ones every 6 hours) and keeps them, so no device ever downloads them twice.
Every device also keeps a copy of its user's data, so the app works offline and syncs when
it can reach the Pi again.

## What you need

- A **Raspberry Pi 4 or 5** (2 GB RAM or more) with the **64-bit** Raspberry Pi OS (Lite is
  enough), or any other Linux box. A few thousand games take a few MB; storage is no issue.
- **Tailscale** on the Pi and on every device (iPad, laptop, phone). The app is then only
  reachable from your own tailnet, nothing is opened on your router, and Tailscale provides
  the HTTPS certificate that Safari needs to install the app on the iPad home screen and to
  allow "Log in with Lichess".
- (Optional) a Lichess API token for the opening explorer.

## 1. Prepare the Pi

```sh
# Docker (with the compose plugin)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER     # log out and in again

# Tailscale; then enable HTTPS certificates in the admin console (DNS → HTTPS Certificates)
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```

## 2. Get the code and the secrets

```sh
git clone <your repo> outpost && cd outpost
mkdir -p data secrets

# Lichess token for the opening explorer (https://lichess.org/account/oauth/token, no scopes).
# Leave the file empty to run without the explorer (rows then keep book order).
printf '%s' 'lip_your_token' > secrets/lichess_token

# The app runs as user 10001 inside the container: let it write ./data and read the token.
sudo chown -R 10001:10001 data secrets
sudo chmod 600 secrets/lichess_token
```

## 3. Start it

```sh
docker compose up -d --build        # the first build takes 5–10 minutes on a Pi
sudo tailscale serve --bg --https=443 http://127.0.0.1:8000
```

The app is now at `https://<pi-name>.<your-tailnet>.ts.net` on every device in your tailnet.
`tailscale serve --bg` survives reboots, and Docker restarts the app by itself.

## 4. Create the accounts

Open the address, choose **Create an account**, pick a username and a password. Everyone who
uses the app does the same on their own device; each account only sees its own courses,
games and notes.

Sign-up is open to anyone who can reach the app, which with Tailscale means only the devices
in your tailnet. To close it once everyone has an account, set `SIGNUP=closed` (in a `.env`
file next to `docker-compose.yml`, or in the `environment:` section) and run
`docker compose up -d`. Accounts can also be managed on the Pi:

```sh
docker compose exec outpost python -m app.users list
docker compose exec outpost python -m app.users add NAME              # asks for a password
docker compose exec outpost python -m app.users reset-password NAME   # forgot the password
docker compose exec outpost python -m app.users delete NAME           # and all of their data
```

Changing your password in the app (your name in the top bar → Change password) logs your
other devices out.

## 5. On the iPad

Open the address in **Safari**, log in, then Share → **Add to Home Screen**. The app opens
full screen, works offline, and the badge in the header shows the sync state
(Synced / Waiting to sync / Offline: saved on this device).

## Your games

Under **My games**, add your Lichess and Chess.com usernames. The Pi starts downloading right
away (one request at a time for all users together, pausing a minute when a site asks it to
slow down) and checks for new games every 6 hours (`GAMES_SYNC_HOURS`); **Sync** fetches new
games now. Devices pick the games up from the Pi. **Log in with Lichess** makes downloads
three times faster; that login token is stored on the Pi, never sent back to devices.

## Moving what you already have

Browsers keep data per web address, so courses made at `http://localhost:5173` (the dev
server) are not on the Pi by themselves. In the old app, use each course's ⋯ menu →
**Export (.outpost.json)**, then **Import course** on the Pi. Re-import PGN game files the
same way; Lichess and Chess.com accounts you just add again.

A database from an earlier single-password version (then called chessrep) is upgraded automatically: its
courses, trainer progress and ideas go to the **first account created**.

## Updating

```sh
git pull
docker compose up -d --build
```

## Backups

Everything lives in `./data/chessrep.sqlite3`. For a consistent copy while it runs:

```sh
sudo apt install -y sqlite3
sqlite3 data/chessrep.sqlite3 ".backup data/backup-$(date +%F).sqlite3"
```

Copy backups off the Pi now and then: SD cards do fail. Course exports (`.outpost.json`)
are a good second backup.

## Without Tailscale: your own domain

Point a domain at your home IP, forward ports 80 and 443 to the Pi, then:

```sh
cp Caddyfile.example Caddyfile      # replace chess.example.com with your host name
docker compose --profile caddy up -d --build
```

Caddy gets and renews the certificate. The app is then on the internet: set `SIGNUP=closed`
after creating your accounts.

## Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `SIGNUP` | `open` | `open`: anyone who can reach the app may create an account; `closed`: only the first account, then `python -m app.users add` |
| `GAMES_SYNC_HOURS` | `6` | how often the Pi downloads new games for every account (`0`: only on Sync) |
| `LICHESS_TOKEN` / `LICHESS_TOKEN_FILE` | | token for the opening explorer (server-side only) |
| `DATA_DIR` | `/data` | where the database and the session secret live |
| `SESSION_DAYS` | `90` | how long a login lasts |
| `SECURE_COOKIES` | `auto` | `true` behind HTTPS; `auto` follows the request / `X-Forwarded-Proto` |
| `SIGNUPS_PER_MINUTE` | `5` | new accounts per address per minute |
