<script lang="ts">
  import { sync } from '../storage';
  import { ApiError } from '../storage/server';

  let mode = $state<'login' | 'signup'>('login');
  let username = $state('');
  let password = $state('');
  let repeat = $state('');
  let error = $state('');
  let busy = $state(false);

  const creating = $derived(mode === 'signup');
  const ready = $derived(
    !!username.trim() && !!password && (!creating || (password.length >= 8 && password === repeat)),
  );

  function message(err: unknown): string {
    if (!(err instanceof ApiError)) return 'Could not reach the server.';
    if (err.status === 401) return 'Wrong username or password.';
    if (err.status === 429) return 'Too many attempts; wait a minute.';
    if (err.status === 409) return 'That username is taken.';
    if (err.status === 403) return 'This server does not accept new accounts.';
    if (err.status === 400) return err.message.replace(/^\w/, (c) => c.toUpperCase()) + '.';
    return err.message;
  }

  async function submit(e: Event) {
    e.preventDefault();
    if (!ready) return;
    busy = true;
    error = '';
    try {
      await sync.login(username.trim(), password, creating); // reloads the page with your data
    } catch (err) {
      error = message(err);
      busy = false;
    }
  }

  function switchMode() {
    mode = creating ? 'login' : 'signup';
    error = '';
    repeat = '';
  }
</script>

<main class="login">
  <form onsubmit={submit} data-testid="login-form">
    <h1>chessrep</h1>
    <p class="muted">
      {creating
        ? 'Create your account. Your courses, games and notes are kept on this server, apart from everyone else’s.'
        : 'Log in to your courses, games and notes.'}
    </p>
    <!-- svelte-ignore a11y_autofocus -->
    <input
      bind:value={username}
      placeholder="Username"
      autocomplete="username"
      autocapitalize="off"
      spellcheck="false"
      autofocus
      data-testid="login-username"
    />
    <input
      type="password"
      bind:value={password}
      placeholder={creating ? 'Password (at least 8 characters)' : 'Password'}
      autocomplete={creating ? 'new-password' : 'current-password'}
      data-testid="login-password"
    />
    {#if creating}
      <input
        type="password"
        bind:value={repeat}
        placeholder="Repeat password"
        autocomplete="new-password"
        data-testid="login-repeat"
      />
      {#if repeat && repeat !== password}<p class="hint">The passwords differ.</p>{/if}
    {/if}
    {#if error}<p class="error" data-testid="login-error">{error}</p>{/if}
    <button class="primary" type="submit" disabled={busy || !ready} data-testid="login-submit">
      {creating ? 'Create account' : 'Log in'}
    </button>
    {#if sync.signupOpen}
      <button type="button" class="link" onclick={switchMode} data-testid="login-switch">
        {creating ? 'I already have an account' : 'Create an account'}
      </button>
    {/if}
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
  .hint {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
  }
  .error {
    color: var(--danger);
    margin: 0;
  }
  .link {
    border: none;
    background: none;
    color: var(--accent);
    min-height: 32px;
  }
</style>
