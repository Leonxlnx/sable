import type { FileDiff, PermissionOption, PermissionRequest, PhoneMethods, PhoneQuestionRequest, QuestionRequest, RpcMethods } from '@shared/protocol';
import { isAbsolutePath, sameFile } from './from-root';

/**
 * What the phone does with the agent's permission prompts and questions, free of the screens
 * (Prompts.tsx), so it can be tested.
 *
 * - A permission the desktop marked `incomplete` (some of what it would allow was shortened for the
 *   phone) offers no allowing key: only its refusals and Later; the desktop answers the rest.
 * - The change an edit asks to make shows whole, every line the phone got (the desktop sends at most
 *   600 and marks a longer one incomplete), each file by its whole path and a renamed one by both.
 * - What a request reaches is in view (`scopeOf`): a command's working folder, a file's whole path,
 *   both ends of a rename, never only a name two files could share.
 * - Questions are answered by the ids the desktop gave each question and option (`phone.answer`),
 *   never by their words, which may be shortened for the phone; an `incomplete` questionnaire is
 *   answered on the desktop. A desktop from before ids gets the words, as before.
 */

type Phone = PermissionRequest & { incomplete?: true };

/**
 * A request of Sable's own tools (starting chats, a message to another chat, a move, Spare, a faster speed):
 * its allowing keys wait until the request was read to its end, as on the desktop. Deny always answers.
 */
export function readWholeFirst(req: Pick<Phone, 'toolName'>): boolean {
  return /^(mcp__sable__)?sable_(chats|accounts|app)$/.test(req.toolName ?? '');
}

/** The keys a permission sheet offers: allowing ones only when the phone was shown all of it. */
export function permissionKeys(req: Phone): { grants: PermissionOption[]; denials: PermissionOption[]; desktopOnly: boolean } {
  const rank = (o: PermissionOption) => (o.tone === 'allow' ? 0 : o.tone === 'always' ? 1 : 2);
  const ordered = [...req.options].sort((a, b) => rank(a) - rank(b));
  const desktopOnly = !!req.incomplete;
  return { grants: desktopOnly ? [] : ordered.filter((o) => o.tone !== 'deny'), denials: ordered.filter((o) => o.tone === 'deny'), desktopOnly };
}

/** A changed file as a label: its whole path, and a renamed one from where to where. */
export const fileLabel = (f: Pick<FileDiff, 'path' | 'oldPath'>) => (f.oldPath && f.oldPath !== f.path ? `${f.oldPath} → ${f.path}` : f.path);

/** Every line of a change as the sheet shows it: a file's whole path over its hunks when there are several (a rename by both), each hunk's header. */
export function patchLines(diff: FileDiff[]): string[] {
  const lines: string[] = [];
  for (const f of diff) {
    if (diff.length > 1 || (f.oldPath && f.oldPath !== f.path)) lines.push(`@@ ${fileLabel(f)}`);
    for (const h of f.hunks) {
      lines.push(`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines}`);
      lines.push(...h.lines);
    }
  }
  return lines;
}

/**
 * The first lines of a change, for the permission sheet's inline look (2.36): from one line of context
 * before the first changed line, `n` lines at the most, never a hunk's own header. `more` is how many
 * lines of the patch (headers left out) are not shown.
 */
export function peekLines(lines: string[], n = 6): { lines: string[]; more: number } {
  const body = lines.filter((l) => !l.startsWith('@@'));
  const first = body.findIndex((l) => l.startsWith('+') || l.startsWith('-'));
  const from = Math.max(0, first - 1);
  const shown = body.slice(from, from + n);
  return { lines: shown, more: body.length - shown.length };
}

/** Questions as the phone got them: with the desktop's ids (and maybe marked), or an older desktop's words only. */
export type AnyQuestions = QuestionRequest | PhoneQuestionRequest;

/** Answered by ids (`phone.answer`): every question and option has one. */
export const byIds = (req: AnyQuestions): req is PhoneQuestionRequest =>
  req.questions.every((q) => typeof (q as { id?: unknown }).id === 'string' && q.options.every((o) => typeof (o as { id?: unknown }).id === 'string'));

/** Only the desktop answers these (questions or options were left out for the phone). */
export const questionsDesktopOnly = (req: AnyQuestions) => !!(req as PhoneQuestionRequest).incomplete;

/** The key a question's picks are kept under, and an option's: its id, or (older desktop) its place and words. */
export const questionKey = (req: AnyQuestions, i: number) => (byIds(req) ? req.questions[i].id : `#${i}`);
export const optionKey = (req: AnyQuestions, i: number, j: number) => (byIds(req) ? req.questions[i].options[j].id : req.questions[i].options[j].label);

export type Answer =
  | { method: 'phone.answer'; params: PhoneMethods['phone.answer']['params'] }
  | { method: 'question.respond'; params: RpcMethods['question.respond']['params'] };

/**
 * The call that answers: `picked` (option keys) and `other` (words of the person's own) per question
 * key. By ids when the desktop gave them; by words for an older desktop. Skipping is always words
 * (`answers: null`). Null when it may not go from the phone (desktop only, or a question unanswered).
 */
export function answerCall(sid: string, req: AnyQuestions, picked: Record<string, string[]>, other: Record<string, string>, skip = false): Answer | null {
  if (skip) return { method: 'question.respond', params: { sessionId: sid, requestId: req.id, answers: null } };
  if (questionsDesktopOnly(req)) return null;
  if (byIds(req)) {
    const picks: Record<string, { options?: string[]; other?: string }> = {};
    for (const q of req.questions) {
      const options = (picked[q.id] ?? []).filter((id) => q.options.some((o) => o.id === id));
      const words = (other[q.id] ?? '').trim();
      if (!options.length && !words) return null;
      picks[q.id] = { ...(options.length ? { options } : {}), ...(words ? { other: words } : {}) };
    }
    return { method: 'phone.answer', params: { sessionId: sid, requestId: req.id, picks } };
  }
  const answers: Record<string, string[]> = {};
  for (let i = 0; i < req.questions.length; i++) {
    const q = req.questions[i];
    const list = [...(picked[`#${i}`] ?? [])];
    const words = (other[`#${i}`] ?? '').trim();
    if (words) list.push(words);
    if (!list.length) return null;
    answers[q.question] = list;
  }
  return { method: 'question.respond', params: { sessionId: sid, requestId: req.id, answers } };
}

/**
 * Where a permission request reaches, as the sheet shows it: the folder a command runs in, the whole
 * path of a file it reads or writes, every file of a change by its whole path (a rename by both ends).
 * Nothing here is shortened to a name two files could share.
 */
export function scopeOf(req: Pick<PermissionRequest, 'detail' | 'diff'>): { cwd?: string; path?: string; files: string[] } {
  const d = req.detail ?? {};
  const files = (req.diff ?? []).map(fileLabel);
  const path = typeof d.path === 'string' && d.path && !(req.diff ?? []).some((f) => f.path === d.path) ? d.path : undefined;
  return { ...(typeof d.cwd === 'string' && d.cwd ? { cwd: d.cwd } : {}), ...(path ? { path } : {}), files };
}

/**
 * The one-file change's labels (review r04 #4): the request's own path (`scopeOf().path`, which stands as a
 * well of its own) and the change's file are said once only when both name the same file (`sameFile`: the
 * Demo says one absolute and one from the chat's folder); then the change carries the fuller of the two.
 * Two different files both stand, each by its own path. `label` is what the change's row says (absent: a
 * change of several files, which says each in a row of its own).
 */
export function changeLabels(req: Pick<PermissionRequest, 'detail' | 'diff'>, root: string): { path?: string; label?: string } {
  const { path } = scopeOf(req);
  const diff = req.diff ?? [];
  if (diff.length !== 1) return path ? { path } : {};
  const one = diff[0];
  // (a rename says both its ends in a row of its own: its own path is never merged away)
  if (path && !(one.oldPath && one.oldPath !== one.path) && sameFile(path, one.path, root)) return { label: isAbsolutePath(path) && !isAbsolutePath(one.path) ? path : one.path };
  return { ...(path ? { path } : {}), label: one.path };
}

/**
 * r07: whether a permission's quieter answers stand in one row of equal parts (else one under another): one always,
 * two or three when every label fits its part of a phone's row (about 36 characters of the 14 px key text shared).
 */
export function keysInRow(labels: string[]): boolean {
  if (labels.length <= 1) return true;
  if (labels.length > 3) return false;
  const part = Math.floor(36 / labels.length);
  return labels.every((l) => l.length <= part);
}

/**
 * cook r09, one sheet spec on a phone: under the ivory key every other answer stands in ONE row when it fits the
 * sheet's width (`width`, CSS px): the other grants as quiet keys as wide as their words, the refusals as text keys
 * at the row's other end. Reckoned from the words at the keys' one label size (16 px: about 8.2 px a character), a
 * quiet key's 32 px of padding, a text key's 24, 8 px between keys and 16 between the two groups, generously. When
 * it does not fit, the grants stack (44 px each) and the refusals stand as text keys in one row under them.
 */
export const KEY_CHAR = 8.2;
export function keysInPhoneRow(grants: string[], denials: string[], width: number): boolean {
  const n = grants.length + denials.length;
  if (n <= 1) return true;
  const w = grants.reduce((a, l) => a + l.length * KEY_CHAR + 32, 0) + denials.reduce((a, l) => a + l.length * KEY_CHAR + 24, 0);
  return w + (n - 1) * 8 + (grants.length && denials.length ? 16 : 0) <= width;
}

/**
 * cook r10, the sheet's keys, one rule written once (Prompts.tsx lays it out, sheets.css draws it):
 * - the ivory key is the main answer (the first grant), the only filled thing;
 * - standing grants ("Allow all edits this session", Codex's "Allow for this session" and "Always allow …") are quiet
 *   words in ONE row under it, in the text's ink;
 * - refusals (Deny, Decline, Decline and stop) are quiet words in the second tone on the sheet's two edges;
 * - Skip and Later stand in the sheet's head at its two ends.
 * How many rows the words under the ivory key take: 1 when one standing grant and one refusal (or less) fit a line
 * (the refusal on the left edge, the grant on the right), else 2 (the grants' row, then the refusals' row, each from
 * edge to edge). The layout is the safety: a row that does not fit after all wraps (sheets.css).
 */
export function sheetRows(grants: string[], denials: string[], width: number): 1 | 2 {
  if (grants.length > 1 || denials.length > 1) return 2;
  return keysInPhoneRow(grants, denials, width) ? 1 : 2;
}

/**
 * cook r13: the plain sheet (one grant, one refusal, nothing standing): the refusal stands as a quiet word on the ivory
 * key's own line, at the left text edge, the key filling the rest (alone at the foot's left under a full-width key, the
 * pair read lopsided: critic r20 P05-plain). Only while both fit a phone's line with room to spare: a long refusal
 * keeps the row of its own under the key. `width` is the sheet's text width (CSS px).
 */
export function pairRow(grants: string[], denials: string[], width: number): boolean {
  if (grants.length !== 1 || denials.length !== 1) return false;
  // the refusal's word and its padding, 8 px, and an ivory key that keeps at least 60% of the line
  return denials[0].length * 8.4 + 12 + 8 <= width * 0.4 && grants[0].length * 8.6 + 32 <= width * 0.6;
}

/**
 * r08: a tablet's own rule (the sheet there is a card as wide as the prompt bar, `WIDE_ROW` px of keys): whether
 * the ivory key and every quieter answer stand in ONE row, each key as wide as its words. Reckoned from the words
 * (about 8 px a character on the ivory key, 7.6 on a quiet one, the keys' own padding, 8 px between, and a gap
 * that parts the denials from the grants), generously, so a row that is said to fit never wraps or pushes a key
 * out. When it does not fit (Codex's five answers) the grants take one row and the denials the next.
 */
export const WIDE_ROW = 560;
export const WIDE_APART = 24;
export function keysInWideRow(first: string | undefined, rest: string[], denials = 0): boolean {
  const keys = (first ? first.length * 8 + 44 : 0) + rest.reduce((a, l) => a + l.length * 7.6 + 36, 0);
  const n = rest.length + (first ? 1 : 0);
  return keys + Math.max(0, n - 1) * 8 + (denials > 0 && n > denials ? WIDE_APART : 0) <= WIDE_ROW;
}

/**
 * cook r13: a choice's words with typographic quotes ("npm test" reads as “npm test”): an agent's own labels come with
 * straight ones (Codex: Always allow "npm test"). Only paired quotes, around words; anything else stands as written.
 */
export function curlyQuotes(label: string): string {
  return label.replace(/"([^"\n]+)"/g, '\u201c$1\u201d').replace(/(^|[\s(])'([^'\n]+)'(?=$|[\s).,;:])/g, '$1\u2018$2\u2019');
}
