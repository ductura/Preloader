// `pnpm e2e`: prvo „Uskoro!” (izgradnja uz `DUCTURA_ULAZ=uskoro`, e2e/uskoro), zatim stari ulaz i matrica uz `DUCTURA_ULAZ=puni`
// u zasebnom izlaznom direktoriju (`.next-puni`), da `.next` ostane izgradnja koja ide na produkciju.
import { spawnSync } from 'node:child_process';

const NEXT = ['exec', 'next', 'build'];
const full = { ...process.env, DUCTURA_ULAZ: 'puni', DUCTURA_DIST: '.next-puni' };
const base = { ...process.env, DUCTURA_ULAZ: 'uskoro' };
delete base['DUCTURA_DIST'];

const steps = [
  [base, NEXT],
  [base, ['exec', 'playwright', 'test', '-c', 'e2e/uskoro/playwright.config.ts']],
  [full, NEXT],
  [full, ['exec', 'playwright', 'test', '-c', 'e2e/matrix/playwright.config.ts']],
  [full, ['exec', 'playwright', 'test', '-c', 'e2e/vs2/playwright.ci.config.ts']],
];

for (const [env, args] of steps) {
  const run = spawnSync('pnpm', args, { env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
