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

/**
 * Generates 12 distinct, high-craft dark underground / cyberpunk / rage / Y2K / chrome / film-grain
 * cover compositions deterministically per beat.
 */
export function buildBespokeCoverSvg({
  title = 'UNTITLED',
  genre = 'Dark Trap',
  bpm = 140,
  musicalKey = 'C Min',
  variantOverride = null,
}) {
  const cleanTitle = escapeXml(String(title).trim().toUpperCase().slice(0, 20));
  const cleanGenre = escapeXml(String(genre).trim().toUpperCase().slice(0, 18));
  const cleanMeta = escapeXml(`${bpm} BPM  /  ${musicalKey}`).toUpperCase();
  const seed = hashString(`${cleanTitle}::${bpm}::${musicalKey}`);
  const variant =
    typeof variantOverride === 'number' && variantOverride >= 0
      ? variantOverride % 12
      : seed % 12;

  const serial = `MRY-${String((seed % 9000) + 1000)}`;
  const accent = '#B9FF38';

  const grainFilter = `
    <filter id="grain">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch"/>
      <feColorMatrix type="saturate" values="0"/>
      <feComponentTransfer><feFuncA type="linear" slope="0.09"/></feComponentTransfer>
    </filter>
    <linearGradient id="chrome" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="35%" stop-color="#A1A1AA"/>
      <stop offset="65%" stop-color="#F4F4F5"/>
      <stop offset="100%" stop-color="#52525B"/>
    </linearGradient>
    <linearGradient id="darkBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#070709"/>
      <stop offset="55%" stop-color="#111116"/>
      <stop offset="100%" stop-color="#060608"/>
    </linearGradient>`;

  let artworkLayer = '';

  switch (variant) {
    case 0: {
      // Acid Radar Grid
      artworkLayer = `
        <rect width="600" height="600" fill="#070709"/>
        <g stroke="rgba(255,255,255,0.06)" stroke-width="1">
          ${Array.from({ length: 11 }, (_, i) => `<line x1="${(i + 1) * 50}" y1="0" x2="${(i + 1) * 50}" y2="600"/><line x1="0" y1="${(i + 1) * 50}" x2="600" y2="${(i + 1) * 50}"/>`).join('')}
        </g>
        <circle cx="300" cy="255" r="165" fill="none" stroke="rgba(185,255,56,0.22)" stroke-width="1.5"/>
        <circle cx="300" cy="255" r="115" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1" stroke-dasharray="6 6"/>
        <circle cx="300" cy="255" r="58" fill="none" stroke="${accent}" stroke-width="2"/>
        <path d="M300 255 L420 140 A165 165 0 0 1 465 255 Z" fill="${accent}" fill-opacity="0.14"/>
        <line x1="120" y1="255" x2="480" y2="255" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>
        <line x1="300" y1="75" x2="300" y2="435" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>
        <circle cx="364" cy="196" r="5" fill="${accent}"/>
        <circle cx="242" cy="304" r="3.5" fill="#FFFFFF"/>`;
      break;
    }
    case 1: {
      // Chrome Y2K Starburst
      artworkLayer = `
        <rect width="600" height="600" fill="url(#darkBg)"/>
        <ellipse cx="300" cy="255" rx="220" ry="68" transform="rotate(-24 300 255)" fill="none" stroke="url(#chrome)" stroke-width="2.5" opacity="0.65"/>
        <ellipse cx="300" cy="255" rx="205" ry="52" transform="rotate(28 300 255)" fill="none" stroke="rgba(185,255,56,0.55)" stroke-width="1.5"/>
        <path d="M300 85 L322 230 L470 255 L322 280 L300 425 L278 280 L130 255 L278 230 Z" fill="url(#chrome)"/>
        <path d="M300 170 L310 245 L385 255 L310 265 L300 340 L290 265 L215 255 L290 245 Z" fill="#070709"/>
        <circle cx="300" cy="255" r="14" fill="${accent}"/>`;
      break;
    }
    case 2: {
      // Cyberpunk Glitch Scanlines
      artworkLayer = `
        <rect width="600" height="600" fill="#08080B"/>
        <g opacity="0.22" fill="#FFFFFF">
          ${Array.from({ length: 24 }, (_, i) => `<rect x="0" y="${i * 25}" width="600" height="1"/>`).join('')}
        </g>
        <rect x="75" y="130" width="380" height="44" fill="#18181F" stroke="rgba(255,255,255,0.2)"/>
        <rect x="135" y="186" width="390" height="58" fill="#14141A" stroke="${accent}" stroke-opacity="0.7"/>
        <rect x="55" y="256" width="420" height="46" fill="#1C1C24"/>
        <rect x="155" y="314" width="330" height="32" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-width="1.5"/>
        <rect x="92" y="142" width="120" height="8" fill="${accent}"/>
        <rect x="380" y="274" width="76" height="8" fill="#FFFFFF"/>
        <text x="155" y="226" fill="url(#chrome)" font-family="system-ui,sans-serif" font-size="38" font-weight="800" letter-spacing="8" opacity="0.9">${cleanTitle.slice(0, 10)}</text>`;
      break;
    }
    case 3: {
      // Dark Underground Brutalist Poster
      artworkLayer = `
        <rect width="600" height="600" fill="#09090B"/>
        <rect x="32" y="32" width="536" height="536" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1.5"/>
        <rect x="32" y="32" width="536" height="56" fill="#141418"/>
        <text x="52" y="67" fill="${accent}" font-family="monospace" font-size="16" font-weight="700" letter-spacing="4">UNDERGROUND ARCHIVE // ${serial}</text>
        <text x="48" y="218" fill="rgba(255,255,255,0.08)" font-family="system-ui,sans-serif" font-size="122" font-weight="900" letter-spacing="-4">${cleanTitle.slice(0, 7)}</text>
        <text x="48" y="330" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="1.5" font-family="system-ui,sans-serif" font-size="108" font-weight="900" letter-spacing="-3">${cleanTitle.slice(0, 7)}</text>
        <rect x="48" y="370" width="220" height="10" fill="${accent}"/>`;
      break;
    }
    case 4: {
      // Distorted Horizon Topographic Waves
      const lines = Array.from({ length: 14 }, (_, i) => {
        const y = 120 + i * 22;
        const amp = 14 + (i % 4) * 11;
        const phase = (seed % 7) + i * 0.45;
        const pts = [];
        for (let x = 30; x <= 570; x += 30) {
          const dy = Math.sin(x * 0.018 + phase) * amp * Math.sin(((x - 30) / 540) * Math.PI);
          pts.push(`${x},${(y - dy).toFixed(1)}`);
        }
        const isAccent = i === 6 || i === 11;
        return `<polyline fill="none" stroke="${isAccent ? accent : 'rgba(255,255,255,0.28)'}" stroke-width="${isAccent ? 2.2 : 1.2}" points="${pts.join(' ')}"/>`;
      }).join('');
      artworkLayer = `
        <rect width="600" height="600" fill="#070709"/>
        ${lines}`;
      break;
    }
    case 5: {
      // Vinyl Groove Monolith
      const grooves = Array.from({ length: 16 }, (_, i) => {
        const r = 72 + i * 11;
        return `<circle cx="300" cy="250" r="${r}" fill="none" stroke="${i % 5 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)'}" stroke-width="1"/>`;
      }).join('');
      artworkLayer = `
        <rect width="600" height="600" fill="#070709"/>
        <circle cx="300" cy="250" r="245" fill="#0E0E12" stroke="rgba(255,255,255,0.14)" stroke-width="2"/>
        ${grooves}
        <path d="M300 250 L110 110 A245 245 0 0 1 215 20 Z" fill="#FFFFFF" opacity="0.06"/>
        <path d="M300 250 L490 390 A245 245 0 0 1 385 480 Z" fill="#FFFFFF" opacity="0.05"/>
        <circle cx="300" cy="250" r="64" fill="#141418" stroke="${accent}" stroke-width="2.5"/>
        <circle cx="300" cy="250" r="14" fill="#070709" stroke="#FFFFFF" stroke-width="2"/>
        <text x="300" y="232" text-anchor="middle" fill="${accent}" font-family="monospace" font-size="11" font-weight="700" letter-spacing="3">MIRAY</text>`;
      break;
    }
    case 6: {
      // Industrial Barcode / Archive
      const bars = Array.from({ length: 42 }, (_, i) => {
        const w = ((seed + i * 17) % 3 === 0) ? 7 : ((seed + i * 13) % 2 === 0) ? 3 : 1.5;
        const x = 64 + i * 11.4;
        const isLime = i === 12 || i === 29;
        return `<rect x="${x.toFixed(1)}" y="110" width="${w}" height="${i % 7 === 0 ? 275 : 240}" fill="${isLime ? accent : 'rgba(255,255,255,0.78)'}"/>`;
      }).join('');
      artworkLayer = `
        <rect width="600" height="600" fill="#08080A"/>
        <rect x="44" y="80" width="512" height="330" fill="#101014" stroke="rgba(255,255,255,0.14)"/>
        ${bars}
        <text x="64" y="392" fill="#A1A1AA" font-family="monospace" font-size="14" letter-spacing="6">${serial} // ${bpm} // ${cleanGenre.slice(0, 8)}</text>`;
      break;
    }
    case 7: {
      // Halftone Rage Prism
      artworkLayer = `
        <rect width="600" height="600" fill="#070709"/>
        <polygon points="300,60 510,380 90,380" fill="#131318" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
        <polygon points="300,115 460,360 140,360" fill="none" stroke="${accent}" stroke-width="2"/>
        <polygon points="300,60 365,380 235,380" fill="url(#chrome)" opacity="0.16"/>
        <line x1="40" y1="295" x2="560" y2="175" stroke="${accent}" stroke-width="2.5" opacity="0.85"/>
        <line x1="40" y1="308" x2="560" y2="188" stroke="#FFFFFF" stroke-width="1" opacity="0.45"/>`;
      break;
    }
    case 8: {
      // Dark Futuristic HUD Spectrum
      const spec = Array.from({ length: 28 }, (_, i) => {
        const h = 36 + (((seed >> (i % 16)) + i * 37) % 190);
        const x = 66 + i * 17;
        const highlight = i === 9 || i === 18 || i === 22;
        return `<rect x="${x}" y="${350 - h}" width="10" height="${h}" rx="2" fill="${highlight ? accent : 'rgba(255,255,255,0.28)'}"/>`;
      }).join('');
      artworkLayer = `
        <rect width="600" height="600" fill="#07070A"/>
        <path d="M44 90 L44 44 L90 44 M510 44 L556 44 L556 90 M44 375 L44 420 L90 420 M510 420 L556 420 L556 375" fill="none" stroke="${accent}" stroke-width="2"/>
        <text x="66" y="76" fill="#A1A1AA" font-family="monospace" font-size="13" letter-spacing="3">SIGNAL LOCK // ${bpm} BPM</text>
        ${spec}
        <line x1="66" y1="362" x2="534" y2="362" stroke="rgba(255,255,255,0.18)" stroke-width="1"/>`;
      break;
    }
    case 9: {
      // Kinetic Soundwave Pillars
      const pillars = Array.from({ length: 19 }, (_, i) => {
        const dist = Math.abs(i - 9);
        const h = Math.max(28, 250 - dist * 22 + (((seed + i * 29) % 55) - 25));
        const x = 70 + i * 25;
        const y = 248 - h / 2;
        return `<rect x="${x}" y="${y.toFixed(1)}" width="12" height="${h.toFixed(1)}" rx="6" fill="${i === 9 ? accent : 'url(#chrome)'}" opacity="${i === 9 ? 1 : 0.72}"/>`;
      }).join('');
      artworkLayer = `
        <rect width="600" height="600" fill="url(#darkBg)"/>
        <circle cx="300" cy="248" r="195" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
        ${pillars}`;
      break;
    }
    case 10: {
      // Optical Moiré Rings
      const ringsA = Array.from({ length: 11 }, (_, i) => `<circle cx="265" cy="235" r="${35 + i * 19}" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.3"/>`).join('');
      const ringsB = Array.from({ length: 11 }, (_, i) => `<circle cx="335" cy="265" r="${35 + i * 19}" fill="none" stroke="${i % 3 === 0 ? accent : 'rgba(185,255,56,0.26)'}" stroke-width="1.2"/>`).join('');
      artworkLayer = `
        <rect width="600" height="600" fill="#070709"/>
        ${ringsA}
        ${ringsB}`;
      break;
    }
    default: {
      // Noir Film Contact Sheet
      const sprockets = Array.from({ length: 10 }, (_, i) => `<rect x="${42 + i * 54}" y="42" width="28" height="16" rx="3" fill="#1B1B22"/><rect x="${42 + i * 54}" y="400" width="28" height="16" rx="3" fill="#1B1B22"/>`).join('');
      artworkLayer = `
        <rect width="600" height="600" fill="#08080A"/>
        <rect x="26" y="28" width="548" height="402" rx="8" fill="#0E0E12" stroke="rgba(255,255,255,0.14)"/>
        ${sprockets}
        <rect x="46" y="76" width="508" height="306" fill="#070709" stroke="rgba(255,255,255,0.12)"/>
        <circle cx="300" cy="229" r="110" fill="none" stroke="url(#chrome)" stroke-width="2"/>
        <line x1="160" y1="229" x2="440" y2="229" stroke="${accent}" stroke-width="2"/>
        <text x="300" y="220" text-anchor="middle" fill="#FFFFFF" font-family="monospace" font-size="14" letter-spacing="5">35MM // ${serial}</text>`;
      break;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">
  <defs>${grainFilter}</defs>
  ${artworkLayer}
  <rect width="600" height="600" filter="url(#grain)" opacity="0.55"/>
  <rect x="0" y="446" width="600" height="154" fill="#070709" fill-opacity="0.86"/>
  <line x1="40" y1="450" x2="560" y2="450" stroke="rgba(255,255,255,0.14)" stroke-width="1"/>
  <text x="40" y="508" fill="#FFFFFF" font-family="Space Grotesk, system-ui, -apple-system, sans-serif" font-size="38" font-weight="700" letter-spacing="1.5">${cleanTitle}</text>
  <text x="40" y="544" fill="#B9FF38" font-family="JetBrains Mono, monospace" font-size="15" font-weight="600" letter-spacing="2">${cleanMeta}</text>
  <text x="560" y="544" text-anchor="end" fill="#A1A1AA" font-family="JetBrains Mono, monospace" font-size="13" letter-spacing="2">${cleanGenre}</text>
  <text x="40" y="576" fill="#71717A" font-family="JetBrains Mono, monospace" font-size="11" letter-spacing="3">MIRAY STORE  •  ${serial}</text>
</svg>`;
}

/**
 * Returns true if a beat's stored coverUrl looks like one of our legacy uniform auto-generated SVG covers.
 * Real custom uploaded artwork (WebP, PNG, JPG) is ALWAYS preserved untouched.
 */
export function isLegacyAutoCoverUrl(url) {
  if (!url) return true;
  const s = String(url).toLowerCase();
  return s.endsWith('.svg') && (s.includes('/covers/') || s.includes('/demo-'));
}
