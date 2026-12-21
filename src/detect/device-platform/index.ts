// Ulaz u odluke: samo zatvoren skup signala iz preglednika, bez otiska preglednika.

/** Client hints niske entropije (`navigator.userAgentData`). */
export interface ClientHints {
  readonly mobile: boolean;
  readonly platform: string;
}

/** Sve što odluke smiju znati o okruženju. Ništa drugo ne ulazi. */
export interface Signals {
  readonly userAgent: string;
  readonly hints?: ClientHints | undefined;
  readonly legacyPlatform?: string | undefined;
  readonly maxTouchPoints?: number | undefined;
}

/** Dio `navigator` objekta koji se čita; `userAgentData` nije u svim preglednicima. */
export interface NavigatorLike {
  readonly userAgent?: string;
  readonly platform?: string;
  readonly maxTouchPoints?: number;
  readonly userAgentData?: unknown;
}

function readHints(data: unknown): ClientHints | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const { mobile, platform } = data as Record<string, unknown>;
  return typeof mobile === 'boolean' && typeof platform === 'string' ? { mobile, platform } : undefined;
}

/** Čita signale iz preglednika i propušta samo dopuštena polja ispravnog tipa. */
export function signalsFrom(nav: NavigatorLike, readLegacyPlatform = true): Signals {
  const touch = nav.maxTouchPoints;
  return {
    userAgent: typeof nav.userAgent === 'string' ? nav.userAgent : '',
    hints: readHints(nav.userAgentData),
    ...(readLegacyPlatform && typeof nav.platform === 'string' && nav.platform ? { legacyPlatform: nav.platform } : {}),
    maxTouchPoints: typeof touch === 'number' && Number.isFinite(touch) && touch >= 0 ? touch : undefined,
  };
}

export type Os = 'android' | 'ios' | 'windows' | 'macos' | 'linux' | 'other';

export function detectOs(ua = ''): Os {
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Windows NT/i.test(ua)) return 'windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'macos';
  if (/Linux|X11/i.test(ua)) return 'linux';
  return 'other';
}

/** Only a fallback for browsers that do not report an OS in hints or their user agent. */
function osFromLegacyPlatform(platform = ''): Os {
  if (/^(iPhone|iPad|iPod)/i.test(platform)) return 'ios';
  if (/^Win/i.test(platform)) return 'windows';
  if (/^Mac/i.test(platform)) return 'macos';
  if (/^Linux/i.test(platform)) return 'linux';
  return 'other';
}

const HINT_PLATFORMS: Readonly<Record<string, Os>> = {
  android: 'android',
  ios: 'ios',
  windows: 'windows',
  macos: 'macos',
  linux: 'linux',
  'chrome os': 'linux',
  'chromium os': 'linux',
};

/** iPadOS u desktop načinu šalje UA Maca; pravi Mac nema više dodirnih točaka. */
const isTouchMac = (s: Signals): boolean => (s.maxTouchPoints ?? 0) > 1;

/** Sustav iz signala; client hints pobjeđuju UA kad se ne slažu. */
export function resolvePlatform(s: Signals): Os {
  const hint = s.hints?.platform.trim().toLowerCase() ?? '';
  const hinted = Object.prototype.hasOwnProperty.call(HINT_PLATFORMS, hint) ? HINT_PLATFORMS[hint] : undefined;
  const reported = hinted ?? detectOs(s.userAgent);
  const os = reported === 'other' ? osFromLegacyPlatform(s.legacyPlatform) : reported;
  return os === 'macos' && isTouchMac(s) ? 'ios' : os;
}
