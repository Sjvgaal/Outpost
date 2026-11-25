<script lang="ts">
  import { createCourse, positionCount, rootKey } from './core/course';

  // Phase 0 shell: proves the core library runs in the browser.
  const demo = createCourse({ title: '1.d4 Repertoire', side: 'white', rootLine: '1.d4' });
  const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
</script>

<main>
  <h1>chessrep</h1>
  <p>Phase 0 scaffold. The course library and course page arrive in phase 1.</p>
  <dl>
    <dt>Demo course root key</dt>
    <dd><code>{rootKey(demo)}</code></dd>
    <dt>Positions</dt>
    <dd>{positionCount(demo)}</dd>
    <dt>Cross-origin isolated (needed for threaded Stockfish)</dt>
    <dd>{isolated ? 'yes' : 'no'}</dd>
  </dl>
</main>

<style>
  main {
    max-width: 48rem;
    margin: 2rem auto;
    padding: 0 1rem;
  }
  code {
    font-size: 0.9em;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0 0 0.75rem;
  }
</style>
