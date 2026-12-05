import { createContext, useContext } from 'react';

/**
 * Whether the screen something stands in lies under a newer one (App.tsx `Layer`). A covered screen's
 * light rests: no drift and no beats drawn where nobody sees them (review r04, minor: a covered screen
 * still drew the send and done waves for a second).
 */
export const Covered = createContext(false);
export const useCovered = () => useContext(Covered);
