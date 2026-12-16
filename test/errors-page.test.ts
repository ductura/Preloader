// @vitest-environment happy-dom
// DAN-935-2: stranica greške prikazuje tekst iz `errorText` za svaki unos kataloga; nepoznato daje opću stranicu.
import catalog from '@ductura/contracts/errors/catalog.json' with { type: 'json' };
import { describe, expect, it } from 'vitest';
import { LOGIN_PATH, errorActionOf, errorCodeOf, errorInputFrom, errorViewFor, retryTarget, showError, type ErrorOrigin } from '../src/errors/index.ts';
import { renderErrorPage } from '../src/page.ts';
import { errorText, text } from '../src/text.ts';

type Key = keyof typeof errorText;

/** Upit prolazi parser URL-a kao u pregledniku; skripta vidi samo `location.search`. */
const searchOf = (q: string) => new URL(`https://ductura.test/greska.html${q}`).search;
const query = (status: string) => `?status=${encodeURIComponent(status)}`;

function visit(q: string) {
  const doc = new DOMParser().parseFromString(renderErrorPage({ script: '', css: '' }), 'text/html');
  const key = showError(doc, searchOf(q));
  return { doc, key };
}

function expectShown(search: string, key: Key) {
  const { doc, key: shown } = visit(search);
  expect(shown, search).toBe(key);
  expect(doc.querySelector('h1')?.textContent, search).toBe(errorText[key].title);
  expect(doc.getElementById('error-body')?.textContent, search).toBe(errorText[key].body);
  expect(doc.title, search).toBe(`${errorText[key].title} · Ductura`);
}

describe('stranica greške: nepoznat ulaz daje opću stranicu', () => {
  const raw = [
    '', '?status', '?status=', '?other=404', '?Status=404', '?status=999&status=404', '?status=404;x',
    '?status=%', '?status=%E0%A4%A', '?status=%34%30%34%00', '?status=session_expired%00', '?status=%2B404',
  ];
  const values = [
    '0404', '4040', '40', '+404', '4e2', '0x194', '404.0', '٤٠٤', '４０４',
    '404 ', ' 404', '404\r\n', '404\n', '404\t', '404 ', '404\u007f', '404 ', '404 ',
    'OFFLINE', 'offline ', 'session_expired ', 'Session_expired', 'general', 'notFound',
    'toString', '__proto__', 'constructor', 'hasOwnProperty', '000', '040', '200', '418', '501',
  ];

  it.each(raw)('%j', (search) => expectShown(search, 'general'));
  it.each(values)('status=%j', (status) => expectShown(query(status), 'general'));

});

describe('stranica greške: svaki unos kataloga', () => {
  it.each(catalog.errors)('$status $code', ({ status, code, messageKey }) => {
    const input = code === 'session_expired' ? code : String(status);
    expectShown(query(input), messageKey.split('.').at(-1) as Key);
  });

  it('401 bez koda je prijava, kod session_expired je istek', () => {
    expectShown('?status=401', 'unauthenticated');
    expectShown('?status=session_expired', 'sessionExpired');
  });

  it('offline ima vlastiti tekst', () => expectShown('?status=offline', 'offline'));

  it('kodirane znamenke i prvi od dva parametra su namjerno ulaz', () => {
    expectShown('?status=%34%30%34', 'notFound');
    expectShown('?status=404&status=999', 'notFound');
  });

  it('nekodirani tab, CR, LF i rubni razmaci ne dolaze do stranice (parser URL-a ih uklanja)', () => {
    expect(searchOf('?status=4\t0\r\n4 ')).toBe('?status=404');
    expect(searchOf('?status=404%0A')).toBe('?status=404%0A');
    expectShown('?status=404%0A', 'general');
  });

  it('broj greške stoji iznad naslova samo kad stanje ima HTTP status', () => {
    for (const [q, shown] of [['?status=404', 'Greška 404'], ['?status=503', 'Greška 503'], ['?status=401', 'Greška 401']] as const) {
      const code = visit(q).doc.getElementById('error-code');
      expect(code?.textContent, q).toBe(shown);
      expect(code?.hidden, q).toBe(false);
    }
    for (const q of ['', '?status=offline', '?status=session_expired', '?status=418', '?status=999']) {
      const code = visit(q).doc.getElementById('error-code');
      expect(code?.textContent, q).toBe('');
      expect(code?.hidden, q).toBe(true);
    }
  });

  it('gumb ovisi o grešci: prijava, ponovni pokušaj ili početna', () => {
    const buttonOf = (q: string, origin?: ErrorOrigin) => {
      const doc = new DOMParser().parseFromString(renderErrorPage({ script: '', css: '' }), 'text/html');
      showError(doc, searchOf(q), origin);
      return { button: doc.querySelector('a.button'), home: doc.getElementById('error-home') };
    };
    for (const q of ['?status=401', '?status=session_expired']) {
      const { button, home } = buttonOf(q);
      expect(button?.textContent, q).toBe(text.login);
      expect(button?.getAttribute('href'), q).toBe(LOGIN_PATH);
      expect(home?.hidden, q).toBe(false);
    }
    const origin = { href: 'https://ductura.test/greska.html?status=503', referrer: 'https://ductura.test/aplikacija/zadaci?x=1' };
    for (const q of ['?status=408', '?status=429', '?status=500', '?status=502', '?status=503', '?status=504', '?status=offline']) {
      const { button, home } = buttonOf(q, origin);
      expect(button?.textContent, q).toBe(text.retry);
      expect(button?.getAttribute('href'), q).toBe('/aplikacija/zadaci?x=1');
      expect(home?.hidden, q).toBe(false);
      expect(home?.querySelector('a')?.getAttribute('href'), q).toBe('/');
    }
    for (const q of ['', '?status=400', '?status=403', '?status=404', '?status=418']) {
      const { button, home } = buttonOf(q, origin);
      expect(button?.textContent, q).toBe(text.home);
      expect(button?.getAttribute('href'), q).toBe('/');
      expect(home?.hidden, q).toBe(true);
    }
  });

  it('errorActionOf i errorCodeOf pokrivaju svaki tekst', () => {
    for (const key of Object.keys(errorText) as Key[]) {
      expect(['home', 'login', 'retry'], key).toContain(errorActionOf(key));
      const code = errorCodeOf(key);
      if (code !== undefined) expect(errorViewFor(code), key).toBe(key);
    }
    expect(errorCodeOf('sessionExpired')).toBeUndefined();
    expect(errorCodeOf('offline')).toBeUndefined();
    expect(errorCodeOf('general')).toBeUndefined();
  });

  it('ponovni pokušaj vodi samo na isti izvor, nikad na stranicu greške ni na tuđu adresu', () => {
    const here = 'https://ductura.test/greska.html?status=503';
    expect(retryTarget({ href: here, referrer: 'https://ductura.test/aplikacija/rad/7?a=b#c' })).toBe('/aplikacija/rad/7?a=b');
    expect(retryTarget({ href: here, referrer: '' })).toBe('/');
    expect(retryTarget({ href: here, referrer: 'nije adresa' })).toBe('/');
    expect(retryTarget({ href: here, referrer: 'https://zlo.test/aplikacija' })).toBe('/');
    expect(retryTarget({ href: here, referrer: 'https://ductura.test/greska?status=500' })).toBe('/');
    expect(retryTarget({ href: here, referrer: 'javascript:alert(1)' })).toBe('/');
    // Rub poslužuje stranicu greške na adresi koja nije uspjela: ponovni pokušaj je ta ista adresa.
    expect(retryTarget({ href: 'https://ductura.test/api/v1/me?x=1', referrer: '' })).toBe('/api/v1/me?x=1');
    expect(retryTarget({ href: 'https://ductura.test//zlo.test/a', referrer: '' })).toBe('/');
  });

  it('errorInputFrom: broj samo za točno tri ASCII znamenke', () => {
    expect(errorInputFrom('?status=503')).toBe(503);
    expect(errorInputFrom('?status=503%0A')).toBe('503\n');
    expect(errorInputFrom('')).toBe('');
  });
});
