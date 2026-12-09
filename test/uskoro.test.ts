// „Uskoro!” (ULAZ-USKORO): zastavica, rewriteovi cijele domene i znak. Stvarnu stranicu kroz `next build` i
// `next start` provjerava test/uskoro-start.test.ts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, test } from 'vitest';
import nextConfig from '../next.config.ts';
import { comingSoon, uskoroRewrites } from '../src/uskoro/mode.ts';
import { DucturaMark, MARK_STROKES } from '../src/uskoro/mark.tsx';
import { uskoroText } from '../src/text.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Next odabire rewrite iz `source` istim path-to-regexp pravilom; ovdje samo oblik `/:path(<regex>)`. */
function matches(source: string, path: string): boolean {
  const m = /^\/:path\((.*)\)$/.exec(source);
  if (m) return new RegExp(`^/(${m[1]})$`).test(path);
  return source === path;
}
const target = (path: string) => uskoroRewrites().find((r) => matches(r.source, path))?.destination ?? null;

describe('zastavica', () => {
  test.each([
    [{ VERCEL_ENV: 'production' }, true],
    [{ VERCEL_ENV: 'preview' }, false],
    [{ VERCEL_ENV: 'development' }, false],
    [{}, false],
    [{ DUCTURA_ULAZ: '' }, false],
    [{ DUCTURA_ULAZ: '', VERCEL_ENV: 'production' }, true],
    [{ DUCTURA_ULAZ: 'puni', VERCEL_ENV: 'production' }, false],
    [{ DUCTURA_ULAZ: 'uskoro', VERCEL_ENV: 'preview' }, true],
    [{ DUCTURA_ULAZ: 'uskoro' }, true],
    [{ DUCTURA_ULAZ: 'PUNI', VERCEL_ENV: 'production' }, true],
    [{ DUCTURA_ULAZ: 'puni' }, false],
  ])(
    '%j: uskoro=%s',
    (env, expected) => expect(comingSoon(env)).toBe(expected),
  );
});

describe('rewriteovi cijele domene', () => {
  test.each(['/', '/app/web/', '/admin/prijava', '/preuzimanje', '/api/v1/me', '/api/v1', '/ulaz', '/greska.html', '/favicon.ico', '/a/b/c', '/Ulaz', '/_nexty'])(
    '%s daje stranicu',
    (path) => expect(target(path)).toBe('/uskoro'),
  );
  test.each(['/_next/static/x.js', '/_next/data/b/x.json', '/favicon.svg'])('%s ostaje Nextov resurs', (path) => expect(target(path)).toBeNull());

  test('next.config.ts: zadano su samo ti rewriteovi, bez usluga i bez fallbacka', async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      INSTITUTION_SERVER_URL: 'https://api.example.test',
      INSTITUTION_FRONT_URL: 'https://front.example.test',
      APLICATION_FRONT_URL: 'https://admin.example.test',
    });
    process.env['DUCTURA_ULAZ'] = 'uskoro';
    try {
      const rewrites = await nextConfig.rewrites?.();
      expect(rewrites).toEqual({ beforeFiles: uskoroRewrites(), afterFiles: [], fallback: [] });
      expect(JSON.stringify(rewrites)).not.toContain('example.test');
      expect(await nextConfig.headers?.()).toEqual([]);
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  });

  test('Vercel produkcija bez zastavice daje „Uskoro!”, preview daje puni ulaz', async () => {
    const saved = { ...process.env };
    delete process.env['DUCTURA_ULAZ'];
    try {
      process.env['VERCEL_ENV'] = 'production';
      expect(await nextConfig.rewrites?.()).toEqual({ beforeFiles: uskoroRewrites(), afterFiles: [], fallback: [] });
      process.env['VERCEL_ENV'] = 'preview';
      expect(JSON.stringify(await nextConfig.rewrites?.())).toContain('/ulaz');
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  });

  test('DUCTURA_ULAZ=puni vraća rewriteove usluga', async () => {
    const saved = process.env['DUCTURA_ULAZ'];
    process.env['DUCTURA_ULAZ'] = 'puni';
    try {
      const rewrites = await nextConfig.rewrites?.();
      expect(rewrites).not.toBeInstanceOf(Array);
      expect(JSON.stringify(rewrites)).toContain('/ulaz');
      expect((await nextConfig.headers?.())?.length).toBe(1);
    } finally {
      if (saved === undefined) delete process.env['DUCTURA_ULAZ'];
      else process.env['DUCTURA_ULAZ'] = saved;
    }
  });
});

describe('znak', () => {
  const html = renderToStaticMarkup(createElement(DucturaMark));
  test('isti viewBox i potezi kao DucturaMark u WEB-u', () => {
    expect(html).toContain('viewBox="0 0 120 120"');
    expect(html).toContain('aria-hidden="true"');
    expect(MARK_STROKES.map((s) => `${s.d}|${s.stroke}|${s.strokeWidth}`)).toEqual([
      'M38 22 V98|#faf9f5|40',
      'M38 22 C104 22 104 98 38 98|#faf9f5|40',
      'M38 22 C104 22 104 98 38 98|#c8aa6e|24',
      'M38 22 V98|#8fb0e0|24',
      'M38 22 V48|#8fb0e0|24',
      'M38 98 C60 98 76 94 86 84|#c8aa6e|24',
    ]);
    for (const s of MARK_STROKES) expect(html).toContain(`d="${s.d}" stroke="${s.stroke}" stroke-width="${s.strokeWidth}"`);
  });

  test('favicon je isti znak', () => {
    const svg = readFileSync(`${root}public/favicon.svg`, 'utf8');
    expect(svg).toContain('viewBox="0 0 120 120"');
    const paths = [...svg.matchAll(/<path d="([^"]+)" stroke="([^"]+)" stroke-width="(\d+)"(?: opacity="([^"]+)")?\/>/g)];
    expect(paths.map((m) => `${m[1]}|${m[2]}|${m[3]}|${m[4] ?? ''}`)).toEqual(
      MARK_STROKES.map((s) => `${s.d}|${s.stroke}|${s.strokeWidth}|${'opacity' in s ? s.opacity : ''}`),
    );
  });
});

test('tekst je samo naslov Uskoro!', () => {
  expect(uskoroText).toEqual({ title: 'Ductura', heading: 'Uskoro!' });
});
