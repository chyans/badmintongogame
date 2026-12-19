const GA_MEASUREMENT_ID = 'G-16585948241';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

let initialized = false;
let lastTrackedPath = '';

function currentBrowserPath(): string {
  if (typeof window === 'undefined') return '/';
  return `${window.location.pathname || '/'}${window.location.search || ''}${window.location.hash || ''}`;
}

export function initGA4NavigationTracking(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  // <head> gtag('config', ...) already dispatches the initial page_view once.
  lastTrackedPath = window.location.pathname || '/';

  const onRouteChange = () => {
    trackVirtualPageView(currentBrowserPath(), document.title);
  };

  window.addEventListener('popstate', onRouteChange);
  window.addEventListener('hashchange', onRouteChange);
}

export function trackVirtualPageView(pagePath: string, pageTitle?: string): void {
  if (typeof window === 'undefined') return;
  const normalizedPath = pagePath.startsWith('/') ? pagePath : `/${pagePath}`;
  if (normalizedPath === lastTrackedPath) return;
  lastTrackedPath = normalizedPath;

  try {
    if (typeof window.gtag === 'function') {
      window.gtag('event', 'page_view', {
        send_to: GA_MEASUREMENT_ID,
        page_path: normalizedPath,
        page_title: pageTitle || document.title,
        page_location: `${window.location.origin}${normalizedPath}`,
      });
    }
  } catch {
    // Analytics must never interrupt gameplay or UI
  }
}
