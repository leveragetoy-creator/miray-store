const PLAYHEAD_ID = 'mr-boot-playhead';
const WARM_SESSION_KEY = 'miray_boot_seen_v1';

let dismissTimer: number | null = null;
let currentRetryHandler: (() => void) | null = null;
let retryListenerBound = false;

function getEl(): HTMLElement | null {
  return typeof document !== 'undefined' ? document.getElementById(PLAYHEAD_ID) : null;
}

function getRouteStatusText(lang: 'en' | 'ru', pathname: string): string {
  const p = (pathname || '/').replace(/\/+$/, '') || '/';
  if (p.startsWith('/beats/')) return lang === 'ru' ? 'Загрузка бита' : 'Loading beat';
  if (p === '/my-orders' || p.startsWith('/order/')) {
    return lang === 'ru' ? 'Загрузка заказов' : 'Loading orders';
  }
  if (p === '/admin') return lang === 'ru' ? 'Загрузка студии' : 'Loading studio';
  if (p !== '/') return lang === 'ru' ? 'Загрузка страницы' : 'Loading page';
  return lang === 'ru' ? 'Загрузка каталога' : 'Loading beats';
}

export function setPlayheadLoading(lang: 'en' | 'ru', pathname: string): void {
  const ph = getEl();
  if (!ph || ph.hidden) return;
  ph.removeAttribute('data-ph-error');
  const statusEl = ph.querySelector<HTMLElement>('[data-ph-status]');
  const noteEl = ph.querySelector<HTMLElement>('[data-ph-note]');
  const retryEl = ph.querySelector<HTMLButtonElement>('[data-ph-retry]');
  if (statusEl) statusEl.textContent = getRouteStatusText(lang, pathname);
  if (noteEl) {
    noteEl.textContent = '';
    noteEl.hidden = true;
  }
  if (retryEl) {
    retryEl.hidden = true;
    retryEl.disabled = false;
  }
}

export function setPlayheadDelayNote(lang: 'en' | 'ru'): void {
  const ph = getEl();
  if (!ph || ph.hidden || ph.getAttribute('data-ph-error') === 'true') return;
  const noteEl = ph.querySelector<HTMLElement>('[data-ph-note]');
  if (!noteEl) return;
  noteEl.textContent =
    lang === 'ru'
      ? 'Сервер запускается после паузы — каталог скоро откроется.'
      : 'Server is waking up — the catalog will appear shortly.';
  noteEl.hidden = false;
}

export function setPlayheadError(options: {
  lang: 'en' | 'ru';
  message: string;
  onRetry: () => void;
}): void {
  const ph = getEl();
  if (!ph) return;
  if (dismissTimer !== null) {
    window.clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  ph.hidden = false;
  ph.removeAttribute('aria-hidden');
  ph.removeAttribute('data-ph-done');
  ph.setAttribute('data-ph-error', 'true');

  const statusEl = ph.querySelector<HTMLElement>('[data-ph-status]');
  const noteEl = ph.querySelector<HTMLElement>('[data-ph-note]');
  const retryEl = ph.querySelector<HTMLButtonElement>('[data-ph-retry]');

  if (statusEl) {
    statusEl.textContent =
      options.lang === 'ru' ? 'Не удалось загрузить каталог' : 'Could not load catalog';
  }
  if (noteEl) {
    noteEl.textContent =
      options.message ||
      (options.lang === 'ru'
        ? 'Проверьте соединение и попробуйте снова.'
        : 'Check your connection and try again.');
    noteEl.hidden = false;
  }
  currentRetryHandler = options.onRetry;
  if (retryEl) {
    retryEl.textContent = options.lang === 'ru' ? 'Повторить' : 'Try again';
    retryEl.disabled = false;
    retryEl.hidden = false;
    if (!retryListenerBound) {
      retryListenerBound = true;
      retryEl.addEventListener('click', () => {
        if (retryEl.disabled || !currentRetryHandler) return;
        retryEl.disabled = true;
        currentRetryHandler();
      });
    }
  }
}

export function dismissPlayhead(): void {
  try {
    sessionStorage.setItem(WARM_SESSION_KEY, '1');
  } catch {
    // ignore storage errors
  }
  const ph = getEl();
  if (!ph || ph.hidden) return;
  ph.removeAttribute('data-ph-error');
  // Immediately release pointer events so buttons underneath are clickable even during fade
  ph.setAttribute('data-ph-done', 'true');
  ph.setAttribute('aria-hidden', 'true');

  const reduced =
    document.documentElement.dataset.motion === 'off' ||
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  if (dismissTimer !== null) {
    window.clearTimeout(dismissTimer);
  }
  if (reduced) {
    ph.hidden = true;
    return;
  }
  dismissTimer = window.setTimeout(() => {
    ph.hidden = true;
    dismissTimer = null;
  }, 170);
}
