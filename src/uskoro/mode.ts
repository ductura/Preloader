// Ulaz do daljnjega (Daniel, 9. 12. 2026.): ductura.org prikazuje samo stranicu „Uskoro!”, na cijeloj domeni.
// Kod preusmjerivača (PreloaderMain, choice, client-context) i rewriteovi usluga ostaju u repou, samo isključeni.
// „Uskoro!” vrijedi samo za produkcijsku izgradnju (`VERCEL_ENV=production`) ili uz izričit `DUCTURA_ULAZ=uskoro`.
// Svaka druga izgradnja (Vercel preview, staging, `pnpm sve`, `pnpm dev`, sistem e2e) daje puni ulaz.
// `DUCTURA_ULAZ=puni` uvijek pobjeđuje (i nad `uskoro` i nad produkcijom).

/** Redoslijed: `puni` → puni ulaz; `uskoro` → „Uskoro!”; inače „Uskoro!” samo na Vercel produkciji. */
export function comingSoon(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const flag = env['DUCTURA_ULAZ'];
  if (flag === 'puni') return false;
  if (flag === 'uskoro') return true;
  return env['VERCEL_ENV'] === 'production';
}

/** Stranica na koju se prepisuje svaka adresa (`pages/uskoro.tsx`). */
export const USKORO_PAGE = '/uskoro';

/** Rewriteovi za cijelu domenu: `/` i svaka druga putanja daju stranicu, osim Nextovih resursa i favicona. */
export function uskoroRewrites(): { source: string; destination: string }[] {
  return [
    { source: '/', destination: USKORO_PAGE },
    { source: '/:path((?!_next/|favicon\\.svg$).*)', destination: USKORO_PAGE },
  ];
}
