/**
 * The conversation's follower (Timeline.tsx), as pure arithmetic so it can be checked without a page.
 */

/** Where a glide to the end stands: its position, speed, and the scroll position it set last. */
export interface Glide {
  pos: number;
  v: number;
  wrote: number;
}

/**
 * One step of a critically damped spring toward `target`, exact for any frame length: `pos` never
 * passes the target from rest and never turns back on a long frame. The stepwise form it replaces
 * (`v += a * dt; pos += v * dt`) turned back once a frame was longer than about 30 ms at w = 24:
 * the view went 75 px toward the end and then 21 px back on the next frame.
 */
export function springStep(pos: number, v: number, target: number, w: number, dt: number): { pos: number; v: number } {
  const x = pos - target;
  const c = v + w * x;
  const e = Math.exp(-w * dt);
  return { pos: target + (x + c * dt) * e, v: (v - w * c * dt) * e };
}

/**
 * One frame of the glide: `top` is the scroll position as it is now, `target` the end. Returns the
 * position to set, and whether the glide has arrived. Something else that moved the view meanwhile
 * (scroll anchoring as rows above were built, the send's lift handed over as scroll) is taken as it
 * is: the glide goes on from there instead of writing its own older position back, which threw the
 * conversation down again by that much.
 */
export function glideFrame(g: Glide, top: number, target: number, w: number, dt: number): { top: number; done: boolean } {
  const moved = top - g.wrote;
  if (Math.abs(moved) >= 1) g.pos += moved;
  const step = springStep(g.pos, g.v, target, w, dt);
  g.pos = step.pos;
  g.v = step.v;
  if (g.pos >= target - 0.4) {
    g.pos = target;
    g.v = 0;
    return { top: target, done: true };
  }
  return { top: g.pos, done: false };
}

/**
 * How far the conversation follows its end by a glide when it changed height while the view keeps the
 * end (0: it is kept in this frame, as before). `prevAt` is where the newest words stood in the
 * conversation's own layout at the last change and `nowAt` where those same words stand now (null:
 * gone, or none then): unchanged, everything above them stayed and the change is at the end (a line
 * of streamed text, a block opening, the first words of a reply), so the view moves by `moved` and the
 * conversation is drawn where it stood and follows on one spring (Timeline.tsx, stack-glide.ts
 * `followY`): no step of a line or a block in one frame. Changed (a fold gathered above the answer,
 * rows built above), the end and what stands at it keep their place as before. More than half a view
 * is no growth to follow (a whole block of history).
 */
export function endFollow(moved: number, prevAt: number | null, nowAt: number | null, view: number, exact = false): number {
  if (prevAt === null || nowAt === null) return 0;
  const shift = nowAt - prevAt;
  if (Math.abs(shift) > SHIFT_FOLD) return 0;
  // Only what grew below them is followed: what changed above them (a fold gathering a few pixels a frame
  // at the turn's end, a widget above getting its height) keeps the end as before. Followed not at all,
  // the answer stepped up a line (22 px) in one frame in the middle of the fold (r03, M07). Read whole,
  // also for a pixel or two: a widget above the view that grew 1.5 px while its text stood still was
  // followed by 1.5 px, and the text in view slid down and back (`endMoved`).
  const grew = moved - shift;
  // Where the words stand is read from offsets (Timeline.tsx `layoutTop`), which are whole pixels: when
  // something above them moved them, up to a pixel of `grew` is that rounding, never growth. Taken for
  // growth, an older turn above the view that got 28.6 px shorter was followed by 0.6 px and the text in
  // view slid by a device pixel and back, again and again while it settled (150%, measured).
  // So with the words where they were (a change above the view of 0.5 to 1 px whose effect on their whole-pixel
  // offset rounded to nothing was followed by that fraction: the same slide and back). Where both places
  // were read as fractions (`exact`, `wordsPlace`) nothing is rounded: what is left is growth, also under a
  // pixel. A threshold of a pixel there let the last line closing a pixel a frame at a turn's end step the
  // settled text down, one device pixel in each of 1 to 7 frames (measured, sequence 2A).
  if (Math.abs(grew) < (exact ? EXACT : ROUNDING) || Math.abs(grew) > view * 0.5) return 0;
  return grew;
}

/**
 * How far the view moved through the conversation's own layout since the newest words were last read
 * (`endFollow`'s `moved`): the scroll now less the scroll they were drawn with, less what the room above
 * the conversation (`endSnap`, a margin) grew meanwhile, which carried everything in it down on screen
 * by as much. Read against the scroll of that last change, never against the last scroll the page heard
 * of: the browser's own scroll anchoring moves the scroll between two changes (rows above the view built
 * or grown, a widget getting its height), and the words then stood still on screen while the scroll's
 * move went unseen.
 */
export function endMoved(scroll: number, snap: number, then: { scroll: number; snap: number }): number {
  return scroll - then.scroll - (snap - then.snap);
}

/**
 * Whether a scroll the page heard moved the view in sight with no layout behind it (Timeline.tsx `onScroll`):
 * the reader's own, or one with nothing laid out since the last scroll. The scroll the newest words were
 * read at (`endMoved`'s `then`) goes along with such a scroll, as it does with the follower's own steps:
 * the eye has seen that travel already. Left behind, it was followed a second time at the next change: a
 * field that wrapped to a second line while the agent was quiet took the view 20 px up over some frames,
 * and the next streamed line drew the conversation 20 px lower than it stood and let it rise again. A
 * scroll that came with a layout stays out: that is the browser keeping the view's text in place while
 * something above it changed (`endMoved`).
 */
export function travelledInSight(s: { byReader: boolean; laidOut: boolean }): boolean {
  return s.byReader || !s.laidOut;
}

/** The scroller as a scroll event finds it (Timeline.tsx `onScroll`): its whole-pixel heights and the conversation's exact one. */
export interface ScrollShape {
  /** `scrollHeight`. */
  h: number;
  /** `clientHeight`. */
  c: number;
  /** The conversation's own box height, as a fraction (`getBoundingClientRect`). */
  content: number;
}

/**
 * Whether anything was laid out since the last scroll event (`travelledInSight`, `unheardReader`). The
 * scroller's heights are whole pixels, and a change under a pixel leaves them as they were: an older turn
 * above the view that grew 0.48 px (a cold open at 150%) left `scrollHeight` at 15483 while scroll
 * anchoring moved the scroll by a device pixel, and that scroll, read in the next scroll event, was taken
 * for travel in sight. The newest words' view then held the new scroll with the old room above the
 * conversation, and the next change read the 0.67 px of anchoring as the end moving up: the conversation
 * glided that far over ten frames. The conversation's own height is read as the fraction it is.
 */
export function laidOutSince(prev: ScrollShape, now: ScrollShape): boolean {
  return now.h !== prev.h || now.c !== prev.c || Math.abs(now.content - prev.content) > 0.001;
}

/**
 * Whether a scroll that took the view up is the reader's though the conversation heard no wheel, key or
 * drag of theirs (Timeline.tsx `onScroll`, `heard`): nothing was laid out since the last scroll
 * (`laidOut`: the scroller's height and view unchanged), so no layout can have pulled it up. A wheel over
 * a widget's frame is heard: the frame says so (`frameWheel`).
 */
export function unheardReader(s: { heard: boolean; laidOut: boolean; top: number; lastTop: number }): boolean {
  return !s.heard && s.top < s.lastTop - 1 && !s.laidOut;
}

/** How long a wheel a widget's frame told of counts as the reader's (ms), as their own wheel does. */
export const INTENT_MS = 600;
/** How long after the view was pinned back a frame's word of a wheel up still takes that pin back (ms). */
export const PULL_UNDO_MS = 250;

/**
 * What a wheel over a widget's frame means for the conversation. The wheel goes to the frame's own
 * document (another process), which never scrolls, and reaches the conversation as a scroll alone; the
 * frame says it heard one (public/widget-frame.html, genui/host.ts, `dir` the way it turned), which
 * counts as the reader's wheel for the scroll that follows. Usually the word is here before the scroll.
 * When the scroll came first while the view followed its end, it was read as layout pulling the view up
 * and pinned back (`pulled`: when, and how far): a word of a wheel up within `PULL_UNDO_MS` of that takes
 * the pin back (`undo`, px to scroll up again), so the step the reader made is not lost. Guessed from
 * where the pointer was last seen instead, a wheel over a frame that took the pointer back with no move
 * was pinned back at every step while the agent worked ("it holds me"), and a pointer merely resting on
 * a widget let go of the end for a pull that layout had made.
 */
export function frameWheel(dir: number, now: number, pulled: { at: number; by: number } | null): { undo: number } {
  if (dir < 0 && pulled && pulled.by > 1 && now - pulled.at >= 0 && now - pulled.at < PULL_UNDO_MS) return { undo: pulled.by };
  return { undo: 0 };
}

/**
 * Whether what grew at the end is followed by a glide (Timeline.tsx `keepEndFollowing`; `d` from
 * `endFollow`), or the end is only kept. Never while an open holds its text for a widget's first height
 * (`opening`, through the frame that shows the text): the widget's height then reads as growth at the
 * end, and followed, the first frame that showed the text showed it 15 to 25 px from its place, gliding
 * home for some hundred ms, whenever the widget needed longer than the 400 ms after which a conversation
 * is live. Nor for history being laid out or under reduced motion.
 *
 * A chat that works is followed from its open (`working`): its history is laid out in the first frame, and
 * what grows below its newest words after that is the agent's own next line. Held back until the
 * conversation was live (400 ms after it mounted), a line streamed between the veil's reveal and that
 * moment stepped every line in view up by 23 to 33 px in one frame, in the middle of the reveal, and
 * the lines after it glided (N1, the packaged app at 125%: an open by Ctrl+Tab or a quick click into a
 * chat that streams). What changed above the newest words is never growth (`endFollow`), so a turn
 * taking its real height in those frames is still only kept.
 */
export function followsByGlide(s: { d: number; live: boolean; opening: boolean; reduced: boolean; working?: boolean }): boolean {
  return !!s.d && (s.live || !!s.working) && !s.opening && !s.reduced;
}

/**
 * The scroll position that keeps the view at its end (Timeline.tsx `pin`): with nothing drawing the
 * conversation lower (`drawn`, a glide's translate, which lengthens the scroller by as much), past the
 * end, so the browser takes its own exact end. `scrollHeight` and `clientHeight` are whole pixels, and at
 * 125% and 150% the end they give lies up to a device pixel off the real one: the view stood that far
 * short of its end, the browser's clamp never came, and anything that changed above it by a fraction (an
 * older turn built at its real height, the room `endSnap` keeps above the conversation) moved every word
 * in view by a device pixel (0.67 px at 150%, once per change, measured in the packaged app).
 *
 * While a glide draws it off its place by any amount, the end is `exact` (`carriedEnd`: the browser's own end
 * as last read with nothing drawn, carried by what the conversation grew since), never past it and never from
 * `scrollHeight`: the browser's end then counts the glide's translate, and the whole pixels named one more
 * device pixel than the end without it now and then. The view stood in the part the glide lends, and as the
 * glide ran out the browser took that back, a device pixel at a time: the settled text stepped down in 2 or 3
 * frames at a turn's end (sequence 2A, measured as the scroll going down a pixel with the glide's translate).
 * `exact` null (never read, or the view changed since): as before.
 */
export function pinTarget(scrollHeight: number, clientHeight: number, drawn: number, exact: number | null = null): number {
  if (!drawsOff(drawn)) return scrollHeight;
  if (exact !== null) return exact;
  return drawn >= 0.5 ? scrollHeight - clientHeight - drawn : scrollHeight;
}

/** Whether a glide drawn `drawn` px from its place draws anything (a thousandth of a pixel or less: it stands on its place). */
export function drawsOff(drawn: number): boolean {
  return Math.abs(drawn) > 0.001;
}

/**
 * The browser's own end as the conversation last read it with nothing drawn (Timeline.tsx `pin`, past the end):
 * the scroll it took, the conversation's end then (the room above it and its box, as fractions), the view's
 * height and the scale (`k`: device pixels to the layout pixel).
 */
export interface SeenEnd {
  scroll: number;
  end: number;
  view: number;
  k: number;
}

/**
 * The browser's own end now, without the glide that draws the conversation off its place: the end it took the
 * last time nothing was drawn (`seen`), moved by what the conversation's end (`end`) moved since, on whole device
 * pixels. Read from the layout alone (the room `endSnap` keeps and the box's height, fractions), it missed how the
 * browser rounds the view: at 125% a view of 1095.5 device pixels put that end half a pixel past the browser's,
 * a pixel past it on the device, and the glide's end took it back. Null when the view or the scale changed since,
 * or the conversation did not reach past the view then.
 */
export function carriedEnd(seen: SeenEnd | null, end: number, view: number, k: number): number | null {
  if (!seen || !(k > 0) || !Number.isFinite(end) || Math.abs(seen.k - k) > 1e-9 || Math.abs(seen.view - view) > 0.001 || !(seen.scroll > 0)) return null;
  return Math.max(0, seen.scroll + Math.round((end - seen.end) * k) / k);
}

/** The follower's frequency (rad/s) for a way up to `END_EASY` px: a line of 28 px from rest rises at 103 px/s at most. */
export const END_W = 10;
/** Up to this way (px) the follower keeps `END_W`: a line or two. */
export const END_EASY = 32;
/** The stiffest it gets (rad/s). */
export const END_W_MAX = 40;

/**
 * How stiff the follow is for a way of `from` px (stack-glide.ts `followY`): `END_W` for a line or two,
 * stiffer in proportion to the way beyond, up to `END_W_MAX`. A spring lags a steady flow by
 * `2 v / w`: at one frequency the lag grew with the pace, and where the text came fast (a code block,
 * a table, short list items, 300 to 500 px/s) the newest line was drawn up to 145 px under its place,
 * behind the composer. In proportion, the lag at 500 px/s stays near 57 px, inside the room between
 * the newest line and the pane (the write head under the pane's edge in 4 of about 1,000 frames of the
 * showcase, 19 with a square root), and a line of prose still rises at the soft pace.
 */
export function endStiffness(from: number): number {
  const a = Math.abs(from);
  if (!(a > END_EASY)) return END_W;
  return Math.min(END_W_MAX, END_W * (a / END_EASY));
}

/** Under this (px) a difference between how far the view moved and how far the words did is rounding, where a place was read in whole pixels. */
const ROUNDING = 0.9;
/** The same where both places were read as fractions: a few layout units (1/64 px) of two box reads. */
const EXACT = 0.1;

/**
 * Where some words stand in the conversation's own layout, as a fraction where that can be read
 * (Timeline.tsx `placeOf`): `whole` from offsets (whole pixels, no transform), `drawn` their box's top
 * less the conversation's (fractions; a glide on the conversation itself cancels out, one on a row
 * between them does not). Within a pixel of each other nothing between them is drawn off its place, and
 * the fraction is the layout's own; else the offsets stand, marked as rounded.
 */
export function wordsPlace(whole: number, drawn: number): { at: number; exact: boolean } {
  return Math.abs(drawn - whole) < 1 ? { at: drawn, exact: true } : { at: whole, exact: false };
}

/** How far (px) they may have moved for what grew below them to be followed still: a frame of a fold gathering above, not a block changed above. */
const SHIFT_FOLD = 32;

/** What a message must be for its arrival at the end to bring the view there (see `sendFollower`). */
export interface LastMessage {
  type: string;
  steered?: boolean;
  state?: string;
}

/**
 * Whether a message that has just become the conversation's last root is a send the view follows:
 * only the first time it gets there. The agent taking a steered message moves it to the end again
 * (`SessionRuntime.taken`), and a reader who scrolled up meanwhile must stay where they are (review
 * window-F4); a steer already taken when it first gets there (a view that was not live when it was
 * sent) is no send either. `synthetic`: words the agent's harness wrote in the person's place.
 */
export function sendFollower(): (id: string, item: LastMessage | undefined, synthetic: boolean) => boolean {
  const seen = new Set<string>();
  return (id, item, synthetic) => {
    if (item?.type !== 'user' || synthetic) return false;
    if (seen.has(id)) return false;
    seen.add(id);
    // Bounded: only the newest few matter.
    if (seen.size > 64) seen.delete(seen.values().next().value as string);
    return !(item.steered && item.state !== 'queued');
  };
}

/**
 * Where the conversation's last line (`.tail`) stands, as far as its glide is concerned: measured
 * from the end of the conversation while the view keeps the end (`stuck`), from its top otherwise.
 * Kept at the end, the line never moves on screen when something above it grows or shrinks: the
 * view moves with it in the same frame. Measured from the top instead, every late height above it
 * (a widget drawn again, a picture, a fold) read as a move, and the glide threw the line by that
 * much and back while it stood still: up to 530 px up and down when a long chat was opened again
 * (day 7, "x sub-agents working jumps around when you click on a chat"). A conversation shorter
 * than the view has no scroll to keep: its end is the top, so the line glides when it is pushed down.
 */
export function tailPlace(offsetTop: number, stuck: boolean, scrollHeight: number, clientHeight: number): number {
  return stuck ? offsetTop - Math.max(0, scrollHeight - clientHeight) : offsetTop;
}

/**
 * How far the line must glide from where it was drawn to its new place (0: none). `prev` is the place
 * last measured and how it was measured; a change of measure (the reader let go of the end or came
 * back) is no move.
 */
export function tailGlide(prev: { place: number; stuck: boolean } | null, place: number, stuck: boolean, drawnOffset = 0): number {
  if (!prev || prev.stuck !== stuck) return 0;
  const d = prev.place + drawnOffset - place;
  return Math.abs(d) < 2 || Math.abs(d) > 480 ? 0 : d;
}

/**
 * The room to add ABOVE the conversation, below one device pixel, so that its end (the lower edge of
 * its last row, `end` layout pixels from the top of what scrolls, this room not counted) stands on a
 * whole number of device pixels; `k` is device pixels to the layout pixel. `keep` is returned when the
 * scale cannot be read.
 *
 * A view kept at the end stands on the scroller's largest offset, which the browser rounds to a whole
 * device pixel. The end is drawn at its own offset less that scroll: whenever the height of what
 * stands above it changes by a fraction (the real heights of older turns built above as a long chat's
 * pages arrive), the end lands on another fraction of a device pixel and its words shimmer by one
 * (at 125% its lower edge read 757.33, 757.53, 757.93 from page to page). With the end's own offset
 * whole, the scroll is whole too and the end is drawn at the view's height less the dock's padding,
 * whatever is built above.
 *
 * The first version of this added the room BELOW the end (a bottom padding that made the whole height
 * a whole number): the scroll was whole then, but the end itself stood that padding higher, a
 * different fraction after every page, and measured in the packaged app it took seven values
 * (756.72 to 757.93) where it had taken six.
 */
export function endSnap(end: number, k: number, keep = 0): number {
  if (!(k > 0) || !Number.isFinite(k) || !Number.isFinite(end)) return keep;
  // In the layout's own units (`LAYOUT_UNIT`), where every box's height is a whole number of them: the room
  // is then a whole number of units too, and the end it gives stays on the same unit whatever was built above.
  const units = Math.round(end * k * LAYOUT_UNIT);
  const room = Math.ceil(units / LAYOUT_UNIT) * LAYOUT_UNIT - units;
  return room / (LAYOUT_UNIT * k);
}

/**
 * The browser lays a page out in device pixels (the device scale is a zoom), each cut in 64 units, and a
 * length it is given is cut down to a whole unit.
 */
export const LAYOUT_UNIT = 64;

/**
 * How `endSnap`'s room is written as the conversation's margin: a quarter of a layout unit over, so the
 * browser's cut lands on the very unit meant (`k`: device pixels to the layout pixel). Written to three
 * places, the cut took a unit off now and then (0.781 px is 49.98 units at 100%: 49), and the end, kept
 * on its unit by everything else, moved 1/64 px whenever the room changed from such a value to another:
 * the text in view crossed a device row (a warm open, as the turns behind the placeholder were built).
 */
export function snapStyle(e: number, k: number): string {
  return e > 0 && k > 0 ? `${(e + 0.25 / (LAYOUT_UNIT * k)).toFixed(6)}px` : '';
}

/** What `sizedAll` reads of a widget's box. */
export interface SizingBox {
  isConnected: boolean;
  hasAttribute(name: string): boolean;
  getAnimations(): unknown[];
}

/**
 * Whether every widget an open waits for has its height (Timeline.tsx `holdForWidgets`): its box no longer
 * says it is sizing (`data-sizing`, WidgetFrame) and no change of its height is still on its way. A box
 * that left the page waits for nothing.
 */
export function sizedAll(boxes: readonly SizingBox[]): boolean {
  return boxes.every((b) => !b.isConnected || (!b.hasAttribute('data-sizing') && b.getAnimations().length === 0));
}

/**
 * An open that holds its text for the widgets it draws for the first time (Timeline.tsx `holdForWidgets`),
 * as the frames see it. `begin` when the open finds such widgets in view; `due` in each frame, before its
 * layout: every widget has its height, or `max` ms have passed; then `end`. The conversation stays `quiet`
 * (its end kept, nothing glides: `followsByGlide`) from `begin` through the frame of the `end`, whose own
 * observer answers the widget's height, and is told `after` in the next frame.
 */
export function openHold(max: number) {
  let t0 = 0;
  let held = false;
  let quiet = false;
  return {
    begin(now: number) {
      t0 = now;
      held = true;
      quiet = true;
    },
    due: (boxes: readonly SizingBox[], now: number) => held && (sizedAll(boxes) || now - t0 > max),
    end() {
      held = false;
    },
    after() {
      if (!held) quiet = false;
    },
    held: () => held,
    quiet: () => quiet,
  };
}
