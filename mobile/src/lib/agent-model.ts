import type { ToolItem } from '@shared/protocol';
import { agentModelName, agentModelProvider } from '@desk/features/rail/agent-model';
import { sessionData, useStore } from './store';

/**
 * A sub-agent's model by name, with its version, as the desktop's Agents tab says it (`agentModelName`):
 * from the models of the agent that runs it, the chat's own or the other agent's for a handed-over task.
 * A string, so a row renders only when the name changes ("Opus 5.5"; '' when nothing names a model).
 * Used by "Working now" and by a sub-agent's block in the conversation.
 */
export function useAgentModel(sid: string, it: ToolItem | undefined): string {
  return useStore((st) => {
    if (!it) return '';
    const s = st.sessions[sid];
    if (!s) return agentModelName(it);
    const provider = agentModelProvider(it, s.provider);
    const caps = (provider === s.provider ? sessionData(st, sid).caps : undefined) ?? st.caps[`${provider}:${s.cwd}`];
    return agentModelName(it, caps?.models, caps?.agents);
  });
}
