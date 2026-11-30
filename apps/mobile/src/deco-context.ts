import { createContext } from 'react';

/**
 * D274: true inside an arrow-ended Art Deco control (button, tab, pill). The app's `Text` reads
 * it and drops Android's extra font padding there, which made the words sit low in these
 * shapes. Kept in its own file so `text.tsx` and `deco.tsx` don't import each other.
 */
export const InsideArrow = createContext(false);
