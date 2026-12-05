// No React Native and no `@/` imports: the Web view's build reads this file too.
import bundled from '../../assets/care-guides.json';
import type { CareGuides } from '../core/careGuide';

// `src/core/careGuide.test.ts` checks the rules this cast takes on trust.
export const guides = bundled as unknown as CareGuides;
