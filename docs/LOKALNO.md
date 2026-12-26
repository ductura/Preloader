# Ductura lokalno: cijeli tok na jednom računalu

Ugovor toka prijave i instance je Ductus #2028, komentar 6993786629 (§1 portovi i rute, §2 provisioning, §3 tok u pregledniku). Ovaj dokument opisuje kako ga pokrenuti lokalno. Preglednik koristi samo jedno podrijetlo, **http://localhost:8000**. Pravi rubni proxy u produkciji je zaseban korak (P-0.10).

## 1. Što treba

- Node.js 24 ili noviji i pnpm (`corepack enable` ili `npm install --global pnpm`).
- PostgreSQL 16 ili noviji (produkcija je 17) na ovom računalu, na jedan od dva načina:
  - `DATABASE_URL` sa superkorisnikom, na `localhost`, `127.0.0.1` ili `[::1]` (npr. `postgres://postgres:<lozinka>@localhost:5432/postgres`); baza u adresi se zanemaruje;
  - ili Docker i `pnpm sve --docker`: skripta pokrene (ili ponovno upotrijebi) kontejner `ductura-lokalno-postgres` sa slikom `postgres:17` na `127.0.0.1:54320`. Lozinka kontejnera je javna i samo lokalna (`ductura-lokalno-samo`).
- Checkouti svih repozitorija jedan do drugoga, u istoj mapi:

```text
ductura/
  Preloader/                     <- ovaj repo
  Aplication_server/
  Aplication_front/
  Institution_server/            <- sadrži i packages/test-fakes/oidc
  Institution_front_web_chrome/
```

Ako su checkouti negdje drugdje, postavite `DUCTURA_REPOS` na mapu u kojoj su. Velika i mala slova u imenu mape nisu bitna (`aplication_server` vrijedi kao `Aplication_server`).

Grane provjerene 20. 11. 2026. (LOK-2): Institution_server `migracija/kopija-ductus-backend`, Institution_front_web_chrome `migracija/kopija-ductus-front`, Aplication_server i Aplication_front `migracija/faza2`.

U svakom repozitoriju jednom pokrenite `pnpm install`.

## 2. Pokretanje

U ovom repozitoriju:

```bash
pnpm install
DATABASE_URL='postgres://postgres:<lozinka>@localhost:5432/postgres' pnpm sve
# ili, s Dockerom:
pnpm sve --docker
```

Isto radi u PowerShellu, cmd-u i terminalu na macOS-u i Linuxu: skripta ne treba bash, a pnpm pokreće kroz Node. Na Windowsu ju pokrenite kroz `pnpm sve`, ne kao `node scripts/sve-lokalno.mjs`.

`pnpm sve`:

1. uz `--docker` pokrene PostgreSQL 17 u Dockeru i čeka da prihvaća veze;
2. izgradi preloader (`pnpm run build`);
3. pripremi Aplication_server: stvori bazu `ductura` ako je nema, `pnpm run db:migrate` i lokalnog administratora platforme `admin` (`pnpm run admin:stvori admin --zamijeni`, lozinka na stdin). Lozinka se stvara jednom u `Aplication_server/.local/admin-lozinka` (0600) i nikad se ne ispisuje;
4. pokrene preloader (`next start` na :3100) i usluge iz ugovora §1:

| Usluga | Port | Mapa | Naredba |
|---|---|---|---|
| preloader (Next.js) | 3100 | ovaj repo | `pnpm run start` |
| Aplication_server | 3110 | `Aplication_server` | `pnpm run dev` |
| Aplication_front (`basePath: "/administracija"`, Aplication_front#24) | 3120 | `Aplication_front` | `pnpm run dev` |
| Institution_server | 4000 | `Institution_server` | `pnpm run lokalno` (baza `ductus`, migracije, izmišljeni seed, `dist/server.js`) |
| lažni OIDC (simulator AAI@EduHr) | 8090 | `Institution_server` | isti `pnpm run lokalno` |
| front institucije | 5173 | `Institution_front_web_chrome` | `pnpm run dev` |
| edge | 8000 | ovaj repo | `node deploy/edge/dev-proxy.mjs` |

5. Aplication_server pokrene tek kad Institution_server zapiše token provisioninga (`Institution_server/.local/provisioning-token`), pa oba poslužitelja imaju isti token (§2);
6. ispiše koje usluge rade (Institution_server prvi put treba oko minutu za migracije i izgradnju), gdje je lozinka administratora i adresu **http://localhost:8000/**.

Usluga čiji checkout, `package.json` ili skripta nedostaje preskače se, a razlog se ispiše (na primjer `Aplication_front nema skriptu "dev"`). Ostale rade dalje. Bez baze (ni `DATABASE_URL` ni `--docker`) skripta to ispiše i pokrene ostalo; Institution_server tada ne radi. Ispis svake usluge ima oznaku (`[institution-server] ...`). Ctrl+C gasi sve usluge s njihovim podprocesima.

Okolina koju skripta postavlja:

- Aplication_server: `DATABASE_URL` na bazu `ductura`, `INSTITUTION_SERVER_URL=http://127.0.0.1:4000`, `AAI_OIDC_ISSUER=http://localhost:8090` (issuer nove institucije; obrazac ga ne traži), `DUCTURA_ADMIN_TOKEN_SECRET` (nova pri svakom pokretanju, pa se administrator nakon ponovnog pokretanja prijavljuje iznova) i `DUCTURA_PROVISIONING_TOKEN` iz `.local/` Institution_servera.
- Aplication_front: `APLICATION_SERVER_URL=http://127.0.0.1:3110`, `PUBLIC_ORIGIN=http://localhost:8000`.
- Institution_server: samo `DATABASE_URL` na bazu `ductus`. Sve ostalo (server na `127.0.0.1:4000`, `APP_ORIGIN=http://localhost:8000`, issuer `http://localhost:8090`, povratak `http://localhost:8000/api/v1/auth/callback`, lozinke prijava i token provisioninga u `.local/`) postavlja njegov `pnpm lokalno` (vidi njegov `docs/LOKALNO.md`).
- front institucije: `INSTITUTION_SERVER_URL=http://127.0.0.1:4000`, `OIDC_ISSUER=http://localhost:8090` (CSP `form-action` stranice pušta preusmjeravanje odjave na simulator AAI@EduHr; bez njega odjava stane na stranici).
- Ostalo iz Vaše okoline prolazi nepromijenjeno; `PORT`, `DATABASE_URL`, `DUCTURA_PROVISIONING_TOKEN` i `DUCTURA_ADMIN_TOKEN_SECRET` iz okoline se ne prenose. Nijedna tajna se ne ispisuje.

Sam edge bez ostalih usluga: `pnpm build && pnpm start` u jednom terminalu i `pnpm edge` u drugom. Preloader iza edgea nije `next dev`: ondje Next dodaje vlastite skripte, pa stranica dobiva strogu zamjensku politiku i vidi se bez stila (§3).

## 3. Edge (`deploy/edge/dev-proxy.mjs`)

| Putanja | Ide na |
|---|---|
| `/` (uz isti upit) | naslovnica fronta institucije :5173, putanja `/aplikacija/naslovnica`; adresa ostaje `/` |
| `/ulaz`, `/ulaz/` | preloader (Next.js) :3100; Next ih sam prepisuje na svoju stranicu `/`; `X-Robots-Tag: noindex` |
| `/preuzimanja`, `/pomoc`, `/kontakt`, `/uvjeti-koristenja`, `/privatnost`, `/pristupacnost`, `/stanje`, `/provjera` (i `…/*`) | front institucije :5173, ista putanja pod `/aplikacija` (npr. `/aplikacija/stanje`); adresa ostaje kratka |
| `/aplikacija`, `/aplikacija/*` | front institucije :5173, ista putanja (osnova `/aplikacija`, KA-03-WEB); `X-Robots-Tag: noindex` |
| `/administracija`, `/administracija/*` | Aplication_front :3120, ista putanja (osnova `/administracija`, Aplication_front#24); `X-Robots-Tag: noindex` |
| `/greska.html`, `/_next/*` i sve ostalo | preloader (Next.js) :3100; drugo od GET i HEAD daje `405` |
| `/admin/api/*` i `/admin/*` za metode osim GET i HEAD | Aplication_front :3120, nepromijenjeno (stara osnova, vidi stare adrese) |
| `/api/v1`, `/api/v1/*` | Institution_server :4000 |
| `/app/web`, `/app/web/*`, `/app/chrome`, `/app/chrome/*` | stara osnova fronta: GET i HEAD `301` na `/aplikacija/*` (redovi 11 i 12 ispod), ostale metode preloader (`405`) |
| `/app/mobile`, `/app/mobile/*` | Institution_web_mobile (`DUCTURA_EDGE_MOBILE`; bez nje `302` na `/aplikacija/`, vidi stare adrese) |
| `/o`, `/o/*` | Web_other (`DUCTURA_EDGE_OTHER`; bez nje preloader, 404) |

Javne putanje su iz karte adresa (D-318, odluka vlasnika 26. 11. 2026., DAN-1574). Adresa u pregledniku ostaje ista, a usluga dobiva svoju putanju uz isti upit (`ENTRY_REWRITES` u `deploy/edge/routes.ts`). Iste javne putanje daju i rewriteovi Nexta na ductura.org (`entryRewrites` u `src/rewrites.ts`, `beforeFiles`); na Vercelu bez `INSTITUTION_FRONT_URL` preloader ostaje i na `/`.

**Stare adrese** lokalni edge preusmjerava po tablici 301 karte adresa (`LEGACY_REDIRECTS`), uz isti upit i `Cache-Control: no-store`. Redovi se uspoređuju redom, uži prije šireg:

| # | Stara adresa | Odgovor |
|---|---|---|
| 1 | `/admin`, `/admin/*` | `301` na `/administracija`, `/administracija/*` |
| 2 | `/admin/api`, `/admin/api/*` | nikad se ne preusmjerava (`301` bi `POST` prijave pretvorio u `GET`); ide Aplication_frontu nepromijenjeno |
| 3 | `/app/web/naslovnica` | `301` na `/` |
| 4 | `/aplikacija/naslovnica` | `301` na `/` |
| 5 | `/app/web/pristupacnost`, `/app/web/pristupacnost/*` | `301` na `/pristupacnost`, `/pristupacnost/*` |
| 6 | `/app/web/stanje`, `/app/web/stanje/*` | `301` na `/stanje`, `/stanje/*` |
| 7 | `/prijava`, `/prijava/` | `301` na ekran prijave web inačice `/aplikacija/prijava` |
| 8 | `/download`, `/download/*` | `301` na `/preuzimanja`, `/preuzimanja/*` |
| 9 | `/api/auth`, `/api/auth/*` | `308` na `/api/v1/auth`, `/api/v1/auth/*`, za svaku metodu (zadržava POST odjave i prijave) |
| 10 | `/app/mobile`, `/app/mobile/*` | `302` na `/aplikacija/` (ostatak putanje se odbacuje, upit ostaje) dok ne postoji `/mobilna/`; tada `301` na `/mobilna/*`. Uz pokrenut mobilni front (`DUCTURA_EDGE_MOBILE`, VS-2) ide njemu |
| 11 | `/app/web`, `/app/web/*` | `301` na `/aplikacija`, `/aplikacija/*` (front je prešao na tu osnovu, zadatak 3 karte, KA-11-EDGE); s preloadera (`/ulaz`) uz pokrenut Web_other `307` na `/o/` (VS-2) |
| 12 | `/app/chrome`, `/app/chrome/*` | `301` na `/aplikacija`, `/aplikacija/*` (`/app/chrome` je ukinut) |

- `301` i `302` vrijede samo za `GET` i `HEAD`. Ostale metode na staroj adresi idu dalje kao i prije (npr. `POST /admin/prijava` Aplication_frontu, `POST /download` preloaderu, `405`). Stara osnova fronta (redovi 11 i 12) nije u tablici ruta, pa `POST /app/web/…` daje preloaderov `405`, a ne ide frontu. WebSocket se ne preusmjerava.
- `Cache-Control: no-store` drži preglednik da ne zapamti `301` lokalno, jer se odredišta mijenjaju s prelaskom usluga (npr. `/mobilna/`). Rewriteovi Nexta stare adrese ne poznaju; na ductura.org ih daje produkcijski rub (zadatak 10, DAN-939).
- Front institucije ima Next `basePath` `/aplikacija` i resurse pod `/aplikacija/_next/` (KA-03-WEB). `BASES.front` je zato `/aplikacija`: nove adrese idu doslovno, a redovi 11 i 12 preusmjeravaju (KA-11-EDGE). Povratak nakon prijave AAI@EduHr je `/aplikacija/` (Institution_server); stari povratak na `/app/web/` stiže onamo kroz red 11. Aplication_front je prešao (`BASES.admin` je `/administracija`).
- Next fronta `/aplikacija/` preusmjerava na `/aplikacija` (`308`). Rub zato golu putanju šalje bez dodane kose crte (`bareSlash: false`), da ne bude petlje.
- `/adminx`, `/Admin/prijava`, `/%61dmin/x`, `/app/webx`, `/App/web/`, `/app/chromex` i `/app/mobilex` nisu stare adrese.
- `/Ulaz`, `/ULAZ` i `/Ulaz/` Next ne razlikuje od `/ulaz`: vraćaju preloader (200) s istim `X-Robots-Tag: noindex` (`headers()` u `next.config.ts`), pa se ne indeksiraju; 404 daju tek `/ulaz/x`, `/ulazx`.
- `/ulaz/x`, `/aplikacijax`, `/prijava/x` i `/downloadx` nisu ni javne ni stare adrese (404 preloadera).

Putanje usluga zapisane su samo u `deploy/edge/routes.ts`; iz nje čitaju rewriteovi Nexta i edge, a `test/config-routes.test.ts` provjerava da ih slijede i odredišta u `src/config.ts` (mobilni `/app/mobile/`, ostali `/o/`, uz lokalni `307` s `/app/web/` s preloadera `/ulaz`; s drugih stranica `/app/web/` ide `301` na `/aplikacija/`). Promjena basePatha u drugom repozitoriju traži izmjenu te tablice u istom koraku.

- Putanja se uspoređuje doslovno: bez dekodiranja i bez promjene velikih slova. `/Admin`, `/%61dmin`, `/Administracija` i `/api/v2/...` nisu prosljeđeni nego idu preloaderu (404 Nexta).
- Putanja i upit prosljeđuju se nepromijenjeni, osim javnih putanja iz tablice iznad: front institucije dobiva `/aplikacija/...`, ne `/...` (npr. `/` kao `/aplikacija/naslovnica`).
- `Host` (`localhost:8000`), kolačići, `Location` i svi `Set-Cookie` prolaze nepromijenjeni. Edge dodaje `X-Forwarded-Host`, `X-Forwarded-Proto: http` i `X-Forwarded-For` (vrijednosti iz preglednika se zamjenjuju) i uklanja samo zaglavlja jednog skoka.
- WebSocket (HMR razvojnih poslužitelja) prolazi kao sirova veza.
- Ugašena usluga daje `502` sa stranicom greške preloadera (`/greska.html`, s CSP-om kao ispod); kad ne radi ni preloader, kratak tekst. Edge radi dalje.
- Ciljevi se mijenjaju varijablama `DUCTURA_EDGE_PRELOADER`, `DUCTURA_EDGE_ADMIN`, `DUCTURA_EDGE_API` i `DUCTURA_EDGE_FRONT` (`http://host:port`, bez putanje). Port edgea je `DUCTURA_EDGE_PORT` (zadano 8000), adresa `DUCTURA_EDGE_HOST` (zadano `localhost`: tada edge sluša na 127.0.0.1 i na ::1, nikad na svim sučeljima).
- HTML preloadera dobiva `Content-Security-Policy` iz hasheva jedine ugrađene skripte i stila (`deploy/edge/content-security-policy.ts`, DAN-995); stranica bez skripte (404) dobiva `script-src 'none'`. Zaglavlje preloadera se zamjenjuje, a preloader odgovara cijelim i nekomprimiranim tijelom (edge mu ne šalje `Accept-Encoding` ni `Range`); `304` prolazi nepromijenjen. HEAD ide preloaderu kao GET, da zaglavlja budu ista. HTML koji ne prolazi provjeru (npr. iz `next dev`) dobiva strogu politiku `default-src 'none'` i redak u ispisu edgea; HTML veći od 1 MiB daje `502`.
- Razvojne putanje `next dev` (`/__nextjs_font/*`, `/__nextjs_original-stack-frames`) Next traži bez basePatha, pa edge ih šalje usluzi čija je stranica u `Referer` (`/administracija/...` na Aplication_front, `/aplikacija/...` i `/` na front institucije); bez Referera idu preloaderu. Bez toga administracija u `next dev` nema font (404).
- Razlika od Vercela: rewriteovi Nexta (`src/rewrites.ts`) uspoređuju putanju bez obzira na velika i mala slova (`/Admin` ide na `/admin` Aplication_fronta), a edge doslovno. `%2f` i `%61` ni jedan ni drugi ne dekodira.

## 4. Tok u pregledniku (ugovor §3)

1. Otvorite **http://localhost:8000/**: to je naslovnica fronta institucije. Preloader je na **http://localhost:8000/ulaz**; gumbe za prijavu i administraciju više nema (zadatak 2 karte adresa, #65), nego sam vodi na ekran prijave web inačice `/aplikacija/prijava`. Administracija je zasebno, na `/administracija/prijava` (korak 2).
2. **Administracija:** na `/administracija/prijava` (stara `/admin/prijava` daje `301` na nju) se prijavite kao `admin` s lozinkom iz `Aplication_server/.local/admin-lozinka` (`pnpm sve` je stvara; nije u repozitoriju). Na `/administracija` odaberite **+ Dodaj instituciju**: fakultet s popisa, izmišljenu AAI domenu (npr. `lok2.example.invalid`) i broj računa po ulozi. Issuer je `http://localhost:8090` iz `AAI_OIDC_ISSUER`. Aplication_server šalje instituciju Institution_serveru (§2), poslužitelj sa poslužiteljem; preglednik taj poziv nikad ne radi. Stranica institucije zatim pokazuje „Instanca je aktivna”.
3. **Prijava računa institucije:** otvorite http://localhost:8000/ulaz (vodi na `/aplikacija/prijava`) i na ekranu prijave odaberite prijavu sustavom AAI@EduHr. Lokalno to otvara lažni OIDC na :8090 („Demo prijava, samo lokalno i CI”). Odaberite izmišljeni račun iz seeda (npr. „Demo studentica” ili „Demo nastavnik” ustanove `demo.ductus.test`) ili pod „Račun bilo koje ustanove” upišite AAI domenu dodane institucije.
4. Lažni OIDC vraća preglednik na `/api/v1/auth/callback`. Institution_server postavlja kolačić `__Host-ductus_session` i preusmjerava (303) na `/aplikacija/` (stari povratak na `/app/web/` edge `301` šalje onamo).
5. Front institucije poziva `GET /api/v1/me`. Na `401` šalje preglednik na `/api/v1/auth/login?returnTo=<trenutna adresa>`, na `200` prikazuje početni ekran po ulozi.

Studenti i svi računi institucije prijavljuju se samo preko AAI@EduHr, lokalno preko njegova simulatora (D-09, D-16). Drugog načina prijave za njih nema.

## 5. Provjera da sve radi

- `pnpm sve` ispiše `radi` za svih šest usluga iza edgea (preloader, aplication-server, aplication-front, institution-server, lazni-oidc, front-institucije).
- `curl -i http://localhost:8000/` vraća naslovnicu fronta institucije (resursi pod `/aplikacija/_next/`).
- `curl -i http://localhost:8000/ulaz` vraća preloader s `Content-Security-Policy` (`script-src 'sha256-…'`) i `X-Robots-Tag: noindex`.
- `curl -i http://localhost:8000/aplikacija` vraća front institucije s `X-Robots-Tag: noindex` (`/aplikacija/` njegov Next preusmjerava na `/aplikacija`); `curl -i http://localhost:8000/administracija/prijava` stranicu prijave administratora.
- `curl -i http://localhost:8000/prijava` vraća `301` s `Location: /aplikacija/prijava`; `curl -i http://localhost:8000/api/auth/logout` vraća `308` s `Location: /api/v1/auth/logout`.
- `curl -i http://localhost:8000/api/v1/health` vraća `200`.
- `curl -i "http://localhost:8000/api/v1/auth/login?returnTo=%2Faplikacija%2F"` vraća preusmjeravanje na `http://localhost:8090/...`.
- `curl -i http://localhost:8000/admin/prijava` vraća `301` s `Location: /administracija/prijava`; `curl -i http://localhost:8000/app/mobile/` bez mobilnog fronta `302` s `Location: /aplikacija/`.
- `curl -i http://localhost:8000/app/web/` i `curl -i http://localhost:8000/app/chrome/` vraćaju `301` s `Location: /aplikacija/`.

## 6. Česti problemi

| Simptom | Uzrok i rješenje |
|---|---|
| `502` na `/administracija`, `/api/v1` ili `/app/mobile` | Ta usluga ne radi. Pogledajte ispis `pnpm sve` (redak `NE ODGOVARA` ili `PRESKOČENO`). |
| `502` na `/`, javnoj stranici ili `/aplikacija` | Njih daje front institucije (:5173), koji ne radi. Preloader je i dalje na `/ulaz`. |
| `/pomoc`, `/kontakt` ili `/preuzimanja` daje 404 fronta | Rub ih već šalje frontu (`/aplikacija/pomoc` …), ali stranice još ne postoje (zadatak 6 karte adresa). |
| `EADDRINUSE` | Port iz tablice već koristi drugi proces. Ugasite ga ili promijenite cilj edgea varijablom. |
| `Institution_server nema skriptu "lokalno"` | Checkout je na staroj grani. Prebacite ga na `migracija/kopija-ductus-backend` (§1). |
| `institution-server :4000 NE ODGOVARA` | Pogledajte redove `[institution-server]`: najčešće baza (`DATABASE_URL` mora biti superkorisnik na ovom računalu) ili zauzet port 4000/8090. |
| „Nema tokena provisioninga” | Institution_server nije zapisao `.local/provisioning-token` u 60 s. Dodavanje institucije tada ne stiže do njega; ponovno pokrenite `pnpm sve`. |
| Dodavanje institucije javlja grešku issuera | Aplication_server je pokrenut bez `AAI_OIDC_ISSUER`, dakle ne kroz `pnpm sve`. |
| Nakon prijave nema kolačića | `__Host-` kolačić traži `Secure`. Chrome i Firefox ga na `http://localhost` prihvaćaju; drugi preglednici možda ne. Za lokalni rad koristite Chrome ili Firefox. |
| Na Windowsu „Na Windowsu pokrenite kroz pnpm” | Pokrenite `pnpm sve`, ne `node scripts/sve-lokalno.mjs`. |
| `/app/mobile/` ili `/o/` daje 404 | Usluga nije pokrenuta lokalno: `pnpm sve` ih preskače bez checkouta (`Institution_web_mobile`, `Web_other`), a edge ih tada ne prosljeđuje. Pokrenite ih i postavite `DUCTURA_EDGE_MOBILE` odnosno `DUCTURA_EDGE_OTHER`. |

## 7. Testovi

- `test/dev-proxy.test.ts`: rute (i razvojne putanje po Refereru), zaglavlja, kolačići, `Location`, WebSocket i ugašen uzvodni, s lažnim uzvodnim poslužiteljima.
- `test/sve-lokalno.test.ts`: plan usluga, adrese baza, lozinka administratora, pokretanje bez ljuske i cijeli `pnpm sve` nad lažnim checkoutima: lažni `pnpm lokalno` zapiše token, a Aplication_server ga dobiva (koristi stvarne portove iz tablice, pa ne smije raditi uz pokrenut `pnpm sve`).
- `test/functional.test.ts` i `e2e/matrix/*.spec.ts`: dva ulaza za prijavu na preloaderu.
- `test/route-table.test.ts`, `test/next-start.test.ts` i `e2e/vs2/routing.spec.ts`: karta adresa (D-318, DAN-1574): naslovnica na `/`, preloader na `/ulaz`, javne stranice, `/aplikacija` i `/administracija` s istim ciljem u rewriteovima Nexta i u edgeu; stare adrese (tablica 301: `301`, `302`, `308`) i `X-Robots-Tag` samo u edgeu. `test/dev-proxy.test.ts` provjerava i stanje nakon prelaska usluga (`BASES`).

## 8. Rezultat prolaza (LOK-2, 20. 11. 2026.)

Prolaz u oblaku: Linux, Node 24.22, Docker 29, `pnpm sve --docker` (PostgreSQL 17.12), grane iz §1, preglednik Chromium (Playwright) na 1250 px. Windows nije provjeren.

| Korak | Ishod |
|---|---|
| `pnpm sve --docker`: baza, izgradnja preloadera, priprema Aplication_servera | prolazi |
| svih 7 usluga sluša (preloader, Aplication_server, Aplication_front, Institution_server, lažni OIDC, front institucije, edge) | prolazi |
| `/`: preloader s CSP-om iz hasheva | prolazi |
| klik **Prijava preko AAI@EduHr** → lažni OIDC → „Demo studentica” → `/app/web/zadaci`, `GET /api/v1/me` 200 (`student`, Demo fakultet) | prolazi |
| isto s „Demo nastavnik” → `/app/web/nastavnik`, `roles: ["teacher"]` | prolazi |
| klik **Administracija platforme** → `/admin/prijava` → prijava kao `admin` → `/admin` | prolazi |
| **+ Dodaj instituciju** (izmišljena domena `lok2.example.invalid`) → „Instanca je aktivna” | prolazi (nakon popravka u ovom PR-u) |
| prijava računom nove institucije („Račun bilo koje ustanove”) → `/app/web/zadaci`, `/api/v1/me` 200 | prolazi |
| `/app/web/zadaci` pokazuje zadatke studenta | ne prolazi: LOK-2-1 |
| račun bez potvrđene uloge dobiva stanje „bez uloge” | ne prolazi: LOK-2-2 |
| nakon `pnpm sve` susjedni checkouti ostaju čisti (`git status`) | ne prolazi: LOK-2-3 |

### Padovi popravljeni u ovom PR-u (Preloader)

- **LOK-2-4:** Institution_server nema skriptu `dev`, pa ga je `pnpm sve` preskakao. Sada se pokreće njegov `pnpm lokalno`.
- **LOK-2-5:** `Institution_server/packages/test-fakes/oidc` nema `package.json`, pa je lažni OIDC bio preskočen. Sada ga podiže isti `pnpm lokalno`.
- **LOK-2-6:** Aplication_server nije imao bazu, migracije, administratora, tajnu kolačića, issuer ni token koji Institution_server prihvaća: bez tajne prijava u administraciju vraća `503` (README Aplication_servera), a dodavanje institucije je u ovom prolazu vratilo `502` (greška issuera). Sada sve priprema `pnpm sve`.
- **LOK-2-7:** u `next dev` administracija traži `/__nextjs_font/*` bez basePatha, a edge ga je slao preloaderu (`404`, stranica bez fonta). Sada edge usmjerava po Refereru.

### Novi zadaci u redu

- **LOK-2-1 · Institution_server:** `GET /api/v1/student/assignments` vraća `404` (ruta nije montirana). Koraci: `pnpm sve`, prijava „Demo studentica”. Dobiveno: na `/app/web/zadaci` „Prikaz trenutačno nije dostupan”. Očekivano: zadatak „Seminarski rad: kućno kompostiranje” iz seeda (SRV-09 `h-student-zadaci`).
- **LOK-2-2 · Institution_server:** račun s nepotvrđenom nastavničkom ulogom dobiva ulogu studenta. Koraci: prijava „Iva Neimenić (demo.ductus.test, nastavnik)” (`demo-bez-uloge`), ili „Račun bilo koje ustanove” s ulogom „nastavnik” za novu instituciju. Dobiveno: `/api/v1/me` 200 s `roles: ["student"]` i studentsko sučelje. Očekivano (SRV-01, A-5): `/api/v1/me` 403 i stanje „bez uloge” s uputom na administratora fakulteta.
- **LOK-2-3 · Aplication_server:** `next dev` zapisuje `AGENTS.md` u checkout jer `next.config.mjs` nema `agentRules: false` (Aplication_front i preloader ga imaju). Koraci: `pnpm sve`, zatim `git status` u Aplication_serveru. Očekivano: čist checkout.
