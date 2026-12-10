// Stranica greške (DAN-935-2): bez skripte opći tekst; skripta (`src/errors/main.ts`) prema `?status=`
// upisuje tekst stanja. 404 (`pages/404.tsx`) odmah prikazuje `notFound`, bez skripte.
import { Wordmark } from './Wordmark.tsx';
import { errorText, text } from '../text.ts';

export function ErrorMain({ textKey = 'general' }: { textKey?: keyof typeof errorText }) {
  const { title, body } = errorText[textKey];
  // PRE-ULAZ-D: znak „D” s ulaznog ekrana aplikacije stoji iznad lista, kao na greškama same aplikacije. Ukras je
  // (naziv je u listu), pa nema alt teksta; datoteka je favicon, ne ugrađeni SVG, da stranica ostane u proračunu.
  return (
    <>
      <img className="znak" src="/favicon.svg" alt="" width="56" height="56" />
      <main className="sheet">
        <Wordmark />
        <h1 id="error-title">{title}</h1>
        <p id="error-body" className="lead">{body}</p>
        <p><a className="button" href="/">{text.home}</a></p>
      </main>
    </>
  );
}
