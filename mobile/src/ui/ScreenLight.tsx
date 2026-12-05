import type { ProviderId } from '@shared/protocol';
import { useStore } from '@m/lib/store';
import { Field, paletteFor, type Horizon } from '@m/ui/Field';

/**
 * The light every screen stands in (2.34). Home had the field's stage; a chat had its foot and plain ink
 * above it; Settings, Limits, Accounts and Now had nothing. Now each screen is framed by the same light:
 * a quiet wash of the agent's colour in the upper right corner, over the head's ink and behind its keys
 * (`HeadLight`, the head's own canvas: as tall as the head and its fade, base.css `.head-field`). Never
 * under words: it ends before the title. One still frame at rest, as every field (ui/Field.tsx).
 * (A pool at the foot of the screens without a prompt bar was tried and taken out: with no glass over it
 * the foot's coarse cells read as a pile of dots.)
 */

/**
 * Shares of the head's canvas (the status bar, the head's row, the fade): its line is the row of the keys.
 * Above it the light falls off quickly, so the system's own marks in the status bar stand on plain ink;
 * sideways it is gone before the title; below it ends inside the canvas. Half of it keeps out of the
 * field's currents (`steady`): at this size a crest was a solid block over the keys and a trough nothing,
 * so it reads the same at rest and at work, from a few cells to a checker at the edge, never solid.
 */
export const HEAD_LIGHT: Horizon = { x: 0.5, y: -0.05, up: 0.2, down: 0.33, spread: 2.6, amount: 0.2 };

export function HeadLight({ provider, active, waiting }: { provider?: ProviderId; active?: boolean; waiting?: boolean }) {
  return <Field className="head-field" palette={paletteFor(provider)} amount={0} stage={HEAD_LIGHT} steady={0.5} glow={1} active={active} waiting={waiting} />;
}

/** The head's light of a screen that belongs to no chat: the colour of the agent new chats start with. */
export function ScreenHeadLight() {
  const provider = useStore((s) => s.settings?.defaultProvider);
  return <HeadLight provider={provider} />;
}

