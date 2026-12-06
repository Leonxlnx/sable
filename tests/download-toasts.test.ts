/**
 * The toasts of the Browser tab's downloads (src/features/rail/download-toasts.ts, review S1 and U1),
 * with the real store: one toast per download, changed in place by its key; Cancel while it runs, Show
 * in folder once saved; a progress toast the person dismissed is not brought back; the end replaces or
 * removes it; progress is not read out per tick.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('window', { setTimeout, clearTimeout });

const { useStore } = await import('@/state/store');
const { downloadToasts } = await import('@/features/rail/download-toasts');

const toasts = () => useStore.getState().toasts;

beforeEach(() => {
  for (const t of toasts()) useStore.getState().dismissToast(t.id);
});

describe('download toasts', () => {
  it('says a download from its start, whatever its size, with Cancel, then Saved with Show in folder', () => {
    const api = { cancelDownload: vi.fn(), revealDownload: vi.fn() };
    const show = downloadToasts(api);
    show({ kind: 'started', name: 'a.zip', status: 0, text: '1' });
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toMatchObject({ text: 'Downloading a.zip', key: 'download:1' });
    toasts()[0].action!.run();
    expect(api.cancelDownload).toHaveBeenCalledWith('1');
    show({ kind: 'progress', name: 'a.zip', count: 5 * 1024 ** 2, status: 0, text: '1' });
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toMatchObject({ text: 'Downloading a.zip · 5 MB', quiet: true });
    show({ kind: 'done', name: 'a.zip', text: '1' });
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toMatchObject({ text: 'Saved a.zip', level: 'success' });
    expect(toasts()[0].quiet).toBeUndefined();
    toasts()[0].action!.run();
    expect(api.revealDownload).toHaveBeenCalledWith('1');
  });

  it('does not bring back a progress toast the person dismissed, but says the end', () => {
    const show = downloadToasts({ cancelDownload: () => {}, revealDownload: () => {} });
    show({ kind: 'started', name: 'b.zip', status: 100, text: '2' });
    useStore.getState().dismissToast(toasts()[0].id);
    show({ kind: 'progress', name: 'b.zip', count: 40, status: 100, text: '2' });
    show({ kind: 'progress', name: 'b.zip', count: 80, status: 100, text: '2' });
    expect(toasts()).toEqual([]);
    show({ kind: 'done', name: 'b.zip', text: '2' });
    expect(toasts().map((t) => t.text)).toEqual(['Saved b.zip']);
  });

  it('removes the toast of a cancelled download, and says a refusal once however often a page tries', () => {
    const show = downloadToasts({});
    show({ kind: 'started', name: 'c.zip', status: 100, text: '3' });
    show({ kind: 'cancelled', name: 'c.zip', text: '3' });
    expect(toasts()).toEqual([]);
    for (let i = 0; i < 5; i++) show({ kind: 'refused', name: `x${i}.exe`, error: 'no-click' });
    expect(toasts()).toHaveLength(1);
  });

  it('keeps the same-words rule for every other toast', () => {
    useStore.getState().toast('Copied');
    useStore.getState().toast('Copied');
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0].again).toBe(1);
  });
});
