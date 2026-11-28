<script lang="ts">
  import Library from './routes/Library.svelte';
  import Course from './routes/Course.svelte';
  import Games from './routes/Games.svelte';
  import { finishLichessLogin } from './games/accounts';
  import Toasts from './components/Toasts.svelte';
  import { router } from './lib/router.svelte';
  import { prefs } from './lib/prefs.svelte';

  void prefs.load();
  // Returning from "Log in with Lichess"?
  void finishLichessLogin();
</script>

{#if router.route.name === 'course'}
  {#key router.route.id}
    <Course id={router.route.id} path={router.route.path} />
  {/key}
{:else if router.route.name === 'games'}
  <Games />
{:else}
  <Library />
{/if}
<Toasts />
