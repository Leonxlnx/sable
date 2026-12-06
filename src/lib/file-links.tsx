import { createContext, useContext, useEffect, useMemo, useState, type ComponentType, type MouseEvent, type ReactNode } from 'react';
import { bridge } from '@/lib/bridge';
import { fileCandidates, linkTargets } from '@/lib/file-words';
import { isSource } from '@shared/local-files';
import { openInBrowserTab } from '@/lib/links';
import { useStore } from '@/state/store';

/**
 * Files named in an answer, made clickable. Once an answer has settled, its file-like words
 * (`src/app.ts`, `Rangefinder-Cinematic.mp4`) are checked against the session's folder in one
 * bridge call; the ones that exist render as links (see `components/Markdown.tsx`):
 * - click: a page, image, video, audio file or PDF opens in the Browser tab, anything else in the
 *   side panel's file preview; a folder (a markdown link to one) is shown in the file manager;
 * - Ctrl/Cmd+click: the system's default app (a script or source file: shown in its folder);
 * - Ctrl/Cmd+Shift+click: shown in the file manager.
 *
 * What is drawn as a link is only a drawing: the answer is the agent's words and the folder is the
 * agent's to change. Every click names its chat, and the bridge looks at the path again at that
 * moment (server/services/files.ts `chatTarget`): the chat's pinned folder, no link on the way.
 */

export interface FileLinks {
  /** Word as written → absolute path. */
  files: Record<string, string>;
  cwd: string;
  /** The chat whose answer names them: every click is checked again by the bridge for this chat. */
  sessionId?: string;
  /**
   * Where an answer's link that stands alone on its line may show as the file's card (lib/file-cards.ts):
   * the cards of those files, in a row. Absent (a check's findings, a caption): every link stays a link.
   */
  Cards?: ComponentType<{ files: string[] }>;
}

const Ctx = createContext<FileLinks | null>(null);
export const FileLinksProvider = ({ value, children }: { value: FileLinks | null; children: ReactNode }) => <Ctx.Provider value={value}>{children}</Ctx.Provider>;
export const useFileLinks = () => useContext(Ctx);

const cache = new Map<string, Record<string, string>>();
const CACHE_MAX = 300;

/** The files a settled answer names, resolved once per text and folder. */
export function useResolvedFiles(text: string, cwd: string | undefined, enabled: boolean, sessionId?: string): FileLinks | null {
  const key = cwd ? `${cwd}\n${text}` : '';
  const [files, setFiles] = useState<Record<string, string> | null>(() => (key ? (cache.get(key) ?? null) : null));
  useEffect(() => {
    if (!enabled || !cwd) return;
    const hit = cache.get(key);
    if (hit) return void setFiles(hit);
    // File-like words, and where markdown links point (a file: URL, a path): the bridge says which are files of the folder.
    const names = [...new Set([...fileCandidates(text), ...linkTargets(text)])];
    if (!names.length) return;
    let live = true;
    bridge
      .call('fs.resolve', { cwd, names })
      .then((found) => {
        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
        cache.set(key, found);
        if (live) setFiles(found);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => (enabled && cwd && files && Object.keys(files).length ? { files, cwd, sessionId } : null), [enabled, cwd, files, sessionId]);
}

const BROWSER_VIEW = /\.(html?|svg|png|jpe?g|gif|webp|avif|ico|mp4|m4v|webm|mov|mp3|wav|ogg|m4a|flac|pdf)$/i;

const fail = (err: unknown) => useStore.getState().toast((err as Error)?.message ?? String(err), 'error');

/** Files the side panel cannot show (archives, office documents): the system opens them (the bridge opens only the types it allows). */
const SYSTEM_OPENS = /\.(zip|7z|rar|tar|gz|tgz|bz2|xz|zst|docx?|xlsx?|pptx?|odt|ods|odp|rtf|psd|ai|sketch|fig|blend|fbx|stl|glb)$/i;
/** Programs and disk images: nothing to read in the side panel and never opened; shown in their folder. */
const BINARY_PROGRAM = /\.(exe|com|msi|msp|msix|msixbundle|appx|appxbundle|dll|ocx|sys|drv|scr|pif|lnk|url|cpl|app|pkg|mpkg|dmg|iso|img|deb|rpm|apk|bin|run|appimage|jar)$/i;

/** Files an answer's link put in the side panel, with their chat: the panel reads them by that chat's rules. */
const fromAnswer = new Map<string, string>();
const FROM_ANSWER_MAX = 200;

/** The chat whose answer named `file` (a file opened in the side panel by a link), if any. */
export const answerChat = (file: string): string | undefined => fromAnswer.get(file);

/** What a click on a file link does (see the module comment). `sessionId` is the chat whose answer holds the link. */
export function openFileLink(e: MouseEvent, file: string, cwd: string, sessionId?: string) {
  e.preventDefault();
  e.stopPropagation();
  const mod = e.ctrlKey || e.metaKey;
  const chat = sessionId ? { sessionId } : {};
  // A folder (the bridge names one with its closing separator) is shown where it is, whatever the keys.
  if (/[\\/]$/.test(file)) return void bridge.call('fs.open', { path: file, reveal: true, ...chat }).catch(fail);
  // A script or source file never goes to the system's own app (whatever is installed for it may run it): its folder.
  if (mod) return void bridge.call('fs.open', { path: file, reveal: e.shiftKey || isSource(file), ...chat }).catch(fail);
  // A script (.js, .py, .sh) is text: the side panel shows it, as any code file.
  if (SYSTEM_OPENS.test(file) || BINARY_PROGRAM.test(file)) return void bridge.call('fs.open', { path: file, reveal: BINARY_PROGRAM.test(file), ...chat }).catch(fail);
  if (BROWSER_VIEW.test(file)) {
    void bridge
      .call('fs.share', { path: file, root: cwd, ...chat })
      .then(({ url }) => {
        if (!openInBrowserTab(url)) window.open(url, '_blank', 'noopener,noreferrer');
      })
      .catch(fail);
    return;
  }
  if (sessionId) {
    fromAnswer.delete(file);
    fromAnswer.set(file, sessionId);
    if (fromAnswer.size > FROM_ANSWER_MAX) fromAnswer.delete(fromAnswer.keys().next().value!);
  }
  useStore.getState().setUi({ railOpen: true, railTab: 'files', railFile: file });
}

/** A file named in prose: the word as written, clickable when it is a real file. */
export function FileWord({ word, children, code }: { word: string; children: ReactNode; code?: boolean }) {
  const links = useFileLinks();
  const file = links?.files[word];
  if (!file || !links) return code ? <code className="md-code">{children}</code> : <>{children}</>;
  return (
    <a
      className={code ? 'md-code md-file' : 'md-link md-file'}
      href={`file:///${file.replace(/\\/g, '/')}`}
      title={file}
      onClick={(e) => openFileLink(e, file, links.cwd, links.sessionId)}
      onAuxClick={(e) => e.preventDefault()}
    >
      {children}
    </a>
  );
}

/**
 * A markdown link whose address is a file on this machine (`file-words.ts` `localTarget`): a link to
 * it when the bridge found it in the chat's folder, else its words alone (never an address the page
 * would follow: a relative one is the app's own origin, a file: URL goes nowhere).
 */
export function FileLink({ target, title, children }: { target: string; title?: string; children: ReactNode }) {
  const links = useFileLinks();
  const file = links?.files[target];
  if (!file || !links) return <span>{children}</span>;
  return (
    <a className="md-link md-file" href={`file:///${file.replace(/\\/g, '/')}`} title={title ?? file} onClick={(e) => openFileLink(e, file, links.cwd, links.sessionId)} onAuxClick={(e) => e.preventDefault()}>
      {children}
    </a>
  );
}

/** Plain prose with the files it names made clickable (unchanged when none are known). */
export function FileProse({ text }: { text: string }) {
  const links = useFileLinks();
  if (!links) return <>{text}</>;
  const words = Object.keys(links.files).filter((w) => text.includes(w));
  if (!words.length) return <>{text}</>;
  // Longest first, so `src/app.ts` wins over `app.ts`.
  const re = new RegExp(words.sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    const before = text[m.index - 1];
    const after = text[m.index + m[0].length];
    // Whole words only (not the end of a longer path).
    if ((before && /[\w/\\.-]/.test(before)) || (after && /[\w/\\-]/.test(after))) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(
      <FileWord key={m.index} word={m[0]}>
        {m[0]}
      </FileWord>,
    );
    at = m.index + m[0].length;
  }
  if (!out.length) return <>{text}</>;
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}
