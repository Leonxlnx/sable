import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { UserItem } from '@shared/protocol';
import { userItemText } from '@shared/synthetic';
import { CopyButton } from '@/components/CopyButton';
import { ImageView } from '@/components/ImageView';
import { Icon } from '@/icons';
import { formatBytes } from '@/lib/format';
import { requestWhileCut } from './whole-request';
import { rewindTo } from '@/state/actions';
import { useStore } from '@/state/store';
import { IconButton, Popover, PopoverClose, PopoverContent, PopoverTrigger, Switch } from '@/ui';
import { fieldBeat } from '@/art/events';
import { landInTimeline } from '@/features/composer/flight';
import { parseReview } from '@/features/review/model';
import { ReviewComments } from '@/features/review/ReviewMessage';
import { afterSend, sendInAir } from '@/features/composer/settle';
import { EASE_OUT, play, uiZoom } from '@/lib/motion';
import { WebOrigin } from '@/features/web/WebOrigin';
import { MessageAgain } from './Again';
import { useTimeline } from './ctx';
import { Stamp } from './Stamp';
import { steeredLine, waitingOn, waitsAsSteer } from './steer-wait';
import { hasThumbnail } from './step-row';
import { MOVE_GLIDE_MS, endShift, glideOffset, isLongMessage, rowLeft, rowMoved, takenInPlace, watchMessage, willMove } from './user-card';
import { useTick } from './util';

/** How far the conversation will scroll this frame to keep its end (its own pixels; user-card.ts `endShift`). */
function shiftOf(el: HTMLElement, stuck: boolean): number {
  const sc = el.closest<HTMLElement>('.tl-scroll');
  return sc ? endShift(stuck, sc.scrollHeight, sc.clientHeight, sc.scrollTop) : 0;
}

/**
 * Whether the element can be seen now: within the view and the window not hidden. The waiting line's
 * clock runs only then (one observer per waiting card, and there are one or two of those at most).
 */
function useSeen(ref: RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let near = true;
    const read = () => setSeen(near && document.visibilityState !== 'hidden');
    const io = new IntersectionObserver((entries) => {
      near = entries[entries.length - 1].isIntersecting;
      read();
    });
    io.observe(el);
    document.addEventListener('visibilitychange', read);
    read();
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', read);
    };
  }, [ref]);
  return seen;
}

/**
 * The one line under a steered message that still waits (steer-wait.ts `steeredLine`): that it is
 * steered and what it goes in after ("Steered · after Run the build"). Nothing to press and no clock:
 * the message goes into the running turn by itself (the bridge interrupts for it when it has waited
 * `AppSettings.steerAfterMs`). It renders with its own card's changes and with the conversation's
 * clock, which it follows only while it can be seen; the steps under way are read then, never per event.
 */
const SteerWait = memo(function SteerWait({ item }: { item: UserItem }) {
  const { sessionId } = useTimeline();
  const box = useRef<HTMLDivElement>(null);
  const seen = useSeen(box);
  useTick(seen);
  const stepId = item.steerWait?.stepId;
  // The step the bridge names, as its title or state changes; everything else is read with the clock.
  useStore((s) => {
    const step = stepId ? s.data[sessionId]?.items[stepId] : undefined;
    return step?.type === 'tool' ? `${step.status}|${step.title}` : '';
  });

  const d = useStore.getState().data[sessionId];
  const at = (id: string) => d?.items[id];
  // Only a step still under way: a step the bridge named that has since ended is not what it waits behind.
  const line = steeredLine(waitingOn(at, d?.roots ?? [], stepId).filter((s) => s.status === 'running' || s.status === 'pending' || s.status === 'awaiting'));

  return (
    <div className="steer-wait" ref={box}>
      <span className="steer-wait-text" role="status" aria-live="off" aria-label={line.spoken}>
        <span className="steer-wait-word">{line.word}</span>
        <span className="steer-wait-dot" aria-hidden>
          ·
        </span>
        <span className="steer-wait-label truncate">{line.after}</span>
      </span>
    </div>
  );
});

/** The person's message: their words on the right in the composer's material, with its time, copy and rewind on hover. */
export const UserMessage = memo(function UserMessage({ item, landingId = item.id }: { item: UserItem; landingId?: string }) {
  const { sessionId, stuck } = useTimeline();
  const canRewind = useStore((s) => !!s.data[sessionId]?.caps?.features.rewind);
  const idle = useStore((s) => {
    const st = s.sessions[sessionId]?.status;
    return st === 'idle' || st === 'error';
  });
  const [open, setOpen] = useState(false);
  const [restore, setRestore] = useState(true);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // The hover actions (time, copy, again, rewind) are not part of the frames a sent message lands
  // in: a row that mounts while a send is in the air builds them once it has landed.
  const [actions, setActions] = useState(() => !sendInAir());
  useEffect(() => (actions ? undefined : afterSend(() => setActions(true))), [actions]);

  const queued = item.state === 'queued';
  // Sent, and only waiting for its own agent to start (or to read it): for the person it is sent, so it
  // reads as sent, with no sign on the card (the turn it heads says "Starting", turns.ts
  // `startingTurn`). "Queued" is a message waiting in a running turn (steered) or one the bridge holds at a limit.
  const late = queued && !item.steered && !item.heldAtLimit;
  const waits = queued && !late;
  const images = item.attachments?.filter((a) => hasThumbnail(a, item.more)) ?? [];
  const files = item.attachments?.filter((a) => !hasThumbnail(a, item.more)) ?? [];
  // A review sent from the review bar: what was typed, then the comments as a short list. Wrappers
  // the agent's harness added to the words (a reminder) are not shown; a card the person sent
  // themselves keeps every word, also one that quotes a note of Sable's (`userItemText`). The same
  // words are what Copy takes.
  const text = useMemo(() => userItemText(item), [item]);
  const review = useMemo(() => parseReview(text), [text]);
  const words = review ? review.lead : text;
  const long = isLongMessage(words);

  // The message sent from the composer (or a queue row) lands here: it flies in as this bubble and the two swap.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!item.more || !root.current) return;
    let stop: (() => void) | undefined;
    const unwatch = watchMessage(root.current, () => { stop ??= requestWhileCut(sessionId, item.id); });
    return () => { unwatch(); stop?.(); };
  }, [item, sessionId]);
  const queuedNow = useRef(queued);
  queuedNow.current = queued;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    // A steered message the agent has just taken is put back where the agent took it (the bridge
    // takes its row out and adds it again, user-card.ts): the same message moving, not a new one.
    // It glides from where it stood and plays no entrance a second time (timeline.css
    // `.user[data-moved]`); the take's own beat, which the row that left could not play, plays here.
    const was = item.steered ? rowMoved(item.id, performance.now()) : null;
    if (was) {
      el.setAttribute('data-moved', '');
      const card = el.querySelector<HTMLElement>('.user-card');
      const now = card?.getBoundingClientRect();
      const z = uiZoom();
      const dx = now ? (was.left - now.left) / z : 0;
      const dy = now ? glideOffset(was.top, now.top, shiftOf(el, stuck.current) * z) / z : 0;
      // The whole row travels (its mark beside the card with it), from where the card stood.
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) play(el, [{ transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)` }, { transform: 'translate(0px, 0px)' }], { duration: MOVE_GLIDE_MS, easing: EASE_OUT });
      if (was.queued && !queued) fieldBeat('pulse', card, 0.6);
    } else if (item.text) landInTimeline(el, item.text, { steer: item.steered, session: sessionId, ts: item.ts, submitId: landingId });
    if (!item.steered) return;
    // Only a steered message ever moves: where its card stands is read as its row leaves.
    return () => {
      const card = el.querySelector('.user-card');
      if (!card) return;
      const r = card.getBoundingClientRect();
      if (r.width) rowLeft(item.id, { left: r.left, top: r.top, queued: queuedNow.current }, performance.now());
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The agent takes a waiting steer: the bridge moves it to where it was taken, and the window makes
  // that one update (store.ts, `moved`). The row stays this element, so nothing is entered twice, but
  // its card would stand in its new place within a frame. Where it stands is read the moment the store
  // says so, before the list is laid out again, and the row glides from there.
  const stoodAt = useRef<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!item.steered || !queued) return;
    return useStore.subscribe((s, prev) => {
      const roots = s.data[sessionId]?.roots;
      const before = prev.data[sessionId]?.roots;
      // Or it is taken where it stands, with no move among the roots (user-card.ts `takenInPlace`):
      // read once, while the row still shows it waiting.
      if (!willMove(item.id, before, roots) && (stoodAt.current || !takenInPlace(queuedNow.current, s.data[sessionId]?.items[item.id]))) return;
      const r = root.current?.querySelector('.user-card')?.getBoundingClientRect();
      if (r?.width) stoodAt.current = { left: r.left, top: r.top };
    });
  }, [queued, item.steered, item.id, sessionId]);
  useLayoutEffect(() => {
    const was = stoodAt.current;
    const el = root.current;
    if (!was || !el) return;
    stoodAt.current = null;
    // Still hidden under its card in the air (composer/flight.ts `landInTimeline`): where it stood was never
    // seen. The card goes to its new place and the landing glides the row from the card (N2b: the two glides
    // on one row, the take's and the landing's, put it 108 px off the card in the frame it showed).
    if (el.hasAttribute('data-flight') && el.style.opacity === '0') return;
    const now = el.querySelector('.user-card')?.getBoundingClientRect();
    if (!now) return;
    const z = uiZoom();
    const dx = (was.left - now.left) / z;
    const dy = glideOffset(was.top, now.top, shiftOf(el, stuck.current) * z) / z;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) play(el, [{ transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)` }, { transform: 'translate(0px, 0px)' }], { duration: MOVE_GLIDE_MS, easing: EASE_OUT });
  });

  // A steer the agent has just taken: the card comes out of its waiting tone into the turn (the card's
  // own opacity transition, timeline.css `.user-card`), and the light answers once from it. No swell of
  // its own (N2: a scale from .985 over 1.012 to 1, played after the frame that had already drawn the
  // card whole, put its edges 2 px in and out again: a second entrance).
  const wasQueued = useRef(queued);
  useEffect(() => {
    if (wasQueued.current && !queued && item.steered) fieldBeat('pulse', root.current?.querySelector('.user-card'), 0.6);
    wasQueued.current = queued;
  }, [queued, item.steered]);

  const rewind = async () => {
    setBusy(true);
    const ok = await rewindTo(sessionId, item.id, restore);
    setBusy(false);
    if (ok) setOpen(false);
  };

  return (
    <div className="user" ref={root} data-queued={waits || undefined} data-open={open || undefined} data-steered={item.steered || undefined}>
      {actions && (
        <div className="user-actions">
          {!queued && <Stamp ts={item.ts} prefix={item.steered ? 'Steered' : undefined} className="user-stamp" />}
          {text && <CopyButton text={text} label="Copy message" />}
          <MessageAgain item={item} turnId={() => root.current?.closest<HTMLElement>('[data-turn]')?.dataset.turn ?? item.id} />
          {canRewind && idle && !queued && (
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <IconButton icon="rewind" label="Rewind to here" size={14} tipSide="top" />
              </PopoverTrigger>
              <PopoverContent align="end" side="bottom" width={288} className="pop-pad rewind">
                <div className="rewind-title">Rewind to here</div>
                <p className="rewind-desc">The conversation goes back to just before this message. Everything after it is removed.</p>
                <label className="rewind-opt">
                  <span className="grow">
                    <span className="rewind-opt-name">Restore files</span>
                    <span className="rewind-opt-hint">Undo edits made after this point</span>
                  </span>
                  <Switch checked={restore} onChange={setRestore} label="Restore files" />
                </label>
                <div className="rewind-foot">
                  <PopoverClose asChild>
                    <button type="button" className="btn btn-sm btn-ghost">
                      Cancel
                    </button>
                  </PopoverClose>
                  <button type="button" className="btn btn-sm" onClick={rewind} disabled={busy}>
                    <Icon name="rewind" size={13} />
                    Rewind
                  </button>
                </div>
              </PopoverContent>
            </Popover>
          )}
        </div>
      )}
      <div className="user-card">
        {item.phoneSender?.kind === 'web' ? (
          // Sent from a browser through web access: always said, steered or not (who acted on this computer).
          <WebOrigin deviceId={item.phoneSender.deviceId} />
        ) : item.steered ? null : item.remote ? (
          // Sent from elsewhere (Remote Control in the Claude app or on claude.ai).
          <span className="user-mark">
            <Icon name="phone" size={11} />
            From the Claude app
          </span>
        ) : (
          waits && (
            <span className="user-mark" data-waiting>
              <Icon name="queue" size={11} />
              Queued
            </span>
          )
        )}
        {images.length > 0 && (
          <div className="user-images">
            {images.map((a) => a.dataUrl ? (
              <ImageView key={a.id} src={a.dataUrl} alt={a.name} className="user-thumb">
                <img src={a.dataUrl} alt="" loading="lazy" />
              </ImageView>
            ) : <span key={a.id} className="user-thumb" role="img" aria-label={a.name} />)}
          </div>
        )}
        {words && (
          <div className="user-text" data-clipped={(long && !expanded) || undefined}>
            {words}
          </div>
        )}
        {review && <ReviewComments review={review} />}
        {long && (
          <button type="button" className="user-more" onClick={() => setExpanded((e) => !e)} aria-expanded={expanded}>
            {expanded ? 'Show less' : 'Show more'}
            <Icon name={expanded ? 'caret-up' : 'caret-down'} size={11} weight="bold" />
          </button>
        )}
        {files.length > 0 && (
          <div className="user-files">
            {files.map((a) => (
              <span key={a.id} className="user-file" title={a.path ?? a.name}>
                <Icon name={a.kind === 'image' ? 'image' : a.kind === 'text' ? 'clipboard' : 'file-text'} size={14} />
                <span className="truncate">{a.name}</span>
                {a.size != null && <span className="user-file-size">{formatBytes(a.size)}</span>}
              </span>
            ))}
          </div>
        )}
      </div>
      {waitsAsSteer(item) && <SteerWait item={item} />}
    </div>
  );
});
