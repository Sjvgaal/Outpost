<script lang="ts">
  import { sync } from '../storage';
  import { ApiError } from '../storage/server';

  let password = $state('');
  let error = $state('');
  let busy = $state(false);

  async function submit(e: Event) {
    e.preventDefault();
    busy = true;
    error = '';
    try {
      await sync.login(password);
      password = '';
    } catch (err) {
      error =
        err instanceof ApiError && err.status === 401
          ? 'Wrong password.'
          : err instanceof ApiError && err.status === 429
            ? 'Too many attempts; wait a minute.'
            : 'Could not reach the server.';
    } finally {
      busy = false;
    }
  }
</script>

<main class="login">
  <form onsubmit={submit} data-testid="login-form">
    <h1>chessrep</h1>
    <p class="muted">Log in to sync your courses with this server.</p>
    <!-- svelte-ignore a11y_autofocus -->
    <input
      type="password"
      bind:value={password}
      placeholder="Password"
      autocomplete="current-password"
      autofocus
      data-testid="login-password"
    />
    {#if error}<p class="error" data-testid="login-error">{error}</p>{/if}
    <button class="primary" type="submit" disabled={busy || !password} data-testid="login-submit">Log in</button>
  </form>
</main>

<style>
  .login {
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: 1rem;
  }
  form {
    width: min(22rem, 100%);
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 1.5rem;
  }
  h1 {
    margin: 0;
  }
  .muted {
    color: var(--muted);
    margin: 0;
  }
  .error {
    color: var(--danger);
    margin: 0;
  }
</style>
