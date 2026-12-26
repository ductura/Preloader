// Tablica ruta (deploy/edge/routes.ts, P-0.10): rewriteovi Nexta (src/rewrites.ts kroz next.config.ts) i
// lokalni edge (deploy/edge/dev-proxy.mjs) za istu putanju daju isti cilj. Namjerne razlike su u tablici
// izričito: `/app/web` s preloadera lokalni edge šalje s 307 na `/o/`, a stare adrese iz karte adresa (D-318,
// tablica 301, uz staru osnovu fronta `/app/web` i `/app/chrome`) lokalni edge preusmjerava, dok ih rewrite ne
// poznaje (produkcijski rub, DAN-939). Usluge su lažni
// poslužitelji na 127.0.0.1; mreže izvan računala nema.
//
// Strana rewritea: pravila iz `next.config.ts` primjenjuju se redom kojim ih Next primjenjuje
// (beforeFiles, stranice, afterFiles, fallback). Stvarni `next start` za iste putanje provjerava
// test/next-start.test.ts. Strana edgea: stvarni edge pred lažnim uslugama i lažnim preloaderom koji
// odgovara kao Next bez varijabli usluga.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createEdge, routeFor, targetsFromEnv } from '../deploy/edge/dev-proxy.mjs';
import { EDGE_ONLY_REDIRECT, ENTRY_REWRITES, FIRST_SCREEN_PATH, LEGACY_REDIRECTS, redirectFor, ROUTES, serviceFor, SERVICES, type Service } from '../deploy/edge/routes.ts';
import nextConfig from '../next.config.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const SERVICE_NAMES = Object.keys(SERVICES) as Service[];

/** Cilj zahtjeva: usluga s putanjom koju je primila, stranica preloadera sa statusom, ili preusmjeravanje. */
type Target = string;
const toService = (service: Service, path: string): Target => `${service} ${path}`;
const toPreloader = (status: number): Target => `preloader ${status}`;
const toRedirect = (status: number, location: string): Target => `${status} -> ${location}`;

// ——— Strana rewritea: next.config.ts ———

interface NextRewrite {
  source: string;
  destination: string;
}
interface NextRewrites {
  beforeFiles: NextRewrite[];
  afterFiles: NextRewrite[];
  fallback: NextRewrite[];
}

/** Putanje koje Next poslužuje sam (Pages i App Router), iz datoteka repoa. */
function nextPages(): Set<string> {
  const pages = new Set<string>();
  for (const file of readdirSync(join(root, 'pages'))) {
    const name = file.replace(/\.tsx?$/, '');
    if (name.startsWith('_')) continue;
    pages.add(name === 'index' ? '/' : `/${name}`);
  }
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/^(page|route)\.tsx?$/.test(entry.name)) {
        const segments = relative(join(root, 'app'), dir).split(/[\\/]/).filter((s) => s && !/^\(.*\)$/.test(s));
        pages.add(`/${segments.join('/')}`);
      }
    }
  };
  walk(join(root, 'app'));
  return pages;
}
const PAGES = nextPages();
/** Ruta na koju fallback šalje nepoznatu putanju; odgovara s 404 (app/(ulaz)/stranica-ne-postoji). */
const NOT_FOUND_ROUTE = '/stranica-ne-postoji';

/** Izvor rewritea u obliku koji koristimo (`/x`, `/x/:path*`, `/:path*`) prema putanji; vraća odredište ili null. */
function applyRewrite(rule: NextRewrite, path: string): string | null {
  const star = /^(.*)\/:path\*$/.exec(rule.source);
  if (star) {
    const base = star[1] ?? '';
    if (path !== base && !path.startsWith(`${base}/`)) return null;
    const rest = path.slice(base.length + 1);
    return rule.destination.replace(/\/:path\*$/, rest === '' ? '' : `/${rest}`);
  }
  return rule.source === path ? rule.destination : null;
}

/** Usluga čije je podrijetlo u odredištu, po varijablama okoline. */
function serviceOfDestination(env: Record<string, string>, destination: string): { service: Service; path: string } | null {
  const url = new URL(destination);
  for (const service of SERVICE_NAMES) {
    const value = env[SERVICES[service].rewriteEnv];
    if (value && new URL(value).origin === url.origin) return { service, path: `${url.pathname}${url.search}` };
  }
  return null;
}

async function rewritesFor(env: Record<string, string>): Promise<NextRewrites> {
  const saved = { ...process.env };
  for (const service of SERVICE_NAMES) delete process.env[SERVICES[service].rewriteEnv];
  Object.assign(process.env, env, { DUCTURA_ULAZ: 'puni' });
  try {
    const rewrites = await nextConfig.rewrites?.();
    if (!rewrites || Array.isArray(rewrites)) throw new Error('next.config.ts mora vratiti beforeFiles, afterFiles i fallback');
    return rewrites as NextRewrites;
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

/** Kamo Next s ovim rewriteovima šalje putanju (s upitom). */
function nextTarget(rewrites: NextRewrites, env: Record<string, string>, target: string): Target {
  const [rawPath = '', query] = target.split(/\?(.*)/s, 2);
  const search = query === undefined ? '' : `?${query}`;
  const resolve = (destination: string): Target => {
    if (/^https?:\/\//.test(destination)) {
      const found = serviceOfDestination(env, `${destination}${search}`);
      if (!found) throw new Error(`odredište ${destination} nije nijedna usluga`);
      return toService(found.service, found.path);
    }
    return destination === NOT_FOUND_ROUTE ? toPreloader(404) : toPreloader(PAGES.has(destination) ? 200 : 404);
  };
  // Next uspoređuje putanju bez završne kose crte (`trailingSlash: false`); provjereno na `next start`.
  let path = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;
  for (const rule of rewrites.beforeFiles) {
    const destination = applyRewrite(rule, path);
    // Vanjsko odredište (javne putanje karte adresa, npr. `/` na naslovnicu fronta) Next odmah prosljeđuje.
    if (destination !== null && /^https?:\/\//.test(destination)) return resolve(destination);
    if (destination !== null) path = destination;
  }
  if (PAGES.has(path)) return resolve(path);
  for (const rule of rewrites.afterFiles) {
    const destination = applyRewrite(rule, path);
    if (destination !== null) return resolve(destination);
  }
  for (const rule of rewrites.fallback) {
    const destination = applyRewrite(rule, path);
    if (destination !== null) return resolve(destination);
  }
  return toPreloader(404);
}

// ——— Strana edgea: stvarni dev-proxy ———

const servers: Server[] = [];
const seen: { upstream: Service | 'preloader'; url: string }[] = [];
const ports = {} as Record<Service, number>;
let preloaderRewrites: NextRewrites;
let edgeOrigin = '';
let edgeOriginWithoutVariants = '';

async function listen(server: Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

function fakeService(name: Service): Server {
  return createServer((req, res) => {
    seen.push({ upstream: name, url: req.url ?? '' });
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Upstream': name }).end(name);
  });
}

/** Lažni preloader: odgovara kao Next bez varijabli usluga (stranica 200, sve ostalo 404). */
function fakePreloader(): Server {
  return createServer((req, res) => {
    const url = req.url ?? '/';
    seen.push({ upstream: 'preloader', url });
    const status = nextTarget(preloaderRewrites, {}, url) === toPreloader(200) ? 200 : 404;
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Upstream': 'preloader' }).end(String(status));
  });
}

/** Zahtjev s putanjom točno kako je napisana (fetch bi je normalizirao). */
function rawGet(origin: string, target: string, referer?: string): Promise<{ status: number; headers: string }> {
  const { hostname, port } = new URL(origin);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), hostname, () => {
      const ref = referer === undefined ? '' : `Referer: ${referer}\r\n`;
      socket.write(`GET ${target} HTTP/1.1\r\nHost: ${hostname}:${port}\r\n${ref}Connection: close\r\n\r\n`);
    });
    let data = '';
    socket.on('data', (chunk) => (data += chunk.toString()));
    socket.on('end', () => resolve({ status: Number(data.split(' ')[1]), headers: data.split('\r\n\r\n')[0] ?? '' }));
    socket.on('error', reject);
  });
}

async function edgeTarget(origin: string, target: string, referer?: string): Promise<Target> {
  seen.length = 0;
  const res = await rawGet(origin, target, referer);
  if (seen.length === 0) {
    const location = /\r\nLocation: ([^\r\n]*)/i.exec(res.headers)?.[1] ?? '';
    return toRedirect(res.status, location);
  }
  expect(seen).toHaveLength(1);
  const [hit] = seen;
  if (!hit) throw new Error('nema zahtjeva');
  return hit.upstream === 'preloader' ? toPreloader(res.status) : toService(hit.upstream, hit.url);
}

const rewriteEnvAll = (): Record<string, string> =>
  Object.fromEntries(SERVICE_NAMES.map((s) => [SERVICES[s].rewriteEnv, `http://127.0.0.1:${ports[s]}`]));
const rewriteEnvWithoutVariants = (): Record<string, string> =>
  Object.fromEntries(
    SERVICE_NAMES.filter((s) => s !== 'mobile' && s !== 'other').map((s) => [SERVICES[s].rewriteEnv, `http://127.0.0.1:${ports[s]}`]),
  );

beforeAll(async () => {
  for (const service of SERVICE_NAMES) ports[service] = await listen(fakeService(service));
  preloaderRewrites = await rewritesFor({});
  const preloaderPort = await listen(fakePreloader());
  const edgeEnv = (services: Service[]) => ({
    DUCTURA_EDGE_PRELOADER: `http://127.0.0.1:${preloaderPort}`,
    ...Object.fromEntries(services.map((s) => [SERVICES[s].edgeEnv, `http://127.0.0.1:${ports[s]}`])),
  });
  edgeOrigin = `http://127.0.0.1:${await listen(await createEdge({ targets: targetsFromEnv(edgeEnv(SERVICE_NAMES)) }))}`;
  const withoutVariants = SERVICE_NAMES.filter((s) => s !== 'mobile' && s !== 'other');
  edgeOriginWithoutVariants = `http://127.0.0.1:${await listen(await createEdge({ targets: targetsFromEnv(edgeEnv(withoutVariants)) }))}`;
});

afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

// ——— Tablica ———

/** Zahtjev s preloadera istog podrijetla (`/ulaz`, odabir u preloaderu). */
const FIRST_SCREEN = 'first-screen';
/** Zahtjev s naslovnice istog podrijetla (`/`, front institucije; karta adresa D-318). */
const HOME = 'home';
const REFERER_PATH = { [FIRST_SCREEN]: FIRST_SCREEN_PATH, [HOME]: '/' } as const;

/** Zatvoren skup razloga zbog kojih rewrite i lokalni edge smiju dati različit cilj. */
const DIFFERENCES = {
  edgeOnlyRedirect: 'samo lokalni edge (VS-2): odabir „ostala sučelja” s preloadera otvara Web_other',
  legacyRedirect: 'samo lokalni edge: stara adresa iz karte adresa (D-318); na ductura.org je preusmjerava produkcijski rub (DAN-939)',
  trailingSlash: 'ista usluga; Next uspoređuje i prosljeđuje bez završne kose crte, edge putanju ne mijenja',
} as const;

interface Row {
  path: string;
  referer?: keyof typeof REFERER_PATH;
  rewrite: Target;
  /** Izostavljeno: isto kao rewrite. Navedeno samo uz razlog iz `DIFFERENCES`. */
  edge?: Target;
  why?: keyof typeof DIFFERENCES;
}

/** Sve usluge pokrenute i zadane (Vercel s pet varijabli, lokalno `pnpm sve` s pet frontova). */
const ALL: Row[] = [
  // Karta adresa (D-318): naslovnica fronta institucije na `/`, preloader na `/ulaz`; upit ide uz odredište.
  { path: '/', rewrite: toService('front', '/aplikacija/naslovnica') },
  { path: '/?izvor=a', rewrite: toService('front', '/aplikacija/naslovnica?izvor=a') },
  { path: '/ulaz', rewrite: toPreloader(200) },
  { path: '/ulaz/', rewrite: toPreloader(200) },
  { path: '/ulaz?x=1', rewrite: toPreloader(200) },
  // Javne stranice na vrhu adrese, iz fronta institucije pod njegovom osnovom `/aplikacija` (KA-11-EDGE).
  { path: '/preuzimanja', rewrite: toService('front', '/aplikacija/preuzimanja') },
  { path: '/preuzimanja/windows/ductura.msi', rewrite: toService('front', '/aplikacija/preuzimanja/windows/ductura.msi') },
  { path: '/pomoc', rewrite: toService('front', '/aplikacija/pomoc') },
  { path: '/kontakt?tema=pilot', rewrite: toService('front', '/aplikacija/kontakt?tema=pilot') },
  { path: '/uvjeti-koristenja', rewrite: toService('front', '/aplikacija/uvjeti-koristenja') },
  { path: '/privatnost', rewrite: toService('front', '/aplikacija/privatnost') },
  { path: '/pristupacnost', rewrite: toService('front', '/aplikacija/pristupacnost') },
  { path: '/stanje', rewrite: toService('front', '/aplikacija/stanje') },
  { path: '/provjera', rewrite: toService('front', '/aplikacija/provjera') },
  // Aplikacija i administracija doslovno: obje usluge su prešle na javnu adresu (KA-03-WEB, Aplication_front#24).
  { path: '/aplikacija', rewrite: toService('front', '/aplikacija') },
  { path: '/aplikacija/zadaci?x=1', rewrite: toService('front', '/aplikacija/zadaci?x=1') },
  { path: '/aplikacija/prijava', rewrite: toService('front', '/aplikacija/prijava') },
  { path: '/administracija', rewrite: toService('admin', '/administracija') },
  { path: '/administracija/prijava', rewrite: toService('admin', '/administracija/prijava') },
  { path: '/greska.html?status=503', rewrite: toPreloader(200) },
  // `/admin/api/…` se nikad ne preusmjerava (301 bi POST prijave pretvorio u GET): oba ulaza ga prosljeđuju.
  { path: '/admin/api/v1/prijava', rewrite: toService('admin', '/admin/api/v1/prijava') },
  { path: '/api/v1', rewrite: toService('api', '/api/v1') },
  { path: '/api/v1/auth/login?returnTo=%2Faplikacija%2F', rewrite: toService('api', '/api/v1/auth/login?returnTo=%2Faplikacija%2F') },
  { path: '/app/mobile', rewrite: toService('mobile', '/app/mobile') },
  { path: '/app/mobile/zadaci?v=1', rewrite: toService('mobile', '/app/mobile/zadaci?v=1') },
  { path: '/o', rewrite: toService('other', '/o') },
  { path: '/o/zadaci/7', rewrite: toService('other', '/o/zadaci/7') },
  // Izričite razlike.
  {
    path: '/app/web/',
    referer: FIRST_SCREEN,
    rewrite: toPreloader(404),
    edge: toRedirect(EDGE_ONLY_REDIRECT.status, EDGE_ONLY_REDIRECT.location),
    why: 'edgeOnlyRedirect',
  },
  {
    path: '/app/web?x=1',
    referer: FIRST_SCREEN,
    rewrite: toPreloader(404),
    edge: toRedirect(307, '/o/?x=1'),
    why: 'edgeOnlyRedirect',
  },
  { path: '/app/mobile/', rewrite: toService('mobile', '/app/mobile'), edge: toService('mobile', '/app/mobile/'), why: 'trailingSlash' },
  { path: '/o/?q=1', rewrite: toService('other', '/o?q=1'), edge: toService('other', '/o/?q=1'), why: 'trailingSlash' },
  { path: '/aplikacija/', rewrite: toService('front', '/aplikacija'), edge: toService('front', '/aplikacija/'), why: 'trailingSlash' },
  { path: '/pomoc/', rewrite: toService('front', '/aplikacija/pomoc'), edge: toService('front', '/aplikacija/pomoc/'), why: 'trailingSlash' },
  // Stare adrese (tablica 301): lokalni edge preusmjerava, rewrite ih ne poznaje (DAN-939).
  { path: '/admin', rewrite: toService('admin', '/admin'), edge: toRedirect(301, '/administracija'), why: 'legacyRedirect' },
  { path: '/admin/', rewrite: toService('admin', '/admin'), edge: toRedirect(301, '/administracija/'), why: 'legacyRedirect' },
  {
    path: '/admin/postavke?kartica=1',
    rewrite: toService('admin', '/admin/postavke?kartica=1'),
    edge: toRedirect(301, '/administracija/postavke?kartica=1'),
    why: 'legacyRedirect',
  },
  // Stara osnova fronta (`/app/web`, `/app/chrome`) više nema rewritea; lokalni edge je preusmjerava na `/aplikacija`.
  // Povratak iz AAI@EduHr i poveznice naslovnice na `/app/web/` tako stižu u aplikaciju (KA-11-EDGE).
  { path: '/app/web/', referer: HOME, rewrite: toPreloader(404), edge: toRedirect(301, '/aplikacija/'), why: 'legacyRedirect' },
  { path: '/app/web/', rewrite: toPreloader(404), edge: toRedirect(301, '/aplikacija/'), why: 'legacyRedirect' },
  { path: '/app/web', rewrite: toPreloader(404), edge: toRedirect(301, '/aplikacija'), why: 'legacyRedirect' },
  { path: '/app/web/zadaci?x=1', rewrite: toPreloader(404), edge: toRedirect(301, '/aplikacija/zadaci?x=1'), why: 'legacyRedirect' },
  { path: '/app/chrome', rewrite: toPreloader(404), edge: toRedirect(301, '/aplikacija'), why: 'legacyRedirect' },
  { path: '/app/chrome/assets/x.js', rewrite: toPreloader(404), edge: toRedirect(301, '/aplikacija/assets/x.js'), why: 'legacyRedirect' },
  { path: '/app/web/naslovnica', rewrite: toPreloader(404), edge: toRedirect(301, '/'), why: 'legacyRedirect' },
  { path: '/app/web/stanje?x=1', rewrite: toPreloader(404), edge: toRedirect(301, '/stanje?x=1'), why: 'legacyRedirect' },
  { path: '/app/web/pristupacnost', rewrite: toPreloader(404), edge: toRedirect(301, '/pristupacnost'), why: 'legacyRedirect' },
  { path: '/prijava', rewrite: toPreloader(404), edge: toRedirect(301, '/aplikacija/prijava'), why: 'legacyRedirect' },
  { path: '/prijava?greska=pristup', rewrite: toPreloader(404), edge: toRedirect(301, '/aplikacija/prijava?greska=pristup'), why: 'legacyRedirect' },
  { path: '/download/windows?v=2', rewrite: toPreloader(404), edge: toRedirect(301, '/preuzimanja/windows?v=2'), why: 'legacyRedirect' },
  { path: '/api/auth/logout', rewrite: toPreloader(404), edge: toRedirect(308, '/api/v1/auth/logout'), why: 'legacyRedirect' },
  { path: '/aplikacija/naslovnica', rewrite: toService('front', '/aplikacija/naslovnica'), edge: toRedirect(301, '/'), why: 'legacyRedirect' },
  // Nepoznata putanja: 404 u oba (preloader, fallback u next.config.ts).
  ...['/ulaz/x', '/ulazx', '/Ulaz', '/%75laz', '/prijava/x', '/nema-me', '/api/v2/x', '/api/v1x', '/administracijax', '/Aplikacija', '/aplikacijax', '/%61plikacija', '/pomocx', '/Admin', '/%61dmin', '/app/webx', '/App/web/', '/app/chromex', '/app/mobilex', '/ostalo', '/O/x', '/%6F/x', '/app', '/api/authx'].map(
    (path): Row => ({ path, rewrite: toPreloader(404) }),
  ),
];

/** Bez varijabli za Institution_web_mobile i Web_other: njihove putanje daju 404 u oba, ostalo radi. */
const WITHOUT_VARIANTS: Row[] = [
  { path: '/', rewrite: toService('front', '/aplikacija/naslovnica') },
  { path: '/ulaz', rewrite: toPreloader(200) },
  { path: '/api/v1/me', rewrite: toService('api', '/api/v1/me') },
  // Dok `/mobilna/` ne postoji, `/app/mobile/…` bez mobilnog fronta lokalni edge šalje s 302 na `/aplikacija/`.
  { path: '/app/mobile', rewrite: toPreloader(404), edge: toRedirect(302, '/aplikacija/'), why: 'legacyRedirect' },
  { path: '/app/mobile/zadaci?v=1', rewrite: toPreloader(404), edge: toRedirect(302, '/aplikacija/?v=1'), why: 'legacyRedirect' },
  { path: '/o', rewrite: toPreloader(404) },
  { path: '/o/zadaci', rewrite: toPreloader(404) },
  // Bez Web_other nema 307 na `/o/`: i s prvog ekrana `/app/web/` ide 301 u aplikaciju.
  { path: '/app/web/', referer: FIRST_SCREEN, rewrite: toPreloader(404), edge: toRedirect(301, '/aplikacija/'), why: 'legacyRedirect' },
];

describe.each([
  ['sve usluge zadane', ALL, rewriteEnvAll, () => edgeOrigin],
  ['bez Institution_web_mobile i Web_other', WITHOUT_VARIANTS, rewriteEnvWithoutVariants, () => edgeOriginWithoutVariants],
] as const)('%s: rewrite i lokalni edge', (_name, rows, env, origin) => {
  test.each(rows.map((row) => [row.referer ? `${row.path} (${row.referer === HOME ? 's naslovnice' : 's prvog ekrana'})` : row.path, row] as const))('%s', async (_label, row) => {
    const rewrites = await rewritesFor(env());
    const viaRewrite = nextTarget(rewrites, env(), row.path);
    const referer = row.referer === undefined ? undefined : `${origin()}${REFERER_PATH[row.referer]}`;
    const viaEdge = await edgeTarget(origin(), row.path, referer);
    expect({ rewrite: viaRewrite, edge: viaEdge }).toEqual({ rewrite: row.rewrite, edge: row.edge ?? row.rewrite });
  });
});

describe('tablica', () => {
  test('svaka putanja iz tablice ruta ima redak sa svojom uslugom u oba ulaza', () => {
    const covered = new Set(ALL.filter((row) => row.edge === undefined).map((row) => serviceFor(row.path.split('?')[0] ?? '')));
    for (const { service } of ROUTES) expect(covered).toContain(service);
    expect(ALL.some((row) => row.path === FIRST_SCREEN_PATH && row.rewrite === toPreloader(200))).toBe(true);
    for (const entry of ENTRY_REWRITES) {
      // Svaka javna putanja ima redak u kojem oba ulaza daju isto (gola ili s ostatkom putanje).
      const rows = ALL.filter((row) => row.edge === undefined && (row.path.split('?')[0] ?? '').startsWith(entry.path));
      const target = entry.service === null ? toPreloader(200) : `${entry.service} ${entry.destination}`;
      expect(rows.some((row) => row.rewrite.startsWith(target)), entry.path).toBe(true);
    }
    for (const redirect of LEGACY_REDIRECTS) {
      const rows = [...ALL, ...WITHOUT_VARIANTS];
      expect(rows.some((row) => row.why === 'legacyRedirect' && (row.path.split('?')[0] ?? '').startsWith(redirect.path)), redirect.path).toBe(true);
    }
  });

  test('svaka izričita razlika ima razlog, a razlog odgovara retku', () => {
    for (const row of [...ALL, ...WITHOUT_VARIANTS]) {
      const path = row.path.split('?')[0] ?? '';
      const service = serviceFor(path);
      if (row.edge === undefined) {
        expect(row.why).toBeUndefined();
        continue;
      }
      expect(row.why, row.path).toBeDefined();
      if (row.why === 'edgeOnlyRedirect') {
        expect(EDGE_ONLY_REDIRECT.paths).toContain(path);
        expect(row.referer).toBe(FIRST_SCREEN);
        // Stara osnova fronta nema rewritea (KA-11-EDGE): na Vercelu je to 404 preloadera, lokalno 307 na Web_other.
        expect(row.rewrite).toBe(toPreloader(404));
        expect(row.edge.startsWith(`${EDGE_ONLY_REDIRECT.status} -> ${EDGE_ONLY_REDIRECT.location}`)).toBe(true);
      } else if (row.why === 'legacyRedirect') {
        const moved = redirectFor(path);
        expect(moved, row.path).not.toBeNull();
        expect(row.edge.startsWith(`${moved?.status} -> ${moved?.location}`)).toBe(true);
      } else {
        const entry = ENTRY_REWRITES.find((e) => path === e.path || path.startsWith(`${e.path}/`));
        // Ista usluga, putanja se razlikuje samo u završnoj kosoj crti.
        const owner = service ?? entry?.service ?? null;
        expect(owner).not.toBeNull();
        const strip = (t: string) => t.replace(/\/(?=\?|$)/, '');
        expect(row.rewrite.split(' ')[0]).toBe(owner);
        expect(row.edge.split(' ')[0]).toBe(owner);
        expect(strip(row.rewrite)).toBe(strip(row.edge));
        expect(path.endsWith('/')).toBe(true);
      }
    }
    expect(ALL.filter((row) => row.why === 'edgeOnlyRedirect').length).toBeGreaterThan(0);
    expect(ALL.filter((row) => row.why === 'legacyRedirect').length).toBeGreaterThan(0);
  });

  test('prefiksi se ne preklapaju i počinju kosom crtom', () => {
    for (const a of ROUTES) {
      expect(a.prefix).toMatch(/^\/[^?#]*[^/]$/);
      for (const b of ROUTES) if (a !== b) expect(b.prefix === a.prefix || b.prefix.startsWith(`${a.prefix}/`)).toBe(false);
    }
  });

  test('usluga bez zadanog lokalnog cilja lokalno postoji samo uz varijablu', () => {
    expect(routeFor('/app/mobile/x')).toBe('preloader');
    expect(routeFor('/o/x')).toBe('preloader');
    const targets = targetsFromEnv({ DUCTURA_EDGE_MOBILE: 'http://localhost:5174', DUCTURA_EDGE_OTHER: 'http://localhost:5175' });
    expect(routeFor('/app/mobile/x', undefined, targets)).toBe('mobile');
    expect(routeFor('/o/x', undefined, targets)).toBe('other');
  });
});

describe('podrijetlo s putanjom ruši izgradnju', () => {
  test.each(SERVICE_NAMES.map((s) => SERVICES[s].rewriteEnv))('%s: next.config.ts odbija rewrite', async (name) => {
    await expect(rewritesFor({ [name]: 'https://usluga.example.test/putanja' })).rejects.toThrow(new RegExp(name));
  });

  test('stvarni next build pada prije prevođenja', async () => {
    const project = join(root, `.next-proba-${randomBytes(4).toString('hex')}`);
    mkdirSync(project);
    try {
      for (const entry of ['pages', 'app', 'src', 'scripts', 'deploy', 'next.config.ts', 'package.json', 'tsconfig.json', 'tsconfig.next.json']) {
        cpSync(join(root, entry), join(project, entry), { recursive: true });
      }
      const { code, out } = await new Promise<{ code: number | null; out: string }>((resolve, reject) => {
        const child = spawn(process.execPath, [join(root, 'node_modules', 'next', 'dist', 'bin', 'next'), 'build'], {
          cwd: project,
          env: { ...process.env, DUCTURA_ULAZ: 'puni', NEXT_TELEMETRY_DISABLED: '1', WEB_OTHER_URL: 'https://other.example.test/o' },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let log = '';
        child.stdout.on('data', (c: Buffer) => (log += c.toString()));
        child.stderr.on('data', (c: Buffer) => (log += c.toString()));
        child.once('error', reject);
        child.once('exit', (exit) => resolve({ code: exit, out: log }));
      });
      expect(code).not.toBe(0);
      expect(out).toContain('WEB_OTHER_URL must be an origin without a path, query or fragment');
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  }, 120_000);
});
