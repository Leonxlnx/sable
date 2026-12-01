import { memo, useRef } from 'react';
import { fileIcon } from '@/features/composer/file-icon';
import { HistoryStatus } from '@/features/session/HistoryStatus';
import { Icon } from '@/icons';
import { formatBytes } from '@/lib/format';
import { useStore } from '@/state/store';
import { downloadShared, useDownload } from './shared-download';
import { ShareIndex, type SharedRow } from './shared-files';

const NONE: readonly SharedRow[] = Object.freeze([]);

/**
 * The Files tab in a paired browser (`RemoteCaps.files === 'shared'`): the files this chat's agent handed
 * over, read-only, newest first. A row downloads its file over the sealed channel (`shared-download.ts`);
 * nothing of the computer's folders is listed or reachable from here.
 */
export function SharedFilesTab({ sessionId }: { sessionId: string }) {
  const index = useRef<{ id: string; at: ShareIndex } | null>(null);
  if (index.current?.id !== sessionId) index.current = { id: sessionId, at: new ShareIndex() };
  const at = index.current.at;
  const rows = useStore((s) => {
    const d = s.data[sessionId];
    return d ? at.read(d) : NONE;
  });
  const reading = useStore((s) => !!s.data[sessionId]?.incomplete);
  return (
    <div className="rail-col">
      <div className="rail-scroll scroll">
        {rows.length ? (
          <div className="fl-tree fl-shared" role="list" aria-label="Shared files">
            {rows.map((r) => (
              <SharedFileRow key={r.key} row={r} sessionId={sessionId} />
            ))}
          </div>
        ) : reading ? (
          <p className="rail-loading" role="status">
            <HistoryStatus sessionId={sessionId} />
          </p>
        ) : (
          <p className="rail-empty">No files were shared in this chat.</p>
        )}
      </div>
    </div>
  );
}

const SharedFileRow = memo(function SharedFileRow({ row, sessionId }: { row: SharedRow; sessionId: string }) {
  const dl = useDownload(row.key);
  const size = formatBytes(row.size);
  const running = dl?.state === 'running';
  const pct = running && dl.total > 0 ? Math.floor((dl.bytes / dl.total) * 100) : 0;
  return (
    <div className="fl-shared-item" role="listitem">
      <button
        type="button"
        className="fl-row rail-row-host"
        data-still
        aria-label={`Download ${row.name}`}
        aria-busy={running || undefined}
        onClick={() => void downloadShared(sessionId, row.itemId, row.index)}
      >
        <Icon name={fileIcon(row.name)} size={14} className="fl-icon" />
        <span className="fl-name truncate">{row.name}</span>
        <span className="fl-shared-meta num">{running ? `${pct}%` : dl?.state === 'done' ? <Icon name="check" size={13} /> : size}</span>
        <Icon name="download" size={14} className="fl-shared-go" />
      </button>
      {dl?.state === 'failed' && <p className="fl-shared-error">{dl.error}</p>}
    </div>
  );
});
