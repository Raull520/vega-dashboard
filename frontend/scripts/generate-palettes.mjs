/**
 * generate-palettes.mjs
 * ---------------------------------------------------------------------------
 * Responsabilidad: generar los temas de color de Vega a partir de los juegos de
 * 6 tonos definidos en NEW_PALETTES. Escribe la metadata en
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
const maxSat = (arr) => arr.reduce((best, c) => (hsl(c).s > hsl(best).s ? c : best), arr[0]);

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

// Nombres: numeracion simple. El orden del listado NO implica jerarquia.

// Construye los tokens claro/oscuro de una paleta de 6 tonos.
function buildTokens(pal) {
  const sorted = [...pal].sort((a, b) => lum(a) - lum(b)); // ascendente: oscuro -> claro
  let [night, navy, mid, steel, sky, ice] = sorted;
  // Claro: normalizacion de luminosidad + contraste (ice primero: es la referencia).
  ice = setL(ice, Math.max(hsl(ice).l, 0.9));
  const mist = setL(ice, Math.min(0.975, hsl(ice).l + 0.045));
  sky = setL(sky, Math.max(hsl(sky).l, 0.72));
  night = reachContrast(ice, setL(night, Math.min(hsl(night).l, 0.16)), 8);
  steel = reachContrast('#ffffff', setL(steel, 0.5), 3);
  mid = reachContrast(ice, setL(mid, Math.min(hsl(mid).l, 0.4)), 5);
  navy = reachContrast('#ffffff', setL(navy, Math.min(hsl(navy).l, 0.28)), 4.5);
  const light = { night, navy, mid, steel, sky, ice, mist };

  // Oscuro: escala de elevacion con el matiz dominante de la paleta.
  const dom = maxSat(pal);
  const domH = hsl(dom).h;
  const darkSurface = (l, s) => fromHsl(domH, s, l);
  const iceD = reachContrast('#ffffff', darkSurface(0.13, 0.32), 12); // canvas (oscuro)
  const nightD = setL(iceD, 0.075);
  const whiteD = setL(iceD, 0.185);
  const mistD = setL(iceD, 0.235);
  const skyD = setL(iceD, 0.34);
  const steelD = reachContrast(iceD, setS(setL(steel, 0.66), Math.max(hsl(steel).s, 0.55)), 4.5);
  const midD = reachContrast(iceD, setS(setL(ice, 0.78), Math.min(hsl(ice).s, 0.4)), 6);
  const navyD = reachContrast('#ffffff', setS(setL(navy, 0.44), Math.max(hsl(navy).s, 0.6)), 4.5);
  const textStrong = setS(setL(mix(ice, '#ffffff', 0.75), 0.94), 0.15);
  const textAccent = setL(steelD, 0.8);
  const hover = setL(navyD, Math.max(0.22, hsl(navyD).l - 0.1));
  const canvasTop = setL(iceD, hsl(iceD).l - 0.028);
  const canvasBottom = setL(iceD, hsl(iceD).l + 0.03);
  const dark = { night: nightD, navy: navyD, mid: midD, steel: steelD, sky: skyD, ice: iceD, white: whiteD, mist: mistD, textStrong, textAccent, hover, canvasTop, canvasBottom };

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
  return { light, dark, diagnostics, accent: light.steel };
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
  out += `}\n`;
  return out;
};

const results = NEW_PALETTES.map((pal, i) => {
  const id = `p${String(i + 1).padStart(2, '0')}`;
  return { id, pal, ...buildTokens(pal) };
});

// Nombres: "Paleta #N" (el orden no implica jerarquia).
for (const r of results) {
  r.label = `Paleta #${Number(r.id.slice(1))}`;
}

let cssSection = '';
for (const r of results) cssSection += css(r, r.label);

// --------------------------------------------------------------- palettes.js
const blue = { id: 'blue', label: 'Azul', swatch: ['#c1e8ff', '#5483b3', '#021024'] };
const teal = { id: 'teal', label: 'Teal', swatch: ['#e6f4f4', '#0c969c', '#031716'] };
const newEntries = results.map((r) => `  { id: '${r.id}', label: '${r.label}', swatch: ['${r.light.ice}', '${r.light.steel}', '${r.light.night}'] }`).join(',\n');
const js = `/**
 * palettes.js
 * ---------------------------------------------------------------------------
 * Fuente unica de la metadata de paletas del tema. Cada paleta es un juego de
 * 6 tonos; se aplica como data-theme="<id>-<modo>" (claro/oscuro) y los tokens
 * viven en style.css. Este modulo lo comparten useTheme.js y VisualSettingsPanel.
 *
 * swatch = [fondo claro, acento, texto oscuro] para la muestra del panel.
 */
export const PALETTES = [
  { id: '${blue.id}', label: '${blue.label}', swatch: ${JSON.stringify(blue.swatch)} },
  { id: '${teal.id}', label: '${teal.label}', swatch: ${JSON.stringify(teal.swatch)} },
${newEntries}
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
console.log(`palettes: ${results.length} new + blue/teal`);
const TARGETS = { 'light night/ice': 8, 'light mid/ice': 5, 'light white/navy': 4.5, 'light steel/white': 3, 'dark strong/ice': 9, 'dark mid/ice': 6, 'dark white/navy': 4.5, 'dark steel/ice': 4.5 };
const mins = {};
for (const r of results) for (const [k, v] of Object.entries(r.diagnostics)) mins[k] = Math.min(mins[k] ?? 99, v);
for (const [k, t] of Object.entries(TARGETS)) {
  const m = mins[k];
  console.log(`${m >= t ? 'OK  ' : 'MISS'} ${k}: min=${m.toFixed(2)} target=${t}`);
  if (m < t) for (const r of results) if (r.diagnostics[k] < t) console.log(`       - ${r.label}: ${r.diagnostics[k].toFixed(2)}`);
}
console.log('labels: ' + results.map((r) => r.label).join(', '));
