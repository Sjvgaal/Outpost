# Chess Repertoire App — Product & Technical Spec

Name: **Outpost** (called chessrep until the rename; stored identifiers such as the `format` id keep that name).
Owner: Sjoerd. To be built with Claude Code.

---

## 1. The idea in one paragraph

A personal opening-repertoire app that combines an **opening tree**, **notes**, and **playable boards**. A course page is an `n × 2` grid: each row is one possible move from the current position, with a **playable chessboard** on the left and **notes** on the right. Rows are sorted by popularity (Lichess opening explorer). Clicking a row advances through the tree and the rows animate to the new set of replies. Every row board can be played on freely; as you play, the notes beside it follow the position on that board, including when you reach a position that the course covers through another move order (transposition). Notes are keyed by a **normalised FEN**, not by move order. Courses save to a single shareable file. The app is self-hosted and must work well on an **iPad** as well as on desktop.

What makes it different from existing tools (Chessable, En Croissant, ChessTempo, Chess Opener and others): those use one board plus a move list. Here every candidate reply gets its own live board, and notes follow whatever you play on it.

---

## 2. Scope by phase

Build in this order. Each phase should be usable on its own.

| Phase | Deliverable |
|---|---|
| 0 | Scaffold, core chess library (FEN normalisation, course graph, PGN import/export), unit tests |
| 1 | Course library page + course page grid with playable boards, notes, tags, editing; local storage (IndexedDB); JSON export/import; animations |
| 2 | Lichess opening-explorer popularity (via backend proxy) + engine analysis (Lichess cloud eval + Stockfish WASM) + **Play on** (analysis board and play against the computer from any position) |
| 3 | Self-hosting: backend, auth, sync across devices, PWA install, iPad polish |
| 4 | Move trainer (spaced repetition, including "what's the plan?" prompts at critical positions) |
| 5 | Games section: import own games (Lichess / Chess.com), annotate them, show where each game left the repertoire |
| 6 | Idea notes with `[[wikilinks]]`, full-text search, backlinks |

Out of scope: any tool that scrapes or exports Chessable / Chess.com courses. Their terms forbid it. Course content gets in by manual entry (playing moves on the boards) or by PGN import of material the user owns.

---

## 3. Screens and interaction

### 3.1 Course library (home)

- A responsive grid of **course tiles**. A tile shows: a cover (the default is a rendered board of the course's root position; the user can upload an image instead), the title, the side (White/Black), the number of positions, and when it was last studied.
- Buttons: **New course**, **Import course** (`.outpost.json`; older `.chessrep.json` exports too), **Import PGN as new course**.
- Tile menu: rename, change cover, duplicate, duplicate without notes (moves, main moves and tags; no notes or saved analyses), export, delete (with confirmation).
- The New course dialog asks for the title, the side, and the root line (e.g. `1.d4`, or empty for the start position). The root line can be typed as SAN or played on a board.

### 3.2 Course page (the core)

**Header (sticky)**
- A breadcrumb of the current line in SAN (`1.d4 Nf6 2.c4 e6`). Each move is clickable and jumps back to that point, with animation.
- Back button, a flip-board toggle, a settings menu (explorer database, auto-advance, show-arrows), and an engine on/off toggle.
- A small board of the **anchor** position, which can be collapsed.

**Concepts**
- **Anchor**: the position the page is currently "at".
- **Rows** = the children of the anchor:
  1. Book moves (moves stored in the course), sorted by explorer popularity, with book order as the fallback.
  2. After those, popular **non-book** moves from the explorer, shown dimmed with a "not in repertoire" badge (a **gap finder**). Show the top K (setting, default 5, minimum share 2%).
- For a White course, the anchor is normally a position with Black to move, so the rows are Black's replies. The logic is generic: rows are always "moves from the anchor", whoever is to move.

**Each row**
- **Left: a playable board** (chessground) showing the position after the row's move, with that move highlighted. If the course has a prepared reply from the repertoire side, draw it as an **arrow** (toggleable).
- **Right: notes pane**
  - The **move note** on the edge `(anchor → move)`: why this move is played or how to meet it.
  - The **position note** on the resulting position: plans, ideas and typical structures.
  - The **story** of the line: the position notes of the earlier positions along the whole line (root → anchor → moves on this row's board) sit above the position note, in order. The box opens on the current position note; scrolling up (or tapping "N earlier notes in this line") reads the earlier ones. They don't make the row taller. The move note is not part of the story.
  - **Tags** as chips: `main line`, `critical`, `sideline`, `trap`, `review`, plus custom tags.
  - Explorer stats: games, W/D/L bar, and the database used.
  - Engine line when this row is active (phase 2).
- Row toolbar: undo, redo, reset to the row start, **Add line to course**, **Go here** (make this row's current position the anchor; only enabled if it is in the book).

**Interaction rules**
- **Dragging or tapping pieces plays moves on that row's board only.** Either side can move. This never changes the anchor.
- **Tapping the row header or the notes area** (not the board) **advances**: the anchor becomes the row's position. If the repertoire side then has exactly one book move, auto-advance through it (a setting, on by default). With several prepared moves, the main one is used; the others appear as rows.
- While moves are being played on a row board, the notes pane **follows the board's current position**:
  - If the normalised FEN exists anywhere in the course, show its notes. If it was reached by a different move order than stored, add a small "transposed" badge.
  - If the position is not in the book, show "Out of book after N moves". Keep the last book position's notes visible but dimmed, and show the engine evaluation if engine analysis is on. The banner also offers the **Play on** actions (§3.3): **Analyse**, **Play vs computer**, and **Open in Lichess**.
- **Add line to course** inserts all moves played on that row (from the row's start) as edges, creating positions as needed.
- Editing notes: tap to open an inline Markdown editor. It autosaves (debounced around 600 ms) and renders Markdown when not editing.
- Repertoire-side moves can be marked as **main** or **alternative**. Only one main move per position.
- Delete move or subtree: with confirmation and **undo** (a toast with an Undo button). Positions that are still reachable another way are kept.

**Animation (key requirement: smooth and lightweight)**
- Piece moves: chessground's built-in animation (around 200 ms).
- Advancing: the clicked row slides to the top and becomes the anchor; the old rows fade out and the new rows stagger in. Reordering uses FLIP (Svelte `animate:flip`, plus `crossfade` so the row turns into the header).
- Going back via the breadcrumb runs the reverse.
- Respect `prefers-reduced-motion`.
- Target 60 fps on an iPad. Mount boards lazily (IntersectionObserver) and keep each row's state light.

### 3.3 Play on (phase 2)

When a row leaves the book (or at any time, from the row toolbar or the anchor board), the user can continue from that exact position in one of two modes. Both open as a **focused view**: the row expands to fill the page (fullscreen overlay on iPad) with a large board, and closing it animates back into the row.

**Analyse**
- A large board with a full move tree (variations, promote/delete, undo), arrows and circles.
- Engine: an evaluation bar, MultiPV 3 lines (clicking a line plays it out), depth/time shown. Lichess cloud eval first, then local Stockfish.
- Opening-explorer stats for the current position (while games exist).
- Notes work as everywhere else: if the position is in the course, show and edit its notes; if not, the user can write a note on an analysis node.
- Actions:
  - **Add line to course**: adds the selected line from the last book position into the course graph.
  - **Save analysis**: stores the tree as a saved analysis attached to the position where it left the book. A small "analysis" chip appears on that row; tapping it reopens the analysis.
  - **Open in Lichess**: opens `https://lichess.org/analysis/<FEN with underscores>` in a new tab.

**Play vs computer**
- Setup dialog: which side to play (default: the course's side), opponent strength, time per move, and the **opponent style**:
  - **Engine**: Stockfish from the first move.
  - **Human-like then engine** (default): the opponent plays moves sampled from the Lichess explorer, weighted by popularity, for the chosen rating band, as long as the position has at least M games (setting, default 20). After that it switches to Stockfish at the chosen strength. This mimics real opponents in the opening.
- Strength: Stockfish `UCI_LimitStrength` + `UCI_Elo` (its supported range), or `Skill Level` 0–20 for weaker play. Show it as an Elo-like slider.
- During the game: takeback, hint (one arrow from the engine, counted), offer draw, resign, flip. **The evaluation bar is hidden during play** (toggleable afterwards).
- At the end: the result, plus a list of the moves where the eval dropped a lot (a simple blunder check), then actions:
  - **Analyse this game**: opens it in Analyse mode.
  - **Save to Games**: stores it in the Games section (phase 5). Before phase 5 exists, save it as a saved analysis.
  - **Add my moves to course**: offers to add the user's moves up to a chosen point.

**Engine sharing:** there is still only one Stockfish worker. A small engine manager hands it to whoever needs it: the active row, Analyse mode, or the Play opponent. Play mode has priority; background analysis pauses while a game is running.

### 3.4 Move trainer (phase 4)
- Drill a course or a subtree, as the course's side. The app plays the opponent's book moves, weighted towards lines that are due or were missed before.
- Spaced repetition per edge (an SM-2 or FSRS-style schedule).
- At positions tagged `critical`, first ask **"What's the plan here?"**, then reveal the position note, then ask for the move. Self-grading: knew it / partly / didn't.
- Training history is stored separately from course content, so it is never in the shared file unless the user chooses to include it.

### 3.5 Games section (phase 5)
- Import games:
  - **Lichess**: game export API, by username and date range.
  - **Chess.com**: public API, `https://api.chess.com/pub/player/{user}/games/{yyyy}/{mm}/pgn`.
  - A pasted or uploaded PGN.
- Game viewer: one board with a move list, per-move notes, and engine analysis.
- **Repertoire check**: for a chosen course, mark the move where the game left the book, and say whether the user deviated or the opponent did. Link to the course page at that position.
- Notes on game positions use the same normalised-FEN mechanism, but are stored per game. They are kept separate from course notes. Offer "copy this note into the course".
- Accounts are managed in **Settings → Game accounts** (§3.7), not on this page. The page, top to bottom: filters (Online / OTB / All, speeds and "rated only" for online games, period), **how you score** (as White, as Black, overall: score, W/D/L, average opponent, performance rating), **your openings**, the repertoire check, **over the board** (events), and the list of all games (opening filter from the openings table).
- **Opening names**: by position from the Lichess opening list (CC0, bundled), deepest named position wins; family = name before ":", variation = first part after it. After 1.d4 and quiet first moves the family is **Black's setup** (KID, Grünfeld, Benoni, QGD, Slav, Semi-Slav, Nimzo, Bogo, QID, Dutch, QGA, …) whatever White's move order (book names there follow White's order and are vague, e.g. "Indian Defense" in Keep-it-simple 1.d4 lines); the variation is the book variation when the book agrees with the setup, else White's system (London, Catalan, fianchetto, Torre, Colle, main lines with c4).
- **Over-the-board games**: PGN accounts flagged `otb`. PGN import has "These are over-the-board games" (on by default); games can be entered by hand (moves played or typed, opponent, ratings, result, event, round, date), stored as the same record a PGN import of that game would give. Events group OTB games with score and performance rating. One imported or entered game can be removed (the server keeps a tombstone so other devices drop it too).

### 3.9 Analysis board
- `#/analysis`, from the library. Analyse mode (§3.3) without a course: move tree, engine, explorer, an analysis note per node, and **your games** at each position (games, score, moves with results; from your opening tree for the side at the bottom, with the My games filters). Kept in memory while away from the page; "New analysis" resets. **Save as OTB game** opens the OTB dialog on its details step with the line through the current move.
- The OTB dialog has two steps: the moves on a large board (played, typed or pasted; flip), then the details.

### 3.8 Opening tree
- `#/tree/me/<color>/<path>`, `#/tree/course/<id>/<path>` (path from the course root), `#/tree/player/<accountId>/<color>/<path>`; `#/tree` opens the last one (pref `treeLast`). Entry points: library ("Opening tree"), course page ("Tree", at the current anchor), My games.
- One board plus a move table per position; positions are matched by key (transpositions count together). Your games and scouted players: games, share, W/D/L, score, last played, from the player's side. Course: course moves (main, book, transposition) with your results and Lichess share, then moves from your games and explorer moves ≥ 5 % (top 5) that the course lacks; the position note and a link into the course.
- Scouted players: Lichess/Chess.com accounts with `scout: true`, downloaded like your own (by the server when there is one; default since 12 months ago), never part of your own games or stats, listed in Settings → Game accounts.

### 3.7 Settings
- One page, `#/settings` (sections: appearance, course page, engine and play, game accounts, your account / data), reachable from the library (⚙), the account menu and the course page's ☰ menu ("All settings…"). The course page's ☰ menu keeps quick toggles and the per-course explorer database.

### 3.6 Idea notes (phase 6)
- Standalone Markdown notes such as "Minority attack" or "IQP plans".
- In any note, `[[Minority attack]]` links to the idea note, and the idea note shows backlinks to every position that references it.
- Search across all notes and tags.

---

## 4. Data model

### 4.1 Position key (most important rule)

```
key(position) = first four FEN fields: placement, side to move, castling rights, en passant square
```

- Drop the halfmove and fullmove counters.
- **Keep the en passant square only if a legal en passant capture exists.** Otherwise write `-`. (After `1.d4` a raw FEN shows `d3`, but no capture is possible, so the key must have `-`.)
- Castling: only rights that are actually still valid.
- Use chessops (`makeFen` with a normalised `Setup`, or a custom helper) and **unit-test** this:
  - `1.d4 Nf6 2.c4 e6` and `1.c4 e6 2.d4 Nf6` give the same key.
  - `1.Nf3 Nf6 2.Ng1 Ng8` gives the same key as the start position, with the default castling rights intact.
  - `1.e4` gives en passant `-`.
  - A case where en passant is genuinely legal keeps the square.

### 4.2 Course file (`.outpost.json`)

A human-readable file that is stable when diffed in git (sorted keys, 2-space indent).

```jsonc
{
  "format": "chessrep",
  "version": 1,
  "id": "uuid",
  "title": "1.d4 Repertoire",
  "side": "white",                 // repertoire side
  "rootMoves": ["d4"],             // SAN from the start position (or "rootFen" for a custom start)
  "cover": null,                   // or { "type": "image", "dataUrl": "..." }
  "settings": { "explorerDb": "lichess", "ratings": [1800, 2000, 2200], "speeds": ["rapid", "classical"] },
  "positions": {
    "<key>": {
      "note": "markdown",
      "tags": ["critical"],
      "updatedAt": "ISO"
    }
  },
  "edges": {
    "<fromKey>": [
      { "uci": "g8f6", "san": "Nf6", "to": "<toKey>", "note": "markdown", "tags": [], "main": true, "order": 0 }
    ]
  },
  "analyses": [
    {
      "id": "uuid",
      "fromKey": "<key of last book position>",
      "title": "Sideline 3...c5 — my analysis",
      "pgn": "PGN of the analysis tree, starting from fromKey (with [FEN] header)",
      "createdAt": "ISO",
      "updatedAt": "ISO"
    }
  ],
  "createdAt": "ISO",
  "updatedAt": "ISO"
}
```

- The course is a **graph** (a position can have several parents), not a tree.
- Positions without a note or tags may be omitted from `positions`; edges define the book.
- The explorer cache and training history are **not** stored in the course file. They live in separate stores.
- **PGN export**: walk the graph from the root (main moves first) into nested variations. Notes become `{comments}`, the position note on the move that reaches it. Tags map to NAGs where possible (`critical` → `!?`, otherwise `[%tags ...]` in the comment). Handle transpositions by stopping the branch with a comment such as "transposes to …".
- **PGN import**: merge all variations into the graph; comments become notes (on the position by default).

### 4.3 Client-side stores (IndexedDB, via `idb` or Dexie)
- `courses` (the course documents)
- `explorerCache` (key + database + parameters → response, with fetchedAt)
- `training` (per course and edge SRS state)
- `games` (phase 5)
- `ideas` (phase 6)

Put all storage behind a `Storage` interface with two adapters: `LocalStorageAdapter` (IndexedDB, phase 1) and `ServerAdapter` (REST, phase 3). The UI must not care which one is active.

---

## 5. External services

### 5.1 Lichess opening explorer (popularity)
- `https://explorer.lichess.ovh/{masters|lichess}?fen=...&ratings=...&speeds=...`
- **It requires an OAuth token** (anonymous requests are no longer allowed). Use a personal token, and only ever call it from the **backend proxy** (phase 2/3), so the token never sits on devices.
- Lichess API etiquette: one request at a time; on HTTP 429, wait a full minute. The proxy implements a serial queue, a cache (masters: never expires; lichess: 30-day TTL), and request deduplication.
- Phase 1 has no backend yet, so it uses book order. Alternatively, a small dev proxy can run in the Vite dev server with the token in `.env.local` (git-ignored).

### 5.2 Engine
- **Lichess cloud eval** first: `GET https://lichess.org/api/cloud-eval?fen=...&multiPv=3`. No token is needed. It returns 404 when the position isn't cached, which is fine.
- Then **local Stockfish WASM** in a Web Worker, e.g. the `stockfish` npm package or Lichess's `stockfish-web` builds. MultiPV 3, depth target configurable.
  - The multi-threaded build needs `SharedArrayBuffer`, which needs **cross-origin isolation** headers: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Set these in the Vite dev server and in production. Fall back to the single-threaded build when the page isn't cross-origin isolated.
- **Only one engine instance**, analysing the **active row** (the last row the user touched). Show an evaluation bar plus the top lines in that row's notes pane, and stop analysis when the row changes.
- The same worker serves three clients through an engine manager: row analysis, Analyse mode, and the Play opponent (§3.3). For play it uses `UCI_LimitStrength`/`UCI_Elo` or `Skill Level`, with `go movetime`. Play mode never uses cloud eval.

### 5.3 Game import (phase 5)
- Lichess: `GET https://lichess.org/api/games/user/{username}` (NDJSON or PGN; the token is optional).
- Chess.com: the public API above (no token).

---

## 6. Tech stack

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript (strict) | Shared types between core, UI and engine messages |
| UI | **Svelte 5** + Vite | Built-in FLIP and crossfade animations, small runtime, fast |
| Board | **chessground** | Lichess's board: smooth animation, touch support, arrows, light |
| Chess logic | **chessops** | Lichess's rules library: legal moves, FEN, SAN, PGN parsing |
| Markdown | `marked` + `DOMPurify` | Small and safe |
| Local storage | IndexedDB via `idb` or Dexie | Works offline, and well on iPad Safari |
| PWA | `vite-plugin-pwa` | Install to the iPad home screen; offline shell |
| Engine | Stockfish WASM in a Web Worker | Runs on the iPad, no server CPU needed |
| Backend (phase 3) | **Python FastAPI + SQLite** | Matches the owner's Python background; small |
| Deploy | One Docker image (FastAPI serves the built SPA + API) behind Caddy (HTTPS) | PWAs and service workers need HTTPS; Caddy sets the COOP/COEP headers |
| Tests | Vitest (core), Playwright (e2e, including an iPad viewport with touch) | |
| Lint/format | ESLint + Prettier; ruff for Python | |

**Licensing:** chessground, chessops and Stockfish are GPL-3.0. The app must be GPL-3.0 if it is ever distributed. Hosting it for personal use is fine. Add a LICENSE file (GPL-3.0) from the start.

**Optional later:** wrap the same frontend in Tauri 2 for an offline desktop app with native Stockfish. It is not needed for the iPad.

---

## 7. Backend and hosting (phase 3)

- FastAPI app with routes such as:
  - `GET /api/courses`, `POST /api/courses`, `GET/PUT/DELETE /api/courses/{id}`
  - Small, granular writes so two devices don't overwrite each other: `PUT /api/courses/{id}/positions/{key}`, `PUT /api/courses/{id}/edges/{fromKey}/{uci}`, `DELETE ...`
  - Each course has an integer `revision`. Writes send `If-Match`; a conflict returns 409, and the client re-fetches and retries or asks the user.
  - `GET /api/explorer?fen=&db=&ratings=&speeds=` → the proxy with queue and cache (5.1)
  - `GET/PUT /api/training/...`, `/api/games/...` in later phases
- SQLite tables: `courses` (id, json, revision, updated_at) to start with. Normalise into position and edge tables only if needed.
- **Auth**: user accounts (username + password, scrypt; httpOnly signed session cookie). Everything a user stores is theirs alone: courses, trainer cards, ideas, game accounts, games and game notes are keyed by user. Sign-up is open by default (`SIGNUP=closed` stops it; the first account is always allowed), and `python -m app.users` manages accounts on the server. A single-user database is upgraded and its data goes to the first account. On a device each user has their own IndexedDB database.
- **Games on the server**: the server downloads Lichess and Chess.com games for every game account (one request at a time for all users, 60 s pause after HTTP 429, every `GAMES_SYNC_HOURS`), with the same rules and the same import normalisers as the browser (`backend/app/games.py` ↔ `core/games.ts`, shared vectors in `testdata/game-import-vectors.json`). Devices pull new games with a cursor (`GET /api/games?after=`), so nothing is downloaded twice. A Lichess login token is kept on the server. PGN games are uploaded to a PGN account; game notes sync per game (later edit wins).
- Offline: the PWA caches the app shell and the last-opened courses in IndexedDB. Edits made offline queue up and sync when back online, with last-write-wins per position or edge and a visible "synced / pending" indicator.
- Config via environment variables: `LICHESS_TOKEN`, `DATA_DIR`, `SIGNUP`, `GAMES_SYNC_HOURS` (see docs/DEPLOY.md).
- Provide `Dockerfile`, `docker-compose.yml`, and a `Caddyfile` example.

---

## 8. iPad and touch requirements

- The layout must work in landscape and portrait from 768 px wide upwards; on narrow screens the rows stack (board above notes).
- Boards in rows are at least 260 px; use a CSS grid with `minmax`.
- Tapping a square then the target square must work as well as dragging (chessground supports both).
- Avoid hover-only controls; tap targets at least 44 px.
- No accidental page scroll while dragging a piece (`touch-action: none` on boards).
- Test in Safari (WebKit) via Playwright, plus a real iPad over the LAN or a tunnel.

---

## 9. Suggested repository layout

```
/frontend
  /src
    /core          # pure TS, no DOM: fen-key, course graph ops, pgn import/export, srs
    /storage       # Storage interface + idb adapter + server adapter
    /engine        # worker + cloud-eval client
    /explorer      # client for the proxy + local cache
    /components    # Board.svelte, Row.svelte, NotesPane.svelte, CourseTile.svelte, ...
    /routes        # Library, Course, Trainer, Games, Ideas
  /tests
/backend
  /app             # FastAPI
  /tests
/docs
  SPEC.md
CLAUDE.md
docker-compose.yml
Caddyfile.example
LICENSE
```

---

## 10. Acceptance checks per phase

**Phase 0**
- The FEN-key unit tests in 4.1 pass.
- PGN → graph → PGN round-trips a course with nested variations and comments.

**Phase 1**
- Create a 1.d4 course and add lines by playing on the row boards. Notes persist after a reload.
- A position reached by transposition shows the same notes, with a "transposed" badge.
- Advancing and going back animate smoothly. Rows reorder with FLIP.
- Exporting and re-importing `.outpost.json` gives an identical course.

**Phase 2**
- Rows are sorted by explorer popularity, and gap rows appear dimmed.
- The engine runs on the active row only and stops when switching rows.
- From an out-of-book row, **Analyse** opens the focused view with engine lines; a line can be added to the course, and a saved analysis reopens from its chip on the row.
- **Play vs computer** from that position works in both opponent styles. The opponent plays popular explorer moves first, then Stockfish at the chosen strength. The eval bar is hidden during play, and the finished game opens in Analyse mode.
- Works with touch on an iPad in the fullscreen overlay.

**Phase 3**
- The app installs as a PWA on an iPad. A note edited on the iPad appears on desktop after a refresh.
- An offline edit syncs when the connection comes back.

**Phase 4**
- The trainer drills due edges and shows the "plan?" prompt at critical positions.

**Phase 5**
- Imported games show the move where they left the repertoire, with a link to that course position.

---

## 11. Open decisions (ask the owner when they come up)

Decided:
- 1 → Lichess database, ratings 1800/2000/2200, rapid + classical (switchable per course).
- 2 → Auto-advance on by default (setting).
- 5 → Rendered board by default; an uploaded image is optional.
- 7 → Opponent about 2200 Elo; explorer moves while the position has at least 20 games.
- 3 → Password login by default (Tailscale-only mode configurable). Hosted on a home server/NAS with Docker.
  Later (accounts): several users with their own data, open sign-up, the server downloads everyone's games and keeps a Lichess login token; hosted on a Raspberry Pi behind `tailscale serve`.
- 4 → Training history is not included in exported course files.
- 6 → Saved analyses are included in exports (the spec's default).


1. The default explorer database: masters or Lichess (and which rating bands and time controls).
2. Auto-advance through a single repertoire move: on by default?
3. Auth mode for hosting: password or Tailscale-only.
4. Whether to include the user's training history in exported course files (default: no).
5. Course cover style: rendered board or uploaded image as the default.
6. Whether saved analyses are included in exported course files (default: yes, since they are the user's own work).
7. Play vs computer defaults: opponent strength, and the minimum number of explorer games before switching to the engine.
