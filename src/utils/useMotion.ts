import { useEffect, useState } from 'react';

const preference = 'miray.motion';
const reduced = '(prefers-reduced-motion: reduce)';

function readChoice() {
  try { return localStorage.getItem(preference) === 'off'; }
  catch { return false; }
}

export function useMotion(enabled = true) {
  const [paused, setPaused] = useState(readChoice);
  const [reduce, setReduce] = useState(() => matchMedia(reduced).matches);
  const preset = new URLSearchParams(location.search).get('motion');
  const canAnimate = enabled && !reduce && preset !== 'still';
  const active = canAnimate && !paused;

  useEffect(() => {
    const media = matchMedia(reduced);
    const change = () => setReduce(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.motion = active ? 'on' : 'off';
    window.dispatchEvent(new Event('miray:motion'));
  }, [active]);

  function toggle() {
    try { localStorage.setItem(preference, paused ? 'on' : 'off'); } catch { /* private browsing */ }
    setPaused(!paused);
  }
  return { active, canAnimate, toggle, preset };
}

export function useEntrance(moving: boolean, route: string, ready: boolean) {
  useEffect(() => {
    if (!moving || !ready || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(items => {
      for (const { target, isIntersecting } of items) {
        if (!isIntersecting) continue;
        target.classList.add('is-in-view');
        observer.unobserve(target);
      }
    }, { rootMargin: '0px 0px -3% 0px' });
    document.querySelectorAll('[data-entrance], .miray-app > section:not(.miray-stage), .miray-app > footer')
      .forEach(el => observer.observe(el));
    return () => observer.disconnect();
  }, [moving, route, ready]);
}
