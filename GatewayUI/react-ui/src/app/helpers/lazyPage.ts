import React from 'react';

type PageModule = { default: React.ComponentType<any> };

export type LazyPage = React.LazyExoticComponent<React.ComponentType<any>> & {
  /** Downloads the page's code without rendering it. */
  preload: () => Promise<PageModule>;
};

const RELOAD_KEY = 'lazyPage:reloadedAt';

/**
 * A page whose code is downloaded only when it is first shown (or preloaded).
 *
 * After a deploy, a tab opened before it still asks for the old file names,
 * which no longer exist. Then the page reloads once to pick up the new
 * index.html; a second failure soon after is thrown as usual.
 */
export function lazyPage(load: () => Promise<PageModule>): LazyPage {
  let pending: Promise<PageModule> | null = null;

  const preload = () => {
    if (!pending) {
      pending = load().catch((error) => {
        pending = null;
        const isChunkError =
          error?.name === 'ChunkLoadError' || /Loading (CSS )?chunk/i.test(String(error?.message));
        const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
        if (isChunkError && Date.now() - last > 30_000) {
          sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
          window.location.reload();
          return new Promise<PageModule>(() => {}); // wait for the reload
        }
        throw error;
      });
    }
    return pending;
  };

  const page = React.lazy(preload) as LazyPage;
  page.preload = preload;
  return page;
}

/**
 * Preloads pages in the background once the browser is idle,
 * unless the visitor has asked to save data.
 */
export function preloadWhenIdle(pages: LazyPage[]): () => void {
  const connection = (navigator as any).connection;
  if (connection?.saveData) return () => {};

  const run = () => pages.forEach((page) => page.preload().catch(() => {}));
  const w = window as any;
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(run, { timeout: 5000 });
    return () => w.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, 3000);
  return () => window.clearTimeout(id);
}
