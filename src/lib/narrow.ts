import { useStore } from '@/state/store';
import { chosenSideWidth } from '@/features/sidebar/Resize';

/**
 * A window too narrow for three columns keeps two: while the side panel is open there, the sidebar
 * steps aside without forgetting that it was open, and comes back when the panel closes.
 *
 * The order in which a narrowing window sheds, with the panel open: first the panel's own width, down
 * to its least (`--rail-fit`, app.css: 300 px); then the whole sidebar steps aside, at once, in the frame
 * of the resize (App.tsx `useNarrow`); then the panel takes back its chosen width. The stage beside the
 * two columns never drops under the room the conversation reads in (460 px, the same figure as
 * `--rail-fit`'s), whatever width the sidebar was given: the line is drawn at the sidebar's chosen
 * width plus what the other columns need, not at one fixed width (a sidebar dragged to 400 px left the
 * conversation 350 px wide at a 1,100 px window). The sidebar never narrows for the panel: its names
 * would wrap.
 */
export const RAIL_LEAST = 300;
export const STAGE_READS = 460;
/** The window's padding on both sides and the gap after the sidebar (3 × --gap), and a little air. */
const FRAME = 3 * 8 + 8;

/** The window width (CSS px) below which three columns no longer fit beside a sidebar `side` px wide. */
export const narrowAt = (side: number) => side + RAIL_LEAST + STAGE_READS + FRAME;

/** At the default sidebar width (268 px). */
export const NARROW_PX = 1060;

/** Narrower than three columns need, in CSS pixels (the Interface size zooms the page). */
export const isNarrow = () => window.innerWidth / (useStore.getState().settings.fontScale || 1) < narrowAt(chosenSideWidth());

