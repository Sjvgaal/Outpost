# CLAUDE.md — chessrep

A self-hosted chess opening-repertoire web app (PWA) for desktop and iPad. **Read `docs/SPEC.md` before any feature work**; it is the source of truth for the UI, the data model and the build phases.

## Core ideas you must not break
- Notes and tags are keyed by the **normalised FEN key**: the first four FEN fields, with the en passant square only when a legal en passant capture exists. Transpositions must share notes. All key logic lives in `frontend/src/core/fen-key.ts` and is unit-tested.
- A course is a **graph** of positions and moves, not a tree.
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
- `npm run dev` — dev server (sends COOP/COEP headers; `host: true` so an iPad on the LAN can reach it)
- `npm run test` — Vitest unit tests (`tests/core`)
- `npm run check` — svelte-check / strict TypeScript
- `npm run lint` / `npm run format` — ESLint + Prettier check / write
- `npm run build` — production build into `frontend/dist`
- `npm run test:e2e` — Playwright (from phase 1)
- `cd backend && uvicorn app.main:app --reload` (from phase 3)

## Core library map (`frontend/src/core`)
- `fen-key.ts` — normalised position keys
- `moves.ts` — UCI/SAN helpers; course files store castling as standard UCI (`e1g1`), chessops uses `e1h1` internally
- `types.ts` — course data model (SPEC §4.2)
- `course.ts` — graph ops (add/delete/prune, main move, `traceLine` for notes following a row board)
- `course-file.ts` — `.chessrep.json` serialise/validate
- `pgn.ts` — PGN export/import. Move notes are written as `{[%move] …}`, tags as `[%tags a,b]`, position tag `critical` as `$5`
