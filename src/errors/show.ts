// Prikaz stanja greške na stranici `greska.html` (DAN-935-2). Ulaz je samo `?status=` iz adrese.
import { errorText, text } from '../text.ts';
import { errorActionOf, errorCodeOf, errorViewFor, LOGIN_PATH, type ErrorTextKey } from './view.ts';

/** Broj samo za točno tri ASCII znamenke; sve ostalo ostaje niz, pa nepoznat ulaz daje opći prikaz. */
export function errorInputFrom(search: string): number | string {
  const value = new URLSearchParams(search).get('status') ?? '';
  return /^[0-9]{3}$/.test(value) ? Number(value) : value;
}

/** Odakle je osoba došla i gdje je sada; iz toga se računa kamo vodi „Pokušajte ponovno”. */
export type ErrorOrigin = { href: string; referrer: string };

const isErrorPage = (url: URL) => /^\/greska(\.html)?$/.test(url.pathname);

/**
 * Kamo vodi ponovni pokušaj: na stranicu s koje je osoba došla ako je na istom izvoru; inače na trenutačnu adresu
 * (rub poslužuje stranicu greške na adresi koja nije uspjela). Sama stranica greške nije cilj: tada početna.
 * Vraća samo putanju i upit, nikad drugi izvor.
 */
export function retryTarget({ href, referrer }: ErrorOrigin): string {
  const here = new URL(href);
  let from: URL | undefined;
  try {
    from = new URL(referrer);
  } catch {
    from = undefined;
  }
  const target = from && from.origin === here.origin && !isErrorPage(from) ? from : isErrorPage(here) ? undefined : here;
  // Putanja koja počinje s dvije kose crte preglednik bi čitao kao drugi izvor.
  return target && !target.pathname.startsWith('//') ? target.pathname + target.search : '/';
}

/** Upisuje naslov, tekst, broj i radnju stanja iz `errorText`; vraća prikazani ključ. */
export function showError(doc: Document, search: string, origin?: ErrorOrigin): ErrorTextKey {
  const key = errorViewFor(errorInputFrom(search));
  const { title, body } = errorText[key];
  const heading = doc.getElementById('error-title');
  const paragraph = doc.getElementById('error-body');
  if (heading) heading.textContent = title;
  if (paragraph) paragraph.textContent = body;
  doc.title = `${title} · Ductura`;

  const code = errorCodeOf(key);
  const number = doc.getElementById('error-code');
  if (number) {
    number.textContent = code ? `${text.errorCode} ${code}` : '';
    number.hidden = !code;
  }

  const action = errorActionOf(key);
  const button = doc.querySelector<HTMLAnchorElement>('a.button');
  if (button && action !== 'home') {
    button.textContent = text[action];
    button.setAttribute('href', action === 'login' ? LOGIN_PATH : origin ? retryTarget(origin) : '');
  }
  const home = doc.getElementById('error-home');
  if (home) home.hidden = action === 'home';
  return key;
}
