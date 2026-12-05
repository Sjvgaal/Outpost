# Outpost manual

1. [Ways to run Outpost](#1-ways-to-run-outpost)
2. [Running locally](#2-running-locally)
3. [Running with Docker](#3-running-with-docker)
4. [Raspberry Pi / home server](#4-raspberry-pi--home-server)
5. [Users and accounts](#5-users-and-accounts)
6. [The Lichess token](#6-the-lichess-token)
7. [Updating, backups and moving data](#7-updating-backups-and-moving-data)
8. [Using the app](#8-using-the-app)
9. [Troubleshooting](#9-troubleshooting)

---

## 1. Ways to run Outpost

| | Accounts and sync | Games downloaded by | Good for |
|---|---|---|---|
| **Local only** (`npm run dev`) | no: data stays in this browser | the browser | trying it out, development |
| **Locally with the server** | yes | the server | development of sync and accounts |
| **Docker** (`docker compose`) | yes | the server | running it for real on any machine |
| **Raspberry Pi + Tailscale** | yes | the Pi | everyday use on iPad, laptop and phone |

With a server, every device keeps a copy of its user's data, so the app works offline and
syncs when it can reach the server again. The badge in the header shows the state: *Synced*,
*Waiting to sync* or *Offline: saved on this device*.

Browsers keep data per web address. Courses made at `http://localhost:5173` are not on your Pi
by themselves; move them with export and import (see [section 7](#moving-courses-to-another-address)).

---

## 2. Running locally

You need **Node.js 24** (or a recent 22) with npm. For the server you also need **Python 3.12**.

### A. Local only (no server)

```sh
cd frontend
npm install
npm run dev
```

Open <http://localhost:5173>. There is no login: everything is stored in this browser
(IndexedDB). The first run copies Stockfish into `frontend/public/stockfish/` (automatic).

**Opening explorer (optional).** Popularity of moves comes from the Lichess opening explorer,
which needs a personal token (see [section 6](#6-the-lichess-token)):

```sh
cp .env.example .env.local     # in frontend/
# then fill in: LICHESS_TOKEN=lip_...
```

Restart `npm run dev`. Without a token the app still works; rows just keep the book order.

**From an iPad on the same network.** The dev server listens on your network too: open
`http://<your-computer's-ip>:5173` (Vite prints the address). Over plain HTTP the iPad cannot
install the app to the home screen, and Stockfish runs single-threaded. For daily iPad use, set
up the [Raspberry Pi](#4-raspberry-pi--home-server) with HTTPS.

### B. With the server (accounts and sync)

Start the backend once in one terminal:

```sh
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt
DATA_DIR=./data .venv/bin/uvicorn app.main:create_app --factory --reload
```

The server's data (database and session secret) goes in `backend/data/`. To have the explorer,
add `LICHESS_TOKEN=lip_...` in front of the `uvicorn` command; the server does not read
`frontend/.env.local`.

Then start the frontend against it in a second terminal:

```sh
cd frontend
BACKEND_URL=http://localhost:8000 npm run dev
```

Open <http://localhost:5173>, choose **Create an account**, and sign in. All `/api` calls now go
to the server, and sync is on.

### C. Production build without Docker

The server can also serve the built app itself, the way the Docker image does:

```sh
cd frontend && npm install && npm run build      # → frontend/dist
cd ../backend
DATA_DIR=./data STATIC_DIR=../frontend/dist \
  .venv/bin/uvicorn app.main:create_app --factory --host 0.0.0.0 --port 8000
```

Open <http://localhost:8000>.

---

## 3. Running with Docker

You need Docker with the compose plugin (Docker Desktop on a Mac or Windows). From the
repository root:

```sh
mkdir -p data secrets
touch secrets/lichess_token        # or put your token in it (section 6); empty = no explorer
docker compose up -d --build       # the first build takes a few minutes
```

Open <http://localhost:8000> and create your account.

- **Data** lives in `./data` (`chessrep.sqlite3` and the session secret). The container
  doesn't hold anything you would lose by rebuilding it.
- **On Linux** the app runs as user 10001 in the container. Let it write `./data` and read the
  token: `sudo chown -R 10001:10001 data secrets && sudo chmod 600 secrets/lichess_token`.
- **Only this machine** can reach the app: `docker-compose.yml` binds port 8000 to
  `127.0.0.1`. To reach it from other devices, put HTTPS in front of it with Tailscale or Caddy
  (next section). Exposing plain HTTP on your network works, but iPads then can't install the
  app or use the faster multi-threaded engine.
- **Settings** go in a `.env` file next to `docker-compose.yml` (for example `SIGNUP=closed`),
  then `docker compose up -d`. The full list is in
  [DEPLOY.md → Settings](DEPLOY.md#settings-environment-variables).

Useful commands:

```sh
docker compose ps                  # is it running (and healthy)?
docker compose logs -f outpost     # follow the server log
docker compose restart outpost
docker compose down                # stop (your data in ./data stays)
```

---

## 4. Raspberry Pi / home server

The recommended setup: Outpost on a Raspberry Pi 4 or 5 (64-bit Raspberry Pi OS), reachable
only through **Tailscale**, which also gives it the HTTPS certificate the iPad needs. Nothing is
opened on your router. **[DEPLOY.md](DEPLOY.md)** has every step and the variant with your own
domain and Caddy; in short:

```sh
# on the Pi
curl -fsSL https://get.docker.com | sudo sh && sudo usermod -aG docker $USER   # then log out and in
curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up
# in the Tailscale admin console: DNS → enable HTTPS Certificates

git clone <your repo> outpost && cd outpost
mkdir -p data secrets
printf '%s' 'lip_your_token' > secrets/lichess_token       # or leave it empty
sudo chown -R 10001:10001 data secrets && sudo chmod 600 secrets/lichess_token

docker compose up -d --build                                  # 5–10 minutes the first time
sudo tailscale serve --bg --https=443 http://127.0.0.1:8000
```

The app is now at `https://<pi-name>.<your-tailnet>.ts.net` on every device in your tailnet
(each device needs Tailscale installed and logged in). Both Docker and `tailscale serve --bg`
start again by themselves after a reboot.

**On the iPad:** open the address in Safari, log in, then Share → **Add to Home Screen**. It
then opens full screen and works offline.

The Pi also downloads everyone's Lichess and Chess.com games: new ones every 6 hours
(`GAMES_SYNC_HOURS`), or right away with **Sync** under Settings → Game accounts.

---

## 5. Users and accounts

Accounts exist only when Outpost runs with the server (sections 2B, 2C, 3 and 4). Every account
sees only its own courses, trainer progress, idea notes, games and game notes.

### Creating accounts

- **In the app:** open the address, choose **Create an account**, pick a username (2–32 letters,
  digits, `_`, `.` or `-`) and a password of at least 8 characters.
- **Closing sign-up:** by default anyone who can reach the app may create an account. Once
  everyone has one, set `SIGNUP=closed` and restart (`docker compose up -d`). The very first
  account can always be created. After that, new accounts are added from the command line.

### Managing accounts from the command line

With Docker (on the Pi or elsewhere), from the repository folder:

```sh
docker compose exec outpost python -m app.users list
docker compose exec outpost python -m app.users add NAME             # asks for a password
docker compose exec outpost python -m app.users reset-password NAME  # forgot the password
docker compose exec outpost python -m app.users delete NAME          # removes NAME and all their data
```

Without Docker, in `backend/`, with the same `DATA_DIR` as the server:

```sh
DATA_DIR=./data .venv/bin/python -m app.users list
```

`reset-password` logs that user out on all their devices. `delete` asks you to type the name
again before removing anything.

### In the app

- Settings (⚙ in the library) → **Your account**, or your name in the top bar: **Change
  password**. This logs your other devices out.
- **Log out** in the same places. Each user has their own local copy on a device, so two people
  can share one iPad by logging in and out.
- A login lasts 90 days (`SESSION_DAYS`).

---

## 6. The Lichess token

The opening explorer (how often each move is played, results per move) needs a Lichess API
token. Create one at <https://lichess.org/account/oauth/token>; it needs **no scopes**.

| Setup | Where the token goes |
|---|---|
| Local only (2A) | `frontend/.env.local`: `LICHESS_TOKEN=lip_...` |
| Local with the server (2B, 2C) | the `LICHESS_TOKEN` environment variable of `uvicorn` |
| Docker / Pi | the file `secrets/lichess_token` |

The token only ever lives on the server or dev server and never reaches the browser. Never
commit it: `.env.local` and `secrets/` are git-ignored.

This token is separate from **Log in with Lichess** under Settings → Game accounts, which only
makes game downloads faster.

---

## 7. Updating, backups and moving data

### Updating

```sh
git pull
docker compose up -d --build
```

The database is upgraded automatically when needed. Open apps pick up the new version
by themselves.

### Backups

Everything the server stores is in one file, `data/chessrep.sqlite3`. For a consistent copy
while it runs:

```sh
sudo apt install -y sqlite3        # once (macOS has sqlite3 already)
sqlite3 data/chessrep.sqlite3 ".backup data/backup-$(date +%F).sqlite3"
```

Copy backups off the Pi now and then: SD cards do fail. Exporting your courses
(⋯ menu → **Export (.outpost.json)**) is a good second backup.

To restore, stop the app (`docker compose down`), copy the backup over
`data/chessrep.sqlite3` and start it again.

### Moving courses to another address

From local-only mode to a server, or from one server to another:

1. In the old app, each course's ⋯ menu → **Export (.outpost.json)**.
2. In the new app, **Import course** in the library.
3. PGN game files: import them again (My games → **Import PGN**). Lichess and Chess.com
   accounts you just add again under Settings → Game accounts; the server downloads the games
   anew.

Trainer progress is not part of course files.

---

## 8. Using the app

### Library

The home page lists your courses. **New course** asks for a title, the side you play and the
root line (for example `1.d4`, or empty for the start position). You can also **Import course**
(`.outpost.json`, older `.chessrep.json` too) or **Import PGN** as a new course. A course's
⋯ menu has rename, change cover, duplicate, export (`.outpost.json` or PGN) and delete.
**Duplicate without notes** makes a copy with only the moves (main moves and tags included) and
no notes or saved analyses, for writing your own notes on the same repertoire.

To turn a chess book you own (EPUB) into a course, there is a converter for developers:
`npx tsx scripts/epub-to-course.ts` in `frontend/` (see [CLAUDE.md](../CLAUDE.md)).

### Course page

- The top shows the current line (tap a move to go back) and the board of the current position.
- Each **row** is one move from that position, with its own board and notes. Rows are sorted by
  how often the move is played on Lichess. Popular moves you haven't prepared appear dimmed,
  marked *not in repertoire*.
- **Tap a row's header or notes** to go there. When your side then has one prepared move, the app
  plays it for you.
- **Play moves on a row's board** to try things. That doesn't change where you are. The notes
  follow the board, also when you transpose into a line the course already has. **Add line to
  course** stores what you played; undo, redo and reset are in the row toolbar.
- **Notes:** tap a note to edit it (Markdown, saved automatically). There is a note on the move
  and one on the resulting position. Link idea notes with `[[Title]]`.
- **The story of a line:** above a row's position note are the position notes of the earlier
  positions in the line, from the start of the course to this row's board. They are hidden at
  first: scroll up in the position note, or tap *N earlier notes in this line*, to read them.
- **Tags** sit behind the tag button: `main line`, `critical`, `sideline`, `trap`, `review`, or
  your own.
- Mark one of your moves as the **main move** when you have several.
- **Delete move** asks first and can be undone from the message that appears.
- The settings menu switches the explorer database, auto-advance and arrows. The **engine**
  button turns analysis of the active row on or off.

### Play on

From a row, or when you leave the book: **Analyse** opens a big board with a move tree, engine
lines and explorer stats. From there you can add the line to the course, save the analysis, or
open the position on Lichess. **Play vs computer** lets you play the position out against
Stockfish at a chosen strength. The *human-like then engine* style first plays popular moves from
the explorer. Afterwards you get a blunder check, and you can analyse the game or add your moves
to the course.

### Move trainer

**Train** on a course (or from any position) drills your moves with spaced repetition. The app
plays the opponent's book moves, more often the lines that are due or that you missed. Any book
move counts as correct. At `critical` positions that have a note, it first asks for the plan;
grade yourself with *Knew it / Partly / Didn't*. **Practice anyway** drills without changing the
schedule.

### My games

First add your Lichess and Chess.com usernames under **Settings → Game accounts** (optionally only
games since a date). With a server, the server downloads them. Then **My games** shows, from top
to bottom:

- **Filters**: *Online*, *Over the board* or *All*; speeds and "rated only" (online games only);
  and the period. Everything on the page, and your results on the course page, follow them.
- **How you score**: as White, as Black and overall, with the average rating of your opponents
  and your performance rating.
- **Your openings**: per colour, each opening family with your games and score; tap one to see
  its variations, and a variation to list those games. Games after 1.e4 get their usual names
  (Caro-Kann → Advance, Exchange, Panov). Games after 1.d4 and quiet first moves (1.Nf3, 1.c4,
  1.g3) are named by **Black's setup** (King's Indian, Grünfeld, Benoni, QGD, Slav, Nimzo, …)
  whatever move order White used, with the book variation or White's system (London, Catalan,
  fianchetto, …) as the variation. Opening names come from the Lichess opening list (public
  domain).
- **Your games against your repertoire**: choose a course to see where your games left it, and
  whether you or your opponent left it.
- **Over the board**: your tournament games grouped by event, with your score (3½ / 5) and
  performance rating. **Import PGN** adds a tournament's games ("These are over-the-board games"
  is ticked by default); **+ OTB game** enters one by hand: first the moves on a big board (play
  them, or type or paste them; *Flip* turns the board), then **Next** for opponent, ratings,
  result, date, event and round. A game entered by mistake can be removed (✕).
  Under Settings → Game accounts, a PGN account can be switched between online and OTB.
- **Games**: all games, newest first. Open one to step through it and write notes per position;
  **Copy my note into the course** adds it to the course's note.

### Analysis board

**Analysis board** on the main screen is a free board: a move tree with variations, the engine,
the Lichess explorer, and **your games**: in every position, how many of your games reached it,
your score, and the moves you played or met there, as the side at the bottom of the board (flip
it for the other colour). Click one of those moves to play it. The analysis stays while you visit
other pages; **New analysis** starts again. **Save as OTB game** saves the line through the
current move as an over-the-board game: the details dialog opens with the moves filled in.

### Opening tree

**Opening tree** on the main screen (also **Tree** on a course page, and a link on My games)
shows what was played from each position, one board beside a table of moves. Click a move or
play one on the board to go deeper; the line under the board (or ← and →) goes back and forth.
Pick what the tree shows at the top:

- **Your games**, as White or as Black: each move with how often you played or met it, your
  score and when it was last played.
- **A course**: the course's moves first (★ main, *book*, *transposes*), each with your results
  from your games and how often it is played on Lichess, then moves that you or your opponents
  played, or that are popular, which the course doesn't have (*not in course*). The position's
  note is shown under the board, with a link to that position in the course.
- **Another player** (**+ Look up a player…**): their Lichess or Chess.com username and how far
  back to go (default: the last 12 months). Their games are downloaded (with a server, by the
  server) and kept as a *scouted player*: opening them again is instant, and **Update** fetches
  their new games. Scouted players never count in your own statistics; they are listed under
  Settings → Game accounts, where you can also remove them.

The speed and period filters are the same as on My games. Positions are matched as positions,
so games that reach one by another move order count there too.

### Ideas and search

**Ideas** are standalone notes such as "Minority attack". Write `[[Minority attack]]` in any note
to link it; the idea page lists every position that links to it. The search box searches all
notes and tags of all courses.

### Settings

**⚙** in the library (or ☰ → *All settings…* on a course page) opens all settings:
**Appearance** (light, dark or system mode; colour theme; the row layout: *rail* puts the engine
beside the board, *column* under it), **Course page** (auto-advance, arrows, the board at the
top, your results, popular moves not in your repertoire), **Engine and play** (row analysis and
the Play vs computer defaults), **Game accounts**, and **Your account** (password, log out).
The explorer database (Lichess or Masters) is per course, in the course page's ☰ menu.

---

## 9. Troubleshooting

| Problem | What to do |
|---|---|
| Rows are not sorted by popularity, no explorer stats | No Lichess token, or Lichess is rate-limiting (the app waits a minute and retries). Check [section 6](#6-the-lichess-token). |
| The iPad doesn't offer *Add to Home Screen* as an app, or the app doesn't work offline | It needs HTTPS. Use the Tailscale address (`https://….ts.net`), not `http://<ip>`. |
| The engine is slow | Over plain HTTP, Stockfish runs single-threaded. Use HTTPS (Tailscale or Caddy) or `localhost`. |
| Badge stays on *Waiting to sync* | The device can't reach the server: check Tailscale is connected on the device and `docker compose ps` on the server. Your edits are kept on the device and sent later. |
| Container keeps restarting, "permission denied" in the log | On Linux: `sudo chown -R 10001:10001 data secrets`. |
| `docker compose up` complains about `secrets/lichess_token` | The file must exist, even empty: `mkdir -p secrets && touch secrets/lichess_token`. |
| Courses I made on another address are gone | Data is kept per web address. Export them there and import them here ([section 7](#moving-courses-to-another-address)). |
| *Create an account* is gone | Sign-up is closed (`SIGNUP=closed`). Add the account with `python -m app.users add NAME`. |
| Forgot a password | `python -m app.users reset-password NAME` ([section 5](#managing-accounts-from-the-command-line)). |
| Port 8000 or 5173 is already in use | Stop the other program, or for the dev server run `npm run dev -- --port 5174`. |
