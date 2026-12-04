// The desktop's own interface in a paired browser (web access). First the page's storage: everything the
// interface keeps lives as long as the page (`localStorage` is defined to it by the build); only the
// pairing reaches the browser's storage, by the phone's own code (mobile/src/web/plugins.ts).
import '../../mobile/src/web/storage';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/base.css';
import '../styles/ui.css';
import './web.css';
import { App } from '../app/App';
import { startBridge, useStore } from '../state/store';
import { startSpot } from '../ui/spot';
import { startKeysWithin } from '../lib/keys-within';
import { startTouch } from './touch';
import { setRemoteSettings } from '../lib/remote';
import { DeviceSheet } from './DeviceSheet';
import { Reach } from './Reach';
import { startViewport } from './viewport';
import { startDrawer } from './drawer';
import { startPlace } from './place';
import { openSession } from '../state/actions';

// No shell, no custom stylesheet, no boot socket: the bridge client is the sealed channel (bridge-web.ts).
// (no data-desktop: that is the Electron shell's, its drag regions and window controls)
startTouch();
setRemoteSettings(DeviceSheet);
startViewport();
startBridge();
startDrawer();
// Where the person was (the open chat, in the address): a reloaded page opens it again.
startPlace({
  active: () => useStore.getState().ui.activeSessionId,
  known: (id) => (useStore.getState().ready ? !!useStore.getState().sessions[id] : undefined),
  open: (id) => void openSession(id),
  subscribe: (listener) => void useStore.subscribe((s, prev) => (s.ui.activeSessionId !== prev.ui.activeSessionId || s.ready !== prev.ready) && listener()),
});
startSpot();
startKeysWithin();
{
  const root = document.documentElement;
  const mark = () => {
    if (document.hidden) root.dataset.hidden = '';
    else delete root.dataset.hidden;
  };
  document.addEventListener('visibilitychange', mark);
  mark();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Reach />
  </StrictMode>,
);
