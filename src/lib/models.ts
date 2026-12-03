import type { Effort, ModelInfo, ProviderId } from '@shared/protocol';

// ───────────────────────── reasoning effort ─────────────────────────

const EFFORT_NAMES: Record<Effort, string> = {
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  ultra: 'Ultra',
};

/** What to call a reasoning effort, everywhere efforts are listed ("xhigh" → "Extra high"). */
export function effortName(e: Effort): string;
export function effortName(e: Effort | undefined): string | undefined;
export function effortName(e: Effort | undefined): string | undefined {
  return e ? (EFFORT_NAMES[e] ?? e) : undefined;
}

/**
 * The level reads as "ultra": it carries the same mark as ultracode, so the idea looks the same
 * whether it is a level the model offers (Codex) or a mode beside the level (Claude Code).
 */
export const isUltraEffort = (e: Effort | undefined) => e === 'ultra';

/**
 * Which models a menu lists, and what they are called.
 *
 * Agents report every model they can run, including older generations and aliases
 * (Claude Code's `default`). By default Sable lists what the agent's own picker offers
 * (or, when it does not say, the newest version of each family), without aliases that name a listed model.
 * Settings › Models can show or hide any model; the model in use is always listed.
 */

const VERSION = /\d+(?:\.\d+)*/;
/** "Opus 5.5" or "GPT-6.1 Terra": up to three words with a version number in them, nothing else. */
const VERSIONED_NAME = /^[A-Za-z][\w-]*(?:[ -][\w.-]*\w){0,2}$/;

/** The key a model's visibility override is stored under in `AppSettings.modelVisibility`. */
export const visibilityKey = (provider: ProviderId, modelId: string) => `${provider}:${modelId}`;

/**
 * The model a description names, when it names one: the whole description ("Fable 5.2") or
 * its first part ("Opus 5.5 · Best for…" → "Opus 5.5").
 */
function namedIn(description: string | undefined): string | undefined {
  const head = description?.split(/\s+·\s+/)[0]?.trim();
  if (!head || head.length > 80) return undefined;
  if (head.length <= 40 && VERSION.test(head) && VERSIONED_NAME.test(head)) return head;
  // Claude Code's alias says it in a sentence: "Use the default model (currently Opus 5.5)".
  const current = /\(currently\s+([^)]{1,40})\)/i.exec(head)?.[1]?.trim();
  return current && VERSION.test(current) && VERSIONED_NAME.test(current) ? current : undefined;
}

/** The versioned name of the exact model a row runs, when the agent says which ('opus' → 'claude-opus-5-5' → "Opus 5.5"). */
function resolvedName(m: ModelInfo): string | undefined {
  // A variant ('opus[1m]': a longer context) keeps the name the agent gives it, never its base model's.
  if (!m.resolved || m.resolved === m.id || /\[.*\]$/.test(m.resolved) || /\[.*\]$/.test(m.id)) return undefined;
  const name = readableId(m.resolved);
  return VERSION.test(name) && VERSIONED_NAME.test(name) ? name : undefined;
}

/**
 * The model an alias stands for, by name: Claude Code's "Default (recommended)" describes
 * itself as "Opus 5.5 · …". Undefined for a model that is not an alias.
 */
export function aliasTarget(m: ModelInfo): string | undefined {
  const named = namedIn(m.description) ?? resolvedName(m);
  if (!named) return undefined;
  return named.toLowerCase().startsWith(m.name.toLowerCase()) ? undefined : named;
}

/**
 * What to call a model: its full versioned name when the agent only gives the family
 * ("Fable" described as "Fable 5.2 · …" reads "Fable 5.2"), and an alias reads as the
 * model it resolves to.
 */
export function modelName(m: ModelInfo | undefined, models?: readonly ModelInfo[]): string | undefined {
  if (!m) return undefined;
  const named = namedIn(m.description) ?? resolvedName(m);
  const own = named && (aliasTarget(m) || named.toLowerCase().startsWith(m.name.toLowerCase())) ? named : m.name;
  // A bare family ("Opus", "Fable") reads as the newest of that family the list names, once it is known.
  return VERSION.test(own) ? own : (newestOfFamilyNamed(own, models, m.id) ?? own);
}

/**
 * The newest versioned name of a family among `models` ("opus" → "Opus 5.5"), for a model known
 * only by its family: an alias id the list does not hold ('opus', 'fable', 'opus[1m]'), a listed
 * alias whose description names no version, a sub-agent's `model: 'sonnet'`. Undefined while no
 * model of that family is known (the family name stands until the caps arrive, then this answers).
 */
function newestOfFamilyNamed(name: string, models: readonly ModelInfo[] | undefined, skip?: string): string | undefined {
  if (!models?.length) return undefined;
  const family = familyOf(name).family;
  if (!family) return undefined;
  let best: { name: string; version: number[] } | undefined;
  for (const m of models) {
    if (m.id === skip) continue;
    const n = namedIn(m.description) ?? resolvedName(m) ?? m.name;
    const f = familyOf(n);
    if (f.family !== family || !f.version.length) continue;
    if (!best || compareVersions(f.version, best.version) > 0) best = { name: n, version: f.version };
  }
  return best?.name;
}

/**
 * What to call a model known only by its id (a session's model, the id a context report
 * names): the listed model's name when the agent lists it, otherwise the id made readable
 * ("claude-opus-5-5-20261101" → "Opus 5.5", "gpt-6.1-sol" → "GPT-6.1-Sol").
 */
export function modelNameById(id: string | undefined, models: ModelInfo[] | undefined): string | undefined {
  if (!id) return undefined;
  const listed = models?.find((m) => m.id === id);
  if (listed) return modelName(listed, models);
  // Claude Code's 'default' when the list does not hold it: the model the list marks as its default.
  if (id === 'default') {
    const d = models?.find((m) => m.isDefault && m.id !== 'default');
    if (d) return modelName(d, models);
  }
  const readable = readableId(id);
  // A bare family id ("opus", "fable[1m]"): the newest of that family the list names, else the family alone.
  return VERSION.test(readable) ? readable : (newestOfFamilyNamed(readable, models) ?? readable);
}

/** An id made readable: "claude-opus-5-5-20261101" → "Opus 5.5", "gpt-6.1-sol" → "GPT-6.1-Sol". */
function readableId(id: string): string {
  const words = id
    .replace(/\[.*?\]$/, '')
    .replace(/^claude-/, '')
    .replace(/-\d{8}$/, '')
    .replace(/-(\d+)-(\d+)$/, '-$1.$2')
    .split('-');
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  if (/^gpt$/i.test(words[0] ?? '')) return ['GPT', ...words.slice(1).map(cap)].join('-');
  return words.map(cap).join(' ');
}

/** "Fable 5.2" → family "fable", version [5, 2]; "GPT-6.1-Sol" → "gpt sol", [6, 1]. */
export function familyOf(name: string): { family: string; version: number[] } {
  const v = VERSION.exec(name);
  const family = (v ? name.replace(v[0], ' ') : name)
    .replace(/[\s._-]+/g, ' ')
    .trim()
    .toLowerCase();
  return { family, version: v ? v[0].split('.').map(Number) : [] };
}

function compareVersions(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/**
 * Ids of the models listed when the user has changed nothing. When the agent says which models
 * its own picker offers (`ModelInfo.picker`), exactly those, so a model released tomorrow is
 * listed the day the agent offers it; otherwise the newest version of each family.
 */
export function currentGeneration(models: ModelInfo[]): Set<string> {
  if (models.some((m) => m.picker !== undefined)) return offeredByAgent(models);
  return newestOfEachFamily(models);
}

/** The models the agent's picker offers, without an alias that names one of them. */
function offeredByAgent(models: ModelInfo[]): Set<string> {
  const offered = models.filter((m) => m.picker !== false);
  const listed = new Set(offered.filter((m) => !aliasTarget(m)).map((m) => modelName(m)));
  return new Set(offered.filter((m) => !aliasTarget(m) || !listed.has(aliasTarget(m))).map((m) => m.id));
}

function newestOfEachFamily(models: ModelInfo[]): Set<string> {
  const names = new Map(models.map((m) => [m.id, modelName(m)!]));
  const listed = new Set(models.filter((m) => !aliasTarget(m)).map((m) => names.get(m.id)!));
  const newest = new Map<string, number[]>();
  for (const m of models) {
    if (aliasTarget(m)) continue;
    const { family, version } = familyOf(names.get(m.id)!);
    if (!version.length) continue;
    const best = newest.get(family);
    if (!best || compareVersions(version, best) > 0) newest.set(family, version);
  }
  const out = new Set<string>();
  for (const m of models) {
    const target = aliasTarget(m);
    // An alias of a listed model would show the same name twice.
    if (target) {
      if (!listed.has(target)) out.add(m.id);
      continue;
    }
    const { family, version } = familyOf(names.get(m.id)!);
    const best = newest.get(family);
    if (!version.length || !best || compareVersions(version, best) >= 0) out.add(m.id);
  }
  return out;
}

/**
 * The listed row a chat's model id stands for. Exact ids first; then the row the agent says runs it
 * (`resolved`: a persisted 'claude-opus-5-5' is the 'opus' row); 'default' is the list's default;
 * then a row of the same versioned name ("claude-opus-5-5-20261101", "claude-opus-5-5[1m]" read as
 * "Opus 5.5"), one with the same `[…]` suffix first. Undefined when the list holds no such model.
 * A model kept for a chat under another account's id (an account move, a default from another
 * account) so keeps its row, its levels and its check instead of standing apart with none.
 */
export function findModel(models: readonly ModelInfo[] | undefined, id: string | undefined): ModelInfo | undefined {
  if (!id || !models?.length) return undefined;
  const exact = models.find((m) => m.id === id);
  if (exact) return exact;
  const bare = (s: string) => s.replace(/-\d{8}(?=\[|$)/, '');
  const resolved = models.find((m) => m.resolved && bare(m.resolved) === bare(id));
  if (resolved) return resolved;
  if (id === 'default') return models.find((m) => m.isDefault);
  const name = modelNameById(id, models as ModelInfo[]);
  if (!name || !VERSION.test(name)) return undefined;
  const same = models.filter((m) => modelName(m, models) === name);
  const suffix = variantOf(id);
  const sameSuffix = (m: ModelInfo) => variantOf(m.id) === suffix;
  return same.find((m) => sameSuffix(m) && m.efforts?.length) ?? same.find(sameSuffix) ?? same.find((m) => m.efforts?.length) ?? same[0];
}

/** The `[…]` variant an id names ('claude-opus-5-5[1m]' → '[1m]'), '' for none. */
export const variantOf = (id: string | undefined): string => /\[[^\]]*\]$/.exec(id ?? '')?.[0] ?? '';

/** A variant in words: '[1m]' → "1M context"; anything else by its own word. */
function variantWords(v: string): string {
  const inner = v.slice(1, -1);
  return /^\d+[km]$/i.test(inner) ? `${inner.toUpperCase()} context` : inner;
}

/**
 * What to call the model a chat or a default is set to, given the listed row `findModel` found for
 * it. A row of another variant stands in for its levels, but the name says the variant the id runs:
 * 'claude-opus-5-5[1m]' found as the plain Opus 5.5 row reads "Opus 5.5 (1M context)", never plain
 * "Opus 5.5", which is the row a click switches to.
 */
export function chosenName(id: string | undefined, row: ModelInfo | undefined, models: ModelInfo[] | undefined): string | undefined {
  if (!id) return row ? modelName(row, models) : undefined;
  const name = row ? modelName(row, models) : modelNameById(id, models);
  const v = variantOf(id);
  if (!name || !v || (row && variantOf(row.id) === v)) return name;
  // A row whose own name already says it ("Opus (1M context)") or an unlisted id named by readableId.
  const words = variantWords(v);
  return name.toLowerCase().includes(words.toLowerCase()) ? name : `${name} (${words})`;
}

/** The families in the order a person reads them, the largest first. */
const FAMILY_ORDER = ['fable', 'opus', 'sonnet', 'haiku'];

/**
 * A model menu's order, the same in every account and after every refresh: the newest generation
 * first (the major version: 5 before 4), within it by family (Fable, Opus, Sonnet, Haiku), within a
 * family the newest first. Claude Code reports its models in no stable order (one account's list
 * read Sonnet 5.5, Haiku 5.5, Fable 5.1, Haiku 4.5, …). A model whose name is not a known family
 * with a version (Codex's, OpenCode's, the Demo's) keeps the agent's own order, after those.
 */
export function inMenuOrder(list: readonly ModelInfo[], models: readonly ModelInfo[] = list): ModelInfo[] {
  const keyed = list.map((m, i) => {
    const { family, version } = familyOf(orderName(m, models));
    const rank = FAMILY_ORDER.indexOf(family.split(' ')[0] ?? '');
    return { m, i, key: rank >= 0 && version.length ? { rank, version } : undefined };
  });
  keyed.sort((a, b) => {
    if (!a.key || !b.key) return (a.key ? -1 : b.key ? 1 : 0) || a.i - b.i;
    return b.key.version[0]! - a.key.version[0]! || a.key.rank - b.key.rank || compareVersions(b.key.version, a.key.version) || a.i - b.i;
  });
  return keyed.map((k) => k.m);
}

/** The name a model is placed by: its own when it carries a version, else its id's ("Opus (1M context)" run as 'claude-opus-5-5[1m]' stands by Opus 5.5). */
function orderName(m: ModelInfo, models: readonly ModelInfo[]): string {
  const n = modelName(m, models) ?? m.name;
  return /(?:^|[\s-])\d+(?:\.\d+)*(?=$|[\s-])/.test(n) ? n : readableId(m.resolved ?? m.id);
}

/**
 * The models a model menu lists (`inMenuOrder`): the current generation, then the user's overrides
 * (either way), and always the model in use (found by `findModel`, so a model kept under another id
 * is its listed row). When the model in use is an alias of a listed model, the alias stands in for
 * it so the name is never listed twice, and no other name is listed twice either.
 */
export function visibleModels(provider: ProviderId, models: ModelInfo[], overrides: Record<string, boolean> | undefined, currentId?: string): ModelInfo[] {
  const base = currentGeneration(models);
  const shown = (m: ModelInfo) => overrides?.[visibilityKey(provider, m.id)] ?? base.has(m.id);
  const current = findModel(models, currentId);
  const standIn = current && aliasTarget(current);
  const out = models.filter((m) => {
    if (m === current) return true;
    if (standIn && !aliasTarget(m) && modelName(m) === standIn) return false;
    return shown(m);
  });
  const list = onceEach(out.length ? out : models.filter((m) => base.has(m.id)), current, models);
  // A saved model the agent no longer lists stays chosen and in the menu, by its name only.
  const all = currentId && !current && models.length ? [...list, savedModel(currentId, models)] : list;
  return inMenuOrder(all, models);
}

/** One row per name: the model in use keeps its own, otherwise the agent's first row of that name. */
function onceEach(list: ModelInfo[], current: ModelInfo | undefined, models: readonly ModelInfo[]): ModelInfo[] {
  const names = new Map<string, ModelInfo>();
  for (const m of list) {
    const n = modelName(m, models) ?? m.id;
    const had = names.get(n);
    if (!had || m === current) names.set(n, m);
  }
  const keep = new Set(names.values());
  return list.filter((m) => keep.has(m));
}

/** A stand-in for a model the user chose that the agent's list no longer has. */
export function savedModel(id: string, models: ModelInfo[]): ModelInfo {
  return { id, name: modelNameById(id, models) ?? id };
}

export { modelSpeeds, speedFor, toggledSpeed, offeredSpeeds, defaultableSpeeds, isPaidSpeed } from '@shared/speed';
