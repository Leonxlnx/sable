import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BrowserAnswer, BrowserRequest, TextItem, ToolItem } from '@shared/protocol';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { pickScenario } from '../server/providers/demo-scenarios';

/** The Browser tab driven the way an agent drives it: the scripted Demo run and what the tools answer. */

describe('demo: "browser script" calls the listed tools in order', () => {
  let cleanup: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
  });

  it('is picked only by a message that starts with the words', () => {
    expect(pickScenario('browser script [{"op":"read"}]', 'default', 0).id).toBe('browserScript');
    // Words of other scenarios inside the list change nothing.
    expect(pickScenario('browser script [{"op":"click","input":{"text":"Sign in"}}]', 'default', 0).id).toBe('browserScript');
    expect(pickScenario('open the browser', 'default', 0).id).toBe('browser');
  });

  it('runs each step through the real tool path and reports them in a line each', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'sable-browser-drive-'));
    const app = new App({ home, providers: [(c) => new DemoProvider(c, { speed: 0 })], quiet: true });
    cleanup = async () => {
      await app.dispose();
      rmSync(home, { recursive: true, force: true });
    };
    const url = 'http://localhost:4599/';
    const seen: BrowserRequest[] = [];
    app.subscribe((e) => {
      if (e.type !== 'browser.request') return;
      const r = e.request;
      if (r.op !== 'state') seen.push(r);
      const answer: BrowserAnswer = r.op === 'click' ? { ok: false, url, error: 'Nothing on the page matches "#nope".' } : { ok: true, url, title: 'Test page', text: 'Hello', target: 'textbox "Name"' };
      setTimeout(() => void app.call('browser.respond', { sessionId: r.sessionId, requestId: r.id, answer }), 5);
    });
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'relay-api'), mode: 'default' });
    const rt = app.runtime(snap.session.id);
    const steps = [
      { op: 'open', input: { url } },
      { op: 'type', input: { selector: '#name', text: 'Ada' } },
      { op: 'click', input: { selector: '#nope' } },
      { op: 'sign_in', input: {} },
      { op: 'read', input: {} },
    ];
    await app.call('session.send', { sessionId: rt.id, text: 'browser script ' + JSON.stringify(steps) });
    const start = Date.now();
    while ((rt.turnActive || rt.meta.status === 'running') && Date.now() - start < 8000) await new Promise((r) => setTimeout(r, 5));
    const tools = rt.items.filter((i): i is ToolItem => i.type === 'tool' && i.kind === 'browser');
    expect(seen.map((r) => r.op)).toEqual(['open', 'type', 'click', 'read']);
    expect(tools.map((t) => t.status)).toEqual(['done', 'done', 'error', 'done']);
    const said = rt.items.filter((i): i is TextItem => i.type === 'text').at(-1)?.text ?? '';
    const lines = said.split('\n');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toMatch(/^- browser_open: ok, \d+ ms$/);
    expect(lines[2]).toMatch(/^- browser_click: failed, \d+ ms$/);
    expect(lines[3]).toBe('- sign_in: not a tool');
    expect(lines[4]).toMatch(/^- browser_read: ok, \d+ ms$/);
  });
});
