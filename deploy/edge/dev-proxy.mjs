// Lokalni edge (ugovor #2028 §1): jedino podrijetlo http://localhost:8000 za preglednik.
// Samo za razvoj na jednom računalu; pravi rubni proxy u produkciji je P-0.10.
//
// Rute su u tablici `routes.ts`, iz koje čitaju i rewriteovi Nexta (src/rewrites.ts). Karta adresa D-318:
//   /                      -> naslovnica fronta institucije (:5173, putanja /aplikacija/naslovnica)
//   /ulaz                  -> preloader (Next.js, :3100; Next ga prepisuje na svoj /)
//   /preuzimanja, /pomoc, /kontakt, /uvjeti-koristenja, /privatnost, /pristupacnost, /stanje, /provjera
//                          -> front institucije, ista putanja pod /aplikacija
//   /aplikacija, /aplikacija/*         -> front institucije, ista putanja (osnova /aplikacija, KA-11-EDGE)
//   /administracija, /administracija/* -> Aplication_front (:3120), ista putanja (osnova /administracija)
//   sve ostalo             -> preloader (Next.js, :3100)
//   /admin, /admin/*       -> GET i HEAD 301 na /administracija/*; /admin/api/* i ostale metode Aplication_frontu
//   /api/v1, /api/v1/*     -> Institution_server (:4000)
//   /app/web, /app/chrome  -> GET i HEAD 301 na /aplikacija/*; ostale metode preloader (405)
//   /app/mobile            -> Institution_web_mobile (DUCTURA_EDGE_MOBILE; bez nje 302 na /aplikacija/)
//   /o                     -> Web_other (DUCTURA_EDGE_OTHER; bez nje preloader, 404)
// Adresa u pregledniku za javne putanje ostaje ista; usluga dobiva putanju iz ENTRY_REWRITES uz isti upit.
// Stare adrese (LEGACY_REDIRECTS, tablica 301) -> 301 na nove (`/api/auth/*` 308, `/app/mobile/*` 302), i /app/web s preloadera
// (/ulaz) -> 307 na /o/ (EDGE_ONLY_REDIRECT, VS-2). /ulaz, /aplikacija i /administracija nose
// `X-Robots-Tag: noindex`.
//
// Putanja se uspoređuje doslovno, bez dekodiranja i bez promjene velikih slova (P-0.10,
// src/sign-in/README.md): `/%61dmin` ili `/Admin` nisu administracija. Host, kolačići,
// Location i ostala zaglavlja prolaze nepromijenjeni u oba smjera; uklanjaju se samo
// zaglavlja jednog skoka (RFC 9110 §7.6.1). WebSocket (HMR) prolazi kao sirovi TCP.
// HTML preloadera (i stranica greške uz 502) dobiva CSP iz hasheva svoje skripte i stila (DAN-995).
import { createServer, request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { appRouterContentSecurityPolicy, contentSecurityPolicyFor } from './content-security-policy.ts';
import { EDGE_ONLY_REDIRECT, entryFor, redirectFor, SERVICES, serviceFor } from './routes.ts';
import { isMain } from '../../scripts/is-main.ts';

/** @typedef {import('./routes.ts').Service} Service */
/** @typedef {'preloader' | 'admin' | 'api' | 'front'} Upstream */
/** @typedef {'mobile' | 'other'} Variant */
/** @typedef {Record<Upstream, URL> & Partial<Record<Variant, URL>>} Targets */

const SERVICE_NAMES = /** @type {Service[]} */ (Object.keys(SERVICES));

/** Zadani portovi iz ugovora §1 (preloader i usluge s `edgeDefault` u tablici ruta). */
export const DEFAULT_TARGETS = Object.freeze(
  /** @type {Readonly<Record<Upstream, string>>} */ ({
    preloader: 'http://localhost:3100',
    ...Object.fromEntries(SERVICE_NAMES.flatMap((name) => {
      const spec = /** @type {import('./routes.ts').ServiceSpec} */ (SERVICES[name]);
      return spec.edgeDefault ? [[name, spec.edgeDefault]] : [];
    })),
  }),
);

/** Varijable okoline koje mijenjaju cilj; vrijednost je `http://host:port` bez putanje. */
export const TARGET_ENV = Object.freeze(
  /** @type {Readonly<Record<Upstream | Variant, string>>} */ ({
    preloader: 'DUCTURA_EDGE_PRELOADER',
    ...Object.fromEntries(SERVICE_NAMES.map((name) => [name, SERVICES[name].edgeEnv])),
  }),
);

export const DEFAULT_PORT = 8000;

/**
 * Politika za HTML preloadera koji nema CSP-a iz hasheva (npr. `next dev` sa svojim skriptama ili
 * komprimiran odgovor): ništa se ne izvršava ni ne učitava. Stranica se tada vidi bez stila.
 */
/**
 * Stranice preloadera koje gradi App Router (vanjski CSS, skripte Nexta, podaci RSC-a): dobivaju politiku
 * iz `appRouterContentSecurityPolicy`, ne onu statične stranice s jednom skriptom. Usporedba bez velikih
 * slova i završne kose crte, kao Nextovo podudaranje putanja. Samo lokalni edge.
 */
export const APP_ROUTER_PAGES = Object.freeze(['/ductus']);

/** Je li putanja stranica App Routera iz `APP_ROUTER_PAGES`. */
export function isAppRouterPage(/** @type {string} */ path) {
  return APP_ROUTER_PAGES.includes(path.toLowerCase().replace(/\/+$/, ''));
}

export const FALLBACK_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** Najveća HTML stranica preloadera koju edge pročita da bi izračunao CSP. */
const MAX_HTML_BYTES = 1024 * 1024;

/**
 * Ciljevi iz okoline, sa zadanim vrijednostima. Prihvaća se samo `http:` bez
 * korisnika, putanje, upita i fragmenta: edge prosljeđuje izvornu putanju.
 * @param {Record<string, string | undefined>} env
 * @returns {Targets}
 */
export function targetsFromEnv(env = process.env) {
  /** @type {Partial<Targets>} */
  const targets = {};
  for (const key of /** @type {(Upstream | Variant)[]} */ (Object.keys(TARGET_ENV))) {
    const name = TARGET_ENV[key];
    const raw = env[name] || (key in DEFAULT_TARGETS ? DEFAULT_TARGETS[/** @type {Upstream} */ (key)] : undefined);
    if (!raw) continue;
    let url;
    try {
      url = new URL(raw);
    } catch {
      throw new Error(`${name} must be an http URL, got ${JSON.stringify(raw)}`);
    }
    if (url.protocol !== 'http:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error(`${name} must be http://host:port without a path, got ${JSON.stringify(raw)}`);
    }
    targets[key] = url;
  }
  return /** @type {Targets} */ (targets);
}

/**
 * Kamo ide zahtjev, po tablici ruta (`routes.ts`). `rawPath` je putanja točno kako ju je poslao
 * preglednik (bez upita). Usluga bez zadanog cilja (Institution_web_mobile, Web_other) dobiva svoje
 * putanje samo kad je u `targets`; inače idu preloaderu i daju 404, kao rewrite bez varijable.
 * `referer` služi samo za razvojne putanje `next dev` (`/__nextjs_font/*`, `/__nextjs_original-stack-frames`):
 * Next ih traži bez basePatha, pa idu usluzi čija ih je stranica tražila. Samo lokalno (LOK-2).
 * @param {string} rawPath
 * @param {string} [referer]
 * @param {Partial<Record<Upstream | Variant, URL>>} [targets]
 * @returns {Upstream | Variant}
 */
export function routeFor(rawPath, referer, targets = {}) {
  return forwardFor(rawPath, referer, targets).route;
}

/** Usluga iz tablice lokalno postoji: ima zadani cilj ili varijablu. */
function available(/** @type {Service} */ service, /** @type {Partial<Record<Upstream | Variant, URL>>} */ targets) {
  const spec = /** @type {import('./routes.ts').ServiceSpec} */ (SERVICES[service]);
  return spec.edgeDefault !== undefined || targets[service] !== undefined;
}

/**
 * Kamo ide zahtjev, s kojom putanjom (bez upita) i nosi li odgovor `X-Robots-Tag: noindex`. Javna putanja
 * (ENTRY_REWRITES, karta adresa D-318) mijenja putanju prema uzvodnom; sve ostale putanje idu nepromijenjene.
 * `/ulaz` ide preloaderu kao `/ulaz`: njegov Next je sam prepisuje na `/` (src/rewrites.ts, `entryRewrites`).
 * Poslan kao `/`, preloader izgrađen s `INSTITUTION_FRONT_URL` bi ga opet poslao na naslovnicu. Javna putanja
 * čija usluga lokalno ne postoji ide preloaderu s izvornom putanjom (404).
 * @param {string} rawPath
 * @param {string} [referer]
 * @param {Partial<Record<Upstream | Variant, URL>>} [targets]
 * @returns {{ route: Upstream | Variant, path: string, noindex: boolean }}
 */
export function forwardFor(rawPath, referer, targets = {}) {
  const found = entryFor(rawPath);
  if (found !== null) {
    const { entry, path } = found;
    const noindex = entry.noindex;
    if (entry.service !== null && available(entry.service, targets)) return { route: entry.service, path, noindex };
    return { route: 'preloader', path: rawPath, noindex };
  }
  const service = serviceFor(rawPath);
  if (service !== null) return { route: available(service, targets) ? service : 'preloader', path: rawPath, noindex: false };
  if (rawPath.startsWith('/__nextjs') && referer) {
    let from = '';
    try {
      from = new URL(referer).pathname;
    } catch {
      // Neispravan Referer: preloader.
    }
    if (from && !from.startsWith('/__nextjs')) return { route: routeFor(from, undefined, targets), path: rawPath, noindex: false };
  }
  return { route: 'preloader', path: rawPath, noindex: false };
}

/** Ime hosta za spajanje: IPv6 iz URL-a (`[::1]`) bez uglatih zagrada. */
function connectHost(/** @type {URL} */ url) {
  return url.hostname.replace(/^\[(.*)\]$/, '$1');
}

/** Putanja iz cilja zahtjeva (`/a/b?x`); apsolutni oblik `http://host/a` daje `/a`. */
function pathOf(/** @type {string} */ target) {
  const path = target.split('?', 1)[0] ?? '';
  return path.startsWith('/') ? path : '';
}

// Samo odabir s preloadera (`/ulaz`, karta adresa D-318) koristi /app/web/ za Web_other. Povratak iz
// AAI@EduHr, izravni pristup, poveznice naslovnice (`/`) i Chromeovi resursi pod /app/web/ pripadaju
// postojećem hostu.
function fromFirstScreen(/** @type {import('node:http').IncomingMessage} */ req) {
  const source = URL.parse(req.headers.referer ?? '');
  if (source?.protocol !== 'http:' || source.host !== req.headers.host) return false;
  return entryFor(source.pathname)?.entry.service === null;
}

/** Zaglavlje koje drži ulaz, aplikaciju i administraciju izvan tražilica (karta adresa D-318). */
const NOINDEX = Object.freeze(['X-Robots-Tag', 'noindex']);

// RFC 9110 §7.6.1: vrijede samo za jednu vezu i ne prosljeđuju se.
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade']);

/**
 * Sirova zaglavlja bez zaglavlja jednog skoka i bez onih koja navodi `Connection`.
 * @param {string[]} raw parovi ime, vrijednost
 * @param {boolean} keepUpgrade
 * @returns {string[]}
 */
function endToEnd(raw, keepUpgrade = false) {
  const named = new Set();
  for (let i = 0; i < raw.length; i += 2) {
    if (raw[i]?.toLowerCase() === 'connection') {
      for (const token of (raw[i + 1] ?? '').split(',')) named.add(token.trim().toLowerCase());
    }
  }
  const out = [];
  for (let i = 0; i < raw.length; i += 2) {
    const name = raw[i] ?? '';
    const lower = name.toLowerCase();
    const upgrade = keepUpgrade && (lower === 'connection' || lower === 'upgrade');
    if (!upgrade && (HOP_BY_HOP.has(lower) || named.has(lower))) continue;
    out.push(name, raw[i + 1] ?? '');
  }
  return out;
}

/** Sirova zaglavlja bez navedenih imena (mala slova). */
function without(/** @type {string[]} */ raw, /** @type {string[]} */ names) {
  const drop = new Set(names);
  const kept = [];
  for (let i = 0; i < raw.length; i += 2) {
    if (!drop.has((raw[i] ?? '').toLowerCase())) kept.push(raw[i] ?? '', raw[i + 1] ?? '');
  }
  return kept;
}

/**
 * Zaglavlja prema uzvodnom: izvorna (s Hostom preglednika) plus X-Forwarded-*. Preloaderu bez
 * `Accept-Encoding` i `Range`, da HTML stigne cijel i nekomprimiran i edge može izračunati CSP.
 * @param {import('node:http').IncomingMessage} req
 * @param {boolean} upgrade
 * @param {boolean} identity
 */
function upstreamHeaders(req, upgrade, identity = false) {
  const forwardedFor = req.socket.remoteAddress ?? '';
  const host = req.headers.host ?? '';
  const drop = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', ...(identity ? ['accept-encoding', 'range', 'if-range'] : [])];
  const kept = without(endToEnd(req.rawHeaders, upgrade), drop);
  kept.push('X-Forwarded-For', forwardedFor, 'X-Forwarded-Host', host, 'X-Forwarded-Proto', 'http');
  // Tijelo bez duljine (chunked) mora i prema uzvodnom imati okvir: Node ga sam ne
  // dodaje za svaku metodu (npr. DELETE), pa bi bajtovi tijela prošli bez okvira.
  if (!upgrade && req.headers['transfer-encoding'] !== undefined && req.headers['content-length'] === undefined) {
    kept.push('Transfer-Encoding', 'chunked');
  }
  return kept;
}

const isHtml = (/** @type {string | undefined} */ type) => String(type).toLowerCase().startsWith('text/html');

/** Kratak tekstualni odgovor (bez HTML-a, pa bez CSP-a); `extra` su dodatna sirova zaglavlja. */
function sendPlain(/** @type {import('node:http').ServerResponse} */ res, /** @type {number} */ status, /** @type {readonly string[]} */ extra = []) {
  if (res.headersSent) return;
  res.writeHead(status, ['Content-Type', 'text/plain; charset=utf-8', 'Cache-Control', 'no-store', ...extra]);
  res.end(`${status}\n`);
}

/** Cijelo tijelo odgovora, ili null kad je veće od `limit` (tada se veza prekida). */
function readBody(/** @type {import('node:http').IncomingMessage} */ incoming, /** @type {number} */ limit) {
  return new Promise((resolveBody, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    incoming.on('data', (/** @type {Buffer} */ chunk) => {
      size += chunk.length;
      if (size > limit) {
        incoming.destroy();
        resolveBody(null);
        return;
      }
      chunks.push(chunk);
    });
    incoming.on('end', () => resolveBody(Buffer.concat(chunks)));
    incoming.on('error', reject);
  });
}

/**
 * HTML preloadera s CSP-om iz hasheva njegove jedine skripte i stila; stranica bez skripte (404)
 * dobiva `script-src 'none'`. Kad se politika ne da izračunati, ide stroga `FALLBACK_CSP`.
 * Odgovor na HEAD Node šalje bez tijela, s istim zaglavljima kao GET.
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {string[]} headers zaglavlja odgovora (sirova)
 * @param {import('node:http').IncomingMessage} incoming
 * @param {(line: string) => void} log
 * @param {boolean} [appRouter] stranica iz `APP_ROUTER_PAGES`
 */
async function sendHtml(res, status, headers, incoming, log, appRouter = false) {
  let body;
  try {
    body = await readBody(incoming, MAX_HTML_BYTES);
  } catch {
    res.destroy();
    return;
  }
  if (body === null) {
    log(`preloader: HTML veći od ${MAX_HTML_BYTES} B, bez CSP-a se ne šalje`);
    sendPlain(res, 502);
    return;
  }
  let policy = FALLBACK_CSP;
  const encoding = String(incoming.headers['content-encoding'] ?? 'identity').toLowerCase();
  if (encoding !== 'identity') {
    log(`preloader: komprimiran HTML (${encoding}), stroga politika`);
  } else {
    try {
      const html = body.toString('utf8');
      policy = appRouter ? await appRouterContentSecurityPolicy(html) : await contentSecurityPolicyFor(html, { scriptOptional: true });
    } catch (error) {
      log(`preloader: stranica nema CSP iz hasheva (${error instanceof Error ? error.message : error}), stroga politika`);
    }
  }
  if (res.headersSent) return;
  const kept = without(headers, ['content-security-policy', 'content-length']);
  kept.push('Content-Security-Policy', policy, 'Content-Length', String(body.length));
  res.writeHead(status, kept);
  res.end(body);
}

/** Odgovor kad uzvodni ne odgovori: stranica greške preloadera (`/greska.html`) s CSP-om, a bez nje kratak tekst. */
function sendError(
  /** @type {URL} */ preloader,
  /** @type {import('node:http').ServerResponse} */ res,
  /** @type {number} */ status,
  /** @type {(line: string) => void} */ log,
  /** @type {readonly string[]} */ extra = [],
) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const plain = () => sendPlain(res, status, extra);
  const page = httpRequest({ hostname: connectHost(preloader), port: preloader.port || 80, path: '/greska.html', timeout: 5000 });
  page.on('response', (incoming) => {
    if (incoming.statusCode !== 200 || !isHtml(incoming.headers['content-type'])) {
      incoming.resume();
      plain();
      return;
    }
    void sendHtml(res, status, ['Content-Type', 'text/html; charset=utf-8', 'Cache-Control', 'no-store', ...extra], incoming, log);
  });
  page.on('timeout', () => page.destroy(new Error('timeout')));
  page.on('error', plain);
  page.end();
}

/**
 * Edge kao `http.Server` (još ne sluša).
 * @param {{ targets?: Targets, log?: (line: string) => void }} options
 */
export async function createEdge({ targets = targetsFromEnv({}), log = () => {} } = {}) {
  const server = createServer(async (req, res) => {
    const target = req.url ?? '/';
    const rawPath = pathOf(target);
    if (!rawPath) {
      res.writeHead(400).end();
      return;
    }
    const otherEntry = targets[EDGE_ONLY_REDIRECT.requires] !== undefined && EDGE_ONLY_REDIRECT.paths.includes(rawPath);
    if (otherEntry && (req.method === 'GET' || req.method === 'HEAD') && fromFirstScreen(req)) {
      const location = `${EDGE_ONLY_REDIRECT.location}${target.slice(rawPath.length)}`;
      res.writeHead(EDGE_ONLY_REDIRECT.status, { Location: location, 'Cache-Control': 'no-store', Vary: 'Referer' }).end();
      return;
    }
    // Stara adresa (tablica 301 karte adresa D-318): 301 samo za GET i HEAD (`/admin/api/*` nikad), `/api/auth/*`
    // 308 za svaku metodu, `/app/mobile/*` 302 na `/aplikacija/` dok mobilni front lokalno ne radi; upit ide uz novu adresu.
    const moved = redirectFor(rawPath, undefined, {
      method: req.method ?? 'GET',
      running: (service) => available(service, targets),
    });
    if (moved !== null) {
      // Na `/app/web` uz pokrenut Web_other odgovor ovisi o Refereru (307 na `/o/` ili 301 u aplikaciju).
      const vary = otherEntry ? { Vary: 'Referer' } : {};
      res.writeHead(moved.status, { Location: `${moved.location}${target.slice(rawPath.length)}`, 'Cache-Control': 'no-store', ...vary }).end();
      return;
    }
    const { route, path, noindex } = forwardFor(rawPath, req.headers.referer, targets);
    const robots = noindex ? NOINDEX : [];
    // Preloader nema obrazaca ni API-ja: drugo od GET i HEAD ne ide dalje.
    if (route === 'preloader' && req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, ['Allow', 'GET, HEAD', ...robots]).end();
      return;
    }

    const upstream = targets[route] ?? targets.preloader;
    const preloader = route === 'preloader';
    const outgoing = httpRequest({
      hostname: connectHost(upstream),
      port: upstream.port || 80,
      // HEAD na preloader ide kao GET: CSP se računa iz tijela, a Node odgovor na HEAD šalje bez njega.
      method: preloader && req.method === 'HEAD' ? 'GET' : req.method,
      path: `${path}${target.slice(rawPath.length)}`,
      headers: upstreamHeaders(req, false, preloader),
      setHost: false,
    });
    outgoing.on('response', (incoming) => {
      const status = incoming.statusCode ?? 502;
      // 304 nema tijela: preglednik zadržava spremljenu stranicu i njezin CSP.
      // Rub odlučuje o indeksiranju javne putanje: zaglavlje uzvodnog se zamjenjuje.
      const received = noindex ? without(endToEnd(incoming.rawHeaders), ['x-robots-tag']) : endToEnd(incoming.rawHeaders);
      if (preloader && status !== 304 && isHtml(incoming.headers['content-type'])) {
        void sendHtml(res, status, [...received, ...robots], incoming, log, isAppRouterPage(path));
        return;
      }
      const headers = [...received, ...robots];
      res.writeHead(status, incoming.statusMessage, headers);
      incoming.pipe(res);
      incoming.on('error', () => res.destroy());
    });
    outgoing.on('error', (error) => {
      log(`${route} ${upstream.host} nije dostupan: ${error.message}`);
      // Kad ne odgovara sam preloader, ni stranice greške nema: kratak tekst.
      sendError(targets.preloader, res, 502, log, robots);
    });
    req.on('error', () => outgoing.destroy());
    req.pipe(outgoing);
  });

  // WebSocket (HMR razvojnih poslužitelja): zahtjev se šalje uzvodnom i dalje se samo prenose bajtovi.
  // Stare adrese se ovdje ne preusmjeravaju (WebSocket ne slijedi preusmjeravanje), nego idu po tablici ruta.
  server.on('upgrade', (req, socket, head) => {
    const target = req.url ?? '/';
    const rawPath = pathOf(target);
    if (!rawPath) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    const { route, path } = forwardFor(rawPath, undefined, targets);
    const upstream = targets[route] ?? targets.preloader;
    let connected = false;
    const remote = connect({ host: connectHost(upstream), port: Number(upstream.port || 80) }, () => {
      connected = true;
      const headers = upstreamHeaders(req, true);
      let lines = `${req.method} ${path}${target.slice(rawPath.length)} HTTP/${req.httpVersion}\r\n`;
      for (let i = 0; i < headers.length; i += 2) lines += `${headers[i]}: ${headers[i + 1]}\r\n`;
      remote.write(`${lines}\r\n`);
      if (head.length > 0) remote.write(head);
      remote.pipe(socket);
      socket.pipe(remote);
    });
    const close = () => {
      remote.destroy();
      socket.destroy();
    };
    remote.on('error', (error) => {
      log(`${route} ${upstream.host} nije dostupan (WebSocket): ${error.message}`);
      if (!connected) socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      else close();
    });
    socket.on('error', close);
    remote.on('close', () => {
      if (connected) socket.destroy();
    });
    socket.on('close', () => remote.destroy());
  });

  return server;
}

/** @param {import('node:http').Server} server @param {string} address @param {number} port */
function listenOn(server, address, port) {
  return new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, address, () => {
      server.off('error', reject);
      resolveListen(server);
    });
  });
}

/**
 * Edge na adresi `host`. Za `localhost` sluša na obje loopback adrese, 127.0.0.1 i ::1: preglednik i Node
 * razrješavaju `localhost` različito po sustavu, pa jedna adresa ponekad odbije vezu. Nikad `::` (sva sučelja).
 * Bez IPv6 na računalu ostaje samo 127.0.0.1; zauzet port na bilo kojoj adresi je greška.
 * @param {{ targets?: Targets, port: number, host: string, log?: (line: string) => void }} options
 * @returns {Promise<import('node:http').Server[]>}
 */
export async function listenEdge({ targets, port, host, log = () => {} }) {
  if (host !== 'localhost') return [await listenOn(await createEdge({ targets, log }), host, port)];
  const v4 = await listenOn(await createEdge({ targets, log }), '127.0.0.1', port);
  const address = v4.address();
  const actual = typeof address === 'object' && address ? address.port : port;
  try {
    return [v4, await listenOn(await createEdge({ targets, log }), '::1', actual)];
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    if (code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT') {
      log('::1 nije dostupan, edge sluša samo na 127.0.0.1');
      return [v4];
    }
    await new Promise((done) => v4.close(() => done(undefined)));
    throw error;
  }
}

/** Pokretanje: `node deploy/edge/dev-proxy.mjs` (ili `pnpm edge`). Vraća poslužitelje (jedan po adresi). */
export async function main(env = process.env) {
  const port = Number(env['DUCTURA_EDGE_PORT'] || DEFAULT_PORT);
  const host = env['DUCTURA_EDGE_HOST'] || 'localhost';
  const targets = targetsFromEnv(env);
  const servers = await listenEdge({ targets, port, host, log: (line) => console.error(`[edge] ${line}`) });
  console.log(`[edge] sluša na http://localhost:${port}/`);
  for (const [key, target] of Object.entries(targets)) console.log(`[edge]   ${key} -> ${target.host}`);
  return servers;
}

if (isMain(import.meta.url)) {
  main().catch((error) => {
    console.error(`[edge] ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
