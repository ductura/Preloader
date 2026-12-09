// Ulaz do daljnjega (Daniel, 9. 12. 2026.): ductura.org prikazuje samo stranicu „Uskoro!”, na cijeloj domeni.
// Kod preusmjerivača (PreloaderMain, choice, client-context) i rewriteovi usluga ostaju u repou, samo isključeni.
// Vraćanje: `DUCTURA_ULAZ=puni` pri izgradnji (`next build`); bez varijable (ili s drugom vrijednošću) vrijedi „Uskoro!”.

/** Točno `puni` isključuje „Uskoro!”; sve ostalo, i prazna vrijednost, drži stranicu. */
export function comingSoon(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env['DUCTURA_ULAZ'] !== 'puni';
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
