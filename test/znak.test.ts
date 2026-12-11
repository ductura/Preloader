// @vitest-environment happy-dom
// PRE-ULAZ-D: stranica greške nosi znak „D” s ulaznog ekrana aplikacije, iznad lista, kao ukras bez teksta.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderErrorPage, renderPage } from '../src/page.ts';
import { text } from '../src/text.ts';
import { ErrorMain } from '../src/ui/ErrorMain.tsx';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('znak D', () => {
  it('stranica greške ima znak iznad lista, skriven od čitača zaslona', () => {
    const doc = parse(renderErrorPage({ script: '', css: '' }));
    const znak = doc.querySelector('img.znak');
    expect(znak?.getAttribute('src')).toBe('/favicon.svg');
    expect(znak?.getAttribute('alt')).toBe('');
    // Rub (CSP) odbija stranicu s ugrađenim SVG-om, pa znak mora ostati slika.
    expect(doc.querySelector('svg')).toBeNull();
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
    expect(doc.querySelector('svg')).toBeNull();
    expect(znak?.nextElementSibling?.matches('main.sheet')).toBe(true);
    // Bez skripte: broj 404 iznad naslova i poveznica na početnu.
    expect(doc.getElementById('error-code')?.textContent).toBe('Greška 404');
    expect(doc.querySelector('a.button')?.getAttribute('href')).toBe('/');
  });

  it('500 bez skripte: broj, „Pokušajte ponovno” kao prava poveznica koja ponovno učitava adresu, i put na početnu', () => {
    const doc = parse(renderToStaticMarkup(createElement(ErrorMain, { textKey: 'internal' })));
    expect(doc.getElementById('error-code')?.textContent).toBe('Greška 500');
    const gumb = doc.querySelector('a.button');
    expect(gumb?.textContent).toBe(text.retry);
    expect(gumb?.getAttribute('href')).toBe('');
    expect(doc.querySelector('#error-home:not([hidden]) a')?.getAttribute('href')).toBe('/');
  });

  it('prvi ekran ostaje bez znaka', () => {
    expect(parse(renderPage({ script: '', css: '' })).querySelector('.znak')).toBeNull();
  });
});
