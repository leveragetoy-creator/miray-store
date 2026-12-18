import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const filePath = path.resolve(__dirname, '../src/i18n/translations.ts');
const source = fs.readFileSync(filePath, 'utf8');

// Extract the TRANSLATIONS object cleanly by stripping TS annotations
const jsCode = source
  .replace(/export\s+type\s+Language\s*=\s*[^;]+;/g, '')
  .replace(/export\s+const\s+TRANSLATIONS\s*=/g, 'const TRANSLATIONS =')
  .replace(/\s+as\s+const\s*;/g, ';') + '\nreturn TRANSLATIONS;';

const TRANSLATIONS = new Function(jsCode)();

function collectKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v, full));
    } else {
      keys.push([full, v]);
    }
  }
  return keys;
}

const enEntries = new Map(collectKeys(TRANSLATIONS.en));
const ruEntries = new Map(collectKeys(TRANSLATIONS.ru));

let errors = 0;
for (const [k, v] of enEntries) {
  if (!ruEntries.has(k)) {
    console.error(`MISSING in ru: ${k}`);
    errors++;
  }
  if (typeof v !== 'string' || !v.trim()) {
    console.error(`EMPTY in en: ${k}`);
    errors++;
  }
}
for (const [k, v] of ruEntries) {
  if (!enEntries.has(k)) {
    console.error(`EXTRA in ru (missing in en): ${k}`);
    errors++;
  }
  if (typeof v !== 'string' || !v.trim()) {
    console.error(`EMPTY in ru: ${k}`);
    errors++;
  }
}

if (errors > 0) {
  console.error(`\ni18n check FAILED with ${errors} error(s).`);
  process.exit(1);
}
console.log(`i18n check PASSED: ${enEntries.size} EN keys === ${ruEntries.size} RU keys (0 missing, 0 empty).`);
