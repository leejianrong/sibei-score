<script lang="ts">
  /**
   * The shell: two views and a hash, and since V20b, who is using them.
   *
   * On a local install nothing account-shaped is ever drawn (`GET /v1/me` says `mode: local`). On a
   * hosted deployment a person with no session sees the sign-in gate instead of the library, a signed-in
   * person sees a chip in the top bar, and a 401 while the app is open leaves what is on screen readable
   * under a banner. The transitions live in `lib/session.ts`; this file holds the value and draws it.
   *
   * The editing surface is documented where it landed (V4c); the account chrome adds no write path.
   */
  import { onMount } from 'svelte';
  import AccountMenu from './components/AccountMenu.svelte';
  import AccountSettings from './components/AccountSettings.svelte';
  import DeviceApproval from './components/DeviceApproval.svelte';
  import AudioJobs from './components/AudioJobs.svelte';
  import CommandPalette from './components/CommandPalette.svelte';
  import LibraryView from './components/LibraryView.svelte';
  import McpConsent from './components/McpConsent.svelte';
  import ScoreView from './components/ScoreView.svelte';
  import SessionBanner from './components/SessionBanner.svelte';
  import SignInGate from './components/SignInGate.svelte';
  import TokenList from './components/TokenList.svelte';
  import TopBar from './components/TopBar.svelte';
  import { onSessionEnded, signOut, signOutEverywhere } from './lib/api.js';
  import { chartActionFor } from './lib/keymap.js';
  import { ACCOUNT, hashOf, LIBRARY, routeOf, TOKENS } from './lib/routing.js';
  import type { Route } from './lib/routing.js';
  import { afterUnauthenticated, CHECKING, loadSession, takeReturn } from './lib/session.js';
  import type { Session } from './lib/session.js';

  /** The crumb for the pages that are not a chart. A chart reports its own title once it has loaded. */
  const titleOf = (r: Route): string | null =>
    r.view === 'device'
      ? 'Approve a device'
      : r.view === 'tokens'
        ? 'API tokens'
        : r.view === 'audio'
          ? 'Audio'
          : r.view === 'account'
            ? 'Account'
            : r.view === 'authorize'
              ? 'Connect an app'
              : null;

  let route = $state(routeOf(window.location.hash));
  let title = $state<string | null>(titleOf(routeOf(window.location.hash)));
  let reachable = $state(true);
  let session = $state<Session>(CHECKING);

  function sync(): void {
    route = routeOf(window.location.hash);
    if (route.view !== 'score') title = titleOf(route);
    window.scrollTo(0, 0);
  }

  window.addEventListener('hashchange', sync);

  // The command palette (SIB2-308) opens from every page once there is an app to search (not behind the gate).
  let paletteOpen = $state(false);
  window.addEventListener('keydown', (event) => {
    if (session.phase === 'checking' || session.phase === 'signed-out') return;
    if (chartActionFor(event, true) !== 'palette') return;
    event.preventDefault();
    paletteOpen = !paletteOpen;
  });

  onMount(() => {
    const stop = onSessionEnded(() => (session = afterUnauthenticated(session)));

    loadSession().then(
      (loaded) => {
        session = loaded;
        // Back from the sign-in round trip: put the person where they were.
        if (loaded.phase === 'signed-in') {
          let place: string | null = null;
          try {
            place = takeReturn(window.sessionStorage);
          } catch {
            // blocked storage: stay on the library
          }
          if (place !== null && place !== window.location.hash) window.location.hash = place;
        }
      },
      () => {
        // The API could not be reached. Draw the app as a local one would be: the views already have an
        // honest screen for an unreachable server, and a sign-in gate over a dead API cannot work.
        session = { phase: 'local' };
        reachable = false;
      },
    );

    return stop;
  });

  /** The account is gone, and with it the session: back to the gate, on the library. */
  function deleted(): void {
    session = { phase: 'signed-out' };
    window.location.hash = hashOf(LIBRARY);
  }

  async function leave(): Promise<void> {
    try {
      await signOut();
    } catch {
      // Still signed out as far as this tab is concerned if the request fails; the cookie, if it
      // survived, is the server's to refuse the next time.
    }
    session = { phase: 'signed-out' };
  }

  async function leaveEverywhere(): Promise<void> {
    try {
      await signOutEverywhere();
    } catch {
      // As with leave(): this tab is signed out either way; a refused request leaves the server's say.
    }
    session = { phase: 'signed-out' };
  }
</script>

<!-- First stop for the keyboard on a chart: the sheet itself, not the twenty controls before it (SIB2-344). -->
<a
  class="skip-link"
  href="#main"
  onclick={(event) => {
    const sheet = document.querySelector<HTMLElement>('.sheet');
    if (sheet === null) return;
    event.preventDefault();
    sheet.focus();
  }}>Skip to the chart</a
>

<TopBar {route} {title} {reachable} onLibrary={() => (window.location.hash = hashOf(LIBRARY))}>
  {#snippet account()}
    {#if session.phase === 'signed-in'}
      <AccountMenu account={session.account} onTokens={() => (window.location.hash = hashOf(TOKENS))} onAccount={() => (window.location.hash = hashOf(ACCOUNT))} onSignOut={leave} onSignOutEverywhere={leaveEverywhere} />
    {/if}
  {/snippet}
</TopBar>

{#if session.phase === 'ended'}
  <SessionBanner />
{/if}

{#if paletteOpen}
  <CommandPalette onclose={() => (paletteOpen = false)} />
{/if}

{#if session.phase === 'signed-out'}
  <SignInGate />
{:else if session.phase !== 'checking'}
  <main>
    {#if route.view === 'library'}
      <LibraryView onReachable={(ok) => (reachable = ok)} />
    {:else if route.view === 'audio'}
      <AudioJobs />
    {:else if route.view === 'device' || route.view === 'tokens' || route.view === 'account' || route.view === 'authorize'}
      {#if session.phase === 'signed-in' || session.phase === 'ended'}
        {#if route.view === 'device'}<DeviceApproval />{:else if route.view === 'account' && session.phase === 'signed-in'}<AccountSettings account={session.account} onDeleted={deleted} />{:else if route.view === 'account'}{:else if route.view === 'authorize'}<McpConsent params={route.params} />{:else}<TokenList />{/if}
      {:else}
        <!-- A local install has no accounts, so it has nothing to approve and no tokens to list. -->
        <section class="local">
          <p>This is a local install. It has no accounts, so there are no API tokens to approve or list, and no apps to connect.</p>
          <a href={hashOf(LIBRARY)}>Back to the library</a>
        </section>
      {/if}
    {:else}
      <!-- Keyed on the id so opening a second chart remounts rather than reusing the first one's
           loaded state. -->
      {#key route.id}
        <ScoreView
          id={route.id}
          onTitle={(loaded) => (title = loaded)}
          onReachable={(ok) => (reachable = ok)}
        />
      {/key}
    {/if}
  </main>
{/if}

<style>
  .skip-link {
    position: absolute;
    left: 8px;
    top: -48px;
    z-index: 100;
    padding: 8px 12px;
    background: var(--panel);
    color: var(--ink);
    border: 1px solid var(--rule);
    border-radius: 6px;
    font-size: 13px;
  }
  .skip-link:focus {
    top: 8px;
  }
  .local {
    display: grid;
    justify-items: start;
    gap: 12px;
    max-width: 560px;
    margin: 48px auto;
    padding: 0 16px;
    font: var(--md-sys-typescale-body-medium);
    color: var(--md-sys-color-on-surface);
  }
  .local p {
    margin: 0;
  }
  .local a {
    color: var(--md-sys-color-primary);
    font: var(--md-sys-typescale-label-large);
  }
</style>
