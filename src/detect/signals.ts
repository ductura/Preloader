import { signalsFrom as browserSignals, type NavigatorLike, type Signals } from './device-platform/index.ts';

export type { ClientHints, NavigatorLike, Signals } from './device-platform/index.ts';

/** Routing keeps the same collected inputs; the web UI can also use the legacy fallback. */
export function signalsFrom(nav: NavigatorLike): Signals {
  return browserSignals(nav, false);
}
