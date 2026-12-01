// F4-PRE-HOST: prije objave na ductura.org (D1, plan §1c i faza 4) izvršni kod
// Preloadera ne smije imati rezerviranih `.invalid` hostova. Izmišljeni hostovi
// u testovima, fixtureima i lokalnim uputama (`*.example.invalid`) su namjerni i
// ovdje se ne gledaju.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { safeReturnTo } from '../src/sign-in/index.ts';

const ROOTS = ['src', 'app', 'pages', 'deploy', 'next.config.ts', 'vercel.json'];
const CODE = /\.(?:[cm]?[jt]sx?|json|css|html)$/;
const TEST = /\.test\.[cm]?[jt]sx?/;
const FIXTURE = /(?:^|[/\\])fixtures?(?:[/\\]|$)/;

/** Every host in the text whose last label is the reserved `invalid` TLD (RFC 2606). */
export const invalidHosts = (text: string): string[] =>
  [...text.normalize('NFKC').matchAll(/(?<![\p{L}\p{N}_-])(?:[\p{L}\p{N}-]+\.)+invalid(?![\p{L}\p{N}_.-]*[\p{L}\p{N}_-])/giu)]
    .map((m) => m[0]);

const files = (path: string): string[] => {
  if (FIXTURE.test(path)) return [];
  if (statSync(path).isFile()) return CODE.test(path) && !TEST.test(path) ? [path] : [];
  return readdirSync(path).flatMap((name) => (name === 'node_modules' ? [] : files(join(path, name))));
};

describe('invalidHosts', () => {
  it.each([
    "const BASE = 'https://ductus.invalid';",
    'https://paketi.example.invalid/proba.dmg',
    'HTTPS://API.EXAMPLE.INVALID:8443/x',
    '"//x.invalid"',
    'host: ductus．invalid',
  ])('finds a reserved host in %j', (text) => {
    expect(invalidHosts(text)).toHaveLength(1);
  });

  it.each([
    'https://ductura.org/api/v1/auth/callback',
    'throw new Error("createTextAnchor: invalid range")',
    'code: "SOURCE_URL_INVALID"',
    'x.invalidate()',
    'https://invalid.ductura.org/',
  ])('ignores %j', (text) => {
    expect(invalidHosts(text)).toEqual([]);
  });
});

describe('izvršni kod nema .invalid hostova (F4-PRE-HOST)', () => {
  const scanned = ROOTS.flatMap(files);

  it('pregledava izvorni kod, stranice i rub', () => {
    expect(scanned).toContain(join('src', 'sign-in', 'return-to.ts'));
    expect(scanned).toContain('next.config.ts');
    expect(scanned).toContain(join('deploy', 'edge', 'index.ts'));
  });

  it.each([
    ['deploy/edge/fixtures/sample.ts', 'deploy/edge/fixture/sample.ts', 'deploy/edge/fixtures-helper.ts'],
    ['deploy\\edge\\fixtures\\sample.ts', 'deploy\\edge\\fixture\\sample.ts', 'deploy\\edge\\fixtures-helper.ts'],
  ])('izuzima fixture direktorije u %s', (plural, singular, source) => {
    expect(FIXTURE.test(plural)).toBe(true);
    expect(FIXTURE.test(singular)).toBe(true);
    expect(FIXTURE.test(source)).toBe(false);
  });

  it('preskače postojeći fixture direktorij', () => {
    expect(files(join('test', 'fixtures'))).toEqual([]);
  });

  it.each(scanned)('%s', (file) => {
    expect(invalidHosts(readFileSync(file, 'utf8'))).toEqual([]);
  });
});

describe('povratna adresa ostaje na ductura.org', () => {
  it.each(['https://ductura.org/rad', 'https://ductura.org.zlo.test/', '//ductura.org/rad', 'https://ductus.invalid/rad'])(
    'apsolutni %j daje zadani povratak',
    (value) => {
      expect(safeReturnTo(value)).toBe('/');
    },
  );

  it('putanja aplikacije se zadržava', () => {
    expect(safeReturnTo('/app/web/?x=1#y')).toBe('/app/web/?x=1#y');
    expect(new URL(safeReturnTo('/app/web/'), 'https://ductura.org').origin).toBe('https://ductura.org');
  });
});
