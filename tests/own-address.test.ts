/**
 * Sable never opens itself in the Browser tab, whatever spelling of its loopback address a page or an
 * agent uses (shared/own-address.ts, the shell's guards in electron/main.ts), and the production
 * server answers, and accepts the bridge's socket, only at its canonical host (server/serve.ts,
 * server/bridge.ts `originAllowed`).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { isLoopbackHost, isOwnAddress } from '../shared/own-address';
import { originAllowed } from '../server/bridge';
import { createStaticServer } from '../server/serve';

const APP = 'http://127.0.0.1:47317';

describe('the app itself, in every loopback spelling', () => {
  it('is its own port on any loopback host', () => {
    for (const u of [
      'http://127.0.0.1:47317/',
      'http://localhost:47317/',
      'http://LOCALHOST:47317/x?y',
      'http://localhost.:47317/',
      'http://127.0.0.1.:47317/',
      'http://127.1:47317/',
      'http://0x7f.1:47317/',
      'http://2130706433:47317/',
      'http://127.0.0.2:47317/',
      'http://127.255.1.9:47317/',
      'http://[::1]:47317/',
      'http://[0:0:0:0:0:0:0:1]:47317/',
      'http://[::ffff:127.0.0.1]:47317/',
      'http://0.0.0.0:47317/',
      'http://[::]:47317/',
      'http://sable.localhost:47317/',
      'https://localhost:47317/',
      'ws://localhost:47317/__sable',
      'ws://[::1]:47317/__sable',
    ]) expect(isOwnAddress(u, APP), u).toBe(true);
  });

  it('is nothing else: another port, another host, another scheme', () => {
    for (const u of [
      'http://localhost:47318/',
      'http://localhost/',
      'http://127.0.0.1:5173/',
      'http://192.168.1.4:47317/',
      'http://example.com:47317/',
      'http://localhost.example.com:47317/',
      'http://[::2]:47317/',
      'http://[::ffff:c0a8:104]:47317/',
      'file:///C:/x',
      'about:blank',
      'not a url',
    ]) expect(isOwnAddress(u, APP), u).toBe(false);
  });

  it('holds for the dev server too (5173): its port on any loopback spelling', () => {
    expect(isOwnAddress('http://127.0.0.1:5173/', 'http://localhost:5173')).toBe(true);
    expect(isOwnAddress('http://[::1]:5173/?gallery', 'http://localhost:5173')).toBe(true);
    expect(isOwnAddress('http://localhost:5174/', 'http://localhost:5173')).toBe(false);
  });

  it('an app on a real host is only its exact origin', () => {
    expect(isOwnAddress('https://desk.example/', 'https://desk.example')).toBe(true);
    expect(isOwnAddress('http://localhost:443/', 'https://desk.example')).toBe(false);
    expect(isOwnAddress('http://localhost:47317/', '')).toBe(false);
  });

  it('knows a loopback host by its name or address', () => {
    expect(isLoopbackHost('localhost..')).toBe(true);
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('[::1]')).toBe(true);
    expect(isLoopbackHost('128.0.0.1')).toBe(false);
    expect(isLoopbackHost('[fe80::1]')).toBe(false);
  });
});

describe('the bridge socket at its canonical host', () => {
  const req = (headers: Record<string, string>) => ({ headers });
  const HOST = '127.0.0.1:47317';
  it('takes only the canonical Host and origin', () => {
    expect(originAllowed(req({ host: HOST, origin: `http://${HOST}` }), HOST)).toBe(true);
    expect(originAllowed(req({ host: HOST }), HOST)).toBe(true);
    expect(originAllowed(req({ host: 'localhost:47317', origin: 'http://localhost:47317' }), HOST)).toBe(false);
    expect(originAllowed(req({ host: '[::1]:47317', origin: 'http://[::1]:47317' }), HOST)).toBe(false);
    expect(originAllowed(req({ host: HOST, origin: 'http://localhost:47317' }), HOST)).toBe(false);
    expect(originAllowed(req({ host: 'localhost:47317' }), HOST)).toBe(false);
  });
  it('the dev server keeps any loopback name with a matching host', () => {
    expect(originAllowed(req({ host: 'localhost:5173', origin: 'http://localhost:5173' }))).toBe(true);
    expect(originAllowed(req({ host: '127.0.0.1:5173', origin: 'http://localhost:5173' }))).toBe(false);
    expect(originAllowed(req({ host: 'evil.test:5173', origin: 'http://evil.test:5173' }))).toBe(false);
  });
});

describe('the production server at its canonical host', () => {
  const servers: Server[] = [];
  const dirs: string[] = [];
  afterEach(() => {
    for (const s of servers.splice(0)) s.close();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('serves the UI only to requests addressed to 127.0.0.1:<port>', async () => {
    const own = mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'own-address-'));
    dirs.push(own);
    writeFileSync(path.join(own, 'index.html'), '<title>Sable</title>');
    let canonical: string | undefined;
    const server = createStaticServer(own, undefined, undefined, () => canonical);
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    canonical = `127.0.0.1:${port}`;
    const get = (host: string) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const r = request({ host: '127.0.0.1', port, path: '/', headers: { host } }, (res) => {
          let body = '';
          res.on('data', (d) => (body += d));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        });
        r.on('error', reject);
        r.end();
      });
    expect(await get(`127.0.0.1:${port}`)).toMatchObject({ status: 200, body: '<title>Sable</title>' });
    for (const host of [`localhost:${port}`, `[::1]:${port}`, `localhost.:${port}`, `127.0.0.2:${port}`]) {
      const r = await get(host);
      expect(r.status, host).toBe(403);
      expect(r.body).not.toContain('Sable</title>');
    }
  });
});
