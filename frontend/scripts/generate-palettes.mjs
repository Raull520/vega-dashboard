/**
 * generate-palettes.mjs
 * ---------------------------------------------------------------------------
 * Responsabilidad: generar los temas de color de Vega a partir de los juegos de
 * 6 tonos definidos en NEW_PALETTES y ADDED_PALETTES. Escribe la metadata en
 * `src/utils/palettes.js` y los bloques `[data-theme="<paleta>-<modo>"]` entre
 * los marcadores `@generated:palettes` de `src/style.css`, verificando contraste
 * (WCAG) para texto y acentos.
 *
 * Uso: `npm run generate:palettes` (desde frontend/).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Rutas relativas al propio script, para que funcione en cualquier maquina.
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND = path.resolve(SCRIPT_DIR, '..');
const CSS_FILE = path.join(FRONTEND, 'src', 'style.css');
const JS_FILE = path.join(FRONTEND, 'src', 'utils', 'palettes.js');

// ---------------------------------------------------------------- color math
const hexToRgb = (hex) => {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
const rgbToHex = (rgb) =>
  '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const srgb = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const lum = (hex) => { const [r, g, b] = hexToRgb(hex); return 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b); };
const contrast = (a, b) => { const l1 = lum(a), l2 = lum(b); const hi = Math.max(l1, l2), lo = Math.min(l1, l2); return (hi + 0.05) / (lo + 0.05); };
const rgbToHsl = ([r, g, b]) => {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return { h, s, l };
};
const hslToRgb = ({ h, s, l }) => {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hk = (t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  return [hk(h + 1 / 3) * 255, hk(h) * 255, hk(h - 1 / 3) * 255];
};
const hsl = (hex) => rgbToHsl(hexToRgb(hex));
const fromHsl = (h, s, l) => rgbToHex(hslToRgb({ h, s, l }));
const setL = (hex, l) => fromHsl(hsl(hex).h, hsl(hex).s, Math.max(0, Math.min(1, l)));
const setS = (hex, s) => fromHsl(hsl(hex).h, Math.max(0, Math.min(1, s)), hsl(hex).l);
const mix = (a, b, t) => { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex(A.map((v, i) => v + (B[i] - v) * t)); };
// Ajusta la luminosidad de `fg` hasta alcanzar `target` de contraste contra `bg`.
function reachContrast(bg, fg, target) {
  const bgLight = lum(bg) > 0.5;
  const step = bgLight ? -0.025 : 0.025;
  let cur = fg; let h = hsl(fg);
  for (let i = 0; i < 60 && contrast(bg, cur) < target; i++) {
    h = { ...h, l: Math.max(0, Math.min(1, h.l + step)) };
    cur = fromHsl(h.h, h.s, h.l);
  }
  return cur;
}

// ------------------------------------------------------------------ palettes
const NEW_PALETTES = [
  ['#d43e14', '#fcd48a', '#051f45', '#a45c5c', '#d0d0b4', '#314354'],
  ['#f87c08', '#fccc94', '#961c04', '#a8846c', '#d0b2a0', '#8c6949'],
  ['#ed9954', '#f4ac5c', '#076465', '#5ca4a7', '#ccb494', '#52472e'],
  ['#ef171e', '#e6a7a7', '#7c110f', '#ad797d', '#c9b4b2', '#3c444d'],
  ['#04eaf0', '#fbd77c', '#07517f', '#61799d', '#a9d1c1', '#333b5d'],
  ['#bf5911', '#df8457', '#742c1c', '#a16f5c', '#aac5ce', '#513a2f'],
  ['#82ad51', '#bed4a4', '#2d3c1c', '#848274', '#b1afa2', '#4c542c'],
  ['#04709e', '#90b9d3', '#04547e', '#5c8ca9', '#86acc4', '#244454'],
  ['#3c94a4', '#a2cdd4', '#10525f', '#579da5', '#a1cccc', '#35535c'],
  ['#3cbccc', '#ecc474', '#284c58', '#749e9c', '#acd1d3', '#4d7687'],
  ['#04a6d9', '#ea9171', '#043464', '#aa6762', '#b0b8c7', '#243444'],
  ['#84a5c8', '#a3bcdc', '#304c65', '#9c6272', '#aebed4', '#4c393d'],
  ['#fb874f', '#faac6d', '#040d3a', '#7b5a94', '#b287a9', '#422e58'],
  ['#3c90b8', '#b5cef5', '#04145c', '#53699e', '#acadd2', '#312c4d'],
  ['#dc7c48', '#fccc8c', '#046176', '#5e939c', '#c4b59d', '#2b5a5c'],
  ['#e42424', '#fc9c74', '#940c11', '#985e5a', '#d1b3ab', '#693431'],
  ['#cc8c2c', '#e4a454', '#642c04', '#a47b51', '#c7b598', '#5c4130'],
  ['#fc9464', '#fcac7d', '#260804', '#9c6263', '#c6a3a8', '#513335'],
  ['#b01633', '#d0667c', '#7a0a1a', '#748484', '#8aa4a8', '#244d4e'],
  ['#b49463', '#e4ecfc', '#052718', '#a68b5c', '#acc4cc', '#3b4d3a'],
  ['#075c9c', '#f8a79b', '#04548c', '#5f789e', '#cc9d9d', '#3c3c6c'],
  ['#347cc4', '#6c94dc', '#042b7d', '#6087a3', '#a3adc9', '#344a62'],
  ['#9e3cc9', '#d794f9', '#041c24', '#955fa5', '#ac94b4', '#2c4c54'],
  ['#c49c4c', '#84a4c4', '#0a6067', '#4f9097', '#92b3bd', '#56342c'],
  ['#e87f2c', '#fcbc74', '#064d82', '#587ca9', '#9ba9c9', '#543632'],
  ['#2c9c8c', '#8cc4cc', '#096b6a', '#997a62', '#ccb1a3', '#443326'],
  ['#07d4dc', '#6cdbdd', '#04777f', '#659c9d', '#b4d7d8', '#5c342b'],
  ['#049cac', '#f4bc84', '#0494a1', '#599d9c', '#c7aba8', '#523b30'],
  ['#07defa', '#83f4fb', '#041d84', '#5868a0', '#b5b2cf', '#602c44'],
  ['#b46444', '#f8d1b0', '#10454d', '#897b74', '#d9b8a8', '#4c3731'],
  ['#dc4a5c', '#94b4d4', '#771022', '#6889a3', '#b0bfd0', '#2c475c']
];

// Paletas agregadas despues (12). Se saltan si su set de 6 tonos ya existe.
const ADDED_PALETTES = [
  ['#b44c4c', '#c5807f', '#741414', '#a46d5c', '#acbcc4', '#2c4d55'],
  ['#ef6224', '#f6a976', '#6f2825', '#ac7961', '#d1baab', '#264743'],
  ['#c03c4d', '#d45468', '#761431', '#233a6e', '#7a1e2d', '#562c38'],
  ['#cc3444', '#f8a9ae', '#551923', '#847087', '#b17c90', '#4b384b'],
  ['#ec6f0e', '#6cccfc', '#9a4804', '#5c9ca1', '#9fc4d5', '#2e5e45'],
  ['#0987a3', '#aee2fc', '#1c839d', '#5791a7', '#d7bab6', '#3a606d'],
  ['#ef810a', '#f8dc94', '#970504', '#a37653', '#cfb8b4', '#543628'],
  ['#365388', '#f7bfb1', '#041f4d', '#5b7fa1', '#a5b4cf', '#3a425d'],
  ['#f76548', '#f7aa79', '#041a38', '#ac4f61', '#c78e99', '#2c3c54'],
  ['#f65c05', '#fc9665', '#047c94', '#a65c54', '#c28884', '#305461'],
  ['#21b4db', '#80dbed', '#042c84', '#52a499', '#d1d6e4', '#245444'],
  ['#ec8c70', '#fcb974', '#75260f', '#6f798d', '#a2ccd3', '#3c536f'],
  ['#e5dcc3', '#2b53a6', '#cca68a', '#3f98bf', '#802122', '#e2deda'],
  ['#d6a092', '#a74023', '#ba5e3a', '#8fa0bd', '#7686a5', '#61697e'],
  ['#418cbc', '#d0af9d', '#6a1f19', '#a46c58', '#afcad5', '#573129'],
  ['#22dff8', '#fcbe7e', '#046f87', '#916e62', '#d5bda9', '#542c44'],
  ['#06bcb3', '#e6d787', '#048280', '#a47f62', '#b1abd4', '#304c5a']
];

// Paletas base NO generadas (su CSS es a mano); swatch = sus 6 tonos claros.
const BASE_PALETTES = [
  { id: 'blue', swatch: ['#c1e8ff', '#7da0ca', '#5483b3', '#2b4b85', '#052659', '#021024'] },
  { id: 'teal', swatch: ['#e6f4f4', '#6ba3be', '#0c969c', '#274d60', '#032f30', '#031716'] }
];

// Clave de comparacion de una paleta: sus 6 tonos como set normalizado.
const setKey = (pal) => pal.map((c) => c.toLowerCase()).sort().join(',');

// Construye los tokens claro/oscuro de una paleta de 6 tonos con ARMONIA FUERTE:
//  - Se detecta la FAMILIA dominante (el grupo de matices con mas croma).
//  - El "armazon" (night/navy/mid/sky/ice) se arma con esa familia -> coherente.
//  - El color mas vivo fuera de la familia queda como ACENTO (steel); los que
//    sobran van a acentos secundarios (steel del modo oscuro, text-accent, glow).
//  - `mist`, `glow` y la escala oscura son sub-tonos derivados.
function buildTokens(pal) {
  const chroma = (c) => { const h = hsl(c); return h.s * (1 - Math.abs(2 * h.l - 1)); };
  const hueDist = (a, b) => { const d = Math.abs((hsl(a).h - hsl(b).h) * 360); return d > 180 ? 360 - d : d; };
  const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r}, ${g}, ${b}, ${a})`; };

  // 1) Familia dominante: el grupo (matiz +/-60) con mas croma total.
  let family = null;
  for (const c of pal) {
    if (chroma(c) < 0.05) continue;
    const weight = pal.filter((x) => hueDist(x, c) <= 60).reduce((sum, x) => sum + chroma(x), 0);
    if (!family || weight > family.weight) family = { anchor: c, weight };
  }
  if (!family) family = { anchor: pal[0], weight: 0 };

  // Matiz/croma de la familia: promedio circular ponderado por croma (ignora grises).
  const members = pal.filter((x) => hueDist(x, family.anchor) <= 60 && chroma(x) > 0.05);
  const pool = members.length ? members : [family.anchor];
  let vx = 0, vy = 0, cSum = 0, wSum = 0;
  for (const x of pool) {
    const w = Math.max(chroma(x), 0.05);
    vx += Math.cos(hsl(x).h * Math.PI * 2) * w;
    vy += Math.sin(hsl(x).h * Math.PI * 2) * w;
    cSum += chroma(x);
    wSum += w;
  }
  const anchorHue = (Math.atan2(vy, vx) / (Math.PI * 2) + 1) % 1;
  const anchorChroma = Math.min(0.7, (cSum / wSum) * 1.15);

  // 2) Reparto: acento = el mas vivo FUERA de la familia (o el mas vivo si la
  //    paleta es de una sola familia); el resto de la familia arma el armazon;
  //    los colores que sobran quedan como acentos secundarios.
  const inFamily = (x) => hueDist(x, family.anchor) <= 60;
  const outliers = pal.filter((x) => !inFamily(x));
  const accentPool = outliers.length ? outliers : pal.filter(inFamily);
  const steelSrc = [...accentPool].sort((a, b) => chroma(b) - chroma(a))[0];
  const rest = pal.filter((x) => x !== steelSrc);
  const chromePool = rest.filter(inFamily).sort((a, b) => lum(a) - lum(b));
  const spare = rest.filter((x) => !inFamily(x)).sort((a, b) => chroma(b) - chroma(a));
  const roleSrc = {
    night: chromePool[0] || null,
    navy: chromePool[1] || null,
    mid: chromePool[2] || null,
    sky: chromePool[3] || null,
    ice: chromePool[4] || null
  };
  // Cada rol se lleva a su luminosidad objetivo (ramp limpio); si la familia no
  // alcanza a cubrir 5 roles, el que falta se deriva del matiz de la familia.
  const roleColor = (src, targetL, satCap, satFloor = 0) => {
    if (src) {
      return fromHsl(hsl(src).h, Math.min(Math.max(hsl(src).s, satFloor), satCap), targetL);
    }
    return fromHsl(anchorHue, Math.min(anchorChroma * 0.6, satCap), targetL);
  };

  // 3) Tema claro: armazon coherente + acento vivo.
  let ice = roleColor(roleSrc.ice, 0.92, 0.6);
  const mist = fromHsl(hsl(ice).h, Math.min(hsl(ice).s * 0.7 + 0.02, 0.3), Math.min(0.975, hsl(ice).l + 0.04));
  let night = reachContrast(ice, roleColor(roleSrc.night, 0.14, 0.7), 8);
  let navy = reachContrast('#ffffff', roleColor(roleSrc.navy, 0.22, 0.9, 0.5), 4.5);
  let mid = reachContrast(ice, roleColor(roleSrc.mid, 0.42, 0.6), 5);
  let sky = reachContrast(ice, roleColor(roleSrc.sky, 0.76, 0.5), 1.5);
  let steel = reachContrast('#ffffff', fromHsl(hsl(steelSrc).h, Math.min(Math.max(hsl(steelSrc).s, 0.5), 0.95), 0.5), 3);
  // Degradado sutil del fondo: bloom casi blanco con el matiz de un color que sobra.
  const glow = rgba(mix('#ffffff', spare[3] || spare[0] || steelSrc, 0.2), 0.9);
  const light = { night, navy, mid, steel, sky, ice, mist, glow };

  // Oscuro: escala de elevacion con el matiz de la FAMILIA + acentos vivos.
  const domH = anchorHue;
  const darkSurface = (l, s) => fromHsl(domH, s, l);
  const iceD = reachContrast('#ffffff', darkSurface(0.13, 0.32), 12); // canvas (oscuro)
  const nightD = setL(iceD, 0.075);
  const whiteD = setL(iceD, 0.185);
  const mistD = setL(iceD, 0.235);
  const skyD = setL(iceD, 0.34);
  const darkAccentSrc = spare[0] || steelSrc;
  const textAccentSrc = spare[1] || darkAccentSrc;
  const steelD = reachContrast(iceD, fromHsl(hsl(darkAccentSrc).h, Math.min(Math.max(hsl(darkAccentSrc).s, 0.55), 0.95), 0.66), 4.5);
  const midD = reachContrast(iceD, setS(setL(ice, 0.78), Math.min(hsl(ice).s, 0.4)), 6);
  const darkNavySrc = spare[2] || navy;
  const navyD = reachContrast('#ffffff', fromHsl(hsl(darkNavySrc).h, Math.min(Math.max(hsl(darkNavySrc).s, 0.6), 0.95), 0.44), 4.5);
  const textStrong = setS(setL(mix(ice, '#ffffff', 0.75), 0.94), 0.15);
  const textAccent = fromHsl(hsl(textAccentSrc).h, Math.min(Math.max(hsl(textAccentSrc).s, 0.5), 0.9), 0.8);
  const hover = setL(navyD, Math.max(0.22, hsl(navyD).l - 0.1));
  const canvasTop = setL(iceD, hsl(iceD).l - 0.028);
  const canvasBottom = setL(iceD, hsl(iceD).l + 0.03);
  const glowDark = rgba(mix(iceD, '#ffffff', 0.3), 0.07);
  const dark = { night: nightD, navy: navyD, mid: midD, steel: steelD, sky: skyD, ice: iceD, white: whiteD, mist: mistD, textStrong, textAccent, hover, canvasTop, canvasBottom, glow: glowDark };

  // Provenir: que color base alimenta cada token. Los 6 deben usarse al menos una
  // vez entre el armazon (claro+oscuro), el acento y los acentos secundarios.
  const used = new Set([...chromePool, steelSrc, ...spare.slice(0, 4)]);
  const unusedBases = pal.filter((x) => !used.has(x));

  const diagnostics = {
    'light night/ice': contrast(light.night, light.ice),
    'light mid/ice': contrast(light.mid, light.ice),
    'light white/navy': contrast('#ffffff', light.navy),
    'light steel/white': contrast(light.steel, '#ffffff'),
    'dark strong/ice': contrast(dark.textStrong, dark.ice),
    'dark mid/ice': contrast(dark.mid, dark.ice),
    'dark white/navy': contrast('#ffffff', dark.navy),
    'dark steel/ice': contrast(dark.steel, dark.ice)
  };
  return { light, dark, diagnostics, accent: light.steel, unusedBases };
}

const css = (t, d) => {
  let out = `\n/* ${d} */\n`;
  out += `[data-theme="${t.id}-light"] {\n`;
  out += `  --color-night: ${t.light.night};\n`;
  out += `  --color-navy: ${t.light.navy};\n`;
  out += `  --color-mid: ${t.light.mid};\n`;
  out += `  --color-steel: ${t.light.steel};\n`;
  out += `  --color-sky: ${t.light.sky};\n`;
  out += `  --color-ice: ${t.light.ice};\n`;
  out += `  --color-mist: ${t.light.mist};\n`;
  out += `  --vg-glow: ${t.light.glow};\n`;
  out += `}\n`;
  out += `[data-theme="${t.id}-dark"] {\n`;
  out += `  --color-night: ${t.dark.night};\n`;
  out += `  --color-ice: ${t.dark.ice};\n`;
  out += `  --color-white: ${t.dark.white};\n`;
  out += `  --color-mist: ${t.dark.mist};\n`;
  out += `  --color-sky: ${t.dark.sky};\n`;
  out += `  --color-steel: ${t.dark.steel};\n`;
  out += `  --color-mid: ${t.dark.mid};\n`;
  out += `  --color-navy: ${t.dark.navy};\n`;
  out += `  --vg-text-strong: ${t.dark.textStrong};\n`;
  out += `  --vg-text-accent: ${t.dark.textAccent};\n`;
  out += `  --vg-hover: ${t.dark.hover};\n`;
  out += `  --vg-canvas-top: ${t.dark.canvasTop};\n`;
  out += `  --vg-canvas-bottom: ${t.dark.canvasBottom};\n`;
  out += `  --vg-glow: ${t.dark.glow};\n`;
  out += `}\n`;
  return out;
};

// Saltamos las paletas agregadas cuyo set de 6 tonos ya existe (contra las base
// y contra las previas), y reportamos las duplicadas.
const knownSets = new Set([...NEW_PALETTES, ...BASE_PALETTES.map((b) => b.swatch)].map(setKey));
const duplicatePalettes = [];
const uniqueAdded = ADDED_PALETTES.filter((pal) => {
  const key = setKey(pal);
  if (knownSets.has(key)) {
    duplicatePalettes.push(pal);
    return false;
  }
  knownSets.add(key);
  return true;
});

const generatedInput = [...NEW_PALETTES, ...uniqueAdded];
const results = generatedInput.map((pal, i) => {
  const id = `p${String(i + 1).padStart(2, '0')}`;
  return { id, pal, ...buildTokens(pal) };
});

// Metadata completa: blue (#1), teal (#2) y las generadas (#3..). La numeracion
// es por posicion en la lista; el orden NO implica jerarquia de color.
const META = [
  ...BASE_PALETTES.map((base) => ({ id: base.id, swatch: base.swatch })),
  ...results.map((r) => ({
    id: r.id,
    swatch: [r.light.ice, r.light.sky, r.light.steel, r.light.mid, r.light.navy, r.light.night]
  }))
];
META.forEach((m, i) => {
  m.label = `Paleta #${i + 1}`;
});
const labelById = new Map(META.map((m) => [m.id, m.label]));

let cssSection = '';
for (const r of results) cssSection += css(r, labelById.get(r.id));

// --------------------------------------------------------------- palettes.js
const entry = (m) => `  { id: '${m.id}', label: '${m.label}', swatch: ${JSON.stringify(m.swatch)} }`;
const js = `/**
 * palettes.js
 * ---------------------------------------------------------------------------
 * Fuente unica de la metadata de paletas del tema. Cada paleta es un juego de
 * 6 tonos; se aplica como data-theme="<id>-<modo>" (claro/oscuro) y los tokens
 * viven en style.css. Este modulo lo comparten useTheme.js y VisualSettingsPanel.
 *
 * swatch = los 6 tonos claros de la paleta (rampa claro -> oscuro) para la muestra.
 *
 * GENERADO por scripts/generate-palettes.mjs; no editar a mano.
 */
export const PALETTES = [
${META.map(entry).join(',\n')}
];

export const PALETTE_IDS = PALETTES.map((palette) => palette.id);
`;

fs.writeFileSync(JS_FILE, js, 'utf8');

// ------------------------------------------------------------------- style.css
const START = '/* @generated:palettes:start */';
const END = '/* @generated:palettes:end */';
let style = fs.readFileSync(CSS_FILE, 'utf8');
const block = `${START}${cssSection}${END}\n`;
// Idempotente: truncamos desde el primer marcador y anexamos una unica seccion.
const idx = style.indexOf(START);
if (idx >= 0) style = style.slice(0, idx);
fs.writeFileSync(CSS_FILE, style.trimEnd() + '\n\n' + block, 'utf8');

// ----------------------------------------------------------------- diagnostics
console.log(`palettes: ${META.length} totales (blue #1, teal #2 + ${results.length} generadas)`);
if (duplicatePalettes.length > 0) {
  console.log(`DUPLICADAS saltadas (${duplicatePalettes.length}):`);
  for (const p of duplicatePalettes) console.log('  - ' + p.join(', '));
} else {
  console.log('duplicadas: ninguna');
}
const TARGETS = { 'light night/ice': 8, 'light mid/ice': 5, 'light white/navy': 4.5, 'light steel/white': 3, 'dark strong/ice': 9, 'dark mid/ice': 6, 'dark white/navy': 4.5, 'dark steel/ice': 4.5 };
const mins = {};
for (const r of results) for (const [k, v] of Object.entries(r.diagnostics)) mins[k] = Math.min(mins[k] ?? 99, v);
for (const [k, t] of Object.entries(TARGETS)) {
  const m = mins[k];
  console.log(`${m >= t ? 'OK  ' : 'MISS'} ${k}: min=${m.toFixed(2)} target=${t}`);
  if (m < t) for (const r of results) if (r.diagnostics[k] < t) console.log(`       - ${r.label}: ${r.diagnostics[k].toFixed(2)}`);
}
console.log('labels: ' + META.map((m) => m.label).join(', '));

// ------------------------------------------------------------------- audit
// Modo QA: evalua cada paleta generada (ramp, croma, fondos, elevacion, matices).
if (process.argv.includes('--audit')) {
  const sat = (hex) => hsl(hex).s;
  const chroma = (hex) => { const h = hsl(hex); return h.s * (1 - Math.abs(2 * h.l - 1)); };
  const hueDist = (a, b) => { const d = Math.abs((hsl(a).h - hsl(b).h) * 360); return d > 180 ? 360 - d : d; };
  const ORDER = ['night', 'navy', 'mid', 'steel', 'sky', 'ice'];
  console.log('\n=== AUDIT (43 generadas) ===');
  const rows = results.map((r) => {
    const flags = [];
    const l = ORDER.map((k) => lum(r.light[k]));
    // Ramp claro: debe subir; marcamos escalones planos o invertidos.
    for (let i = 1; i < l.length; i += 1) {
      if (l[i] - l[i - 1] < 0.015) flags.push(`flat:${ORDER[i - 1]}/${ORDER[i]}`);
    }
    if (chroma(r.light.ice) > 0.45) flags.push('bg-sat');
    if (lum(r.light.ice) < 0.72) flags.push('bg-oscuro');
    if (lum(r.light.night) > 0.075) flags.push('texto-claro');
    if (chroma(r.light.steel) < 0.28) flags.push('acento-apagado');
    if (chroma(r.dark.steel) < 0.3) flags.push('acento-dark-apagado');
    if (lum(r.dark.mist) - lum(r.dark.white) < 0.012) flags.push('elev-plana');
    if (lum(r.dark.sky) - lum(r.dark.mist) < 0.02) flags.push('elev-plana');
    // Ruido real: dispersion de matiz del ARMAZON (chrome), entre tonos con croma.
    const chromeToks = ['night', 'navy', 'mid', 'sky', 'ice'].map((k) => r.light[k]);
    const colorful = chromeToks
      .map((c) => ({ h: hsl(c).h * 360, c: chroma(c) }))
      .filter((x) => x.c > 0.08);
    let spread = 0;
    for (let i = 0; i < colorful.length; i += 1) {
      for (let j = i + 1; j < colorful.length; j += 1) {
        const d = Math.abs(colorful[i].h - colorful[j].h);
        spread = Math.max(spread, d > 180 ? 360 - d : d);
      }
    }
    if (spread > 70) flags.push('chrome-mezclado');
    if (r.unusedBases.length > 0) flags.push(`sin-usar(${r.unusedBases.join(' ')})`);
    return { id: r.id, label: labelById.get(r.id), flags, iceC: chroma(r.light.ice), steelC: chroma(r.light.steel), spread, dNS: hueDist(r.light.navy, r.light.steel), dSI: hueDist(r.light.sky, r.light.ice) };
  });
  const flagged = rows.filter((r) => r.flags.length);
  console.log(`con flags: ${flagged.length}/${rows.length}`);
  for (const r of flagged) {
    console.log(`  ${r.label} (${r.id}) [${r.flags.join(', ')}] iceC=${r.iceC.toFixed(2)} steelC=${r.steelC.toFixed(2)} spread=${r.spread.toFixed(0)}`);
  }
  const avgIce = rows.reduce((a, r) => a + r.iceC, 0) / rows.length;
  const avgSteel = rows.reduce((a, r) => a + r.steelC, 0) / rows.length;
  const avgSpread = rows.reduce((a, r) => a + r.spread, 0) / rows.length;
  const avgNS = rows.reduce((a, r) => a + r.dNS, 0) / rows.length;
  const avgSI = rows.reduce((a, r) => a + r.dSI, 0) / rows.length;
  console.log(`promedios: iceC=${avgIce.toFixed(2)} steelC=${avgSteel.toFixed(2)} spread=${avgSpread.toFixed(0)} dMatiz(navy~steel)=${avgNS.toFixed(0)} dMatiz(sky~ice)=${avgSI.toFixed(0)}`);
}
