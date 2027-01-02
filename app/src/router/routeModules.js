const RETRY_PARAM = '__lip_route_reload';

export class RouteModuleError extends Error {
  constructor(cause) {
    super('The destination page could not be loaded.', { cause });
    this.name = 'RouteModuleError';
  }
}

// Preloading and Vue Router share one in-flight import and one deadline.
// Image readiness is handled separately by the existing page transition.
export function lazyPage(load, timeoutMs = 15000) {
  let pending;
  return () => {
    if (pending) return pending;
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Route module download timed out')), timeoutMs);
    });
    pending = Promise.race([Promise.resolve().then(load), deadline])
      .catch(cause => { throw new RouteModuleError(cause); })
      .finally(() => { clearTimeout(timer); pending = undefined; });
    return pending;
  };
}

export function freshRouteUrl(fullPath) {
  const url = new URL(fullPath, location.href);
  url.searchParams.set(RETRY_PARAM, String(Date.now()));
  return url.href;
}

export function clearRouteRecoveryQuery() {
  const url = new URL(location.href);
  if (!url.searchParams.has(RETRY_PARAM)) return;
  url.searchParams.delete(RETRY_PARAM);
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}

export function installRouteModuleRecovery(router) {
  let latest;
  router.beforeEach(to => { latest = to; });
  router.onError((error, to, from) => {
    // A stale tab after deployment may refer to deleted hashed chunks.
    // A fresh document can recover that module map. Never reload startup
    // failures or a superseded navigation: the initial error screen handles
    // persistent failure and allows a deliberate retry instead of a loop.
    if (error instanceof RouteModuleError && from.name && latest === to) {
      location.assign(freshRouteUrl(to.fullPath));
    }
  });
}
