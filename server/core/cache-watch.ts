/**
 * What a resumed conversation's first reply cost, by the agent's own accounting.
 *
 * A provider keeps the start of a conversation (tools, system prompt, earlier messages) in a prompt
 * cache for a while: a request that begins with the same bytes reads it for about a tenth of the
 * price. Sable lets go of a chat's agent process and starts it again for several reasons (it sat
 * idle, a capability changed, the chat moved to another account, Sable restarted), and whether the
 * new process's first request still reads that cache is something only the reply's own usage figures
 * say: `cache_read_input_tokens` against `cache_creation_input_tokens` and `input_tokens`.
 *
 * Kept here: the last readings (figures and a reason, never a chat, an account or a word), so the
 * question "does letting a process go cost a cold read?" has an answer from real turns. Nothing is
 * decided by it.
 */

/** Why the conversation's last process went (or `start`: Sable itself started since). */
export type ResumeWhy = 'idle' | 'remote' | 'capability' | 'move' | 'switch' | 'limit' | 'stop' | 'close' | 'died' | 'start' | string;

export interface ResumeReading {
  at: number;
  why: ResumeWhy;
  /** How long the conversation had been without a process' reply, when known (ms). */
  idleMs?: number;
  /** Prompt tokens read from the cache, written to it, and sent outside it. */
  read: number;
  written: number;
  input: number;
  /** Most of the prompt was not read from the cache: the conversation was read again at the full price. */
  cold: boolean;
}

/** Below this a prompt says nothing either way (a new conversation's first lines). */
const SMALL_PROMPT = 4_000;
const KEPT = 200;
const readings: ResumeReading[] = [];

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** The reading of one reply's usage; undefined when it carries no figures. */
export function resumeReading(usage: unknown, why: ResumeWhy, idleMs: number | undefined, at = Date.now()): ResumeReading | undefined {
  const u = (usage ?? {}) as Record<string, unknown>;
  const read = num(u.cache_read_input_tokens);
  const written = num(u.cache_creation_input_tokens);
  const input = num(u.input_tokens);
  const prompt = read + written + input;
  if (!prompt) return undefined;
  return { at, why, ...(idleMs !== undefined ? { idleMs } : {}), read, written, input, cold: prompt >= SMALL_PROMPT && read < prompt / 2 };
}

export function noteResume(r: ResumeReading) {
  readings.push(r);
  if (readings.length > KEPT) readings.splice(0, readings.length - KEPT);
}

export const resumeReadings = (): readonly ResumeReading[] => readings;

/** For tests. */
export function resetResumeReadings() {
  readings.length = 0;
}

const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const mins = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`);

/** One line for the log: figures and the reason only. */
export function resumeLine(r: ResumeReading): string {
  return `first reply of a resumed conversation (${r.why}${r.idleMs !== undefined ? `, ${mins(r.idleMs)} since its last reply` : ''}): ${k(r.read)} read from the prompt cache, ${k(r.written + r.input)} read again${r.cold ? ' (cold)' : ''}`;
}

/** Counts by reason: how many resumes, how many of them cold, and the tokens the cold ones read again. */
export function resumeSummary(list: readonly ResumeReading[] = readings): Record<string, { resumes: number; cold: number; again: number }> {
  const out: Record<string, { resumes: number; cold: number; again: number }> = {};
  for (const r of list) {
    const row = (out[r.why] ??= { resumes: 0, cold: 0, again: 0 });
    row.resumes++;
    if (r.cold) {
      row.cold++;
      row.again += r.written + r.input;
    }
  }
  return out;
}
