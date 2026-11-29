<script lang="ts">
  import Library from './routes/Library.svelte';
  import Course from './routes/Course.svelte';
  import Games from './routes/Games.svelte';
  import Trainer from './routes/Trainer.svelte';
  import Ideas from './routes/Ideas.svelte';
  import IdeaPage from './routes/IdeaPage.svelte';
  import Search from './routes/Search.svelte';
  import { finishLichessLogin } from './games/accounts';
  import Login from './routes/Login.svelte';
  import { sync } from './storage';
  import Toasts from './components/Toasts.svelte';
  import { router } from './lib/router.svelte';
  import { prefs } from './lib/prefs.svelte';

  // Find the backend (if any) and who is logged in; that decides whose data opens.
  let ready = $state(false);
  void sync
    .start()
    .catch(() => undefined)
    .then(async () => {
      if (sync.status === 'login') return;
      await prefs.load();
      ready = true;
      // Returning from "Log in with Lichess"?
      void finishLichessLogin();
    });
</script>

{#if sync.status === 'login'}
  <Login />
{:else if !ready}
  <!-- finding the server -->
{:else if router.route.name === 'course'}
  {#key router.route.id}
    <Course id={router.route.id} path={router.route.path} />
  {/key}
{:else if router.route.name === 'train'}
  {#key router.route.id + router.route.path.join('.')}
    <Trainer id={router.route.id} path={router.route.path} />
  {/key}
{:else if router.route.name === 'ideas'}
  <Ideas />
{:else if router.route.name === 'idea'}
  {#key router.route.title}
    <IdeaPage title={router.route.title} />
  {/key}
{:else if router.route.name === 'search'}
  <Search query={router.route.query} />
{:else if router.route.name === 'games'}
  <Games />
{:else}
  <Library />
{/if}
<Toasts />
