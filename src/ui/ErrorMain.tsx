// Stranica greške (DAN-935-2): bez skripte opći tekst; skripta (`src/errors/main.ts`) prema `?status=`
// upisuje tekst stanja. 404 (`pages/404.tsx`) odmah prikazuje `notFound`, bez skripte.
import { Wordmark } from './Wordmark.tsx';
import { errorActionOf, errorCodeOf, LOGIN_PATH } from '../errors/view.ts';
import { errorText, text } from '../text.ts';

export function ErrorMain({ textKey = 'general' }: { textKey?: keyof typeof errorText }) {
  const { title, body } = errorText[textKey];
  // Bez skripte (404, 500) broj i radnja dolaze iz istog ključa; „Pokušajte ponovno” tada ponovno učitava adresu.
  const code = errorCodeOf(textKey);
  const action = errorActionOf(textKey);
  // PRE-ULAZ-D: znak „D” s ulaznog ekrana aplikacije stoji iznad teksta, kao na greškama same aplikacije. Ukras je
  // (naziv je u tekstu), pa ima prazan alt. Ostaje slika: rub (CSP) ne poslužuje stranicu s ugrađenim SVG-om.
  return (
    <>
      <img className="znak" src="/favicon.svg" alt="" width="112" height="112" />
      <main className="sheet">
        <Wordmark />
        <p id="error-code" className="kod" hidden={!code}>{code ? `${text.errorCode} ${code}` : ''}</p>
        <h1 id="error-title">{title}</h1>
        <p id="error-body" className="lead">{body}</p>
        <p><a className="button" href={action === 'login' ? LOGIN_PATH : action === 'retry' ? '' : '/'}>{text[action]}</a></p>
        <p id="error-home" className="natrag" hidden={action === 'home'}><a href="/">{text.home}</a></p>
      </main>
    </>
  );
}
