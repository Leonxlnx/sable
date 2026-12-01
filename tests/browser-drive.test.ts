import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

describe('what the person sees while the agent drives', () => {
  const css = readFileSync(path.join(__dirname, '../src/features/rail/browser.css'), 'utf8').replace(/\r\n/g, '\n');
  const rule = (selector: string) => {
    const at = css.indexOf(`\n${selector} {`);
    return at < 0 ? '' : css.slice(at, css.indexOf('\n}', at));
  };

  it('the line that says who uses the page lies over the toolbar and takes no room: the page never moves or changes height for it', () => {
    const line = rule('.bw-line');
    expect(line).toContain('position: absolute;');
    expect(line).toContain('top: 0;');
    expect(line).toContain('height: var(--rail-bar-h);');
    // Opaque, and there in one frame: a fill lets the toolbar show through, a fade lays two rows of words over each other.
    expect(line).toContain('background-color: var(--sheet);');
    expect(line).not.toContain('animation');
    expect(line).not.toContain('flex-shrink');
  });

  it('what is under the line takes no focus, and the line says where the agent is and what it does', () => {
    const tab = readFileSync(path.join(__dirname, '../src/features/rail/BrowserTab.tsx'), 'utf8');
    expect(tab).toContain('<div className="bw-bar" inert={!!lineFor(page, running)}>');
    expect(tab).toContain('where={page.url ? addressParts(page.url).host : undefined}');
    const ui = readFileSync(path.join(__dirname, '../src/features/rail/BrowserAgentUi.tsx'), 'utf8');
    expect(ui).toContain("`${name} is using ${where || 'this page'}`");
  });

  it('a tool that worked the page between turns does not make the next turn say the agent drives', async () => {
    const { handsBack, lineFor } = await import('../src/features/rail/BrowserAgentUi');
    // The turn ends: handed back. A turn begins: handed back too (what a sub-agent left after the last one).
    expect(handsBack(true, false)).toBe(true);
    expect(handsBack(false, true)).toBe(true);
    expect(handsBack(false, false)).toBe(true);
    // Within a turn (and a tab mounted into one) the agent's own mark stays.
    expect(handsBack(true, true)).toBe(false);
    // What it prevents: a mark left at rest locks the bar for the whole next turn.
    expect(lineFor({ driving: true }, true)).toEqual({ kind: 'driving', yielding: undefined });
    const tab = readFileSync(path.join(__dirname, '../src/features/rail/BrowserTab.tsx'), 'utf8');
    expect(tab).toMatch(/const back = handsBack\(wasRunning\.current, running\);\s+wasRunning\.current = running;\s+if \(!back\) return;\s+for \(const id of getTabs\(sessionId\)\.ids\) if \(getPage\(id\)\.driving\) setPage\(id, \{ driving: undefined, yielding: undefined \}\);/);
  });

  it('in a narrow panel the step\'s word takes the path\'s room, never the host\'s', () => {
    expect(rule('.bw-addr')).toBeTruthy();
    expect(css).toMatch(/\.bw-addr \{\n {2}container-type: inline-size;\n\}\n\n@container \(max-width: 330px\) \{\n {2}\.bw-addr\[data-agent\] \.bw-addr-path \{\n {4}display: none;/);
  });
});
