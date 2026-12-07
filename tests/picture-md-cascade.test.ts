import { existsSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright-core';

/**
 * The review of desk round 11 (M1), run through the cascade: over a picture an answer's body is full ivory,
 * and every quieter body in the conversation (thinking, a step's prose, a sub-step's words, the nod under an
 * answer, a file's caption) keeps its own tone. The rule over a picture sets the token the markdown base reads
 * (`--md-body`); before, it set `--md-fg` itself at (0,4,0) and turned every one of them full ivory.
 * Resolved by the installed Edge (headless) with the app's own stylesheets; skipped where there is none.
 */
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => existsSync(p));
const css = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const BODIES = {
  body: '<div class="md" id="body">Words</div>',
  think: '<div class="think-body"><div class="md" id="think">Words</div></div>',
  sub: '<div class="tl-sub"><div class="md" id="sub">Words</div></div>',
  prose: '<div class="detail-prose"><div class="md" id="prose">Words</div></div>',
  nod: '<div class="fold-text fold-tail"><div class="md" id="nod">Words</div></div>',
  caption: '<div class="fshare-caption md" id="caption">Words</div>',
  story: '<div class="story"><div class="tl-sub" data-t="text"><div class="md" id="story">Words</div></div></div>',
} as const;
type Id = keyof typeof BODIES;

describe.skipIf(!EDGE)('the markdown bodies over a picture, resolved by the cascade (review r11 M1)', () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: EDGE, headless: true });
    page = await browser.newPage();
    const sheets = ['src/styles/tokens.css', 'src/components/markdown.css', 'src/features/timeline/timeline.css', 'src/features/timeline/files.css'].map(css).join('\n');
    await page.setContent(`<!doctype html><html><head><style>${sheets}</style></head><body><div class="tl-content">${Object.values(BODIES).join('')}</div><div class="md" id="outside">Words</div></body></html>`);
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  const colours = async (picture: boolean) => {
    await page.evaluate((on) => (on ? document.documentElement.setAttribute('data-picture', '') : document.documentElement.removeAttribute('data-picture')), picture);
    return page.evaluate((ids) => Object.fromEntries(ids.map((id) => [id, getComputedStyle(document.getElementById(id)!).color])), [...Object.keys(BODIES), 'outside']) as Promise<Record<Id | 'outside', string>>;
  };

  it('an answer’s body turns full ivory over a picture; on ink it is a step softer', async () => {
    const ink = await colours(false);
    const pic = await colours(true);
    const ivory = await page.evaluate(() => {
      const probe = document.createElement('i');
      probe.style.color = 'var(--text)';
      document.body.append(probe);
      return getComputedStyle(probe).color;
    });
    expect(pic.body).toBe(ivory);
    expect(ink.body).not.toBe(ivory);
    // Only the conversation's: a body outside it keeps the base.
    expect(pic.outside).toBe(ink.outside);
  });

  // Each quieter body and its token; over a picture the conversation's secondary tones step up a little (S5).
  const QUIET = { think: '--text-3', sub: '--text-2', prose: '--text-2', nod: '--text-2', caption: '--text-2', story: '--text-3' } as const;
  const token = (name: string) =>
    page.evaluate((n) => {
      const probe = document.createElement('i');
      probe.style.color = `var(${n})`;
      document.querySelector('.tl-content')!.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    }, name);

  it('every quieter body keeps its own tone over a picture, never the body’s ivory', async () => {
    for (const picture of [false, true]) {
      const got = await colours(picture);
      for (const [id, name] of Object.entries(QUIET) as [keyof typeof QUIET, string][]) {
        expect(got[id], `${id} ${picture}`).toBe(await token(name));
        expect(got[id], `${id} ${picture}`).not.toBe(got.body);
      }
    }
  });

  it('over a picture the secondary tones step up toward the next, on ink they are the tokens', async () => {
    const lum = (c: string) => {
      // A mixed colour reads back as `color(srgb r g b)` in 0..1, a plain one as `rgb(r, g, b)` in 0..255.
      const scale = c.startsWith('color(') ? 1 : 255;
      const [r, g, b] = c.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number).map((v) => ((v /= scale) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    await colours(false);
    const ink = { t2: await token('--text-2'), t3: await token('--text-3') };
    expect(ink).toEqual({ t2: 'rgb(174, 173, 169)', t3: 'rgb(122, 121, 117)' });
    await colours(true);
    const pic = { t2: await token('--text-2'), t3: await token('--text-3') };
    expect(lum(pic.t3)).toBeGreaterThan(lum(ink.t3));
    expect(lum(pic.t3)).toBeLessThan(lum(ink.t2));
    expect(lum(pic.t2)).toBeGreaterThan(lum(ink.t2));
  });
});
