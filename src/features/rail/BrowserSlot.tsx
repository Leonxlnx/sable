import { useLayoutEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { TipProvider } from '@/ui';
import { BrowserTab } from './BrowserTab';
import { placeStage, provideTab } from './browser-backstage';

const native = !!(window as { sableDesktop?: { browser?: unknown } }).sableDesktop?.browser;

/**
 * The Browser tab's place in the chat's panel. In the desktop app the tab itself lives on for the
 * chat's whole life (browser-backstage.ts) and is only laid over this pane while it shows, so its
 * pages are never loaded again by a change of chat. The web build's frames live in the pane.
 */
export function BrowserSlot({ sessionId, active }: { sessionId: string; active: boolean }) {
  if (!native) return <BrowserTab sessionId={sessionId} active={active} />;
  return <Slot sessionId={sessionId} active={active} />;
}

function Slot({ sessionId, active }: { sessionId: string; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    provideTab(BrowserTab, TipProvider, createRoot);
    return placeStage(sessionId, ref.current!, active);
  }, [sessionId, active]);
  return <div className="rail-col bw-slot" ref={ref} />;
}
