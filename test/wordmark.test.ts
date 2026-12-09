// @vitest-environment happy-dom
// QA-JAVNA-TEKST: naziv „Ductura” na /ulaz i na stranici greške ne smije se razdvojiti („Ductur a”).
import { describe, expect, it } from 'vitest';
import { renderErrorPage, renderPage } from '../src/page.ts';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('wordmark', () => {
  it.each([
    ['ulaz', () => renderPage({ script: '', css: '' }), 'h1.brand'],
    ['greška', () => renderErrorPage({ script: '', css: '' }), 'p.brand'],
  ])('%s: naziv je cijela riječ za pristupačno stablo i tekst', (_name, render, selector) => {
    const el = parse(render()).querySelector(selector);
    expect(el).not.toBeNull();
    expect(el?.getAttribute('aria-label')).toBe('Ductura');
    expect(el?.textContent).toBe('Ductura');
    // Završno slovo je samo ukras boje: skriveno od pristupačnog stabla, bez razmaka oko njega.
    expect(el?.innerHTML).toBe('Ductur<span aria-hidden="true">a</span>');
  });
});
