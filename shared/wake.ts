import type { ProviderId, WakeCause } from './protocol';

/**
 * Why Sable woke the agent at rest with a hidden message of its own (server/app.ts `sendWithHandover`,
 * the wake of `wakeAfterLoss`): one quiet line at the head of the turn it opens, in the conversation's
 * own words ("After a report from Claude Code"). The bridge writes it as a notice (`NoticeItem.wake`)
 * right before the provider is asked, so every reader has the words (`text`) and the window, the phone
 * and the turn models know it as that turn's head (shape `u`: a wake that brought no work is not shown).
 * Never for the person's own turns, a carry-on after a limit (its card says it) or a report that rides
 * into a running turn.
 */

const NAME: Record<ProviderId, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', demo: 'Demo' };

/** The agent a delegate step hands its task to, by its tool's name (`delegate_to_codex`, `delegate_to_claude`). */
export function delegateFrom(toolName: string | undefined): ProviderId | undefined {
  if (!toolName) return undefined;
  if (toolName.endsWith('delegate_to_codex')) return 'codex';
  if (toolName.endsWith('delegate_to_claude')) return 'claude';
  return undefined;
}

/** The line: "After a report from Claude Code", "After 2 reports from Codex", "After tracked work ended", "After background work was lost". */
export function wakeWords(cause: WakeCause): string {
  if (cause.kind === 'lost') return 'After background work was lost';
  const from = cause.from ?? [];
  const agents = [...new Set(from.filter((f): f is ProviderId => f !== 'work'))];
  const work = from.includes('work');
  if (!agents.length) return work ? 'After tracked work ended' : "After a sub-agent's report";
  const names = agents.map((a) => NAME[a] ?? a);
  if (work) return `After reports from ${names.join(', ')} and tracked work`;
  if (names.length > 1) return `After reports from ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  const n = from.length;
  return n > 1 ? `After ${n} reports from ${names[0]}` : `After a report from ${names[0]}`;
}
