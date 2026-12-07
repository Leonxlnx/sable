import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Backdrop } from '@/art/Backdrop';
import { groundNarrow, pictureFeather, READING_COLUMN } from '@/art/ground';
import { Composer } from '@/features/composer/Composer';
import { PromptDock } from '@/features/prompts/PromptDock';
import { Timeline } from '@/features/timeline/Timeline';
import { afterSend } from '@/features/composer/settle';
import { useStore } from '@/state/store';
import { selectBackdrop } from '@/state/actions';
import { HistoryStatus } from './HistoryStatus';
import { ConversationFind } from './FindBar';
import { useStaged } from './staged';
import { useAhead } from '@/app/ahead';
import { dockTop } from './dock-top';
import { bloomOf, seatBloom, useSeat, useVoid } from './void';
import './session.css';

/**
 * One conversation: the timeline. The band of light under it lives one level up (`SessionLight`),
 * like the dock (`SessionDock`): moving between sessions dissolves the conversation while the
 * light and the composer stay where they are.
 */
export function SessionView({ sessionId }: { sessionId: string }) {
  // Only what the view needs: usage ticks while streaming must not re-render the whole view.
  const status = useStore((s) => s.sessions[sessionId]?.status);
  // Under a first message in the air only the conversation mounts; the find bar follows the landing.
  const historyFailed = useStore(s => s.data[sessionId]?.historyFailed);
  const extras = useStaged('landed');
  // Built ahead of its click (app/ahead.ts): the find bar, which listens for its key, comes with the view.
  const ahead = useAhead();
  if (!status) return null;
  return (
    <div className="session" data-status={status}>
      {historyFailed && <div role="status"><HistoryStatus sessionId={sessionId} /></div>}
      <Timeline sessionId={sessionId} />
      {extras && !ahead && <ConversationFind sessionId={sessionId} />}
    </div>
  );
}

/**
 * A low band of light under the conversation that breathes with the agent (a little brighter and
 * faster while it works, amber while it waits on you). One instance for every session (App keeps
 * it mounted across switches): a switch changes its colour and pace, the field is never rebuilt.
 */
export function SessionLight({ sessionId }: { sessionId: string }) {
  const provider = useStore((s) => s.sessions[sessionId]?.provider);
  const status = useStore((s) => s.sessions[sessionId]?.status);

  // The band is not needed for the first paint: it starts in idle time and fades in, and after a
  // sent message has landed (its field starting up is not part of the send's frames).
  const [light, setLight] = useState(false);
  useEffect(() => {
    let t = 0;
    let id = 0;
    const off = afterSend(() => {
      if (typeof requestIdleCallback !== 'function') t = window.setTimeout(() => setLight(true), 120);
      else id = requestIdleCallback(() => setLight(true), { timeout: 180 });
    });
    return () => {
      off();
      window.clearTimeout(t);
      if (id) cancelIdleCallback(id);
    };
  }, []);

  // A stage with no room beside the reading column (the side panel open, a tablet): the ground lets
  // more through the column then. The observer answers after layout; a change is a message to the
  // field's worker, never a resized canvas.
  const ground = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  // The reading column is the stage's own (`--column`: 760 px, 600 on a tablet), read where the stage
  // is measured (an observer answers after layout) and when the pointer's kind changes, which is what
  // changes the token (web/touch.ts).
  const [reading, setReading] = useState(READING_COLUMN);
  // The stage's width for a picture's feather (art/ground.ts `pictureFeather`), in 16 px steps and taken
  // once the stage has held still for a moment: a still picture is drawn again for a new feather, and a
  // sidebar's toggle is 220 ms of widths.
  const [stage, setStage] = useState(0);
  const there = !!provider && !!status;
  // A picture keeps more air and a wider feather beside the column, so it needs a wider stage (art/ground.ts).
  const picture = useStore((s) => {
    const b = selectBackdrop(s);
    return b.source === 'image' && !!b.image;
  });
  useEffect(() => {
    const el = ground.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    let width = 0;
    let settle = 0;
    let known = false;
    const read = () => {
      const col = parseFloat(getComputedStyle(el).getPropertyValue('--column')) || READING_COLUMN;
      setReading(col);
      if (width > 0) setNarrow(width < groundNarrow(col, picture));
      window.clearTimeout(settle);
      if (picture && width > 0) {
        const at = Math.round(width / 16) * 16;
        // The first width at once (the picture's first frame has its own feather), later ones once still.
        if (!known) setStage(at);
        else settle = window.setTimeout(() => setStage(at), 180);
        known = true;
      }
    };
    const ro = new ResizeObserver((entries) => {
      width = entries[entries.length - 1]?.contentRect.width ?? 0;
      read();
    });
    ro.observe(el);
    const coarse = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
    // After the listener that sets the token (it was added first, at start).
    const later = () => requestAnimationFrame(read);
    coarse?.addEventListener('change', later);
    return () => {
      window.clearTimeout(settle);
      ro.disconnect();
      coarse?.removeEventListener('change', later);
    };
  }, [there, picture]);

  // A short conversation leaves the stage empty under it: a low light of the ground's own cells there.
  const empty = useVoid(sessionId);
  // While the chat waits on the person the void's light goes (the screen's mask over it alone drew the hairlines with
  // no cells under them); a card that has risen to its turn gets the waiting light under its foot instead (seatBloom).
  const seat = useSeat(sessionId);
  const bloom = status === 'awaiting' ? seatBloom(seat, reading) : bloomOf(empty, status === 'running' || status === 'starting', reading);

  if (!provider || !status) return null;
  return (
    <>
      <div className="session-light" data-status={status}>{light && <Backdrop surface="session" provider={provider} status={status} />}</div>
      <div
        className="session-ground"
        ref={ground}
        data-bloom={bloom ? '' : undefined}
        style={
          bloom || picture
            ? ({
                ...(bloom ? { '--bloom-y': `${bloom[0]}px`, '--bloom-ry': `${bloom[1]}px`, '--bloom-x': `${bloom[3]}px`, '--bloom-rx': `${bloom[4]}px` } : null),
                // The picture's feather for the grid's mask (session.css), the field's own for this stage.
                ...(picture ? { '--picture-feather': `${pictureFeather(stage, reading)}px` } : null),
              } as CSSProperties)
            : undefined
        }
      >
        {light && <Backdrop surface="ground" provider={provider} status={status} narrow={narrow} bloom={bloom} reading={reading} stageWidth={picture ? stage : 0} />}
      </div>
    </>
  );
}

/**
 * What waits above the conversation's end: the prompt cards and the composer. One instance for
 * every session (App keeps it mounted across switches); its contents follow the session.
 */
export function SessionDock({ sessionId }: { sessionId: string }) {
  const dock = useRef<HTMLDivElement>(null);
  const exists = useStore((s) => !!s.sessions[sessionId]);
  // The first message from home: the card flying to the dock stands in for the composer, which
  // mounts a frame after the conversation (its own task), the prompt cards after the landing.
  const composer = useStaged('soon');
  const cards = useStaged('landed');

  // The timeline pads its end by the dock's height so nothing hides behind the glass. Set on the
  // stage body, which holds both the conversation and the dock.
  useEffect(() => {
    const el = dock.current;
    const host = el?.closest<HTMLElement>('.stage-body');
    if (!el || !host) return;
    // The task strip is the composer's own (Composer.tsx `TaskSlot`): a card arriving above it
    // moves nothing of the stack, which stands on the dock's bottom edge.
    // The band of light under the dock (`.session-light`, --dock-band) is measured by the field's own
    // observer, which stands higher in the tree than the dock: written in this callback, its box changed
    // after that observer had been served in this frame, and Chromium reported "ResizeObserver loop
    // completed with undelivered notifications" (a limit card, a permission, the composer's lines). It
    // follows in the next frame, where the field eases its light to it anyway; the conversation's end
    // (--dock-h) and its cut (--dock-cut) stay in this frame.
    let band = 0;
    const ro = new ResizeObserver(() => {
      const h = el.offsetHeight;
      host.style.setProperty('--dock-h', `${h}px`);
      host.style.setProperty('--dock-cut', `${dockTop(el)}px`);
      cancelAnimationFrame(band);
      band = requestAnimationFrame(() => host.style.setProperty('--dock-band', `${h}px`));
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(band);
      // No dock, no cove: a view without one (a race) keeps its whole conversation.
      host.style.removeProperty('--dock-cut');
    };
  }, [exists]);

  // The first layout of a window that starts into a chat: no `--dock-h` is set yet, and the observer
  // above first answers a frame after the dock is in the page. The conversation was laid out and kept
  // at its end over the stylesheet's stand-in height (150 px) and stepped by the difference (42 px with
  // the plain composer) a frame later, right as the launch began to open onto it. Measured here, in
  // the commit that mounts the composer, the first frame drawn is already right.
  useLayoutEffect(() => {
    const el = dock.current;
    const host = el?.closest<HTMLElement>('.stage-body');
    if (!el || !host || !composer) return;
    host.style.setProperty('--dock-h', `${el.offsetHeight}px`);
    host.style.setProperty('--dock-band', `${el.offsetHeight}px`);
    host.style.setProperty('--dock-cut', `${dockTop(el)}px`);
  }, [exists, composer]);

  if (!exists) return null;
  return (
    <div className="dock" ref={dock}>
      <div className="dock-inner">
        {cards && <PromptDock key={`p:${sessionId}`} sessionId={sessionId} />}
        {composer && <Composer key={sessionId} sessionId={sessionId} variant="session" autoFocus />}
      </div>
    </div>
  );
}
