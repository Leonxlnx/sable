import { AnimatePresence, motion } from 'motion/react';
import { Fragment, useEffect, useMemo, useRef, useState , createContext, useContext } from 'react';
import type { PermissionOption, PhonePermission, Question, QuestionRequest } from '@shared/protocol';
import { fit } from '@m/lib/fit';
import { pushBack } from '@m/lib/back';
import { fromRoot } from '@m/lib/from-root';
import { questionHop } from '@m/lib/question-hop';
import { conn } from '@m/lib/conn';
import { diffRows, renderMarkdown } from '@m/lib/md';
import { answerCall, changeLabels, fileLabel, keysInPhoneRow, keysInWideRow, optionKey, patchLines, peekLines, permissionKeys, questionKey, questionsDesktopOnly, readWholeFirst, scopeOf } from '@m/lib/asks';
import { haptic } from '@m/lib/native';
import { sessionData, setState, useStore } from '@m/lib/store';
import { permissionShown } from '@m/lib/shown';
import { AutoHeight } from '@m/ui/AutoHeight';
import { Icon, TOOL_ICON } from '@m/ui/icons';
import { selfIcon } from '@m/lib/self-icon';
import { selfAskShown } from '@shared/self-ask';
import { StatusMark } from '@m/ui/marks';
import { REVEAL, SNAP } from '@m/ui/motion';
import { Sheet } from '@m/ui/Sheet';

const fail = (err: unknown) => setState({ toast: { text: (err as Error).message, level: 'error', at: Date.now() } });

/**
 * What the agent asks: permission prompts and questions as sheets, the oldest first. "Later"
 * closes the sheet; a line above the composer brings it back.
 */
export function Prompts({ sid }: { sid: string }) {
  const permissions = useStore((s) => sessionData(s, sid).permissions);
  const questions = useStore((s) => sessionData(s, sid).questions);
  const [later, setLater] = useState<string | null>(null);
  const perm = permissions[0];
  const question = perm ? undefined : questions[0];
  const current = perm?.id ?? question?.id ?? null;
  const open = !!current && later !== current;
  const waiting = permissions.length + questions.length;

  useEffect(() => {
    if (current && later !== current) haptic('warning');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  return (
    <>
      <AnimatePresence>
        {current && later === current && (
          <motion.button
            key="later"
            type="button"
            className="waiting-line glass-liquid"
            initial={{ opacity: 0, y: 14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={SNAP}
            whileTap={{ scale: 0.98 }}
            onClick={() => (haptic('tap'), setLater(null))}
          >
            <StatusMark tone="awaiting" size={12} />
            <span className="waiting-text">{perm ? perm.title : question!.questions[0]?.question || 'A question for you'}</span>
            {waiting > 1 && <span className="waiting-more num">+{waiting - 1}</span>}
            <span className="waiting-go">Review</span>
          </motion.button>
        )}
      </AnimatePresence>
      <Sheet open={open && !!perm} onClose={() => setLater(current)} label="Permission">
        {perm && <PermissionBody key={perm.id} sid={sid} req={perm} more={waiting - 1} onLater={() => setLater(perm.id)} />}
      </Sheet>
      <Sheet open={open && !!question} onClose={() => setLater(current)} label="Question" tall>
        {question && <QuestionBody key={question.id} sid={sid} req={question} onLater={() => setLater(question.id)} />}
      </Sheet>
    </>
  );
}

/** The chat's own folder, for a path's label: a path inside it is shown from there (2.35). */
const Root = createContext('');

/**
 * A path as a label: the folder dim, the name at full strength, every part of it on screen (review r04 #1:
 * a permission never cuts a path to an ellipsis, so two files never read the same). Inside the chat's
 * folder (`fromRoot`: never with a `.` or `..` in it) it is said from there; anywhere else whole. A long
 * one breaks after a folder.
 */
function PathLabel({ path: whole }: { path: string }) {
  const root = useContext(Root);
  const rel = fromRoot(whole, root);
  const inside = rel !== whole;
  // From the chat's folder on, a path is said with plain slashes.
  const path = inside ? rel.replace(/\\/g, '/') : whole;
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return (
    <span className="ask-path" data-inside={inside || undefined}>
      {i >= 0 && (
        <span className="ask-path-dir">
          {/* a long path breaks after a folder, never inside a name while a folder's end is near (2.34) */}
          {path
            .slice(0, i + 1)
            .split(/(?<=[\\/])/)
            .map((part, n) => (
              <Fragment key={n}>
                {part}
                <wbr />
              </Fragment>
            ))}
        </span>
      )}
      <span className="ask-path-name">{path.slice(i + 1)}</span>
    </span>
  );
}

export function PermissionBody({ sid, req, more, onLater, laterLabel = 'Later' }: { sid: string; req: PhonePermission; more: number; onLater: () => void; laterLabel?: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const root = useStore((st) => st.sessions[sid]?.cwd ?? '');
  const [showDiff, setShowDiff] = useState(false);
  // Deny with a note, as on the desktop: when the agent takes one, Deny turns the keys into a field
  // ("what to do instead") with Back and Deny; an empty note denies plainly.
  const [note, setNote] = useState<PermissionOption | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => (note ? pushBack(() => (setNote(null), true)) : undefined), [note]);
  // A request of Sable's own tools is allowed only once it was read to its end (as on the desktop): the
  // end of its words must have stood above the keys once. Deny always answers.
  const [seen, setSeen] = useState(() => !readWholeFirst(req));
  const endRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const end = endRef.current;
    if (seen || !end) return;
    const keys = Math.round(end.closest('.ask')?.querySelector('.ask-actions-wrap')?.getBoundingClientRect().height ?? 0);
    const io = new IntersectionObserver((list) => list.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: `0px 0px -${keys}px 0px` });
    io.observe(end);
    return () => io.disconnect();
  }, [seen]);
  const held = (o: PermissionOption) => !seen && o.tone !== 'deny';
  // This card is on screen: what a mode change from this phone may answer (lib/shown.ts).
  useEffect(() => permissionShown(sid, req), [sid, req]);
  const answer = async (o: PermissionOption, msg?: string) => {
    if (busy) return;
    setBusy(o.id);
    haptic(o.tone === 'deny' ? 'deny' : 'success');
    try {
      await conn.call('permission.respond', { sessionId: sid, requestId: req.id, optionId: o.id, ...(import.meta.env.SABLE_WEB && { revision: req.revision }), ...(msg ? { message: msg } : {}) });
    } catch (err) {
      setBusy(null);
      fail(err);
    }
  };
  const choose = (o: PermissionOption) => {
    if (held(o)) return;
    if (o.tone === 'deny' && req.allowFeedback) {
      haptic('tap');
      setNote(o);
    } else void answer(o);
  };
  const d = req.detail;
  const add = req.diff?.reduce((n, f) => n + f.additions, 0) ?? 0;
  const del = req.diff?.reduce((n, f) => n + f.deletions, 0) ?? 0;
  // Granting keys stacked (the first one ivory); refusing and "Later" side by side under them. A
  // request the phone got shortened grants nothing here: the desktop has all of it (lib/asks.ts).
  const { grants, denials, desktopOnly } = permissionKeys(req);
  const command = d.command && d.command.trim() !== req.title.trim() ? d.command : undefined;
  // Where it reaches, whole: the command's folder, the file's path, every changed file (a rename by both ends).
  const scope = scopeOf(req);
  // What a write would put in a file, when no change shows it.
  const content = !req.diff?.length && typeof d.content === 'string' && d.content ? d.content : undefined;
  // One changed file: its whole path is the change's own label, and the request's own path stands apart
  // only when it names another file (lib/asks.ts `changeLabels`). Nothing of a path is left out: it wraps.
  const patch = useMemo(() => (req.diff?.length ? patchLines(req.diff) : []), [req.diff]);
  const peek = useMemo(() => peekLines(patch), [patch]);
  const labels = changeLabels(req, root);
  // Files a share would hand over, each by its whole path (one outside the chat's folder is allowed only by name here).
  const files = d.files?.length ? d.files : undefined;
  const selfShown = d.selfAsk?.lines.length ? selfAskShown(d.selfAsk) : null;
  return (
    <Root.Provider value={root}>
    <div className="ask">
      <div className="ask-head">
        <span className="ask-glyph">
          <Icon name={d.selfAsk ? selfIcon(d.selfAsk.icon) : (TOOL_ICON[req.kind] ?? 'tool')} size={18} />
        </span>
        <div className="ask-titles">
          <h2 className="ask-title">{req.title}</h2>
          {d.selfAsk?.lines.length ? (
            // A request of Sable's own tools, as the desktop shows it: the head, Sable's facts on their own line, the message as written.
            <div className="ask-self">
              {/* Sable's facts that every part shares, said once (shared/self-ask.ts). */}
              {selfShown?.shared && <p className="ask-self-facts">{selfShown.shared}</p>}
              {(selfShown?.lines ?? d.selfAsk.lines).map((l, i) => (
                <div key={i} className="ask-self-part">
                  <p className="ask-self-head">{l.head}</p>
                  {l.facts && <p className="ask-self-facts">{l.facts}</p>}
                  {l.text && <pre className="ask-self-text no-drag">{l.text}</pre>}
                </div>
              ))}
            </div>
          ) : (
            req.description && req.description !== req.title && <p className="ask-sub">{req.description}</p>
          )}
          <span ref={endRef} className="ask-end" aria-hidden />
        </div>
        {more > 0 && <span className="ask-count num">+{more}</span>}
        {/* r05: the one quiet action at the head's far end, as the question's Skip: the foot holds the answers alone */}
        <button type="button" className="q-later ask-head-later" disabled={!!busy} onClick={() => (haptic('tap'), onLater())}>
          {laterLabel}
        </button>
      </div>

      {command && (
        <pre className="ask-code no-drag">
          <span className="ask-code-sign">$ </span>
          {command}
        </pre>
      )}
      {scope.cwd && (
        <div className="ask-well">
          <Icon name="folder" size={16} />
          <PathLabel path={scope.cwd} />
        </div>
      )}
      {labels.path && !content && (
        <div className="ask-well">
          <Icon name="file" size={16} />
          <PathLabel path={labels.path} />
        </div>
      )}
      {d.url && (
        <div className="ask-well">
          <Icon name="globe" size={16} />
          <span className="ask-url">{d.url}</span>
        </div>
      )}
      {files && (
        <div className="ask-files">
          {files.map((f, i) => (
            <div key={`${f.path}:${i}`} className="ask-well">
              <Icon name="file" size={16} />
              <PathLabel path={f.path} />
            </div>
          ))}
        </div>
      )}
      {req.diff && (req.diff.length > 1 || req.diff.some((f) => f.oldPath && f.oldPath !== f.path)) && (
        <div className="ask-files">
          {req.diff.map((f, i) => (
            <div key={`${f.path}:${i}`} className="ask-well">
              <Icon name="file" size={16} />
              {f.oldPath && f.oldPath !== f.path ? <span className="ask-path">{fileLabel(f)}</span> : <PathLabel path={f.path} />}
            </div>
          ))}
        </div>
      )}
      {req.diff && req.diff.length > 0 && (
        <div className="ask-diff-card">
          <button type="button" className="ask-diff num" aria-expanded={showDiff} onClick={() => (haptic('select'), setShowDiff((v) => !v))}>
            <Icon name="file" size={16} />
            <span className="ask-diff-name">{labels.label ? <PathLabel path={labels.label} /> : `${req.diff.length} files`}</span>
            <span className="add">+{add}</span>
            <span className="del">−{del}</span>
            <Icon name="caretDown" size={14} weight="bold" className="ask-diff-caret" />
          </button>
          {/* 2.36: the change itself is in the sheet: its first lines at once, all of it on a tap of the row. */}
          {patch.length > 0 && <AutoHeight>
            <pre className="ask-patch no-drag" data-peek={!showDiff || undefined} dangerouslySetInnerHTML={{ __html: diffRows(showDiff ? patch : peek.lines) }} />
            {!showDiff && peek.more > 0 && (
              <button type="button" className="ask-patch-more num" onClick={() => (haptic('select'), setShowDiff(true))}>
                {peek.more} more {peek.more === 1 ? 'line' : 'lines'}
              </button>
            )}
          </AutoHeight>}
        </div>
      )}
      {content && (
        <div className="ask-diff-card">
          <button type="button" className="ask-diff num" aria-expanded={showDiff} onClick={() => (haptic('select'), setShowDiff((v) => !v))}>
            <Icon name="file" size={16} />
            <span className="ask-diff-name">{d.path ? <PathLabel path={d.path} /> : 'New file'}</span>
            <span className="ask-diff-lines">{content.split('\n').length} lines</span>
            <Icon name="caretDown" size={14} weight="bold" className="ask-diff-caret" />
          </button>
          <AnimatePresence initial={false}>
            {showDiff && (
              <motion.div className="ask-patch-wrap" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={REVEAL}>
                <pre className="ask-patch no-drag">{content}</pre>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
      {d.plan && <div className="md ask-plan no-drag" dangerouslySetInnerHTML={{ __html: renderMarkdown(d.plan) }} />}
      {/* One line per thing it reaches: what "always" saves, each with where it is kept (review wave 6, #5). */}
      {req.reason && (
        <p className="ask-reason">
          {req.reason.split('\n').map((line, i) => (
            <Fragment key={i}>
              {i > 0 && <br />}
              {line}
            </Fragment>
          ))}
        </p>
      )}
      {desktopOnly && <p className="ask-desk">Answer this one on the desktop. The phone shows only part of it.</p>}

      <AutoHeight className="ask-actions-wrap">
        <AnimatePresence mode={import.meta.env.SABLE_WEB ? "sync" : "popLayout"} initial={false}>
          {note ? (
            <motion.div key="note" className="ask-actions" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={SNAP}>
              <form
                className="ask-note"
                onSubmit={(e) => {
                  e.preventDefault();
                  void answer(note, message.trim() || undefined);
                }}
              >
                <textarea
                  className="ask-note-input no-drag"
                  rows={1}
                  autoFocus
                  value={message}
                  placeholder="Tell the agent what to do instead"
                  aria-label="Tell the agent what to do instead"
                  enterKeyHint="send"
                  disabled={!!busy}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    fit(e.target, 132);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void answer(note, message.trim() || undefined);
                    }
                  }}
                />
                <div className="ask-split">
                  <button type="button" className="btn ask-btn btn-ghost ask-later" disabled={!!busy} onClick={() => (haptic('tap'), setNote(null))}>
                    Back
                  </button>
                  <button type="submit" className="btn ask-btn ask-deny" disabled={!!busy && busy !== note.id} data-busy={busy === note.id || undefined}>
                    {busy === note.id ? <span className="dots" /> : note.label}
                  </button>
                </div>
              </form>
            </motion.div>
          ) : (
            <motion.div key="keys" className="ask-actions" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={SNAP}>
              {/* The first grant is the one key of ivory; a second short grant and the denials share one row of
                  equal quiet keys (r05: a hairline, no fill); Later stands at the head's far end. */}
              {(() => {
                const key = (o: (typeof grants)[number], cls: string) => (
                  <button key={o.id} type="button" className={`btn ask-btn ${cls}`} disabled={(!!busy && busy !== o.id) || held(o)} data-busy={busy === o.id || undefined} onClick={() => choose(o)}>
                    {/* the word stays, unseen, under the dots: a key as wide as its words (a tablet's row) keeps its
                        width while it answers, so the keys beside it do not shift (review r07) */}
                    {busy === o.id ? (
                      <>
                        <span className="ask-busy-word">{o.label}</span>
                        <span className="dots" />
                      </>
                    ) : (
                      o.label
                    )}
                  </button>
                );
                // One ivory key; every other answer in one compact row under it (2.35), stacked only when their words do not fit a row.
                // cook r09: the refusals are quiet text keys at the row's far end, the grants as wide as their words
                // (lib/asks.ts `keysInPhoneRow`, the sheet's own width); stacked, the refusals keep one row of their own.
                const rest = [...grants.slice(1), ...denials.map((o) => ({ ...o, deny: true }))];
                const row = keysInPhoneRow(grants.slice(1).map((o) => o.label), denials.map((o) => o.label), Math.min(typeof window === 'undefined' ? 372 : window.innerWidth, 560) - 40);
                // r08: a tablet's card has its own rule: every key in one row when their words fit it, else the
                // grants in one row and the denials in the next (base.css; the phone's stacking is not asked there).
                const wide = keysInWideRow(grants[0]?.label, rest.map((o) => o.label), denials.length);
                const more = grants.slice(1);
                return (
                  <>
                    {grants[0] && key(grants[0], 'btn-block btn-primary')}
                    {rest.length > 0 && (
                      <div className="ask-split" data-stack={!row || undefined} data-wide={wide || undefined}>
                        {more.map((o) => key(o, 'ask-more'))}
                        {/* (a tablet's row ends here when the keys take two) */}
                        {denials.length > 0 && <i className="ask-break" aria-hidden />}
                        {/* the refusals: quiet text keys, one row of their own (cook r09); the last of several is the heavier act
                            ("Decline and stop"), a step quieter still */}
                        {denials.length > 0 && (
                          <div className="ask-denials">
                            {denials.map((o, i) => key(o, `ask-deny ask-more${i === 0 ? ' ask-deny-first' : ''}${denials.length > 1 && i === denials.length - 1 ? ' ask-quiet' : ''}`))}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                );
              })()}
            </motion.div>
          )}
        </AnimatePresence>
      </AutoHeight>
    </div>
    </Root.Provider>
  );
}


/** A short name for a question in the steps above it: its own header, else its first words. */
const tabName = (q: Question, i: number) => q.header?.trim() || `Question ${i + 1}`;

/**
 * The agent's questions, one at a time: a step per question above (its header, a check once it is
 * answered), the answers as a card of rows with their own words under them, and one more row to
 * write something else. The key at the foot goes to the next question, and answers on the last.
 */
export function QuestionBody({ sid, req, onLater, deck = false }: { sid: string; req: QuestionRequest; onLater: () => void; /** In the deck: the quiet action goes on to the next card. */ deck?: boolean }) {
  // Picks are kept by the question's and option's ids (their words may be shortened for the phone).
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(0);
  const [dir, setDir] = useState(1);
  const n = req.questions.length;
  const desktopOnly = questionsDesktopOnly(req);
  const qk = (i: number) => questionKey(req, i);
  const done = (i: number) => (picked[qk(i)]?.length ?? 0) > 0 || !!(other[qk(i)] ?? '').trim();
  const ready = useMemo(() => req.questions.every((_, i) => done(i)), [req, picked, other]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = req.questions[at];
  const key = qk(at);
  const last = at === n - 1;
  const cut = !!(q as { cut?: boolean }).cut;
  // Where the sheet stands, read when a step fires (a pick's step goes on only from its own question).
  const atRef = useRef(at);
  atRef.current = at;
  const goRef = useRef<(i: number) => void>(() => {});
  const [hop] = useState(() => questionHop(() => atRef.current, (i) => goRef.current(i)));
  useEffect(() => hop.cancel, [hop]);
  // The key shows once there is something to send or to go on with: an answer here (several may be picked, or
  // words written), or the last question with every one answered.
  // While "Something else" is being written its own key at the row's end sends it (2.37): the foot's key
  // waits, so one key stands for one act.
  const [writing, setWriting] = useState(false);
  const keyShown = !writing && (last ? ready || done(at) : done(at) && (q.multiSelect || !!(other[key] ?? '').trim()));

  const go = (i: number) => {
    hop.cancel();
    const from = atRef.current;
    if (i === from || i < 0 || i >= n) return;
    haptic('select');
    setDir(i > from ? 1 : -1);
    setAt(i);
    atRef.current = i;
  };
  goRef.current = go;

  const submit = async (skip?: boolean) => {
    const call = answerCall(sid, req, picked, other, skip);
    if (!call) return;
    setBusy(true);
    haptic(skip ? 'tap' : 'success');
    try {
      // By ids (`phone.answer`) where the desktop gave them; refused (shortened, answered elsewhere): it says why, the sheet stays.
      if (call.method === 'phone.answer') await conn.call('phone.answer', call.params);
      else await conn.call('question.respond', call.params);
    } catch (err) {
      setBusy(false);
      haptic('deny');
      fail(err);
    }
  };

  // The next unanswered question, or the answer itself on the last.
  const next = () => {
    if (!last) return go(at + 1);
    if (ready) void submit();
    else go(req.questions.findIndex((_, i) => !done(i)));
  };

  return (
    <div className="ask ask-q">
      {/* 2.36: where it stands, said once: a bar per question (lit up to this one; a tap goes there; cook r09: no
          figure beside them, the bars and the tabs' names say it). No numbered tabs. Later alone at the head's far
          end: Skip, which cannot be undone, stands apart at the foot (review r07, again in r09). */}
      <div className="q-head">
        {n > 1 && (
          <div className="q-steps no-drag" role="tablist" aria-label="Questions">
            {req.questions.map((qq, i) => (
              <button key={i} type="button" role="tab" aria-selected={i === at} aria-label={tabName(qq, i)} className="q-step" data-on={i === at || undefined} data-done={done(i) || undefined} onClick={() => go(i)}>
                <i />
              </button>
            ))}
          </div>
        )}
        {/* review r06 #2: each word does what it says. Later puts the question aside (it keeps waiting, the line
            above the composer brings it back), in the deck and in the chat's own sheet alike. */}
        <button type="button" className="q-later" disabled={busy} onClick={() => (haptic('tap'), onLater())}>
          Later
        </button>
      </div>
      <AutoHeight className="q-pane">
        <AnimatePresence mode={import.meta.env.SABLE_WEB ? "sync" : "popLayout"} initial={false} custom={dir}>
          <motion.div
            key={at}
            className="question"
            custom={dir}
            initial={{ opacity: 0, x: dir * 28 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: dir * -28 }}
            transition={SNAP}
          >
            <h2 className="ask-title q-title">{q.question}</h2>
            {cut && <p className="q-cut">Shortened for the phone. The desktop has it whole.</p>}
            <div className="choices q-choices" role={q.multiSelect ? 'group' : 'radiogroup'} aria-label={q.question}>
              {q.options.map((o, j) => {
                const ok = optionKey(req, at, j);
                const on = picked[key]?.includes(ok) ?? false;
                return (
                  <button
                    key={ok}
                    type="button"
                    className="choice choice-mark"
                    data-selected={on || undefined}
                    role={q.multiSelect ? 'checkbox' : 'radio'}
                    aria-checked={on}
                    disabled={desktopOnly}
                    onClick={() => {
                      haptic('select');
                      setPicked((p) => ({ ...p, [key]: q.multiSelect ? (on ? (p[key] ?? []).filter((x) => x !== ok) : [...(p[key] ?? []), ok]) : on ? [] : [ok] }));
                      if (!q.multiSelect) setOther((x) => ({ ...x, [key]: '' }));
                      // One answer and more questions to come: the pick itself goes on (no Next to press).
                      // Any other pick (taking it back, a check) takes a waiting step back (lib/question-hop.ts).
                      hop.pick(at, !q.multiSelect && !on && !last);
                    }}
                  >
                    <span className="pick" data-kind={q.multiSelect ? 'check' : 'radio'} aria-hidden>
                      <svg viewBox="0 0 16 16" width="12" height="12">
                        <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                    <span className="choice-label opt">
                      <span>{o.label}</span>
                      {o.description && <span className="opt-desc">{o.description}</span>}
                    </span>
                  </button>
                );
              })}
              {!desktopOnly && (
                <OtherRow
                  value={other[key] ?? ''}
                  on={!!(other[key] ?? '').trim()}
                  onGo={() => !busy && next()}
                  onWriting={setWriting}
                  onChange={(v) => {
                    hop.cancel();
                    setOther((x) => ({ ...x, [key]: v }));
                    if (!q.multiSelect && v) setPicked((p) => ({ ...p, [key]: [] }));
                  }}
                />
              )}
            </div>
          </motion.div>
        </AnimatePresence>
      </AutoHeight>
      <div className="ask-actions q-actions">
        {desktopOnly ? (
          <p className="ask-desk q-desk">Answer these on the desktop. The phone does not have all of them.</p>
        ) : (
          <AnimatePresence initial={false}>
            {keyShown && (
              <motion.div key="go" className="q-go" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={SNAP}>
                <button type="button" className="btn btn-primary btn-block ask-btn" disabled={busy} onClick={next}>
                  {busy ? <span className="dots" /> : last && ready ? 'Answer' : 'Next'}
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        )}
        {/* Skip answers with none and cannot be undone: in the chat's own sheet only, a bare word at the foot's left end, apart
            from Later (review r07; cook r09 had put it beside Later for a moment) and from the key at the right */}
        {!deck && (
          <button type="button" className="q-skip" disabled={busy} onClick={() => void submit(true)}>
            Skip
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * The last row of the answers: write something else (it counts as the answer once it has words). Written,
 * it has its own ivory key at its end (2.37: there was no visible way to send it from the row), and Enter
 * goes on as that key does.
 */
function OtherRow({ value, on, onChange, onGo, onWriting }: { value: string; on: boolean; onChange: (v: string) => void; onGo: () => void; onWriting: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <label className="choice choice-mark q-other" data-selected={on || undefined}>
      <span className="q-other-glyph" aria-hidden>
        <Icon name="pencilLine" size={16} />
      </span>
      <input
        ref={ref}
        className="q-other-input"
        placeholder="Something else"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => onWriting(true)}
        onBlur={() => onWriting(false)}
        enterKeyHint="go"
        onKeyDown={(e) => {
          // (an IME's own Enter confirms its words, never the answer)
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          ref.current?.blur();
          if (on) onGo();
        }}
        aria-label="Another answer"
      />
      {on && (
        <button
          type="button"
          className="q-other-go"
          aria-label="Answer with this"
          onClick={(e) => {
            e.preventDefault();
            haptic('tap');
            ref.current?.blur();
            onGo();
          }}
        >
          <Icon name="up" size={17} weight="bold" />
        </button>
      )}
    </label>
  );
}
