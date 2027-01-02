// Use the same-origin Vite proxy for public LIFE/Stats reads in dev.
// An explicit CMS origin can still override it; production remains unchanged.
export const LIFE_CMS_BASE = import.meta.env.VITE_CMS_BASE ||
  (import.meta.env.DEV ? '/__cms' : 'https://cms.liveinpassion.me');
