# CLAUDE.md — Outpost

A self-hosted chess opening-repertoire web app (PWA) for desktop and iPad. **Read `docs/SPEC.md` before any feature work**; it is the source of truth for the UI, the data model and the build phases.

## Core ideas you must not break
- The app is called **Outpost** (it was chessrep). Stored identifiers keep the old name so no data is lost: the course `format` id `"chessrep"`, IndexedDB names (`chessrep`, `chessrep-user-<id>`), localStorage keys (`chessrep.*`), the `chessrep_session` cookie and `chessrep.sqlite3`. Never rename those without a migration. Course files export as `.outpost.json`; old `.chessrep.json` files still import.
- Notes and tags are keyed by the **normalised FEN key**: the first four FEN fields, with the en passant square only when a legal en passant capture exists. Transpositions must share notes. All key logic lives in `frontend/src/core/fen-key.ts` and is unit-tested.
- A course is a **graph** of positions and moves, not a tree.
- Transpositions are found, not stored: `transpositionMoves` offers every legal move from the anchor that lands in a book position as a row (badge "transposition"), with that position's notes. `resolvePath` follows such moves, so the URL and breadcrumb keep the user's own move order. Never materialise these as edges automatically; "Add line to course" stores one when the user wants to.
- Notes stay stored per position; a row only *shows* them as a story: the position notes of the earlier positions along the line (`lineStops` root → anchor from `Course.svelte`, then the row's in-book steps, via `lineNotes` in `core/course.ts`) sit above the shown position note in a scroll box that opens on the current note and doesn't grow the row (`contain: size`). The move note stays outside the story.
- On the course page, every row board can be played on. Playing moves on a row never changes the anchor; tapping the row header or notes advances.
- Smooth but light: chessground animations, Svelte `animate:flip`/`crossfade` for rows, lazy-mounted boards, and respect `prefers-reduced-motion`.
- Only one Stockfish instance, shared through an engine manager between row analysis, Analyse mode and the Play-vs-computer opponent (play has priority).

## Stack
- Frontend: TypeScript (strict), Svelte 5, Vite, chessground, chessops, idb/Dexie, vite-plugin-pwa, marked + DOMPurify.
- Backend (from phase 3): Python FastAPI + SQLite, in one Docker image behind Caddy.
- Tests: Vitest for `src/core`, Playwright (including a WebKit/iPad profile) for e2e, pytest for the backend.

## Working rules
- Build phase by phase (SPEC §2). Finish and test one phase before starting the next.
- `src/core` stays pure TypeScript with no DOM or Svelte imports, so it is easy to test.
- All persistence goes through the `Storage` interface; never call IndexedDB or fetch from components directly.
- Never put the Lichess token in frontend code or in commits. The explorer is only called through the backend proxy (or the dev proxy reading `.env.local`).
- Lichess API etiquette: serial requests; on a 429, back off for 60 s; cache responses.
- Dev and prod servers must send COOP/COEP headers (needed for multi-threaded Stockfish WASM).
- Licence is GPL-3.0 (chessground, chessops and Stockfish are GPL).
- Do **not** build anything that scrapes, downloads or exports Chessable or Chess.com courses. Course content comes from manual entry or from PGN files the user owns.
- If a decision in SPEC §11 comes up, ask instead of guessing.

## Commands
All frontend commands run in `frontend/`:
- `npm run dev` — dev server (sends COOP/COEP headers; `host: true` so an iPad on the LAN can reach it). Also serves `/api/explorer` (dev proxy in `dev/explorer-proxy.ts`), which needs `LICHESS_TOKEN` in `frontend/.env.local` (see `.env.example`).
- Stockfish Lite builds are copied from `node_modules/stockfish` into the git-ignored `public/stockfish/` by `scripts/copy-engine.mjs` (runs before dev/build/e2e).
- `npm run test` — Vitest unit tests (`tests/core`)
- `npm run check` — svelte-check / strict TypeScript
- `npm run lint` / `npm run format` — ESLint + Prettier check / write
- `npm run build` — production build into `frontend/dist`
- `npm run test:e2e` — Playwright: desktop Chromium + WebKit iPad Pro 11 (one-time: `npx playwright install chromium webkit`)
- Backend (in `backend/`): `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt -r requirements-dev.txt`, then `DATA_DIR=./data .venv/bin/uvicorn app.main:create_app --factory --reload` (create an account in the app; `python -m app.users` manages accounts); tests `.venv/bin/pytest`, lint `.venv/bin/ruff check app tests && .venv/bin/ruff format --check app tests`
- Frontend against the backend: `BACKEND_URL=http://localhost:8000 npm run dev` (all `/api` goes to the backend; sync on)
- `npm run test:e2e` also runs the `server-*` projects: it builds the app and starts the backend on port 8765 with a fresh `backend/.e2e-data`; every test signs up its own users (`tests/e2e/server/server-helpers.ts`)
- Deployment: `Dockerfile`, `docker-compose.yml` (Caddy only with `--profile caddy`), `Caddyfile.example`, `docs/DEPLOY.md` (Raspberry Pi + `tailscale serve`, or own domain); `docs/MANUAL.md` is the user/operator manual (running, accounts, backups, app tour), `README.md` the overview: keep them in step when commands or settings change
- `npx tsx scripts/epub-to-course.ts <unzipped-epub> <out.outpost.json> --title T --side white --root "1.d4"` — convert a chess book the user owns (New in Chess/Calibre EPUB layout) into a course. Output goes to the git-ignored `/courses/`; books (`*.epub`) and courses made from them are never committed.

## Sync (phase 3)
- Local-first: `storage` writes IndexedDB first; `storage/sync.svelte.ts` pushes `diffCourse(base, local)` as fine-grained ops and adopts the server's merged course. Without a backend (`/api/health` not answering as `outpost`) it stays in `local` mode.
- Last-write-wins per meta field, position, edge (fromKey+uci) and analysis, stamped with the course's edit time. `core/sync-ops.ts` and `backend/app/sync_ops.py` must stay identical in behaviour: both are tested against `testdata/sync-vectors.json`. Change one, change both, and add a vector.
- All writes of one course go through `sync.lock(id)`; the open page saves with `saveCourse` (snapshot taken inside the lock) and `CourseSession.receive` replays unsaved edits on top of newer versions. Never write a course to IndexedDB outside this path.
- The sync badge must turn "pending" synchronously on any edit or delete (`markDirty` / `beginChange`), or users (and tests) see "Synced" before anything was sent. A cycle ends on "Synced" only if nothing is left unsent (`hasUnsent`: courses, deletions, ideas, trainer cards, game notes), since edits can land while it runs.
- E2E: `page.goto('/')` from a `#/…` address is a full reload and kills writes in flight; wait until an edit shows as saved before navigating.

## User accounts
- Several users, each with only their own data: every backend table a user owns is keyed by `(user_id, id)` (`backend/app/db.py`), and every endpoint takes the user from `require_user`. Never add a user-owned table or endpoint without the user id; `tests/test_accounts.py` checks the isolation.
- Session cookie = `uid.session_version.expiry.HMAC`; changing the password bumps `session_version` and so ends the user's other sessions. Login answers the same for an unknown name and a wrong password.
- Schema version in `PRAGMA user_version` (2). A phase-3 single-user database is migrated in place; its rows get user id 0 and go to the first account created.
- On a device each user has their own IndexedDB database (`chessrep-user-<id>`; plain local mode keeps `chessrep`). `SyncEngine.start()` must pick it (`local.use`) before anything reads storage, so `App.svelte` renders nothing until start is done. Login and logout reload the page, so nothing of the previous user stays in memory. The last user is remembered in `localStorage` so the app opens offline.

## Move trainer (phase 4, `#/train/<id>/<path>`)
- One card per position where the course side must move (`core/trainer.ts` `cardPositions`), keyed by position key like notes, so transpositions share a card. Any book move is accepted; the main move is named if another was played.
- SM-2 scheduling in `core/srs.ts`: first try = good, second try = hard, answer shown = again; at `critical` positions with a note the plan is asked first and its self-grade counts (`worse`). Practice mode never reschedules.
- Opponent replies are book moves weighted by `pressure` (due cards, lapses, new cards below). Cards live in the `training` store, are never exported (SPEC §11.4) and sync per card, later `updatedAt` wins (`mergeCards`, mirrored by `merge_cards` in the backend).

## Idea notes and search (phase 6)
- `core/ideas.ts`: ideas (`[[Title]]` / `[[Title|label]]` wikilinks, matched case-insensitively), backlinks and search. `lib/markdown.ts` renders wikilinks everywhere as `#/idea/<title>` links; clicking a link in a row's notes must not advance the row.
- Search and backlinks run over every note of every course: never call `pathTo` per note. Lines come from a one-pass `pathIndex` per course (WeakMap) and are only resolved for hits (3 s → ~10 ms on an 11k-position course).
- Ideas sync per idea (later `updatedAt` wins; deletions are tombstones) via `/api/ideas`.

## Your games (`#/games`, SPEC §3.5, pulled forward before phases 3 and 4)
- With a server, the server downloads the games (`backend/app/downloader.py`: one worker thread for all users, a full minute after 429, refresh every `GAMES_SYNC_HOURS`) and stores them per user; devices keep a copy in IndexedDB, pulled with a cursor in sync step 6 (`SyncEngine.syncGames`). `GameSync` then only starts/stops server downloads and polls their progress. Adding/removing accounts and importing PGN games need the server (they go through `storage`, which calls the API). The Lichess login token is handed to the server and not kept on the device (`lichessLogin` flag).
- Without a server (local mode) the browser downloads, as below. Accounts and games live in IndexedDB (`accounts`, `games` stores, DB version 2). Several accounts per site are allowed.
- The import normalisers exist twice: `core/games.ts` (`fromLichess`, `fromChesscom`) and `backend/app/games.py`. Both are tested against `testdata/game-import-vectors.json` (invented players only); change one, change both. Chess.com sometimes cannot serve one month (their error): skip it, report it, retry next sync.
- Downloads from a server need a descriptive User-Agent: Lichess answers 404 to `python-httpx`.
- Lichess: NDJSON export streamed oldest-first from `lichessSince`, so syncs resume. Optional "Log in with Lichess" (OAuth PKCE, client id `outpost`, no scopes) raises the rate from 20 to 60 games/s; the user token stays on the device. PKCE uses the pure-JS SHA-256 in `core/sha256.ts` because `crypto.subtle` is missing on plain-HTTP LAN.
- Chess.com: public monthly archives; finished months are fetched once (`chesscomDone`), the current month every sync.
- `core/games.ts` is the pure part: import normalisers, `analyseGames` (where each game left the book and who left it; results per position and move) and `groupDepartures`. A move into any book position counts as in book (transpositions), consistent with the graph.
- E2E tests mock lichess.org and api.chess.com; never commit real players' games as fixtures.
- PGN games (`gamesFromPgn`): a pseudo-account per player name (`site: 'pgn'`, no sync); ids are a hash of players, date, result and moves, so re-imports don't duplicate. Accounts can have `since` (download limit).
- My games page (`routes/Games.svelte`): accounts live in Settings (`components/GameAccounts.svelte`, `#/settings/accounts`). Stats are pure in `core/games.ts` (`overview`, `openingStats`, `groupEvents`, `performanceRating`); `filterGames` takes `source` (online/otb/all, pref `gamesSource`, also used on the course page) and `otbAccounts` (speeds and "rated" only filter online games).
- Opening names (`core/openings.ts`): Lichess opening list (CC0) as `core/openings-data.json` (regenerate with `scripts/make-openings.ts`; keys are our position keys), lazy-loaded and cached per game in `games/opening-names.ts`. 1.d4/quiet games are named by Black's setup (`blackSetup`), variation from the book or `whiteSystem`. Tested in `tests/core/openings.test.ts`; add a case there when changing a rule.
- OTB games: PGN accounts with `otb: true` (server: `otb` on `PUT /api/game-accounts`). Hand-entered games go through `entryToPgn` → `gamesFromPgn`, so their id equals a later PGN import of the same game. `DELETE /api/games/{id}` (PGN games only) leaves a tombstone row (`account_id = ''`, `{"id", "deleted": true}`) that `GET /api/games` sends with the cursor; `SyncEngine.syncGames` deletes those locally. Account lists given to IndexedDB must be plain objects (`$state.raw`), or `put` fails with DataCloneError.
- Opening tree (`routes/Tree.svelte`, routes `#/tree/...` in `lib/router.svelte.ts`): pure `core/tree.ts` (`addToTree` keyed by position key, `treeMoves`, `courseTreeRows`), built in chunks and cached by `games/trees.ts`. Scouted players are game accounts with `scout: true` (server: set on `PUT /api/game-accounts` when adding): `myGames.games()` leaves their games out, `myGames.accountGames(id)` returns them. Never let scouted games into your own stats.
- Analysis board (`routes/Analysis.svelte`, `#/analysis`): `AnalyseMode` without a `session` (course features hidden, default explorer settings), with `myTrees` (your games per colour from `games/trees.ts` `myTree`, My games filters), an `extra` snippet ("Save as OTB game") and `onchange` (PGN kept in a module-level object while away). `OtbGameDialog` takes `initialSans`/`initialColor` and opens on its details step; its reset runs untracked on `open` only (reading `sans` there wiped every entered move).
- Game viewer (`components/GameViewer.svelte`): notes per game position in the `gameNotes` store (game id → position key → Markdown); with a server they sync per game (later edit wins, `/api/game-notes`). "Copy my note into the course" appends to the course position note.

## Appearance and row layouts
- Light/dark mode (`prefs.colorMode`: system/light/dark) and colour themes (`prefs.theme`: classic/sage/ocean/clay) are CSS variables in `app.css`, switched by `data-mode` / `data-theme` on `<html>` (`lib/theme.ts`; an inline script in `index.html` applies the localStorage mirror before first paint; `App.svelte` applies prefs only once the user's prefs are loaded, so the login page and start-up keep the mirror instead of flashing to the defaults). Components use only the variables (`--accent`, `--on-accent`, `--wdl-*`, `--res-*`, `--tag-*`, …); never hardcode colours. The two dark blocks in `app.css` (forced and system) must stay identical.
- Course rows have two layouts (`prefs.rowLayout`): `rail` (board + move navigation | notes | engine, result bars and actions) and `column` (eval bar, navigation, engine and result bars under the board | notes and actions). `Row.svelte` builds both from the same snippets; keep them in step. Tags sit behind `TagMenu` (dots or icons), not as always-visible chips.

## Core library map (`frontend/src/core`)
- `fen-key.ts` — normalised position keys
- `moves.ts` — UCI/SAN helpers; course files store castling as standard UCI (`e1g1`), chessops uses `e1h1` internally
- `types.ts` — course data model (SPEC §4.2)
- `course.ts` — graph ops (add/delete/prune, main move, `traceLine` for notes following a row board)
- `course-file.ts` — `.outpost.json` serialise/validate (older `.chessrep.json` exports still import)
- `pgn.ts` — PGN export/import. Move notes are written as `{[%move] …}`, tags as `[%tags a,b]`, position tag `critical` as `$5`

## Gotchas found while building
- chessground caches the board's client rect and only clears it on scroll/window resize. Rows shift as moves are added, so `Board.svelte` clears `state.dom.bounds` on every pointer down; without it taps land on the wrong squares.
- Svelte 5 props passed as expressions (`id={router.route.id}`) track the whole source object. Wrap such a prop in `$derived` before using it as an effect trigger, or the effect re-runs on every route change (this reloaded the course from IndexedDB and dropped unsaved moves).
- `CourseSession` keeps the course as a plain object plus a `rev` counter (not a deep `$state` proxy), so core functions and `structuredClone` work directly on it.
- chessground's `set()` cancels a half-made click-click move. `Board.svelte` only calls it when what the board shows changes (a signature of fen/dests/orientation/…), and updates arrows separately with `setAutoShapes`. Never pass a fresh config on every engine update.
- Rows become "active" (engine owner) on pointer *up*, not down: activation inserts the engine box, and a layout shift between pointerdown and pointerup swallows the click.
- Stockfish.js can drop commands sent before its WASM is ready: the engine manager repeats `uci`/`isready` until answered, and falls back from the threaded to the single-threaded build.
- E2E tests mock `/api/explorer` and `lichess.org/api/cloud-eval` with `page.route`, so they never need a token or hit Lichess. Playwright runs 2 workers because each test boots its own threaded Stockfish.
- chessground measures boards with `getBoundingClientRect` (transforms included): on creation, when its frame resizes (and once right after creation, its ResizeObserver's first report), and at the next redraw after *any* scroll on the page (it then forgets its measurements). Rows animate with transforms all the time (fly-in, the scaling `animate:flip` when explorer stats arrive, the anchor crossfade), so a board measured mid-animation kept its pieces a few px off its squares. `Board.svelte` therefore never uses transformed sizes: `layoutBounds` replaces chessground's `state.dom.bounds` with the layout size (`getComputedStyle`, floored to whole device px per 8 squares like chessground) at the on-screen position (re-applied after `cg.set`, since flipping rebuilds chessground's DOM state), and `fit` sizes the container from the layout two frames after every resize/creation/`relayoutBoards()` (after chessground's own resize handling). No waiting for animations, no DOM rebuild. Never redraw a board on pointer down; a rebuild mid-tap swallows the tap. Overlays still slide (`fly`) rather than scale. Tests: `regressions.spec.ts` (resized during a scaling animation; redrawn after a scroll during one).
- The backend gzips responses over 1 KB (`GZipMiddleware`): a synced edit returns the whole course (1.6 MB for a 6,600-move course, ~200 KB gzipped), and `tailscale serve` does not compress.
- There is one focus overlay; Play → "Analyse this game" swaps its content. The page-scroll lock is counted (`lib/scroll-lock.ts`), so overlapping overlays can never leave the page unscrollable.
