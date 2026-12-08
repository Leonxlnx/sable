import { WIDGET_SERVER } from './widget-tool';

/**
 * The Disk cleaner's two tools (N3; only in the Disk cleaner chat, `SessionMeta.disk`): `disk_scan`
 * reads the bridge's read-only scan (`server/services/disk.ts`) and `disk_propose` puts a selection of
 * its entries on the Disk card in the conversation. Neither moves or deletes anything: moving to the
 * Recycle Bin is the person's click on the card (`disk.move`), which no tool reaches. Claude Code gets
 * them from the in-process MCP server (`claude-widget.ts`), Codex as client-defined dynamic tools
 * (`codex.ts`), the Demo through the same runner; OpenCode never runs this chat.
 */

export const DISK_SCAN_TOOL = 'disk_scan';
export const DISK_PROPOSE_TOOL = 'disk_propose';
export type DiskTool = typeof DISK_SCAN_TOOL | typeof DISK_PROPOSE_TOOL;
export const DISK_TOOLS: readonly DiskTool[] = [DISK_SCAN_TOOL, DISK_PROPOSE_TOOL];
/** The tools' full names inside Claude Code. */
export const diskToolId = (t: DiskTool) => `mcp__${WIDGET_SERVER}__${t}`;
export const DISK_TOOL_IDS = DISK_TOOLS.map(diskToolId);

/** The tool a name from either agent is: its exact names only (another server's tool may end the same). */
export function diskToolOf(name: string | undefined): DiskTool | undefined {
  for (const t of DISK_TOOLS) if (name === t || name === diskToolId(t)) return t;
  return undefined;
}

export const DISK_DESCRIPTIONS: Record<DiskTool, string> = {
  disk_scan: `Read Sable's scan of this computer for disk space that can be freed: package-manager caches, build output git ignores in the projects Sable knows, temporary files untouched for a week, old Sable installers; with each drive's free space and the Recycle Bin's size.

Read-only and bounded: it measures, it never moves or deletes. It reads the last scan when it is under ten minutes old; pass fresh: true to scan again. Every item comes with an id in brackets, its size, its age and why it is safe to remove.`,
  disk_propose: `Show the person a selection from the last disk_scan on the Disk card in the conversation: the total that can be freed, each drive's free space, and the items by kind, each with its size and why it is safe.

Pass the ids in brackets from disk_scan, biggest safe wins first. The person ticks what to move and moves it to the Recycle Bin with the card's button; you cannot move or delete anything. Call it once per selection, then say in a few sentences what you proposed and what you left out.`,
};

export const DISK_PARAMS = {
  disk_scan: { fresh: { type: 'boolean', description: 'Scan again even when the last scan is recent.' } },
  disk_propose: {
    ids: { type: 'array', description: 'The ids (in brackets in disk_scan) of the items to show, at most 300.' },
    note: { type: 'string', description: 'Optional. One short sentence for the card, in plain words.' },
  },
} as const;

/** JSON Schemas of the inputs (Codex dynamic tools; the Claude server builds the same shapes in zod). */
export const DISK_INPUT_SCHEMAS: Record<DiskTool, object> = {
  disk_scan: { type: 'object', properties: { fresh: { type: 'boolean', description: DISK_PARAMS.disk_scan.fresh.description } }, additionalProperties: false },
  disk_propose: {
    type: 'object',
    properties: {
      ids: { type: 'array', items: { type: 'string' }, description: DISK_PARAMS.disk_propose.ids.description },
      note: { type: 'string', description: DISK_PARAMS.disk_propose.note.description },
    },
    required: ['ids'],
    additionalProperties: false,
  },
};

/** The timeline's step for a call: the scan's line or the Disk card (`ToolKind` 'disk'). */
export function describeDiskCall(name: string | undefined): { kind: 'disk'; title: string; detail: Record<string, never> } {
  return { kind: 'disk', title: diskToolOf(name) === DISK_PROPOSE_TOOL ? 'Propose what to clean up' : 'Scan the disk', detail: {} };
}

/** Codex's `item/tool/call` answer for a tool. */
export function diskDynamicAnswer(r: { ok: boolean; text: string }): { contentItems: { type: 'inputText'; text: string }[]; success: boolean } {
  return { contentItems: [{ type: 'inputText', text: r.text }], success: r.ok };
}
