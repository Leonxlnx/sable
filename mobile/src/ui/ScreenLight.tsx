import type { ProviderId } from '@shared/protocol';
import { useStore } from '@m/lib/store';
import { Field, paletteFor } from '@m/ui/Field';
import { useCovered } from '@m/ui/covered';
import { RIDGE_CANVAS } from '@m/lib/ridge';

/**
 * The light every screen stands in (2.36). One place for it on every screen: the foot. A chat and home
 * have the band behind and under their prompt bar (Chat.tsx, Home.tsx); a screen without a bar (Settings,
 * Limits, Accounts, Now, a chat's changes) has the same band, lower and quieter, rising from its bottom
 * edge behind its cards. Never at the top: the status bar and the head's keys stand on clean ink (a band
 * there ran under the system's marks and through the icons, 2.35). One still frame at rest, as every field.
 */

/** How far the ridge's cells can reach up from the bottom edge (the canvas, base.css `.foot-light`, has room
    for the tint that leads into it from above, and for a ridge raised into a screen's free space, r08). */
export const FOOT_LIGHT_H = RIDGE_CANVAS;

/**
 * r07: a ridge of light (lib/ridge.ts), not the bar screens' band: with no bar over it the band read as a slab with
 * a ruled top and the same cells on every screen. `seed` names the screen, so each has its own ridge.
 */
export function FootLight({ provider, waiting, clear, room, seed }: { provider?: ProviderId; waiting?: boolean; /** The screen's scroller: the ridge rises into the free ink under its content (ui/Field.tsx `room`). */ room?: string; /** A list on the ink over the foot: no cell under its rows (ui/Field.tsx `clear`). */ clear?: string; seed: string }) {
  // Under a newer screen it rests (ui/covered.ts).
  const covered = useCovered();
  return <Field className="foot-light" palette={paletteFor(provider)} ridge={seed} waiting={waiting} hidden={covered} clear={clear} room={room} />;
}

/** The foot's light of a screen that belongs to no chat: the colour of the agent new chats start with. */
export function ScreenFootLight({ clear, room, seed }: { clear?: string; room?: string; seed: string }) {
  const provider = useStore((s) => s.settings?.defaultProvider);
  return <FootLight provider={provider} clear={clear} room={room} seed={seed} />;
}
