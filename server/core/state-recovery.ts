import * as fs from 'node:fs';
import { mkdir, rename, stat, unlink, utimes } from 'node:fs/promises';
import path from 'node:path';
import type { FolderGroup, Project, SessionMeta } from '../../shared/protocol';
import { parseJsonObject, writeDurable } from '../util/durable';

/**
 * What lets Sable come back by itself when its registry (`state.json`) is damaged (a power cut left it
 * full of zeros on 30 Nov, and with it every chat's name, the projects and the account labels):
 *
 * - the last good copies of state.json (`StateBackups`, in `<home>/backup/`): `state.json.bak` the version
 *   before the last write, `.bak1` to `.bak3` one generation an hour, `.day-<date>` one a day for a week;
 * - `<home>/backup/registry.json`: projects, groups, account labels and each chat's record, written durably
 *   only when one of them changed (so seldom, and at other moments than state.json).
 *   Both live in a folder of their own: written right after each state write, in Sable's own folder they
 *   would keep that folder changing, and a contained read of state.json (the account folders' sweep) waits
 *   for its folder to be still;
 * - each chat's own files: the record of the chat rides in its tail and in the footer of a base small
 *   enough for any reader (`chatRecord`, written by `session-file.ts`).
 *
 * The record is a plain projection of `SessionMeta`: the fields that name, place and resume a chat.
 */

/** The fields of a chat that are needed to show it again and resume it with its agent. */
const RECORD_FIELDS = [
  'id', 'provider', 'providerSessionId', 'cwd', 'title', 'titleSource', 'titleAuthored', 'titleAsked', 'model', 'effort', 'mode',
  'fast', 'speed', 'chat', 'ultracode', 'createdAt', 'updatedAt', 'pinned', 'archived', 'muted', 'branch', 'accountId', 'options',
  'lane', 'retainedLanes', 'agents', 'custom', 'movedFrom', 'returnAt', 'returnModels',
] as const satisfies readonly (keyof SessionMeta)[];

export type ChatRecord = Partial<Pick<SessionMeta, typeof RECORD_FIELDS[number]>> & { id: string; savedAt: number };

/** The chat's record as its files and registry.json keep it: when it was written (`savedAt`) beside it. */
export function chatRecord(meta: SessionMeta, savedAt = Date.now()): ChatRecord {
  const out: Record<string, unknown> = {};
  for (const key of RECORD_FIELDS) if (meta[key] !== undefined && meta[key] !== null) out[key] = meta[key];
  out.savedAt = savedAt;
  return out as ChatRecord;
}

const PROVIDERS = new Set(['claude', 'codex', 'opencode', 'demo']);

/** A registry entry made from a record, or undefined when the record cannot name a chat (no agent, no folder). */
export function metaFromRecord(record: unknown): SessionMeta | undefined {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return;
  const r = record as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id || typeof r.provider !== 'string' || !PROVIDERS.has(r.provider) || typeof r.cwd !== 'string') return;
  const meta: Record<string, unknown> = {};
  for (const key of RECORD_FIELDS) if (r[key] !== undefined && r[key] !== null) meta[key] = r[key];
  const now = Date.now();
  return {
    ...(meta as Partial<SessionMeta>),
    id: r.id,
    provider: r.provider as SessionMeta['provider'],
    cwd: r.cwd,
    title: typeof r.title === 'string' && r.title ? r.title : 'Recovered chat',
    titleSource: r.titleSource === 'user' ? 'user' : 'auto',
    model: typeof r.model === 'string' ? r.model : '',
    mode: typeof r.mode === 'string' ? r.mode : 'default',
    status: 'idle',
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : typeof r.savedAt === 'number' ? r.savedAt : now,
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : typeof r.savedAt === 'number' ? r.savedAt : now,
    usage: { inputTokens: 0, outputTokens: 0, turns: 0 },
  };
}

/** Brings a registry entry up to a newer record: every field the record names, as the record has it (absent there, absent here). */
export function applyRecord(meta: SessionMeta, record: ChatRecord) {
  const fresh = metaFromRecord(record);
  if (!fresh || fresh.id !== meta.id) return;
  const target = meta as unknown as Record<string, unknown>, source = fresh as unknown as Record<string, unknown>;
  const updatedAt = Math.max(meta.updatedAt ?? 0, fresh.updatedAt ?? 0);
  for (const key of RECORD_FIELDS) {
    if (key === 'id') continue;
    if (Object.hasOwn(record, key)) target[key] = source[key];
    else if (key !== 'title' && key !== 'titleSource' && key !== 'model' && key !== 'mode' && key !== 'createdAt') delete target[key];
  }
  meta.updatedAt = updatedAt;
}

/**
 * The chat list brought up to date with records newer than the copy it came from (`since`, the copy's
 * time; 0 for none): chats made since are added, names and agents' conversations given since are taken.
 * A chat the newer registry no longer names, with no file of its own left, was deleted since: it goes.
 */
export function mergeRecords(sessions: SessionMeta[], since: number, registry: RegistryFile | undefined, records: Map<string, ChatRecord>, hasFile: (id: string) => boolean): SessionMeta[] {
  const byId = new Map(sessions.filter(s => s && typeof s.id === 'string').map(s => [s.id, s]));
  const at = new Map<string, number>([...byId.keys()].map(id => [id, since]));
  if (registry && registry.savedAt > since) {
    const named = new Set(registry.sessions.map(r => r.id));
    for (const id of [...byId.keys()]) if (!named.has(id) && !records.has(id) && !hasFile(id)) byId.delete(id);
  }
  const all = [...(registry?.sessions ?? []), ...records.values()].sort((a, b) => (a.savedAt ?? 0) - (b.savedAt ?? 0));
  for (const record of all) {
    const had = byId.get(record.id);
    if (!had) {
      const meta = metaFromRecord(record);
      if (meta) { byId.set(meta.id, meta); at.set(meta.id, record.savedAt ?? 0); }
    } else if ((record.savedAt ?? 0) > (at.get(record.id) ?? 0)) {
      applyRecord(had, record);
      at.set(record.id, record.savedAt ?? 0);
    }
  }
  return [...byId.values()];
}

/** The registry sidecar: what state.json holds besides settings, mirrored in a small file of its own. */
export interface RegistryFile {
  v: 1;
  savedAt: number;
  projects: Project[];
  groups?: FolderGroup[];
  chatsOrder?: number;
  accounts: { id: string; provider: string; label: string; createdAt: number; dir?: string; autoLabel?: boolean }[];
  sessions: ChatRecord[];
}

export function readRegistry(file: string): RegistryFile | undefined {
  let bytes: Buffer;
  try { bytes = fs.readFileSync(file); }
  catch { return; }
  const value = parseJsonObject(bytes) as Partial<RegistryFile> | undefined;
  if (!value || value.v !== 1) return;
  return {
    v: 1,
    savedAt: typeof value.savedAt === 'number' ? value.savedAt : 0,
    projects: Array.isArray(value.projects) ? value.projects : [],
    ...(Array.isArray(value.groups) ? { groups: value.groups } : {}),
    ...(typeof value.chatsOrder === 'number' ? { chatsOrder: value.chatsOrder } : {}),
    accounts: Array.isArray(value.accounts) ? value.accounts : [],
    sessions: Array.isArray(value.sessions) ? value.sessions.filter(r => r && typeof r === 'object' && typeof r.id === 'string') : [],
  };
}

/** Bytes read of a chat file's end for its footer line (a base's or a tail's last line holds the record). */
const FOOTER_BYTES = 1 << 20;

function readRange(fd: number, offset: number, length: number) {
  const bytes = Buffer.allocUnsafe(length);
  let at = 0;
  while (at < length) {
    const n = fs.readSync(fd, bytes, at, length - at, offset + at);
    if (!n) break;
    at += n;
  }
  return bytes.subarray(0, at);
}

/**
 * The chat record a session file carries, or undefined. The writer puts every footer field on the file's
 * last line (`\n],"todos":…,"chat":{…}}` for a base, `\n],"baseCount":…,"chat":{…}}` for a tail), so only
 * that line is read, however big the chat: a rebuild reads a bounded amount of every chat.
 */
export function recordInFile(file: string): ChatRecord | undefined {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, FOOTER_BYTES);
    const end = readRange(fd, size - length, length);
    const nl = end.lastIndexOf(10);
    if (nl < 0 || end[nl + 1] !== 93) return;
    const foot = parseJsonObject(Buffer.from('{"items":[' + end.toString('utf8', nl + 1)));
    const chat = foot?.chat as ChatRecord | undefined;
    return chat && typeof chat === 'object' && typeof chat.id === 'string' ? chat : undefined;
  } catch { return; }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* Already closed. */ } }
}

/** Every chat record the session files of `dir` carry, the newest per chat (a tail is newer than its base). */
export function sessionRecords(dir: string): Map<string, ChatRecord> {
  const out = new Map<string, ChatRecord>();
  let names: string[];
  try { names = fs.readdirSync(dir); }
  catch { return out; }
  for (const name of names) {
    const m = /^(.+?)(\.tail)?\.json$/.exec(name);
    if (!m) continue;
    const record = recordInFile(path.join(dir, name));
    if (!record || record.id !== m[1]) continue;
    const had = out.get(record.id);
    if (!had || (record.savedAt ?? 0) > (had.savedAt ?? 0)) out.set(record.id, record);
  }
  return out;
}

const HOUR = 3_600_000;
const DAY_KEEP = 7;

/**
 * The last good copies of state.json: the text of a version that parsed (written by this process and
 * read back, or read whole at start), each written durably as a file of its own. Never a hard link to
 * state.json: a second name on it would make it a linked file, which the account folders' sweep refuses
 * to read. Bounded: `.bak`, `.bak1` to `.bak3` and at most eight day files.
 */
export class StateBackups {
  /** When `.bak1` last received a generation in this run (or, at start, the time its version was written). */
  private hourlyAt?: number;

  /** `file`: the name the copies are named after, in the folder they are kept in (`<home>/backup/state.json`). */
  constructor(readonly file: string) {}

  /** Newest first: what recovery tries, in this order. */
  candidates(): string[] {
    const dir = path.dirname(this.file), base = path.basename(this.file);
    const days: string[] = [];
    try {
      for (const name of fs.readdirSync(dir)) {
        if (new RegExp('^' + base.replace(/\./g, '\\.') + '\\.day-\\d{4}-\\d{2}-\\d{2}$').test(name)) days.push(name);
      }
    } catch { /* No folder: no day copies. */ }
    days.sort().reverse();
    return [`${this.file}.bak`, `${this.file}.bak1`, `${this.file}.bak2`, `${this.file}.bak3`, ...days.map(d => path.join(dir, d))];
  }

  /**
   * Keeps `previous` (the text of the version state.json held before the write that just became durable,
   * known to parse). `writtenAt`: when that version was written, which each copy carries as its time, so
   * recovery knows which records are newer than a copy (`mergeRecords`).
   */
  async keep(previous: string, now = Date.now(), writtenAt?: number) {
    this.writtenAt = writtenAt;
    await this.put(`${this.file}.bak`, previous);
    if (this.hourlyAt === undefined) {
      try { this.hourlyAt = (await stat(`${this.file}.bak1`)).mtimeMs; }
      catch { this.hourlyAt = 0; }
    }
    if (now - this.hourlyAt >= HOUR) {
      this.hourlyAt = now;
      await rename(`${this.file}.bak2`, `${this.file}.bak3`).catch(() => {});
      await rename(`${this.file}.bak1`, `${this.file}.bak2`).catch(() => {});
      await this.put(`${this.file}.bak1`, previous);
    }
    const today = new Date(now);
    const day = `${this.file}.day-${dayName(today)}`;
    if (!fs.existsSync(day)) {
      await this.put(day, previous);
      const oldest = dayName(new Date(now - DAY_KEEP * 86_400_000));
      const prefix = path.basename(this.file) + '.day-';
      for (const name of fs.readdirSync(path.dirname(this.file))) {
        if (name.startsWith(prefix) && /^\d{4}-\d{2}-\d{2}$/.test(name.slice(prefix.length)) && name.slice(prefix.length) < oldest) {
          await unlink(path.join(path.dirname(this.file), name)).catch(() => {});
        }
      }
    }
  }

  private writtenAt?: number;

  private async put(target: string, previous: string) {
    await mkdir(path.dirname(target), { recursive: true });
    await writeDurable(target, previous);
    if (this.writtenAt !== undefined) await utimes(target, new Date(this.writtenAt), new Date(this.writtenAt)).catch(() => {});
  }
}

function dayName(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "the copy of 03:05" today, "the copy of 29 Nov, 03:05" before. */
export function copyTime(ms: number, now = Date.now()) {
  const d = new Date(ms);
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (dayName(d) === dayName(new Date(now))) return time;
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
  return `${d.getDate()} ${month}, ${time}`;
}
