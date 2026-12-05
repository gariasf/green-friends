import type { NativeIntent } from 'expo-router';

import { APP_PAIRING_LINK } from '@/src/core/sync';

export const redirectSystemPath: NativeIntent['redirectSystemPath'] = ({ path, initial }) => {
  if (!path.startsWith(APP_PAIRING_LINK) && !/^\/pair([/?#]|$)/.test(path)) return path;
  return initial ? '/' : null;
};
