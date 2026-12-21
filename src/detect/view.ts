// Prva odluka: prikaz weba (računalo ili mobitel). Redom: client hints, mogućnosti, UA zadnji.
import { isMobile } from '../detect.ts';
import { resolvePlatform, type Signals } from './device-platform/index.ts';

export { resolvePlatform } from './device-platform/index.ts';

export type View = 'desktop' | 'mobile';

export function chooseView(s: Signals): View {
  const os = resolvePlatform(s);
  // Tablet je mobilni prikaz: Android tablet u hintsima javlja `mobile: false`.
  if (os === 'android' || os === 'ios') return 'mobile';
  if (s.hints) return s.hints.mobile ? 'mobile' : 'desktop';
  return isMobile(s.userAgent) ? 'mobile' : 'desktop';
}
