import { useMemo, useState, type CSSProperties } from 'react';
import type { DiskEntry, ToolItem } from '@shared/protocol';
import { Collapse } from '@/components/Collapse';
import { Sweep } from '@/components/Sweep';
import { Icon } from '@/icons';
import { PathLabel, Tip } from '@/ui';
import { moveToBin, rescan, useDisk } from './disk-store';
import { ageWords, bytesParts, bytesWords, countWords, driveFill, driveName, freedBytes, groupCheck, itemWords, moveLabel, movedIds, proposalGroups, proposedIds, proposedNote, selectionBytes, chosen, type CardGroup } from './model';
import './disk.css';

/**
 * The Disk cleaner in the conversation (N3): `disk_scan` as the scan's line (progress while it runs,
 * its figures once done) and `disk_propose` as the Disk card: one large figure of what can be freed,
 * each drive's free space, the kinds as rows that open to their items, flat checkboxes, and one ivory
 * key that moves the chosen items to the Recycle Bin. Only that key moves anything (`disk.move`); the
 * bridge checks every item again first.
 */
export function DiskBlock({ item }: { item: ToolItem }) {
  return /(^|__)disk_propose$/.test(item.name) ? <DiskProposal item={item} /> : <DiskScan item={item} />;
}

function DiskScan({ item }: { item: ToolItem }) {
  const disk = useDisk();
  const running = item.status === 'running' || item.status === 'pending';
  const scan = disk?.scanning;
  if (running) {
    const p = scan && scan.total ? scan.done / scan.total : 0;
    return (
      <div className="dk-scan" data-running="">
        <div className="dk-scan-line">
          <Icon name="drives" size={15} />
          <span className="dk-scan-title shimmer">
            {scan?.phase ?? 'Scanning'}
            <Sweep text={scan?.phase ?? 'Scanning'} />
          </span>
          {scan && scan.bytes > 0 && <span className="dk-scan-figure num">{bytesWords(scan.bytes)}</span>}
        </div>
        <span className="meter dk-scan-meter">
          <span className="meter-fill" style={{ '--p': p } as CSSProperties} />
        </span>
      </div>
    );
  }
  const r = disk?.report;
  const failed = item.status === 'error' || item.status === 'cancelled';
  return (
    <div className="dk-scan">
      <div className="dk-scan-line">
        <Icon name="drives" size={15} />
        <span className="dk-scan-title">{failed ? 'The scan did not finish' : 'Scanned'}</span>
        {!failed && r && (
          <span className="dk-scan-facts">
            <span className="num">{bytesWords(r.entries.reduce((n, e) => n + e.bytes, 0))}</span> regenerable in <span className="num">{r.entries.length}</span> places · <span className="num">{(r.ms / 1000).toFixed(1)}</span> s
          </span>
        )}
      </div>
    </div>
  );
}

function Check({ on, label, onToggle, disabled }: { on: 'all' | 'some' | 'none'; label: string; onToggle: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={on === 'all' ? true : on === 'some' ? 'mixed' : false} aria-label={label} className="dk-check" data-on={on === 'none' ? undefined : on} disabled={disabled} onClick={(e) => (e.stopPropagation(), onToggle())}>
      {on === 'all' && <Icon name="check" size={11} />}
      {on === 'some' && <i />}
    </button>
  );
}

function DiskProposal({ item }: { item: ToolItem }) {
  const disk = useDisk();
  const ids = useMemo(() => proposedIds(item.input), [item.input]);
  const note = proposedNote(item.input);
  const groups = useMemo(() => proposalGroups(disk?.report, ids), [disk?.report, ids]);
  const moved = useMemo(() => (disk ? movedIds(disk) : new Set<string>()), [disk]);
  // Everything proposed starts chosen but a node_modules (a reinstall costs time); the person unticks what to keep.
  const [picks, setPicks] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // It rises in once, when it arrives while the person watches; history stands still.
  const [arrive] = useState(() => !item.endedAt || Date.now() - item.endedAt < 4000);
  const selected = useMemo(() => chosen(groups, picks), [groups, picks]);
  const sel = selectionBytes(groups, selected, moved);
  const total = groups.reduce((n, g) => n + g.bytes, 0);
  const freed = freedBytes(groups, moved);
  const left = groups.some((g) => g.entries.some((e) => !moved.has(e.id)));
  const done = freed > 0 && !left;
  const now = disk?.report?.at ?? Date.now();

  if (item.status === 'running' || item.status === 'pending') return <div className="dk-card dk-card-wait" aria-busy="true" />;
  if (!disk?.report || !groups.length)
    return (
      <div className="dk-card dk-gone">
        <span>This selection belongs to an older scan.</span>
        <button type="button" className="btn dk-small" onClick={() => void rescan()} disabled={!!disk?.scanning}>
          Scan again
        </button>
      </div>
    );

  const toggle = (list: DiskEntry[], to: boolean) =>
    setPicks((prev) => {
      const next = new Map(prev);
      for (const e of list) next.set(e.id, to);
      return next;
    });
  const move = async () => {
    const items = groups.flatMap((g) => g.entries).filter((e) => selected.has(e.id) && !moved.has(e.id)).map((e) => ({ id: e.id, path: e.path, bytes: e.bytes }));
    if (!items.length || busy) return;
    setBusy(true);
    await moveToBin(items);
    setBusy(false);
  };
  // Once something moved, the figure is what was freed; what is left stays on the card below it.
  const figure = bytesParts(freed > 0 ? freed : total);
  const canMove = !!disk.canMove && !disk.scanning;

  return (
    <div className="dk-card" data-spot data-done={done || undefined} data-arrive={arrive || undefined}>
      <div className="dk-head">
        <div className="dk-figure">
          <span className="dk-value num">{figure.value}</span>
          <span className="dk-unit">{figure.unit}</span>
        </div>
        <div className="dk-lead">
          {freed > 0 ? (
            <>
              <span className="dk-lead-main">freed, in the Recycle Bin now</span>
              <span className="dk-lead-sub">{done ? 'Restore anything from there if you need it.' : `${bytesWords(total - freed)} more can be freed below.`}</span>
            </>
          ) : (
            <>
              <span className="dk-lead-main">can be freed</span>
              <span className="dk-lead-sub">{note || `${itemWords(groups.reduce((n, g) => n + g.entries.length, 0))} that come back by themselves when a tool needs them.`}</span>
            </>
          )}
        </div>
      </div>

      {disk.report.drives.length > 0 && (
        <div className="dk-drives">
          {disk.report.drives.map((d) => {
            const f = driveFill(d);
            return (
              <div key={d.root} className="dk-drive">
                <span className="dk-drive-name">{driveName(d.root)}</span>
                <span className="meter dk-drive-meter" data-level={f.low ? 'amber' : undefined}>
                  <span className="meter-fill" style={{ '--p': f.p } as CSSProperties} />
                </span>
                <span className="dk-drive-free">
                  <span className="num">{bytesWords(d.free)}</span> free of <span className="num">{bytesWords(d.total)}</span>
                </span>
              </div>
            );
          })}
        </div>
      )}

      <div className="dk-groups" role="list">
        {groups.map((g) => (
          <Group key={g.id} g={g} total={total} open={open === g.id} onOpen={() => setOpen((o) => (o === g.id ? null : g.id))} selected={selected} moved={moved} now={now} toggle={toggle} disabled={busy || done} />
        ))}
      </div>

      <div className="dk-foot">
        {done ? (
          <span className="dk-foot-note">
            <Icon name="check" size={13} /> <span className="num">{bytesWords(freed)}</span> is in the Recycle Bin.
          </span>
        ) : (
          <>
            <span className="dk-foot-note">{canMove ? (disk.report.bin ? `The Recycle Bin holds ${bytesWords(disk.report.bin.bytes)} now.` : 'Everything goes to the Recycle Bin.') : disk.scanning ? 'A scan is running.' : disk.whyNot}</span>
            <button type="button" className="btn btn-primary dk-key" disabled={!canMove || busy || sel.items === 0} onClick={() => void move()}>
              {busy ? 'Moving…' : sel.items === 0 ? 'Nothing chosen' : moveLabel(sel.bytes)}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function Group({
  g,
  total,
  open,
  onOpen,
  selected,
  moved,
  now,
  toggle,
  disabled,
}: {
  g: CardGroup;
  total: number;
  open: boolean;
  onOpen: () => void;
  selected: ReadonlySet<string>;
  moved: ReadonlySet<string>;
  now: number;
  toggle: (list: DiskEntry[], to: boolean) => void;
  disabled: boolean;
}) {
  const check = groupCheck(g, selected, moved);
  const live = g.entries.filter((e) => !moved.has(e.id));
  // What is still here: a kind whose items all went reads as moved, with its own quiet check.
  const files = live.reduce((n, e) => n + e.count, 0);
  const bytes = live.reduce((n, e) => n + e.bytes, 0);
  const gone = !live.length;
  return (
    <div className="dk-group" role="listitem" data-open={open || undefined} data-gone={gone || undefined}>
      <div className="dk-row" onClick={onOpen}>
        {gone ? (
          <span className="dk-moved" aria-label="In the Recycle Bin">
            <Icon name="check" size={13} />
          </span>
        ) : (
          <Check on={check} label={`Choose all of ${g.label}`} disabled={disabled} onToggle={() => toggle(live, check !== 'all')} />
        )}
        <button type="button" className="dk-row-main" aria-expanded={open} onClick={(e) => (e.stopPropagation(), onOpen())}>
          <span className="dk-row-text">
            <span className="dk-row-label">{g.label}</span>
            <span className="dk-row-why">{g.why}</span>
          </span>
          <span className="meter dk-row-meter" aria-hidden>
            <span className="meter-fill" style={{ '--p': total ? (gone ? 0 : bytes / total) : 0 } as CSSProperties} />
          </span>
          <span className="dk-row-size num">{bytesWords(gone ? g.bytes : bytes)}</span>
          <span className="dk-row-count num">{gone ? 'Moved' : countWords(files)}</span>
          <Icon name="caret-down" size={12} className="dk-caret" />
        </button>
      </div>
      <Collapse open={open}>
        <div className="dk-items" role="list">
          {g.entries.map((e) => {
            const gone = moved.has(e.id);
            return (
              <div key={e.id} className="dk-item" role="listitem" data-gone={gone || undefined}>
                <Check on={!gone && selected.has(e.id) ? 'all' : 'none'} label={`Choose ${e.label}`} disabled={disabled || gone} onToggle={() => toggle([e], !selected.has(e.id))} />
                <Tip label={e.regen}>
                  <span className="dk-item-path">
                    <PathLabel path={e.path} fit />
                  </span>
                </Tip>
                <span className="dk-item-age">{gone ? 'In the Recycle Bin' : ageWords(e.newest, now)}</span>
                <span className="dk-item-size num">{bytesWords(e.bytes)}</span>
                <span className="dk-item-count num">{countWords(e.count)}</span>
                <span aria-hidden />
              </div>
            );
          })}
        </div>
      </Collapse>
    </div>
  );
}
