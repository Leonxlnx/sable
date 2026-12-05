import type { ProviderId } from '@shared/protocol';
import { useStore } from '@m/lib/store';
import { Field, paletteFor } from '@m/ui/Field';
import { useCovered } from '@m/ui/covered';

/**
 * The light every screen stands in (2.36). One place for it on every screen: the foot. A chat and home
 * have the band behind and under their prompt bar (Chat.tsx, Home.tsx); a screen without a bar (Settings,
 * Limits, Accounts, Now, a chat's changes) has the same band, lower and quieter, rising from its bottom
 * edge behind its cards. Never at the top: the status bar and the head's keys stand on clean ink (a band
 * there ran under the system's marks and through the icons, 2.35). One still frame at rest, as every field.
 */

/** How far the band reaches up from the bottom edge (the canvas is this tall: base.css `.foot-light`). */
export const FOOT_LIGHT_H = 220;
const FOOT_BAND = { rise: 0, ink: false };

export function FootLight({ provider, active, waiting, clear }: { provider?: ProviderId; active?: boolean; waiting?: boolean; /** A list on the ink over the foot: no cell under its rows (ui/Field.tsx `clear`). */ clear?: string }) {
  // Under a newer screen it rests (ui/covered.ts).
  const covered = useCovered();
  // r06: the same foot as under a prompt bar, edge to edge (lib/haze.ts `across`), its light more level
  // (`steady`): with no bar over it the currents stood as two pools
  return <Field className="foot-light" palette={paletteFor(provider)} amount={0.8} focusX={0.5} spread={0.9} band={FOOT_BAND} steady={0.72} glow={0.8} active={active && !covered} waiting={waiting} hidden={covered} clear={clear} />;
}

/** The foot's light of a screen that belongs to no chat: the colour of the agent new chats start with. */
export function ScreenFootLight({ clear }: { clear?: string } = {}) {
  const provider = useStore((s) => s.settings?.defaultProvider);
  return <FootLight provider={provider} clear={clear} />;
}
