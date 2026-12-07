/**
 * Phone 2.46 (7 Dec): the working notifications on the native side (KeepAliveService.java, LiveCards.java,
 * LiveArt.java). Java cannot run here, so these read the sources for the rules that matter:
 * - Nothing empty in the status bar: the service's summary never carries Xiaomi's focus template (it did,
 *   titled "Sable" with no text, and HyperOS drew it as an island with nothing in it beside each chat's
 *   own); only a chat's own card does, with every text field the island shows filled.
 * - The Android 16 card stays a standard template (no RemoteViews, or it is not promoted) and takes
 *   Sable's own pictures: the large icon, the tracker, the segments in the agent's colour, the chip's word.
 * - The pictures are the field's cells in the 4x4 order the app's mark uses, on whole device pixels,
 *   cached, and shown 1:1 on Android 14 and 15 (never scaled, or the cells blur).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = 'mobile/android/app/src/main/java/io/github/leonxlnx/sable/mobile/';
const read = (f: string) => readFileSync(dir + f, 'utf8');
/** The body of a Java method, from its signature to the next method at the same indent. */
function body(src: string, signature: RegExp): string {
  const m = signature.exec(src);
  if (!m) throw new Error('no ' + signature);
  const rest = src.slice(m.index);
  const next = rest.slice(1).search(/\n {4}(?:private |static |public |@Override)/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe('nothing empty in the status bar', () => {
  it('never puts the focus template on the service summary', () => {
    const service = read('KeepAliveService.java');
    expect(service).not.toMatch(/miui\.focus/);
    expect(service).not.toMatch(/\bfocus\(/);
    const draw = body(service, /private void draw\(\)/);
    expect(draw).toContain('nm.notify(ID, summary());');
  });

  it("puts it on each chat's own card, with the chat's name, what works and the line filled", () => {
    const cards = read('LiveCards.java');
    expect(body(cards, /static Notification build\(/)).toMatch(/focus\(c, n, title, /);
    const param = body(cards, /static String focusParam\(/);
    // The big island's text and the expanded state's text: a title and a content each, never a bare word.
    expect(param).toMatch(/textInfo", new JSONObject\(\)\.put\("title", t\)\.put\("content", s\)/);
    expect(param).toMatch(/baseInfo", new JSONObject\(\)\.put\("type", 2\)\.put\("title", t\)\.put\("content", /);
    expect(param).toMatch(/"ticker", t \+ " · " \+ s/);
    expect(param).toContain('smallIslandArea');
    expect(param).toContain('> 3072');
    // Its picture is the chat's tile, under the key the template names.
    expect(body(cards, /static void focus\(/)).toMatch(/pics\.putParcelable\(FOCUS_PIC, LiveArt\.largeIcon\(/);
  });
});

describe('the Android 16 card', () => {
  const promoted = body(read('LiveCards.java'), /private static Notification promoted\(/);

  it('stays a standard template the platform promotes', () => {
    expect(promoted).not.toMatch(/RemoteViews|setCustomContentView|setColorized|setGroupSummary/);
    expect(promoted).toContain('android.requestPromotedOngoing');
    expect(promoted).toContain('.setOngoing(true)');
  });

  it("takes Sable's pictures and the agent's colour, and a word for the chip", () => {
    expect(promoted).toMatch(/setLargeIcon\(LiveArt\.largeIcon\(c, agent\)\)/);
    expect(promoted).toMatch(/setProgressTrackerIcon\(LiveArt\.tracker\(c, agent\)\)/);
    expect(promoted).toMatch(/Segment\(100\)\.setColor\(tone\)/);
    expect(promoted).toMatch(/if \(!chip\.isEmpty\(\)\) b\.setShortCriticalText\(chip\)/);
    // The small icon is the mark lit by steps: the chip's mark.
    expect(promoted).toContain('.setSmallIcon(small)');
  });

  it('says one line: what works, then the rest of the live set', () => {
    const cards = read('LiveCards.java');
    expect(body(cards, /static Notification build\(/)).toMatch(/String said = asking \|\| stopping \? line : joined\(line, others\);/);
    expect(body(cards, /static String joined\(/)).toContain('line + " · " + rest');
  });
});

describe("the pictures: the field's cells", () => {
  const art = read('LiveArt.java');

  it('use the order of the mark and the field', () => {
    const ts = readFileSync('mobile/src/ui/marks.tsx', 'utf8');
    const order = /const TILE_ORDER = \[([\s\S]*?)\] as const;/.exec(ts)![1].replace(/\s/g, '');
    const java = /static final int\[\]\[\] ORDER = \{([\s\S]*?)\};/.exec(art)![1].replace(/\s/g, '').replace(/\{/g, '[').replace(/\}/g, ']');
    expect(java.replace(/,$/, '')).toBe(order.replace(/,$/, ''));
  });

  it('stand on whole device pixels and are cached, never drawn again per redraw', () => {
    expect(art).toMatch(/static int cellPx\(float density\) \{\s*return Math\.max\(2, Math\.round\(1\.5f \* density\)\);/);
    // (cook r13: the tile is made at an exact size, `tilePx`)
    for (const m of ['tilePx', 'tracker', 'strip', 'mark']) {
      const b = body(art, new RegExp(`static synchronized \\w+ ${m}\\(`));
      expect(b, m).toMatch(/cache\.get\(key\)/);
      expect(b, m).toMatch(/cache\.put\(key, /);
      // Cells are drawn as whole rectangles of `cell` pixels, never at fractional places.
      expect(b, m).not.toMatch(/\/ 6f|drawRoundRect\(box/);
    }
    expect(art).toMatch(/return size\(\) > 48;/);
  });

  it('are shown 1:1 on Android 14 and 15', () => {
    const big = readFileSync('mobile/android/app/src/main/res/layout/notif_live_big.xml', 'utf8');
    expect(big).toMatch(/android:id="@\+id\/live_agent"[\s\S]*?android:scaleType="center"/);
    expect(big).toMatch(/android:id="@\+id\/live_meter"[\s\S]*?android:scaleType="matrix"/);
    expect(big).not.toContain('fitXY');
    expect(big).not.toContain('live_others');
  });
});
