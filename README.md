# Outpost

A self-hosted web app for building and studying your chess opening repertoire, on desktop and
iPad.

Most repertoire tools show one board and a move list. Outpost shows every candidate reply as
its own **playable board**, with your **notes** beside it. Try a move on any of those boards and
the notes follow the position, also when you reach a line the course covers through another
move order (a transposition). Notes belong to positions, not to move orders.

## Features

- **Courses as a graph**: a course page is a grid of rows, one per move from the current
  position, sorted by popularity on Lichess. Tap a row to go deeper. Popular moves you have not
  prepared yet show up dimmed, so you can see the gaps in your repertoire.
- **Notes and tags**: Markdown notes on every move and position, plus tags (`main line`,
  `critical`, `trap`, …).
- **Engine and explorer**: Stockfish in the browser (Lichess cloud eval first) and the Lichess
  opening explorer.
- **Play on**: analyse any position on a big board, or play it out against the computer. The
  computer opponent can play like a human (popular explorer moves) before switching to
  Stockfish.
- **Move trainer**: spaced repetition of your own moves. At critical positions it asks for
  the plan first.
- **Your games**: download your Lichess and Chess.com games, import tournament PGNs or enter
  over-the-board games by hand. See your score with White and Black and per opening and
  variation (1.d4 games named by Black's setup: King's Indian, Grünfeld, QGD, …), your results
  per tournament with a performance rating, and where each game left your repertoire.
- **Analysis board**: engine, explorer and your own results in every position; save a line
  as an over-the-board game.
- **Opening tree**: your games, a course (with your results and Lichess popularity), or any
  other Lichess or Chess.com player as an explorer-style tree.
- **Idea notes**: standalone notes such as "Minority attack", linked from any note with
  `[[Minority attack]]`, with backlinks and full-text search.
- **Works offline, syncs between devices**: install it on the iPad home screen. Each device
  keeps its own copy and syncs with your server when it can reach it.
- **Several users**: each account sees only its own courses, games and notes.
- Light and dark mode, colour themes, two row layouts.

Courses can be exported as `.outpost.json` files (or PGN) and shared. Content comes from what
you enter yourself or from PGN files you own. Outpost does not and will not scrape or export
Chessable or Chess.com courses.

## Quick start

To try it on your own computer, with data kept in the browser and no server:

```sh
cd frontend
npm install
npm run dev          # http://localhost:5173
```

To run it for real (accounts, sync, games downloaded by the server):

```sh
mkdir -p data secrets && touch secrets/lichess_token
docker compose up -d --build   # http://localhost:8000
```

See the **[manual](docs/MANUAL.md)** for all ways to run it, adding users, backups and a short
tour of the app. **[docs/DEPLOY.md](docs/DEPLOY.md)** walks through a Raspberry Pi install with
Tailscale step by step.

## Documentation

| Document | What's in it |
|---|---|
| [docs/MANUAL.md](docs/MANUAL.md) | Running locally, Docker, Raspberry Pi, users, backups, using the app, troubleshooting |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Raspberry Pi / home server install in detail, own domain with Caddy, all settings |
| [docs/SPEC.md](docs/SPEC.md) | Product and technical specification (screens, data model, build phases) |
| [CLAUDE.md](CLAUDE.md) | Notes for developers (and Claude Code): architecture rules, gotchas |

## Tech

Svelte 5 + TypeScript + Vite, [chessground](https://github.com/lichess-org/chessground) and
[chessops](https://github.com/niklasf/chessops), Stockfish (WASM), IndexedDB. The server is
Python FastAPI with SQLite, in a single Docker image. Tests: Vitest, Playwright (desktop
Chromium and WebKit iPad), pytest.

## Development

```sh
cd frontend
npm run test        # unit tests
npm run check       # type check
npm run lint        # ESLint + Prettier
npm run test:e2e    # Playwright (once: npx playwright install chromium webkit)
```

Backend: see [Running locally with the server](docs/MANUAL.md#b-with-the-server-accounts-and-sync)
in the manual. Tests run with `.venv/bin/pytest` in `backend/`.

## Credits

Opening names: [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings)
(CC0, public domain), built into `frontend/src/core/openings-data.json` by
`frontend/scripts/make-openings.ts`.

## Licence

GPL-3.0-or-later, see [LICENSE](LICENSE). chessground, chessops and Stockfish are GPL as well.
