import type { Script } from './demo-script';
import { DISK_PROPOSE_TOOL, DISK_SCAN_TOOL, describeDiskCall, diskToolId, type DiskTool } from './disk-tool';

/**
 * The Demo agent as the Disk cleaner ("clean my disk", in the Disk cleaner chat): the bridge's real,
 * read-only scan through `disk_scan` (the real roots in the app, a fixture root in tests), then a
 * selection on the Disk card through `disk_propose`. Nothing here moves anything: only the person's
 * click on the card does.
 */

export type DiskRun = (tool: DiskTool, args: unknown) => Promise<{ ok: boolean; text: string }>;

async function call(s: Script, disk: DiskRun | undefined, tool: DiskTool, input: Record<string, unknown>) {
  const name = diskToolId(tool);
  const row = await s.tool({ name, ...describeDiskCall(name), input });
  s.start(row);
  const answer = disk ? await disk(tool, input) : { ok: false, text: 'The disk tools work only in the Disk cleaner chat.' };
  await s.pause(60, 120);
  s.complete(row, { text: answer.text, ...(answer.ok ? {} : { isError: true }) }, answer.ok ? 'done' : 'error');
  return answer;
}

/** The entries a scan lists: "- [id] label · 1.2 GB · …", in its order (biggest first per kind). */
export const scanIds = (text: string) => [...text.matchAll(/^- \[([0-9a-f]{12})\] /gm)].map((m) => m[1]);

export async function clean(s: Script, disk?: DiskRun) {
  await s.say('I will scan the usual places for space you can get back: package caches, build output in your projects and old temporary files.');
  const scan = await call(s, disk, DISK_SCAN_TOOL, { fresh: true });
  if (!scan.ok) {
    await s.say(`The scan did not finish: ${scan.text}`);
    return s.finish();
  }
  const ids = scanIds(scan.text).slice(0, 120);
  if (!ids.length) {
    await s.say('Nothing regenerable is taking space in the places I look at. Your drives are as clean as they get without touching your own files.');
    return s.finish();
  }
  const total = /Regenerable in all: ([^ ]+ [A-Z]+)/.exec(scan.text)?.[1];
  const shown = await call(s, disk, DISK_PROPOSE_TOOL, { ids, note: 'Everything here comes back by itself when a tool needs it.' });
  await s.say(
    shown.ok
      ? `${total ? `About ${total} can go.` : 'Here is what can go.'} The biggest part is usually the package caches and the node_modules of projects you are not working on. Untick anything you want to keep; the rest moves to the Recycle Bin, so you can still bring it back.`
      : `I could not show the selection: ${shown.text}`,
  );
  s.finish();
}
