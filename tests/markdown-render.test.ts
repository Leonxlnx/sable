import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown, SHORT_CODE } from '@/components/Markdown';
import { FileLinksProvider } from '@/lib/file-links';

const LINKS = { files: { 'src/app.ts': '/work/src/app.ts' }, cwd: '/work' };
const linked = (text: string, streaming = false) => renderToStaticMarkup(createElement(FileLinksProvider, { value: LINKS, children: createElement(Markdown, { text, streaming }) }));
const html = (text: string, streaming = false) => renderToStaticMarkup(createElement(Markdown, { text, streaming }));

describe('Markdown', () => {
  it('renders GitHub alerts as a callout with the kind named, the marker gone', () => {
    const out = html('> [!NOTE]\n> The key is read from `.env` on start.');
    expect(out).toContain('class="md-callout"');
    expect(out).toContain('data-kind="note"');
    expect(out).toContain('>Note</div>');
    expect(out).not.toContain('[!NOTE]');
    expect(out).not.toMatch(/<p><br\/?>/);
    expect(out).toContain('<code class="md-code" data-short="">.env</code>');
    // A marker with words on its own line, and the other kinds.
    expect(html('> [!WARNING] Careful\n> with this')).toContain('>Warning</div>');
    expect(html('> [!TIP]\n> one')).toContain('data-kind="tip"');
  });

  it('lets a chip hug a bracket or closing punctuation beside it, and nothing else', () => {
    // A file in brackets: the chip hugs both brackets (its padding beside them read as typed spaces).
    expect(linked('See the store (`src/app.ts`) for it.')).toMatch(/<a class="md-fileref" data-hug="both"/);
    expect(html('Call (`run()`) now.')).toContain('<code class="md-code" data-short="" data-hug="both">run()</code>');
    expect(html('Then `run()`, and stop.')).toContain('data-hug="end">run()</code>');
    expect(html('Use [`x`](y) here')).not.toContain('data-hug');
    // Between words it keeps its padding on both sides.
    expect(html('Then `run()` and stop.')).toContain('<code class="md-code" data-short="">run()</code>');
  });

  it('keeps a plain quote a quote', () => {
    const out = html('> Every request costs one lookup.');
    expect(out).toContain('<blockquote>');
    expect(out).not.toContain('md-callout');
  });

  it('turns inline code that names a real file into a chip, and leaves other code alone', () => {
    const out = linked('See `src/app.ts` and `npm test`.');
    expect(out).toContain('class="md-fileref"');
    expect(out).toContain('<span class="md-fileref-dir">src/</span><span class="md-fileref-name">app.ts</span>');
    expect(out).toContain('title="/work/src/app.ts"');
    // Before the full stop it hugs it.
    expect(out).toContain('<code class="md-code" data-short="" data-hug="end">npm test</code>');
  });

  it('keeps streamed text plain: no chips while it is written', () => {
    const out = linked('See `src/app.ts` now', true);
    expect(out).not.toContain('md-fileref');
    expect(out).toContain('<code class="md-code" data-short="">src/app.ts</code>');
  });
  it('keeps a short code chip whole on its line, and lets a long one break', () => {
    expect(linked('Run `npm test` now', true)).toContain('data-short=""');
    const long = 'x'.repeat(SHORT_CODE + 1);
    expect(linked('See `' + long + '` here', true)).not.toContain('data-short');
  });
});
