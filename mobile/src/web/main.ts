import './storage';
import { DESK_PATH, wantsDesk } from './desk-choice';

// A tablet or a computer with a pairing kept loads the desktop's own interface; everything else (a phone's
// browser, pairing, a removal) the phone's (web/desk-choice.ts). Nothing of the phone's UI loads before.
if (await wantsDesk()) location.replace(DESK_PATH);
else await import('./phone');
