import { useState } from 'react';
import { Modal } from '@/ui';
import { conn } from '../../mobile/src/lib/conn';

/**
 * Settings in a paired browser: this browser and its computer, and Forget. Everything else of Settings
 * stays on the desktop (src/lib/remote.ts `remoteSettings`).
 */
export function DeviceSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const desktop = conn.pairing?.desktop;
  const forget = () => {
    setBusy(true);
    setError(null);
    // Forgotten here: the page goes to the pairing screen (bridge-web.ts). The desktop lists it until it is revoked there.
    conn.forget().catch((err: Error) => {
      setBusy(false);
      setError(err.message);
    });
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="This browser"
      width={420}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={forget}>
            Forget this browser
          </button>
        </>
      }
    >
      <div className="web-device">
        <p>{desktop ? `Paired with ${desktop}.` : 'Paired with your computer.'} Settings, accounts and folders are changed there.</p>
        <p className="muted">After Forget, revoke it on the desktop in Settings › Phone.</p>
        {error && <p className="web-device-error">{error}</p>}
      </div>
    </Modal>
  );
}
