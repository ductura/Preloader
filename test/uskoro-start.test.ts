// „Uskoro!” kroz stvarni `next build` i `next start` (ULAZ-USKORO): svaka adresa daje istu stranicu sa statusom 200,
// samo znak i „Uskoro!”, bez poveznica, gumba i skripti; usluge iza se ne pozivaju. Izgradnja ide u privremenu kopiju
// (`.next-proba-*`), kao u test/next-start.test.ts. Usluge su lažni poslužitelji na 127.0.0.1; mreže izvan računala nema.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const NEXT_BIN = join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const COPY = ['pages', 'public', 'src', 'scripts', 'deploy', 'next.config.ts', 'package.json', 'tsconfig.json'];

const hits: string[] = [];
const servers: Server[] = [];
let project: string;
let next: ChildProcess | undefined;
let origin: string;
let log = '';

async function listen(server: Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

const fakeService = (name: string) =>
  createServer((req, res) => {
    hits.push(`${name} ${req.method} ${req.url}`);
    res.writeHead(201).end(`odgovor ${name}`);
  });

function run(args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [NEXT_BIN, ...args], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (out += c.toString()));
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`next ${args[0]} izašao ${code}:\n${out}`))));
  });
}

beforeAll(async () => {
  const ports = [await listen(fakeService('api')), await listen(fakeService('front')), await listen(fakeService('admin'))];
  project = join(root, `.next-proba-${randomBytes(4).toString('hex')}`);
  mkdirSync(project);
  for (const entry of COPY) cpSync(join(root, entry), join(project, entry), { recursive: true });
  // Varijable usluga su postavljene uz `DUCTURA_ULAZ=uskoro`: usluge se ne smiju prosljeđivati.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: '1',
    INSTITUTION_SERVER_URL: `http://127.0.0.1:${ports[0]}`,
    INSTITUTION_FRONT_URL: `http://127.0.0.1:${ports[1]}`,
    APLICATION_FRONT_URL: `http://127.0.0.1:${ports[2]}`,
  };
  env['DUCTURA_ULAZ'] = 'uskoro';
  delete env['VERCEL_ENV'];
  await run(['build'], env);
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  origin = `http://127.0.0.1:${port}`;
  next = spawn(process.execPath, [NEXT_BIN, 'start', '-p', String(port), '-H', '127.0.0.1'], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] });
  next.stdout?.on('data', (c: Buffer) => (log += c.toString()));
  next.stderr?.on('data', (c: Buffer) => (log += c.toString()));
  const until = Date.now() + 30_000;
  for (;;) {
    try {
      if ((await fetch(`${origin}/`)).ok) break;
    } catch {
      // još se pokreće
    }
    if (Date.now() > until) throw new Error(`next start ne odgovara:\n${log}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}, 240_000);

afterAll(async () => {
  if (next && next.exitCode === null) {
    const exited = new Promise((resolve) => next?.once('exit', resolve));
    next.kill('SIGTERM');
    await exited;
  }
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  if (project) rmSync(project, { recursive: true, force: true });
});

const PATHS = [
  '/', '/?izvor=a', '/app/web/', '/app/web', '/app/chrome/a/b', '/admin/prijava', '/administracija', '/aplikacija/prijava',
  '/preuzimanje', '/preuzimanje?sustav=windows', '/preuzimanja/windows/a.msi', '/ulaz', '/Ulaz/', '/greska', '/greska.html?status=503',
  '/404', '/500', '/api/v1', '/api/v1/me', '/api/v1/auth/login?returnTo=%2F', '/o/x', '/nema-me', '/a/b/c/d', '/stranica-ne-postoji',
  '/favicon.ico', '/uskoro', '/ductus',
];

describe('next start: cijela domena je „Uskoro!”', () => {
  let reference = '';
  test('/ je stranica: lang=hr, naslov Ductura, znak iznad naslova, samo to', async () => {
    const res = await fetch(`${origin}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    reference = await res.text();
    expect(reference).toContain('<html lang="hr">');
    expect(reference).toMatch(/<title[^>]*>Ductura<\/title>/);
    expect(reference).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg"');
    expect(reference).toContain('viewBox="0 0 120 120"');
    expect(reference.indexOf('<svg')).toBeLessThan(reference.indexOf('<h1>'));
    expect(reference).toContain('<h1>Uskoro!</h1>');
    // Bez JavaScripta, poveznica, gumba, obrazaca i polja; vidljivi tekst je samo „Uskoro!”.
    expect(reference).not.toMatch(/<script|<a[\s>]|<button|<form|<input|<noscript[^>]*>[^<]|href="\/(?!favicon)|onclick/i);
    const body = reference.slice(reference.indexOf('<body'));
    expect(body.replace(/<svg[^]*?<\/svg>/, '').replace(/<[^>]+>/g, '').trim()).toBe('Uskoro!');
  });

  test.each(PATHS)('%s vraća 200 i istu stranicu', async (path) => {
    const res = await fetch(`${origin}${path}`, { redirect: 'manual' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(res.headers.get('x-robots-tag')).toBeNull();
    expect(await res.text()).toBe(reference);
  });

  test('/favicon.svg je znak', async () => {
    const res = await fetch(`${origin}/favicon.svg`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^image\/svg\+xml/);
    expect(await res.text()).toContain('viewBox="0 0 120 120"');
  });

  test.each(['POST', 'PUT', 'DELETE', 'PATCH'])('%s /api/v1/... ne stiže do usluge i ne vraća podatke', async (method) => {
    hits.length = 0;
    const res = await fetch(`${origin}/api/v1/client-context`, { method, headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' });
    expect(res.status).not.toBe(201);
    expect(await res.text()).not.toContain('odgovor');
    expect(hits).toEqual([]);
  });

  test('nijedna usluga nije primila zahtjev', () => expect(hits).toEqual([]));
});
