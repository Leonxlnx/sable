/**
 * Local files reached from a chat (the owner's report of 6 Dec: a Codex answer linked a ZIP in the
 * chat's folder that could not be clicked, its Preview chip pointed at the ZIP on a localhost server,
 * and the Browser tab refused the download): links to files, which addresses are pages, programs
 * that are never run, and where a download is saved.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { freeName, isPageUrl, runsAsProgram, safeFileName } from '@shared/local-files';
import { linkTargets, localTarget } from '@/lib/file-words';
import { previewTargets } from '@/lib/links';
import { planDownload } from '../electron/downloads';
import { downloadNote, downloadToast } from '@/features/rail/download-words';

const spawned = vi.hoisted(() => [] as { cmd: string; args: string[] }[]);
vi.mock('node:child_process', async (orig) => ({
  ...(await orig<typeof import('node:child_process')>()),
  spawn: (cmd: string, args: string[]) => {
    spawned.push({ cmd, args });
    return { unref: () => {} };
  },
}));
const { openFile, resolveFiles } = await import('../server/services/files');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  spawned.length = 0;
});
function folder() {
  const root = mkdtempSync(path.join(tmpdir(), 'sable-local-files-'));
  dirs.push(root);
  mkdirSync(path.join(root, 'out'));
  writeFileSync(path.join(root, 'vier-bilder.zip'), 'PK');
  writeFileSync(path.join(root, 'out', 'four pictures.zip'), 'PK');
  writeFileSync(path.join(root, 'setup.exe'), 'MZ');
  return root;
}

describe('a link in an answer to a file', () => {
  it('reads every form of a local address, and leaves web addresses alone', () => {
    expect(localTarget('vier-bilder.zip')).toBe('vier-bilder.zip');
    expect(localTarget('./out/four%20pictures.zip')).toBe('./out/four pictures.zip');
    expect(localTarget('file:///D:/work/vier-bilder.zip')).toBe('D:/work/vier-bilder.zip');
    expect(localTarget('file:///home/me/a.zip')).toBe('/home/me/a.zip');
    expect(localTarget('D:\\work\\vier-bilder.zip')).toBe('D:\\work\\vier-bilder.zip');
    expect(localTarget('out/a.zip#part')).toBe('out/a.zip');
    for (const web of ['https://example.com/a.zip', 'http://localhost:8000/a.zip', 'mailto:x@example.com', '#top', 'javascript:alert(1)', 'file://server/share/a.zip', '//cdn.example.com/a.js', 'out/'])
      expect(localTarget(web)).toBeNull();
    expect(linkTargets('Here: [vier-bilder.zip](vier-bilder.zip) and [all](<file:///D:/w/out/four%20pictures.zip>) and [site](https://x.dev)')).toEqual(['vier-bilder.zip', 'D:/w/out/four pictures.zip']);
  });

  it('resolves only to a file in the chat\'s folder', async () => {
    const root = folder();
    const outside = folder();
    const found = await resolveFiles(root, ['vier-bilder.zip', `${root}/out/four pictures.zip`, path.join(outside, 'vier-bilder.zip'), '../' + path.basename(outside) + '/vier-bilder.zip', 'missing.zip']);
    expect(found).toEqual({ 'vier-bilder.zip': path.join(root, 'vier-bilder.zip'), [`${root}/out/four pictures.zip`]: path.join(root, 'out', 'four pictures.zip') });
  });

  it('never runs a program: opening one shows its folder with it selected', async () => {
    const root = folder();
    await openFile(path.join(root, 'setup.exe'), false);
    expect(spawned).toHaveLength(1);
    expect(spawned[0].args.join(' ')).toMatch(process.platform === 'win32' ? /^\/select,/ : process.platform === 'darwin' ? /^-R / : new RegExp(root.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') + '$'));
    // An archive opens as the system opens it.
    await openFile(path.join(root, 'vier-bilder.zip'), false);
    expect(spawned[1].args).toEqual([path.join(root, 'vier-bilder.zip')]);
  });

  it('knows a program by the name the system reads', () => {
    for (const name of ['setup.exe', 'RUN.BAT', 'x.cmd', 'a.ps1', 'link.lnk', 'evil.exe.', 'evil.exe  ', 'a.vbs', 'a.js', 'a.msi', 'a.scr', 'a.hta', 'C:\\x\\a.com', 'a.txt:b.exe', 'install.sh', 'Tool.app', 'x.url'])
      expect(runsAsProgram(name), name).toBe(true);
    for (const name of ['vier-bilder.zip', 'a.png', 'report.pdf', 'notes.txt', 'index.html', 'exe', 'a.exe.zip', 'C:\\x\\a.tar.gz'])
      expect(runsAsProgram(name), name).toBe(false);
  });
});

describe('Preview under an answer', () => {
  it('is offered for pages only, never for a zip, a program or a picture', () => {
    expect(isPageUrl('http://localhost:8000/')).toBe(true);
    expect(isPageUrl('http://localhost:8000/docs')).toBe(true);
    expect(isPageUrl('http://localhost:8000/index.html')).toBe(true);
    expect(isPageUrl('http://localhost:3000/app/')).toBe(true);
    for (const file of ['vier-bilder.zip', 'vier-bilder-4k.zip', 'setup.exe', 'a.png', 'clip.mp4', 'report.pdf', 'data.json', 'archive.tar.gz'])
      expect(isPageUrl(`http://localhost:8000/${file}`), file).toBe(false);
    expect(previewTargets(['Served at http://localhost:8000/vier-bilder.zip'])).toEqual([]);
    expect(previewTargets(['Download http://localhost:8000/vier-bilder.zip or open http://localhost:8000/'])).toEqual([{ url: 'http://localhost:8000/', label: 'localhost:8000' }]);
  });
});

describe('a download from the Browser tab', () => {
  const dir = path.join('C:', 'Users', 'someone', 'Downloads');
  const plan = (name: string, have: string[] = [], pending: string[] = [], agentActing = false) =>
    planDownload({ name, dir, agentActing, exists: (f) => have.includes(path.basename(f)), pending: new Set(pending.map((n) => path.join(dir, n).toLowerCase())) });

  it('saves to Downloads under its own name, numbered when the name is taken', () => {
    expect(plan('vier-bilder-4k.zip')).toEqual({ save: path.join(dir, 'vier-bilder-4k.zip') });
    expect(plan('vier-bilder-4k.zip', ['vier-bilder-4k.zip'])).toEqual({ save: path.join(dir, 'vier-bilder-4k (1).zip') });
    expect(plan('vier-bilder-4k.zip', ['vier-bilder-4k.zip', 'vier-bilder-4k (1).zip'])).toEqual({ save: path.join(dir, 'vier-bilder-4k (2).zip') });
    // A second download of the same name still on its way takes the next number.
    expect(plan('a.zip', [], ['a.zip'])).toEqual({ save: path.join(dir, 'a (1).zip') });
    expect(freeName('backup.tar.gz', (n) => n === 'backup.tar.gz')).toBe('backup (1).tar.gz');
    expect(freeName('README', (n) => n === 'README')).toBe('README (1)');
  });

  it('never saves anywhere but there, whatever the page calls the file', () => {
    expect(safeFileName('../../Windows/evil.zip')).toBe('evil.zip');
    expect(safeFileName('..\\..\\x.zip')).toBe('x.zip');
    expect(safeFileName('a<b>:c?.zip')).toBe('a_b__c_.zip');
    expect(safeFileName('CON')).toBe('_CON');
    expect(safeFileName('nul.txt')).toBe('_nul.txt');
    expect(safeFileName('...')).toBe('download');
    expect(safeFileName('')).toBe('download');
    expect(path.dirname((plan('../../x.zip') as { save: string }).save)).toBe(dir);
  });

  it('is refused while an agent\'s tool works the page: only the person\'s click downloads', () => {
    expect(plan('a.zip', [], [], true)).toEqual({ refuse: 'agent' });
    expect(downloadNote({ kind: 'refused', name: 'a.zip' })).toMatch(/only on the person's own click, so nothing was downloaded/);
  });

  it('says what happened: progress for a big file, then "Saved" with Show in folder', () => {
    const big = 50 * 1024 * 1024;
    expect(downloadToast({ kind: 'started', name: 'small.zip', status: 1000 })).toBeNull();
    expect(downloadToast({ kind: 'started', name: 'big.zip', status: big })).toEqual({ text: 'Downloading big.zip', level: 'info', stay: true });
    expect(downloadToast({ kind: 'progress', name: 'big.zip', count: big / 4, status: big })).toEqual({ text: 'Downloading big.zip · 25%', level: 'info', stay: true });
    expect(downloadToast({ kind: 'done', name: 'big.zip' })).toEqual({ text: 'Saved big.zip', level: 'success', reveal: true });
    expect(downloadToast({ kind: 'failed', name: 'big.zip' })).toMatchObject({ level: 'error' });
    expect(downloadToast({ kind: 'cancelled', name: 'big.zip' })).toBeNull();
  });
});
