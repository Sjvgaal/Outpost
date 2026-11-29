<script lang="ts">
  import type { Key } from 'chessground/types';
  import Board from '../components/Board.svelte';
  import SyncBadge from '../components/SyncBadge.svelte';
  import { boardState, arrow, uciFromBoard, uciSquares } from '../lib/board-state';
  import { renderMarkdown } from '../lib/markdown';
  import { courseHref, libraryHref } from '../lib/router.svelte';
  import { storage } from '../storage';
  import { edgesMainFirst, getEdge, pathTo, resolvePath, rootLine } from '../core/course';
  import { keyToFen, positionFromKey, turnOfKey, type PositionKey } from '../core/fen-key';
  import { formatSanLine, moveFromUci, playLegal, plyOf } from '../core/moves';
  import { isDue, schedule, worse, type Card, type Grade } from '../core/srs';
  import { counts, hasWork, pickOpponentMove, pressure } from '../core/trainer';
  import type { Course } from '../core/types';
  import { ms } from '../lib/motion';

  interface Props {
    id: string;
    path: string[];
  }
  let { id, path }: Props = $props();

  const NEW_PER_SESSION = 10;
  const LINES_PER_SESSION = 10;
  const MAX_PLIES = 60;

  let course = $state.raw<Course | undefined>();
  let cards = $state.raw<Record<PositionKey, Card>>({});
  let notFound = $state(false);

  // Scope: the whole course, or the subtree after `path`.
  let startKey = $state<PositionKey>('');
  let startPly = $state(0);
  let scopeLine = $state('');

  const courseId = $derived(id);
  $effect(() => {
    const cid = courseId;
    void Promise.all([storage.getCourse(cid), storage.getCards(cid)]).then(([c, k]) => {
      if (!c) {
        notFound = true;
        return;
      }
      const r = resolvePath(c, path);
      const root = rootLine(c);
      startKey = r.keys.at(-1)!;
      startPly = plyOf(root.pos) + r.edges.length;
      const sans = [...root.moves.map((m) => m.san), ...r.edges.map((e) => e.san)];
      scopeLine = formatSanLine(sans, plyOf(root.pos) - root.moves.length);
      course = c;
      cards = k;
      phase = 'intro';
    });
  });

  const now = () => new Date();
  const scopeCounts = $derived(course && startKey ? counts(course, startKey, cards, now()) : undefined);

  // ---------------------------------------------------------------- session
  type Phase = 'loading' | 'intro' | 'opponent' | 'plan' | 'move' | 'feedback' | 'done';
  let phase = $state<Phase>('loading');
  /** Practice: quiz every position, nothing is rescheduled. */
  let practice = $state(false);

  let key = $state<PositionKey>('');
  let ply = $state(0);
  let lineSans = $state<string[]>([]);
  let lineUcis = $state<string[]>([]);
  let lastUci = $state<string | undefined>();
  // Positions seen in this line (to stop at loops). Internal bookkeeping, not UI state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  let visited = new Set<PositionKey>();
  let linesDone = $state(0);
  let newSeen = 0;

  // Current question
  let attempts = $state(0);
  let showAnswer = $state(false);
  let planGrade = $state<Grade | undefined>();
  let planShown = $state(false);
  let wrongFlash = $state('');
  let resetToken = $state(0);
  let feedback = $state<
    { san: string; main: string; grade: Grade; moveNote: string; positionNote: string } | undefined
  >();

  // Results
  let reviewed = $state(0);
  let firstTry = $state(0);
  let missed = $state<{ key: PositionKey; answer: string; line: string; path: string[] }[]>([]);

  let weigh: (k: PositionKey) => number = () => 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (fn: () => void, t: number) => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms(t));
  };
  $effect(() => () => clearTimeout(timer));

  const fen = $derived(key ? keyToFen(key, 0, Math.floor(ply / 2) + 1) : '');
  const pos = $derived(key ? positionFromKey(key) : undefined);
  const board = $derived(key ? boardState(key, pos) : undefined);
  const note = (k: PositionKey) => course?.positions[k]?.note ?? '';
  const isCritical = (k: PositionKey) => course?.positions[k]?.tags.includes('critical') ?? false;

  function start(asPractice: boolean) {
    practice = asPractice;
    linesDone = 0;
    reviewed = 0;
    firstTry = 0;
    missed = [];
    newSeen = 0;
    newLine();
  }

  function newLine() {
    if (!course) return;
    if (
      linesDone >= LINES_PER_SESSION ||
      (!practice && !hasWork(course, startKey, cards, now(), newSeen < NEW_PER_SESSION))
    ) {
      phase = 'done';
      return;
    }
    weigh = pressure(course, cards, now(), practice || newSeen < NEW_PER_SESSION);
    key = startKey;
    ply = startPly;
    lineSans = [];
    lineUcis = [];
    lastUci = undefined;
    visited = new Set([startKey]);
    step();
  }

  function endLine() {
    linesDone++;
    later(newLine, 700);
  }

  /** Decide what happens at the current position. */
  function step() {
    if (!course) return;
    const edges = edgesMainFirst(course, key);
    if (!edges.length || ply - startPly >= MAX_PLIES) return endLine();
    if (turnOfKey(key) !== course.side) {
      phase = 'opponent';
      const pick = pickOpponentMove(course, key, weigh, Math.random());
      later(() => play(pick!.uci), 550);
      return;
    }
    const card = cards[key];
    const isNew = !card;
    const quiz = practice || (isDue(card, now()) && (!isNew || newSeen < NEW_PER_SESSION));
    if (!quiz) {
      phase = 'opponent'; // played for you: not due
      later(() => play(edges[0]!.uci), 350);
      return;
    }
    if (isNew) newSeen++;
    attempts = 0;
    showAnswer = false;
    planGrade = undefined;
    planShown = false;
    wrongFlash = '';
    phase = isCritical(key) && note(key) ? 'plan' : 'move';
  }

  /** Play a move (already validated) and continue the line. */
  function play(uci: string) {
    const p = positionFromKey(key);
    const move = moveFromUci(p, uci);
    if (!move) return endLine();
    const { played } = playLegal(p, move);
    lineSans = [...lineSans, played.san];
    lineUcis = [...lineUcis, played.uci];
    lastUci = played.uci;
    key = played.to;
    ply++;
    if (visited.has(key)) return endLine(); // the line loops back
    visited.add(key);
    step();
  }

  function gradePlan(g: Grade) {
    planGrade = g;
    phase = 'move';
  }

  function onmove(orig: Key, dest: Key) {
    if (phase !== 'move' || !course || !pos) return;
    const uci = uciFromBoard(pos, orig, dest);
    if (!uci) return;
    const edges = edgesMainFirst(course, key);
    const hit = edges.find((e) => e.uci === uci);
    if (!hit) {
      attempts++;
      resetToken++; // put the piece back
      const san = (() => {
        const m = moveFromUci(pos, uci);
        return m ? playLegal(pos, m).played.san : uci;
      })();
      wrongFlash = `${san} is not in your repertoire.`;
      if (attempts >= 2) showAnswer = true;
      return;
    }
    answered(hit.uci, hit.san, edges[0]!.san);
  }

  function answered(uci: string, san: string, main: string) {
    if (!course) return;
    let grade: Grade = showAnswer ? 'again' : attempts === 0 ? 'good' : 'hard';
    if (planGrade) grade = worse(grade, planGrade === 'good' ? 'good' : planGrade);
    const here = key;
    reviewed++;
    if (grade === 'good') firstTry++;
    if (grade === 'again') {
      const p = pathTo(course, here)?.map((e) => e.uci) ?? [];
      missed = [...missed, { key: here, answer: main, line: formatSanLine(lineSans, startPly), path: p }];
    }
    if (!practice) {
      const card = schedule(cards[here], here, grade, now());
      cards = { ...cards, [here]: card };
      void storage.putCards(course.id, [card]);
    }
    const toKey = getEdge(course, here, uci)?.to ?? '';
    feedback = { san, main, grade, moveNote: getEdge(course, here, uci)?.note ?? '', positionNote: note(toKey) };
    phase = 'feedback';
    lineSans = [...lineSans, san];
    lineUcis = [...lineUcis, uci];
    lastUci = uci;
    key = toKey;
    ply++;
    visited.add(key);
    if (!feedback.moveNote && !feedback.positionNote) later(next, 900);
  }

  function next() {
    feedback = undefined;
    step();
  }

  function giveUp() {
    showAnswer = true;
    wrongFlash = '';
  }

  function onkeydown(e: KeyboardEvent) {
    if (phase === 'feedback' && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      clearTimeout(timer);
      next();
    }
  }

  const answerShapes = $derived(
    phase === 'move' && showAnswer && course
      ? edgesMainFirst(course, key)
          .slice(0, 1)
          .map((e) => arrow(e.uci))
      : [],
  );
  const progress = $derived(`Line ${Math.min(linesDone + 1, LINES_PER_SESSION)} of up to ${LINES_PER_SESSION}`);
</script>

<svelte:window {onkeydown} />

{#if notFound}
  <main class="center">
    <p>Course not found.</p>
    <a class="button" href={libraryHref()}>Library</a>
  </main>
{:else if !course || phase === 'loading'}
  <main class="center"><p class="muted">Loading…</p></main>
{:else}
  <header class="t-header">
    <a class="button icon" href={courseHref(course.id, path)} aria-label="Back to the course">←</a>
    <div class="titles">
      <strong>Train · {course.title}</strong>
      <span class="muted small">{scopeLine || 'whole course'}</span>
    </div>
    <SyncBadge />
    {#if phase !== 'intro' && phase !== 'done'}
      <span class="muted small" data-testid="trainer-progress">{progress} · {reviewed} reviewed</span>
      <button class="small" onclick={() => (phase = 'done')}>End session</button>
    {/if}
  </header>

  {#if phase === 'intro'}
    <main class="center" data-testid="trainer-intro">
      <div class="card intro">
        <h2>Move trainer</h2>
        {#if scopeCounts}
          <p data-testid="trainer-counts">
            <strong>{scopeCounts.due}</strong> due · <strong>{scopeCounts.fresh}</strong> new ·
            {scopeCounts.total} positions to know as {course.side}
          </p>
        {/if}
        <p class="muted small">
          The app plays your opponents' book moves; you play yours. Positions tagged <em>critical</em> first ask for the
          plan. Up to {NEW_PER_SESSION} new positions per session.
        </p>
        {#if scopeCounts && (scopeCounts.due > 0 || scopeCounts.fresh > 0)}
          <button class="primary" onclick={() => start(false)} data-testid="trainer-start">Start</button>
        {:else}
          <p>Nothing is due here right now. 🎉</p>
        {/if}
        <button onclick={() => start(true)} data-testid="trainer-practice">Practice anyway (no scheduling)</button>
      </div>
    </main>
  {:else if phase === 'done'}
    <main class="center" data-testid="trainer-done">
      <div class="card intro">
        <h2>Session done</h2>
        <p data-testid="trainer-summary">
          {reviewed} reviewed · {firstTry} right first time{#if practice}
            · practice, nothing rescheduled{/if}
        </p>
        {#if missed.length}
          <h3>To look at again</h3>
          <ul class="missed">
            {#each missed as m (m.key + m.line)}
              <li><a href={courseHref(course.id, m.path)}>{m.line}</a> → <strong>{m.answer}</strong></li>
            {/each}
          </ul>
        {/if}
        <div class="row-actions">
          <button class="primary" onclick={() => (phase = 'intro')}>Again</button>
          <a class="button" href={courseHref(course.id, path)}>Back to the course</a>
        </div>
      </div>
    </main>
  {:else if board}
    <main class="trainer">
      <div class="board">
        <Board
          {fen}
          orientation={course.side}
          turnColor={board.turnColor}
          dests={phase === 'move' ? board.dests : undefined}
          check={board.check}
          lastMove={uciSquares(lastUci)}
          shapes={answerShapes}
          {onmove}
          {resetToken}
          lazyMount={false}
          coordinates
          testid="trainer-board"
        />
      </div>
      <section class="panel">
        <div class="line" data-testid="trainer-line">{formatSanLine(lineSans, startPly) || scopeLine || 'Start'}</div>

        {#if phase === 'opponent'}
          <p class="prompt muted">…</p>
        {:else if phase === 'plan'}
          <div class="prompt" data-testid="trainer-plan">
            <h2>What's the plan here?</h2>
            <p class="muted small">Think it through, then check your notes.</p>
            {#if !planShown}
              <button class="primary" onclick={() => (planShown = true)} data-testid="show-plan">Show plan</button>
            {:else}
              <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised in renderMarkdown -->
              <div class="md note">{@html renderMarkdown(note(key))}</div>
              <div class="row-actions">
                <button onclick={() => gradePlan('good')} data-testid="plan-good">Knew it</button>
                <button onclick={() => gradePlan('hard')}>Partly</button>
                <button onclick={() => gradePlan('again')}>Didn't</button>
              </div>
            {/if}
          </div>
        {:else if phase === 'move'}
          <div class="prompt" data-testid="trainer-prompt">
            <h2>Your move</h2>
            {#if wrongFlash}<p class="wrong" data-testid="trainer-wrong">{wrongFlash} Try again.</p>{/if}
            {#if showAnswer}
              <p data-testid="trainer-answer">
                The repertoire move is <strong>{edgesMainFirst(course, key)[0]?.san}</strong>. Play it to continue.
              </p>
            {:else}
              <button class="small" onclick={giveUp}>Show the answer</button>
            {/if}
          </div>
        {:else if phase === 'feedback' && feedback}
          <div class="prompt" data-testid="trainer-feedback">
            <h2 class="grade {feedback.grade}">
              {feedback.grade === 'good' ? '✓' : feedback.grade === 'hard' ? '≈' : '✗'}
              {feedback.san}
            </h2>
            {#if feedback.san !== feedback.main}
              <p class="muted small">Also in your repertoire; your main move is {feedback.main}.</p>
            {/if}
            <!-- eslint-disable svelte/no-at-html-tags -- notes are sanitised in renderMarkdown -->
            {#if feedback.moveNote}<div class="md note">{@html renderMarkdown(feedback.moveNote)}</div>{/if}
            {#if feedback.positionNote}<div class="md note">{@html renderMarkdown(feedback.positionNote)}</div>{/if}
            <!-- eslint-enable svelte/no-at-html-tags -->
            <button class="primary" onclick={next} data-testid="trainer-continue">Continue</button>
          </div>
        {/if}
      </section>
    </main>
  {/if}
{/if}

<style>
  .t-header {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    max-width: 72rem;
    margin: 0 auto;
    padding: max(0.75rem, env(safe-area-inset-top)) 1rem 0.5rem;
  }
  .titles {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .center {
    min-height: 70vh;
    display: grid;
    place-items: center;
    padding: 1rem;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 1.25rem;
  }
  .intro {
    width: min(34rem, 100%);
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  h2 {
    margin: 0;
    font-size: 1.2rem;
  }
  h3 {
    margin: 0.5rem 0 0;
    font-size: 0.95rem;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.85rem;
  }
  .trainer {
    display: grid;
    grid-template-columns: minmax(300px, min(66vh, 640px)) minmax(0, 1fr);
    gap: 1.25rem;
    max-width: 72rem;
    margin: 0 auto;
    padding: 0.5rem 1rem 2rem;
    align-items: start;
  }
  @media (max-width: 900px), (orientation: portrait) {
    .trainer {
      grid-template-columns: minmax(0, 1fr);
    }
    .board {
      max-width: 560px;
      width: 100%;
      margin: 0 auto;
    }
  }
  .panel {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }
  .line {
    font-size: 0.95rem;
    color: var(--muted);
    min-height: 1.5rem;
  }
  .prompt {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    align-items: flex-start;
  }
  .wrong {
    color: var(--danger);
    margin: 0;
  }
  .grade.good {
    color: var(--res-win);
  }
  .grade.hard {
    color: #b7791f;
  }
  .grade.again {
    color: var(--danger);
  }
  .note {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 0.6rem 0.75rem;
    width: 100%;
  }
  .md :global(p) {
    margin: 0 0 0.4rem;
  }
  .row-actions {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .missed {
    margin: 0;
    padding-left: 1.1rem;
  }
</style>
