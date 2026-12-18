function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function slugifyBeatTitle(title, fallbackId = '') {
  const base = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  if (base) return base;
  return `beat-${String(fallbackId || 'track').slice(0, 8).toLowerCase()}`;
}

const TITLE_CONCEPT_MAP = {
  'so-spacy': 'black_hole',
  'str3m1ng': 'glitch_typo',
  'sniper': 'optical_reticle',
  'moving': 'night_city',
  'drops': 'liquid_chrome',
  'eva': 'cyber_sculpture',
  'cct': 'cctv_hud',
  'looks': 'green_eye',
  'cluj-napoca': 'gothic_arch',
  'layer': 'layered_geo',
  'x-man': 'metallic_x',
  'zan': 'neon_figure',
};

const ALL_CONCEPTS = [
  'black_hole',
  'glitch_typo',
  'optical_reticle',
  'night_city',
  'liquid_chrome',
  'cyber_sculpture',
  'cctv_hud',
  'green_eye',
  'gothic_arch',
  'layered_geo',
  'metallic_x',
  'neon_figure',
];

/**
 * Generates bespoke 1:1 (1200x1200 viewBox) high-craft SVG cover art for each MIRAY beat.
 * Every one of the 12 existing beats receives its own dedicated visual concept.
 */
export function buildBespokeCoverSvg({
  title = 'UNTITLED',
  genre = 'Dark Trap',
  bpm = 140,
  musicalKey = 'C Min',
  variantOverride = null,
}) {
  const rawTitle = String(title || 'UNTITLED').trim();
  const slug = slugifyBeatTitle(rawTitle);
  const cleanTitle = escapeXml(rawTitle.toUpperCase().slice(0, 20));
  const cleanGenre = escapeXml(String(genre || 'Dark Trap').trim().toUpperCase().slice(0, 18));
  const cleanMeta = escapeXml(`${bpm} BPM  /  ${musicalKey}`).toUpperCase();
  const seed = hashString(`${cleanTitle}::${bpm}::${musicalKey}`);
  const serial = `MRY-${String((seed % 9000) + 1000)}`;
  const accent = '#B9FF38';

  let concept = TITLE_CONCEPT_MAP[slug];
  if (!concept) {
    const idx =
      typeof variantOverride === 'number' && variantOverride >= 0
        ? variantOverride % ALL_CONCEPTS.length
        : seed % ALL_CONCEPTS.length;
    concept = ALL_CONCEPTS[idx];
  }

  let artwork = '';

  switch (concept) {
    case 'black_hole': {
      // SO SPACY — Black hole & cosmic space
      const stars = Array.from({ length: 46 }, (_, i) => {
        const sx = ((seed * (i + 3) * 37) % 1120) + 40;
        const sy = ((seed * (i + 7) * 53) % 920) + 40;
        const r = i % 7 === 0 ? 2.8 : i % 3 === 0 ? 1.8 : 1.1;
        const op = i % 5 === 0 ? 0.85 : 0.35;
        return `<circle cx="${sx}" cy="${sy}" r="${r}" fill="${i % 11 === 0 ? accent : '#FFFFFF'}" opacity="${op}"/>`;
      }).join('');
      artwork = `
        <rect width="1200" height="1200" fill="#050508"/>
        <radialGradient id="spacyGlow" cx="50%" cy="44%" r="48%">
          <stop offset="0%" stop-color="#000000"/>
          <stop offset="36%" stop-color="#000000"/>
          <stop offset="46%" stop-color="${accent}" stop-opacity="0.45"/>
          <stop offset="62%" stop-color="#1E2B14" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="#050508" stop-opacity="0"/>
        </radialGradient>
        <rect width="1200" height="1200" fill="url(#spacyGlow)"/>
        ${stars}
        <ellipse cx="600" cy="520" rx="470" ry="118" transform="rotate(-14 600 520)" fill="none" stroke="${accent}" stroke-width="4" opacity="0.72"/>
        <ellipse cx="600" cy="520" rx="390" ry="92" transform="rotate(-14 600 520)" fill="none" stroke="#FFFFFF" stroke-width="1.8" opacity="0.36"/>
        <ellipse cx="600" cy="520" rx="520" ry="145" transform="rotate(-14 600 520)" fill="none" stroke="rgba(185,255,56,0.22)" stroke-width="2" stroke-dasharray="18 14"/>
        <circle cx="600" cy="520" r="176" fill="#020203" stroke="${accent}" stroke-width="3.5"/>
        <circle cx="600" cy="520" r="192" fill="none" stroke="#FFFFFF" stroke-width="1.2" opacity="0.35"/>
        <path d="M160 590 Q600 410 1040 450" fill="none" stroke="${accent}" stroke-width="3" opacity="0.65"/>`;
      break;
    }

    case 'glitch_typo': {
      // STR3M1NG — Digital glitches & distorted typography
      const scanlines = Array.from({ length: 48 }, (_, i) =>
        `<rect x="0" y="${i * 25}" width="1200" height="1.5" fill="#FFFFFF" opacity="0.06"/>`
      ).join('');
      artwork = `
        <rect width="1200" height="1200" fill="#07070B"/>
        ${scanlines}
        <rect x="90" y="210" width="840" height="92" fill="#13131A" stroke="rgba(255,255,255,0.16)"/>
        <rect x="210" y="324" width="900" height="118" fill="#10130E" stroke="${accent}" stroke-width="2.5"/>
        <rect x="70" y="468" width="940" height="106" fill="#171720"/>
        <rect x="170" y="600" width="760" height="72" fill="${accent}" fill-opacity="0.14" stroke="${accent}" stroke-width="2"/>
        <text x="130" y="284" fill="rgba(255,255,255,0.2)" font-family="monospace" font-size="78" font-weight="900" letter-spacing="14">${cleanTitle.slice(0, 9)}</text>
        <text x="234" y="408" fill="${accent}" font-family="system-ui,sans-serif" font-size="88" font-weight="900" letter-spacing="10" opacity="0.32">${cleanTitle.slice(0, 9)}</text>
        <text x="224" y="404" fill="#FFFFFF" font-family="system-ui,sans-serif" font-size="88" font-weight="900" letter-spacing="10">${cleanTitle.slice(0, 9)}</text>
        <text x="110" y="544" fill="none" stroke="#FFFFFF" stroke-width="2" font-family="system-ui,sans-serif" font-size="84" font-weight="900" letter-spacing="12" opacity="0.6">${cleanTitle.slice(0, 9)}</text>
        <rect x="220" y="366" width="740" height="12" fill="#07070B"/>
        <rect x="140" y="624" width="180" height="16" fill="${accent}"/>
        <rect x="860" y="492" width="110" height="12" fill="${accent}"/>`;
      break;
    }

    case 'optical_reticle': {
      // SNIPER — Abstract optical sniper reticle grid
      const ticks = Array.from({ length: 16 }, (_, i) => {
        const d = (i + 1) * 26;
        return `
          <line x1="${600 - d}" y1="508" x2="${600 - d}" y2="532" stroke="rgba(255,255,255,0.4)" stroke-width="2"/>
          <line x1="${600 + d}" y1="508" x2="${600 + d}" y2="532" stroke="rgba(255,255,255,0.4)" stroke-width="2"/>
          <line x1="588" y1="${520 - d}" x2="612" y2="${520 - d}" stroke="rgba(255,255,255,0.4)" stroke-width="2"/>
          <line x1="588" y1="${520 + d}" x2="612" y2="${520 + d}" stroke="rgba(255,255,255,0.4)" stroke-width="2"/>`;
      }).join('');
      artwork = `
        <rect width="1200" height="1200" fill="#060708"/>
        <g stroke="rgba(255,255,255,0.05)" stroke-width="1.5">
          ${Array.from({ length: 11 }, (_, i) => `<line x1="${(i + 1) * 100}" y1="0" x2="${(i + 1) * 100}" y2="1200"/><line x1="0" y1="${(i + 1) * 100}" x2="1200" y2="${(i + 1) * 100}"/>`).join('')}
        </g>
        <circle cx="600" cy="520" r="390" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="3"/>
        <circle cx="600" cy="520" r="320" fill="none" stroke="${accent}" stroke-width="2" stroke-dasharray="14 14" opacity="0.7"/>
        <circle cx="600" cy="520" r="190" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="2"/>
        <circle cx="600" cy="520" r="56" fill="none" stroke="${accent}" stroke-width="4"/>
        <line x1="120" y1="520" x2="1080" y2="520" stroke="rgba(255,255,255,0.35)" stroke-width="2"/>
        <line x1="600" y1="80" x2="600" y2="960" stroke="rgba(255,255,255,0.35)" stroke-width="2"/>
        ${ticks}
        <circle cx="600" cy="520" r="10" fill="${accent}"/>
        <path d="M180 180 H260 M180 180 V260 M1020 180 H940 M1020 180 V260 M180 860 H260 M180 860 V780 M1020 860 H940 M1020 860 V780" stroke="${accent}" stroke-width="4" fill="none"/>`;
      break;
    }

    case 'night_city': {
      // MOVING — Night city with long-exposure light trails
      const buildings = [
        [60, 260, 120], [190, 170, 110], [310, 310, 95], [420, 130, 135],
        [570, 220, 115], [700, 150, 145], [860, 280, 110], [980, 190, 140],
      ];
      const skyline = buildings
        .map(([x, y, w], idx) => {
          const wins = Array.from({ length: 6 }, (_, r) =>
            `<rect x="${x + 18}" y="${y + 30 + r * 42}" width="${w - 36}" height="8" fill="${(idx + r) % 4 === 0 ? accent : 'rgba(255,255,255,0.16)'}"/>`
          ).join('');
          return `<rect x="${x}" y="${y}" width="${w}" height="${700 - y}" fill="#0F1016" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>${wins}`;
        })
        .join('');
      artwork = `
        <rect width="1200" height="1200" fill="#06070B"/>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#050609"/>
          <stop offset="60%" stop-color="#11151B"/>
          <stop offset="100%" stop-color="#060709"/>
        </linearGradient>
        <rect width="1200" height="720" fill="url(#sky)"/>
        ${skyline}
        <rect x="0" y="680" width="1200" height="520" fill="#07080B"/>
        <path d="M-40 940 C280 790 540 740 600 680 C660 740 920 790 1240 940" fill="none" stroke="${accent}" stroke-width="7" opacity="0.85"/>
        <path d="M-40 880 C300 770 530 725 600 680 C670 725 900 770 1240 880" fill="none" stroke="#FFFFFF" stroke-width="3.5" opacity="0.55"/>
        <path d="M-40 1010 C320 820 550 755 600 680 C650 755 880 820 1240 1010" fill="none" stroke="${accent}" stroke-width="3" opacity="0.4"/>
        <line x1="600" y1="680" x2="600" y2="1050" stroke="rgba(255,255,255,0.22)" stroke-width="3" stroke-dasharray="28 24"/>`;
      break;
    }

    case 'liquid_chrome': {
      // DROPS — Liquid chrome blobs & reflective ripples
      artwork = `
        <rect width="1200" height="1200" fill="#070709"/>
        <radialGradient id="chromeBall" cx="35%" cy="30%" r="68%">
          <stop offset="0%" stop-color="#FFFFFF"/>
          <stop offset="28%" stop-color="#D4D4D8"/>
          <stop offset="56%" stop-color="#3F3F46"/>
          <stop offset="78%" stop-color="#18181B"/>
          <stop offset="92%" stop-color="${accent}" stop-opacity="0.7"/>
          <stop offset="100%" stop-color="#09090B"/>
        </radialGradient>
        <ellipse cx="600" cy="790" rx="440" ry="96" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="3"/>
        <ellipse cx="600" cy="790" rx="310" ry="64" fill="none" stroke="${accent}" stroke-width="2.5" opacity="0.65"/>
        <ellipse cx="600" cy="790" rx="180" ry="34" fill="none" stroke="#FFFFFF" stroke-width="2" opacity="0.45"/>
        <path d="M600 130 C710 320 830 450 830 580 C830 715 728 800 600 800 C472 800 370 715 370 580 C370 450 490 320 600 130 Z" fill="url(#chromeBall)" stroke="rgba(255,255,255,0.45)" stroke-width="3"/>
        <circle cx="885" cy="410" r="76" fill="url(#chromeBall)" stroke="rgba(255,255,255,0.35)" stroke-width="2"/>
        <circle cx="315" cy="480" r="52" fill="url(#chromeBall)" stroke="${accent}" stroke-width="2"/>
        <circle cx="775" cy="240" r="28" fill="${accent}" opacity="0.85"/>`;
      break;
    }

    case 'cyber_sculpture': {
      // EVA — Futuristic digital wire-frame sculpture bust
      const rings = Array.from({ length: 13 }, (_, i) => {
        const y = 190 + i * 44;
        const rx = i < 6 ? 130 + i * 24 : 265 - (i - 6) * 26;
        return `<ellipse cx="600" cy="${y}" rx="${Math.max(70, rx)}" ry="${Math.max(18, Math.round(rx * 0.22))}" fill="none" stroke="${i === 4 || i === 5 ? accent : 'rgba(255,255,255,0.28)'}" stroke-width="${i === 4 ? 3.5 : 1.8}"/>`;
      }).join('');
      artwork = `
        <rect width="1200" height="1200" fill="#07070A"/>
        <path d="M430 880 L470 670 L390 420 L480 180 L600 140 L720 180 L810 420 L730 670 L770 880 Z" fill="#111118" stroke="rgba(255,255,255,0.24)" stroke-width="3"/>
        ${rings}
        <path d="M445 380 L600 415 L755 380 L710 445 L600 465 L490 445 Z" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-width="3"/>
        <line x1="600" y1="140" x2="600" y2="880" stroke="rgba(185,255,56,0.35)" stroke-width="2" stroke-dasharray="10 10"/>`;
      break;
    }

    case 'cctv_hud': {
      // CCT — Security CCTV camera monitor aesthetic
      const noise = Array.from({ length: 30 }, (_, i) =>
        `<rect x="0" y="${i * 40}" width="1200" height="2" fill="#FFFFFF" opacity="0.06"/>`
      ).join('');
      artwork = `
        <rect width="1200" height="1200" fill="#060807"/>
        ${noise}
        <rect x="64" y="64" width="1072" height="1072" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="2.5"/>
        <path d="M110 170 V110 H170 M1090 170 V110 H1030 M110 830 V890 H170 M1090 830 V890 H1030" fill="none" stroke="${accent}" stroke-width="5"/>
        <circle cx="150" cy="154" r="14" fill="#EF4444"/>
        <text x="180" y="165" fill="#FFFFFF" font-family="monospace" font-size="30" font-weight="800" letter-spacing="4">REC // CAM-04</text>
        <text x="820" y="165" fill="${accent}" font-family="monospace" font-size="28" font-weight="700" letter-spacing="3">23:59:48:12</text>
        <rect x="330" y="290" width="540" height="420" fill="rgba(185,255,56,0.05)" stroke="${accent}" stroke-width="3" stroke-dasharray="22 14"/>
        <text x="355" y="335" fill="${accent}" font-family="monospace" font-size="24" font-weight="700">SUBJECT TRACKED [99.4%]</text>
        <circle cx="600" cy="500" r="120" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="2"/>
        <line x1="520" y1="500" x2="680" y2="500" stroke="${accent}" stroke-width="3"/>
        <line x1="600" y1="420" x2="600" y2="580" stroke="${accent}" stroke-width="3"/>`;
      break;
    }

    case 'green_eye': {
      // LOOKS — Abstract piercing acid-green eye
      const irisRays = Array.from({ length: 24 }, (_, i) => {
        const ang = (i * 15 * Math.PI) / 180;
        const x1 = 600 + Math.cos(ang) * 76;
        const y1 = 500 + Math.sin(ang) * 76;
        const x2 = 600 + Math.cos(ang) * 165;
        const y2 = 500 + Math.sin(ang) * 165;
        return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${accent}" stroke-width="${i % 2 === 0 ? 3 : 1.5}" opacity="0.72"/>`;
      }).join('');
      artwork = `
        <rect width="1200" height="1200" fill="#060708"/>
        <path d="M110 500 Q600 130 1090 500 Q600 870 110 500 Z" fill="#0E120C" stroke="#FFFFFF" stroke-width="5"/>
        <path d="M190 500 Q600 220 1010 500 Q600 780 190 500 Z" fill="#090D08" stroke="${accent}" stroke-width="3" opacity="0.75"/>
        <circle cx="600" cy="500" r="174" fill="#13220B" stroke="${accent}" stroke-width="5"/>
        ${irisRays}
        <circle cx="600" cy="500" r="74" fill="#040505" stroke="#FFFFFF" stroke-width="3"/>
        <circle cx="634" cy="466" r="22" fill="#FFFFFF" opacity="0.9"/>
        <circle cx="568" cy="534" r="9" fill="${accent}"/>`;
      break;
    }

    case 'gothic_arch': {
      // CLUJ NAPOCA — Dark gothic / brutalist urban architecture
      artwork = `
        <rect width="1200" height="1200" fill="#07070A"/>
        <radialGradient id="moonGlow" cx="50%" cy="28%" r="42%">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#07070A" stop-opacity="0"/>
        </radialGradient>
        <rect width="1200" height="1200" fill="url(#moonGlow)"/>
        <circle cx="600" cy="270" r="96" fill="none" stroke="${accent}" stroke-width="3" opacity="0.7"/>
        <path d="M140 940 V440 L260 220 L380 440 V940 Z" fill="#101016" stroke="rgba(255,255,255,0.22)" stroke-width="3"/>
        <path d="M820 940 V440 L940 220 L1060 440 V940 Z" fill="#101016" stroke="rgba(255,255,255,0.22)" stroke-width="3"/>
        <path d="M350 940 V380 L600 110 L850 380 V940 Z" fill="#14141B" stroke="#FFFFFF" stroke-width="3.5"/>
        <path d="M475 940 V540 Q600 340 725 540 V940 Z" fill="#07070A" stroke="${accent}" stroke-width="4"/>
        <path d="M525 940 V580 Q600 440 675 580 V940 Z" fill="none" stroke="rgba(255,255,255,0.32)" stroke-width="2"/>
        <line x1="600" y1="110" x2="600" y2="940" stroke="rgba(185,255,56,0.35)" stroke-width="2"/>`;
      break;
    }

    case 'layered_geo': {
      // LAYER — Multi-layered isometric geometric stacked structure
      const planes = Array.from({ length: 7 }, (_, i) => {
        const y = 760 - i * 82;
        const isLime = i === 3 || i === 6;
        return `
          <polygon points="600,${y - 120} 960,${y} 600,${y + 120} 240,${y}" fill="${isLime ? 'rgba(185,255,56,0.12)' : 'rgba(20,20,26,0.88)'}" stroke="${isLime ? accent : 'rgba(255,255,255,0.32)'}" stroke-width="${isLime ? 4 : 2.2}"/>`;
      }).join('');
      artwork = `
        <rect width="1200" height="1200" fill="#070709"/>
        <line x1="600" y1="80" x2="600" y2="940" stroke="rgba(255,255,255,0.12)" stroke-width="2" stroke-dasharray="12 12"/>
        ${planes}
        <circle cx="600" cy="268" r="14" fill="${accent}"/>`;
      break;
    }

    case 'metallic_x': {
      // X-MAN — Heavy brushed metallic chrome X emblem
      artwork = `
        <rect width="1200" height="1200" fill="#07070A"/>
        <linearGradient id="metalX" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#FFFFFF"/>
          <stop offset="28%" stop-color="#A1A1AA"/>
          <stop offset="52%" stop-color="#F4F4F5"/>
          <stop offset="76%" stop-color="#3F3F46"/>
          <stop offset="100%" stop-color="#E4E4E7"/>
        </linearGradient>
        <circle cx="600" cy="510" r="390" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>
        <circle cx="600" cy="510" r="340" fill="none" stroke="${accent}" stroke-width="2" stroke-dasharray="16 12" opacity="0.6"/>
        <polygon points="270,190 420,190 600,415 780,190 930,190 680,510 930,830 780,830 600,605 420,830 270,830 520,510" fill="url(#metalX)" stroke="#FFFFFF" stroke-width="3"/>
        <polygon points="340,220 400,220 600,470 800,220 860,220 635,510 860,800 800,800 600,550 400,800 340,800 565,510" fill="#0B0B0F" stroke="${accent}" stroke-width="3"/>
        <circle cx="600" cy="510" r="24" fill="${accent}"/>`;
      break;
    }

    case 'neon_figure':
    default: {
      // ZAN — Dark abstract silhouette figure with glowing neon contour
      artwork = `
        <rect width="1200" height="1200" fill="#060609"/>
        <radialGradient id="zanAura" cx="50%" cy="48%" r="44%">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.28"/>
          <stop offset="65%" stop-color="${accent}" stop-opacity="0.06"/>
          <stop offset="100%" stop-color="#060609" stop-opacity="0"/>
        </radialGradient>
        <rect width="1200" height="1200" fill="url(#zanAura)"/>
        <path d="M600 175 C675 175 720 230 715 310 C710 365 685 405 660 425 L845 535 L890 890 L310 890 L355 535 L540 425 C515 405 490 365 485 310 C480 230 525 175 600 175 Z" fill="#09090D" stroke="${accent}" stroke-width="6"/>
        <path d="M600 205 C655 205 690 245 686 305 C682 350 660 385 640 402 L805 505 L842 865 L358 865 L395 505 L560 402 C540 385 518 350 514 305 C510 245 545 205 600 205 Z" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
        <path d="M530 300 L670 300" stroke="${accent}" stroke-width="8" stroke-linecap="round"/>
        <path d="M220 890 H980" stroke="${accent}" stroke-width="3" opacity="0.5"/>`;
      break;
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 1200 1200">
  <defs>
    <filter id="grain">
      <feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="2" stitchTiles="stitch"/>
      <feColorMatrix type="saturate" values="0"/>
      <feComponentTransfer><feFuncA type="linear" slope="0.07"/></feComponentTransfer>
    </filter>
    <linearGradient id="bottomFade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#070709" stop-opacity="0"/>
      <stop offset="68%" stop-color="#070709" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="#070709" stop-opacity="0.96"/>
    </linearGradient>
  </defs>
  ${artwork}
  <rect x="0" y="740" width="1200" height="460" fill="url(#bottomFade)"/>
  <rect width="1200" height="1200" filter="url(#grain)" opacity="0.75"/>
  <rect x="2" y="2" width="1196" height="1196" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="4"/>
  <text x="72" y="1064" fill="#FFFFFF" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="68" font-weight="800" letter-spacing="4">${cleanTitle}</text>
  <text x="72" y="1126" fill="${accent}" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="28" font-weight="700" letter-spacing="4">${cleanMeta}</text>
  <text x="1128" y="1126" text-anchor="end" fill="#A1A1AA" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="24" letter-spacing="3">${cleanGenre}</text>
  <text x="1128" y="88" text-anchor="end" fill="rgba(255,255,255,0.42)" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="22" letter-spacing="4">MIRAY // ${serial}</text>
</svg>`;
}

/**
 * Returns true if the stored coverUrl is a legacy auto-generated identical SVG cover.
 */
export function isLegacyAutoCoverUrl(coverUrl) {
  if (!coverUrl) return true;
  const clean = String(coverUrl).toLowerCase();
  return clean.includes('/cover-') && clean.endsWith('.svg');
}
