// @vitest-environment happy-dom
// PRE-ULAZ-D: stranica greške nosi znak „D” s ulaznog ekrana aplikacije, iznad lista, kao ukras bez teksta.
import { describe, expect, it } from 'vitest';
import { renderErrorPage, renderPage } from '../src/page.ts';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('znak D', () => {
  it('stranica greške ima znak iznad lista, skriven od čitača zaslona', () => {
    const doc = parse(renderErrorPage({ script: '', css: '' }));
    const znak = doc.querySelector('img.znak');
    expect(znak?.getAttribute('src')).toBe('/favicon.svg');
    expect(znak?.getAttribute('alt')).toBe('');
    expect(znak?.nextElementSibling?.matches('main.sheet')).toBe(true);
    // Naziv ostaje u listu, jedan h1.
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
  });

  it('404 iz rute nepoznate putanje ima isti znak iznad lista', async () => {
    const { GET } = await import('../app/(ulaz)/stranica-ne-postoji/route.ts');
    const doc = parse(await (await GET()).text());
    const znak = doc.querySelector('img.znak');
    expect(znak?.getAttribute('src')).toBe('/favicon.svg');
    expect(znak?.getAttribute('alt')).toBe('');
    expect(znak?.nextElementSibling?.matches('main.sheet')).toBe(true);
  });

  it('prvi ekran ostaje bez znaka', () => {
    expect(parse(renderPage({ script: '', css: '' })).querySelector('img.znak')).toBeNull();
  });
});
