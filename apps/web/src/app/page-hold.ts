type Hold = { path: string; isNeeded: () => boolean; ask: (leave: () => void) => void };
let hold: Hold | undefined;

/**
 * Asks before the page is left while `isNeeded`, by whatever way. `ask` gets what continues.
 * Returns how to stop that.
 */
export function holdPage(isNeeded: Hold['isNeeded'], ask: Hold['ask']): () => void {
  const mine: Hold = { path: window.location.pathname + window.location.search, isNeeded, ask };
  hold = mine;
  return () => {
    if (hold === mine) hold = undefined;
  };
}

/** Does something that takes the page away, right now or after its question was answered. */
export function leavePage(leave: () => void): void {
  if (!hold?.isNeeded()) return leave();
  hold.ask(() => {
    hold = undefined;
    leave();
  });
}

function onPopState(event: PopStateEvent): void {
  if (!hold?.isNeeded()) return;
  event.stopImmediatePropagation();
  // The address has changed already. This puts it back, one step after where the person wants to go.
  window.history.pushState({}, '', hold.path);
  leavePage(() => window.history.back());
}
function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (hold?.isNeeded()) event.preventDefault();
}

// The router imports this file, so it hears of this before anybody who follows the address does.
// Tests that run without a page import the router too.
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', onPopState);
  window.addEventListener('beforeunload', onBeforeUnload);
}
