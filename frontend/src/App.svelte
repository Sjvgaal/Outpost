<script lang="ts">
  import Library from './routes/Library.svelte';
  import Course from './routes/Course.svelte';
  import Toasts from './components/Toasts.svelte';
  import { router } from './lib/router.svelte';
  import { prefs } from './lib/prefs.svelte';

  void prefs.load();
</script>

{#if router.route.name === 'course'}
  {#key router.route.id}
    <Course id={router.route.id} path={router.route.path} />
  {/key}
{:else}
  <Library />
{/if}
<Toasts />
