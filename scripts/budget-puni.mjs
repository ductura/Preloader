// `pnpm budget`: proračun veličine mjeri stari ulaz (index, greska, preuzimanje), koji je do daljnjega isključen
// zastavicom `DUCTURA_ULAZ` (src/uskoro/mode.ts). Zato ga gradi uz `puni` u zasebnom direktoriju `.next-puni`,
// a `.next` (izgradnja za produkciju, „Uskoro!”) ostaje netaknut.
import { spawnSync } from 'node:child_process';

const env = { ...process.env, DUCTURA_ULAZ: 'puni', DUCTURA_DIST: '.next-puni' };
const shell = process.platform === 'win32';
for (const [command, args] of [
  ['pnpm', ['exec', 'next', 'build']],
  [process.execPath, ['test/downloads/budget.ts']],
]) {
  const run = spawnSync(command, args, { env, stdio: 'inherit', shell: shell && command === 'pnpm' });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
