import type { AgentInfo, ModelInfo, ProviderId, ToolItem } from '../../../shared/protocol';
import { modelNameById } from '../../lib/models';

/**
 * Which model a sub-agent runs on, as the Agents tab and the phone say it. Pure and with no import
 * of the window's own (the phone reads it too).
 *
 * Where a row knows it from, first that holds:
 * - `ToolItem.model`, which the bridge puts on the step: for Claude Code the model the sub-agent's
 *   own replies carry (exact, with its version), before its first reply the Agent call's `model`
 *   alias; for a task handed to the other agent the call's model, then the child's own once it
 *   started; for Codex's spawned agents the model Codex names.
 * - a Codex spawned agent saved before the bridge kept the field: its `detail.subagent` (Codex puts
 *   the model id there).
 * - a workflow: the model all its agents that named one share (none when they differ).
 * - the agent's definition (`Capabilities.agents`, Claude Code's `subagent_type`) when it names one.
 * Nothing else is guessed: a step none of those name (a chat saved before, an agent that inherits and
 * has not replied yet) shows no model.
 */
export function agentModelId(item: ToolItem, agents?: readonly AgentInfo[]): string | undefined {
  if (item.model) return item.model;
  if (item.name === 'spawnAgent' && item.detail.subagent) return item.detail.subagent;
  const run = item.workflow;
  if (run) {
    let one: string | undefined;
    for (const a of run.agents) {
      if (!a.model) continue;
      if (one && one !== a.model) return undefined;
      one = a.model;
    }
    return one;
  }
  const kind = item.detail.subagent;
  if (kind && agents?.length && (item.name === 'Agent' || item.name === 'Task')) {
    const def = agents.find((a) => a.name === kind)?.model;
    if (def && def !== 'inherit') return def;
  }
  return undefined;
}

/**
 * The agent whose models name a row's model: the other agent for a handed-over task or a turn check,
 * else the chat's own (`own`).
 */
export function agentModelProvider(item: ToolItem, own: ProviderId): ProviderId {
  if (item.check) return item.check.agent;
  const n = item.name;
  if (n.endsWith('delegate_to_codex')) return 'codex';
  if (n.endsWith('delegate_to_claude')) return 'claude';
  return own;
}

/**
 * A row's model by name, with its version ("Opus 5.5", "GPT-6.2-Astra"): through `modelNameById`,
 * so an alias ('sonnet') reads as the newest of its family the agent lists, and as the family alone
 * ("Sonnet") while the agent's list is not known. '' when the row knows no model.
 */
export function agentModelName(item: ToolItem, models?: ModelInfo[], agents?: readonly AgentInfo[]): string {
  const id = agentModelId(item, agents);
  return (id && modelNameById(id, models)) || '';
}
