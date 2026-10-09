/**
 * generate-palettes.mjs
 * ---------------------------------------------------------------------------
 * Responsabilidad: generar los temas de color de Vega a partir de los temas con
 * nombre definidos en NEW_PALETTES ({ name, colors, hero }). Escribe la metadata en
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
  { name: 'Nord', hero: '#88c0d0', colors: ['#2e3440', '#3b4252', '#434c5e', '#4c566a', '#d8dee9', '#e5e9f0', '#eceff4', '#8fbcbb', '#88c0d0', '#81a1c1', '#5e81ac', '#bf616a', '#d08770', '#ebcb8b', '#a3be8c', '#b48ead'] },
  { name: 'Tokyo Night', hero: '#7aa2f7', colors: ['#16161e', '#1a1b26', '#24283b', '#414868', '#565f89', '#a9b1d6', '#c0caf5', '#7aa2f7', '#7dcfff', '#bb9af7', '#9ece6a', '#ff9e64', '#e0af68', '#f7768e', '#73daca'] },
  { name: 'Night Owl', hero: '#82aaff', colors: ['#011627', '#0b2942', '#1d3b53', '#5f7e97', '#637777', '#addb67', '#7fdbca', '#82aaff', '#c792ea', '#ecc48d', '#f78c6c', '#ff5874'] },
  { name: 'Grape Soda', hero: '#b06ad0', colors: ['#1e1030', '#2a1544', '#3a2060', '#5a3585', '#6a40a0', '#a070d0', '#c9a0e0', '#f0a0c0', '#ffd7e8', '#f5eef8'] },
  { name: 'Blueprint', hero: '#4a90c0', colors: ['#0a1a2e', '#102440', '#16304f', '#2a5a8a', '#5a90c0', '#8ab8d8', '#c0d8ec', '#e8f0f8', '#e0a03c', '#f5d78e'] },
  { name: 'Rainy Day', hero: '#8a7fb5', colors: ['#1a1e24', '#2a3038', '#3a434f', '#4a5568', '#6b7789', '#8a95a5', '#b3bcc6', '#c0c8d0', '#e8ecf0', '#8a7fb5', '#5f7d95'] },
  { name: 'Dracula', hero: '#bd93f9', colors: ['#21222c', '#282a36', '#343746', '#44475a', '#6272a4', '#f8f8f2', '#8be9fd', '#50fa7b', '#ffb86c', '#ff79c6', '#bd93f9', '#ff5555', '#f1fa8c'] },
  { name: 'Catppuccin', hero: '#cba6f7', colors: ['#11111b', '#181825', '#1e1e2e', '#313244', '#45475a', '#585b70', '#6c7086', '#a6adc8', '#cdd6f4', '#f5c2e7', '#cba6f7', '#f38ba8', '#fab387', '#f9e2af', '#a6e3a1', '#94e2d5', '#89dceb', '#89b4fa', '#b4befe'] },
  { name: 'Eggplant', hero: '#e0a030', colors: ['#1e1024', '#2a1633', '#3a1a3a', '#5a2a52', '#6a2a5a', '#a0508a', '#c47aa8', '#e0a030', '#8a9a50', '#f0e0f0'] },
  { name: 'Synthwave 84', hero: '#f92aad', colors: ['#241b2f', '#262335', '#2d1f4a', '#495495', '#6a3a8a', '#f92aad', '#ff7edb', '#36f9f6', '#fede5d', '#ff8b39'] },
  { name: 'Vaporwave', hero: '#ff71ce', colors: ['#1a0f2e', '#2d1b69', '#4a2a8a', '#7a3ab0', '#a040c0', '#ff71ce', '#01cdfe', '#05ffa1', '#b967ff', '#fffb96'] },
  { name: 'Lavender Fields', hero: '#b39ddb', colors: ['#211a2e', '#2e2440', '#3d3057', '#4a3a66', '#6a5590', '#8e6fc1', '#b39ddb', '#d9c7f5', '#f3edff', '#e8a0c8'] },
  { name: 'Rose Pine', hero: '#eb6f92', colors: ['#191724', '#1f1d2e', '#26233a', '#403d52', '#524f67', '#e0def4', '#eb6f92', '#9ccfd8', '#c4a7e7', '#f6c177', '#ebbcba', '#31748f'] },
  { name: 'Sakura', hero: '#d4709a', colors: ['#2f1824', '#3d1f2e', '#4f2a3d', '#6e3a54', '#a05070', '#d4709a', '#f0a8c4', '#ffd7e8', '#fff0f5', '#8a9a50'] },
  { name: 'Bubblegum', hero: '#ff70b8', colors: ['#2e1830', '#3d2040', '#4a2e55', '#6a4070', '#7a4a90', '#c0508a', '#ff70b8', '#8fd8e0', '#ffe0f0', '#ffd166'] },
  { name: 'Miami Vice', hero: '#05d9e8', colors: ['#0d0d1a', '#10102a', '#1a1a40', '#2d1b69', '#4a2a8a', '#7020a0', '#ff2a6d', '#05d9e8', '#d1f7ff', '#f72585'] },
  { name: 'Neon Noir', hero: '#05d9e8', colors: ['#0a0a0f', '#0f0f14', '#1a1a24', '#2a2a3a', '#3a2a5a', '#ff2a6d', '#ff5c8a', '#05d9e8', '#b967ff', '#e8e8f0'] },
  { name: 'Gruvbox', hero: '#d65d0e', colors: ['#1d2021', '#282828', '#3c3836', '#504945', '#665c54', '#928374', '#a89984', '#d5c4a1', '#ebdbb2', '#fb4934', '#fe8019', '#fabd2f', '#b8bb26', '#8ec07c', '#83a598', '#d3869b'] },
  { name: 'Halloween', hero: '#ff7518', colors: ['#0d0d0d', '#1a0a24', '#241433', '#3a1a5a', '#5a2a80', '#ff7518', '#ffb347', '#9cff2e', '#6a0dad', '#f5f0e8'] },
  { name: 'Tequila Sunrise', hero: '#ff6b35', colors: ['#2b0a10', '#5c1020', '#8a1830', '#c73a2a', '#ff6b35', '#ff9e2c', '#ffd166', '#f72585', '#ffb3c1', '#fff4e6'] },
  { name: 'Tangerine', hero: '#ff8c42', colors: ['#3a1808', '#5c2410', '#6a2a10', '#8a3a18', '#c0501a', '#ff8c42', '#ffb066', '#2ab0a0', '#ffd8a8', '#fff0e0'] },
  { name: 'Ember', hero: '#e25822', colors: ['#1a0605', '#2a0a08', '#3d0f0c', '#5e1815', '#8a2418', '#c03028', '#e25822', '#f07a3a', '#f0b060', '#ffd8c0'] },
  { name: 'Terracotta', hero: '#c06a48', colors: ['#2a1610', '#3a1f16', '#4f2a1e', '#6b3a2a', '#8a4a34', '#a05a3a', '#c06a48', '#e0b090', '#8a9a5b', '#f5e6d8'] },
  { name: 'Golden Hour', hero: '#e88a7a', colors: ['#2a1c0c', '#3d2a12', '#5c3f18', '#6b4a1e', '#8a6420', '#a07020', '#e0a03c', '#f0c060', '#e88a7a', '#f5e6c8'] },
  { name: 'Solarized', hero: '#268bd2', colors: ['#002b36', '#073642', '#586e75', '#657b83', '#839496', '#93a1a1', '#eee8d5', '#fdf6e3', '#b58900', '#cb4b16', '#dc322f', '#d33682', '#6c71c4', '#268bd2', '#2aa198', '#859900'] },
  { name: 'Monokai', hero: '#f92672', colors: ['#1e1f1c', '#272822', '#3e3d32', '#49483e', '#75715e', '#f8f8f2', '#f92672', '#a6e22e', '#a1efe4', '#66d9ef', '#ae81ff', '#fd971f'] },
  { name: 'Zenburn', hero: '#cc9393', colors: ['#2b2b2b', '#3f3f3f', '#4f4f4f', '#5f5f5f', '#6a6a5a', '#7f9f7f', '#8fb28f', '#cc9393', '#dca3a3', '#f0dfaf', '#dcdccc', '#93b3a3'] },
  { name: 'Honey', hero: '#d4a017', colors: ['#241a08', '#33260d', '#4a3814', '#5c451a', '#7a5e24', '#a0801c', '#d4a017', '#e6c84a', '#f5e6b0', '#f2e8c8'] },
  { name: 'Everforest', hero: '#a7c080', colors: ['#232a2e', '#2d353b', '#343f44', '#3d484d', '#475258', '#7a8478', '#859289', '#9da9a0', '#d3c6aa', '#a7c080', '#dbbc7f', '#e67e80', '#7fbbb3', '#d699b6', '#e69875'] },
  { name: 'Green Lantern', hero: '#39ff14', colors: ['#050805', '#0a0f0a', '#0a2018', '#0f3a28', '#0f5132', '#0f8a50', '#00a040', '#39ff14', '#7dff6a', '#f0f5f0'] },
  { name: 'Christmas', hero: '#c41e3a', colors: ['#0b231c', '#0b3d2e', '#14512e', '#1a7a45', '#2e9e5a', '#c41e3a', '#e04a5a', '#d4af37', '#f0d878', '#f8f9fa'] },
  { name: 'Matrix', hero: '#00ff41', colors: ['#020402', '#050805', '#0a1f10', '#0a3a1a', '#0a5a20', '#00a030', '#00ff41', '#7dffa0', '#0f5132', '#d8f5d8'] },
  { name: 'Matcha', hero: '#7a9a45', colors: ['#161f0f', '#1e2a14', '#2a3a1c', '#3c4f28', '#5a7a35', '#7a9a45', '#a8c060', '#b8d080', '#f0f5e0', '#e8d8a0'] },
  { name: 'Forest', hero: '#3a7a4a', colors: ['#0a1810', '#0f2418', '#16341f', '#1e4a2e', '#2a5a38', '#3a7a4a', '#5a9a68', '#8ab88a', '#a06030', '#e0ecd8'] },
  { name: 'Cactus', hero: '#e07050', colors: ['#1a1e0c', '#242a14', '#333d1c', '#46522a', '#5a6a34', '#8aa050', '#a8c060', '#c0d090', '#e07050', '#f0f0d8'] },
  { name: 'Deep Ocean', hero: '#ee9b00', colors: ['#001219', '#001f29', '#0a2a33', '#12414d', '#1a5560', '#2a6a75', '#0a9396', '#2ac0b0', '#94d2bd', '#ee9b00', '#e9d8a6'] },
  { name: 'Cyberpunk', hero: '#fcee0a', colors: ['#050508', '#0a0a12', '#12122a', '#1a1a3a', '#0a4a5a', '#00b8d4', '#00f0ff', '#fcee0a', '#ff003c', '#e8f0f5'] },
  { name: 'Lagoon', hero: '#2ab0a0', colors: ['#06201c', '#0a2a24', '#0f3a30', '#155a4a', '#1fa088', '#2ab0a0', '#6fd0b8', '#f0a030', '#a0e8d8', '#e8f5e8'] },
  { name: 'Oceanic', hero: '#6699cc', colors: ['#16222a', '#1b2b34', '#343d46', '#4f5b66', '#65737e', '#a7adba', '#c0c5ce', '#6699cc', '#c594c5', '#99c794', '#ec5f67', '#fac863'] },
  { name: 'Ayu', hero: '#ffcc66', colors: ['#0f1419', '#1f2430', '#242936', '#2a3140', '#5c6773', '#8a9199', '#cbccc6', '#ffcc66', '#ffb454', '#73d0ff', '#95e6cb', '#f28779', '#d4bfff'] },
  { name: 'Vesper', hero: '#99ffe4', colors: ['#0a0a0a', '#101010', '#161616', '#1c1c1c', '#2a2a2a', '#3a3a3a', '#5a5a5a', '#a0a0a0', '#ffc799', '#99ffe4', '#ff8080', '#ffffff'] },
  { name: 'GitHub', hero: '#58a6ff', colors: ['#010409', '#0d1117', '#161b22', '#21262d', '#30363d', '#484f58', '#6e7681', '#8b949e', '#c9d1d9', '#58a6ff', '#3fb950', '#f85149', '#d29922', '#bc8cff', '#79c0ff'] },
  { name: 'One Dark', hero: '#61afef', colors: ['#21252b', '#282c34', '#2c313a', '#3e4451', '#4b5263', '#5c6370', '#828997', '#abb2bf', '#61afef', '#98c379', '#e06c75', '#c678dd', '#e5c07b', '#56b6c2'] },
  { name: 'Coral Reef', hero: '#ff8a70', colors: ['#0a1a2e', '#12304f', '#1e4060', '#2a5a7a', '#3a7080', '#4a90a0', '#7ac0b0', '#ff8a70', '#ffb3a0', '#e8f0f5'] },
  { name: 'Panda', hero: '#ff75b5', colors: ['#1c1c1c', '#292a2b', '#31353a', '#3a3c3e', '#4a4d52', '#676b6f', '#757575', '#e6e6e6', '#ff75b5', '#45a9f9', '#19f9d8', '#ffb86c', '#b084eb'] },
  { name: 'PaperColor', hero: '#d7005f', colors: ['#1c1c1c', '#444444', '#4e4e4e', '#5e5e5e', '#8a8a8a', '#bcbcbc', '#d0d0d0', '#eeeeee', '#f5f5f5', '#0087af', '#d7005f', '#d75f00', '#00afaf'] },
  { name: 'Coffee House', hero: '#c0a080', colors: ['#1a110c', '#241812', '#2f211a', '#43302a', '#5a4030', '#6a4a38', '#8a6a50', '#a07050', '#c0a080', '#efe4d5'] },
  { name: 'Desert Oasis', hero: '#2a9d8f', colors: ['#241810', '#2e2016', '#3d2a1c', '#5a4030', '#8a6a48', '#a88a60', '#dcc39a', '#f0e0c8', '#2a9d8f', '#e9c46a'] },

  // --- Segunda tanda: 50 temas conocidos de otros sistemas (editores, terminales,
  //     sistemas operativos y consolas). Cada entrada es una paleta COMPLETA
  //     ({ name, colors, hero }): los neutros reales arman el armazon y el heroe
  //     declarado es el acento. El generador dosifica la saturacion (anti-neon).
  { name: 'Kanagawa', hero: '#7e9cd8', colors: ['#090618', '#16161d', '#1f1f28', '#2a2a37', '#363646', '#54546d', '#727169', '#c8c093', '#dcd7ba', '#938aa9', '#957fb8', '#7e9cd8', '#7fb4ca', '#98bb6c', '#e6c384', '#ffa066', '#d27e99', '#e46876', '#c34043', '#76946a', '#6a9589', '#658594', '#2d4f67'] },
  { name: 'Kanagawa Dragon', hero: '#8ba4b0', colors: ['#0d0c0c', '#12120f', '#181616', '#1d1c19', '#282727', '#393836', '#625e5a', '#c5c9c5', '#a6a69c', '#8ba4b0', '#8a9a7b', '#c4b28a', '#c4746e', '#b98d7b', '#a292a3', '#949fb5', '#658594', '#7a7a7a'] },
  { name: 'Nightfox', hero: '#719cd6', colors: ['#0b0d14', '#131a24', '#192330', '#212736', '#293141', '#393b44', '#575860', '#738091', '#a4acb8', '#c9d1de', '#dfe6ef', '#719cd6', '#63cdcf', '#81b29a', '#dbc074', '#f4a261', '#c94f6d', '#9d79d6', '#d67ad2'] },
  { name: 'Melange', hero: '#d47766', colors: ['#201e1c', '#292522', '#34302c', '#403a36', '#4d4945', '#85796c', '#a9a19a', '#cec9c3', '#ece1d7', '#bd8183', '#d47766', '#e49b5d', '#78997a', '#7b9695', '#7f91b2', '#b380b0'] },
  { name: 'Flexoki', hero: '#4385be', colors: ['#100f0f', '#1c1b1a', '#282726', '#343331', '#403e3c', '#575653', '#6f6e69', '#878580', '#9f9d96', '#b7b5ac', '#cecdc3', '#e6e4d9', '#fffcf0', '#d14d41', '#da702c', '#d0a215', '#879a39', '#3aa99f', '#4385be', '#8b7ec8', '#ce5d97'] },
  { name: 'Selenized Dark', hero: '#4695f7', colors: ['#103c48', '#184956', '#2d5b69', '#72898f', '#adbcbc', '#cad8d9', '#ebf2f1', '#d5dcdc', '#fa5750', '#75b938', '#dbb32d', '#4695f7', '#f275be', '#41c7b9', '#ed8649', '#af88eb'] },
  { name: 'Horizon', hero: '#e95678', colors: ['#1c1e26', '#232530', '#2e303e', '#3d3f4d', '#6f6f70', '#9da0a2', '#bbbbbb', '#d5d8da', '#e95678', '#fab795', '#fac29a', '#29d398', '#59e3e3', '#26bbd9', '#b877db', '#ee64ac'] },
  { name: 'Poimandres', hero: '#5de4c7', colors: ['#171922', '#1b1e28', '#252b37', '#303340', '#506477', '#767c9d', '#a6accd', '#e4f0fb', '#add7ff', '#89ddff', '#5de4c7', '#d0679d', '#fcc5e9', '#fffac2', '#91b4d5'] },
  { name: 'Tomorrow Night', hero: '#81a2be', colors: ['#1d1f21', '#282a2e', '#373b41', '#4d5057', '#969896', '#b4b7b4', '#c5c8c6', '#e0e0e0', '#cc6666', '#de935f', '#f0c674', '#b5bd68', '#8abeb7', '#81a2be', '#b294bb'] },
  { name: 'Jellybeans', hero: '#8fbfdc', colors: ['#151515', '#1c1c1c', '#262626', '#303030', '#3b3b3b', '#505050', '#6a6a6a', '#888888', '#b0b0b0', '#e8e8d3', '#cf6a4c', '#ffb964', '#fad07a', '#99ad6a', '#8fbfdc', '#8197bf', '#8787af', '#c6b6ee'] },
  { name: 'Doom One', hero: '#51afef', colors: ['#1c1f24', '#21242b', '#282c34', '#3f444a', '#51545c', '#5b6268', '#73797e', '#9ca0a4', '#bbc2cf', '#dfdfdf', '#ff6c6b', '#da8548', '#ecbe7b', '#98be65', '#51afef', '#46d9ff', '#c678dd', '#a9a1e1'] },
  { name: 'Cobalt2', hero: '#ffc600', colors: ['#0d3a58', '#122738', '#193549', '#1f4662', '#234e6d', '#7d8f9e', '#c0c8d0', '#ffffff', '#ffc600', '#ff9d00', '#ff628c', '#0088ff', '#3ad900', '#9effff', '#fb94ff', '#0050a4'] },
  { name: 'Material Palenight', hero: '#c792ea', colors: ['#1b1e2b', '#232635', '#292d3e', '#32374d', '#3a3f58', '#676e95', '#8796b0', '#a6accd', '#eeffff', '#ff5370', '#f07178', '#f78c6c', '#ffcb6b', '#c3e88d', '#89ddff', '#82aaff', '#c792ea'] },
  { name: 'Material Ocean', hero: '#82aaff', colors: ['#0b0e14', '#0f111a', '#1f2233', '#292d3e', '#3b3f51', '#464b5d', '#717cb4', '#8f93a2', '#eeffff', '#ff5370', '#f07178', '#f78c6c', '#ffcb6b', '#c3e88d', '#89ddff', '#82aaff', '#c792ea'] },
  { name: 'Shades of Purple', hero: '#b362ff', colors: ['#1a1b2e', '#1e1e3f', '#222244', '#2d2b55', '#3b3862', '#4d4a7a', '#a599e9', '#c7c3e1', '#ffffff', '#fad000', '#ffee80', '#a5ff90', '#9effff', '#6943ff', '#ff628c', '#b362ff'] },
  { name: 'Darcula', hero: '#cc7832', colors: ['#232525', '#2b2b2b', '#313335', '#3c3f41', '#4e5254', '#606366', '#808080', '#a9b7c6', '#d6d6d6', '#cc7832', '#ffc66d', '#6a8759', '#629755', '#6897bb', '#9876aa', '#ff6b68', '#287bde'] },
  { name: 'VS Code Dark+', hero: '#569cd6', colors: ['#1e1e1e', '#252526', '#2d2d2d', '#333333', '#3c3c3c', '#454545', '#858585', '#d4d4d4', '#ce9178', '#569cd6', '#4ec9b0', '#9cdcfe', '#dcdcaa', '#c586c0', '#6a9955', '#b5cea8', '#d16969'] },
  { name: 'Gotham', hero: '#2aa889', colors: ['#0a0f14', '#0f161d', '#1b2229', '#202830', '#314050', '#4e5165', '#98d1ce', '#c8e9e7', '#c23127', '#d26937', '#edb443', '#2aa889', '#599cab', '#33859e', '#195466', '#888ca6'] },
  { name: 'Iceberg', hero: '#84a0c6', colors: ['#0f1117', '#161821', '#1e2132', '#262a3a', '#2e313f', '#444b71', '#6b7089', '#a1a6bd', '#c6c8d1', '#d2d4de', '#e27878', '#e2a478', '#e9b189', '#b4be82', '#89b8c2', '#84a0c6', '#91acd1', '#a093c7'] },
  { name: 'Andromeda', hero: '#c74ded', colors: ['#1c1f26', '#23262e', '#2b2e38', '#363945', '#4a4e5c', '#6e7383', '#a9b0bf', '#d5ced9', '#ee5d43', '#ff9b52', '#ffe66d', '#96e072', '#00e8c6', '#6dcbf0', '#c74ded', '#ff00aa'] },
  { name: 'Fairy Floss', hero: '#c5a3ff', colors: ['#3f3a54', '#4a445e', '#5a5475', '#655f85', '#716799', '#8077a8', '#c2a9d6', '#f8f8f2', '#ffb8d1', '#ff857f', '#c5a3ff', '#c2ffdf', '#ffea00', '#67d8ef', '#f0c674'] },
  { name: 'Apprentice', hero: '#5f8787', colors: ['#1c1c1c', '#262626', '#303030', '#444444', '#6c6c6c', '#808080', '#a0a0a0', '#bcbcbc', '#af5f5f', '#ff8700', '#87875f', '#5f875f', '#5f8787', '#5f87af', '#5f5f87', '#87afff'] },
  { name: 'Everblush', hero: '#8ccf7e', colors: ['#141b1e', '#1a2327', '#232a2e', '#2d3437', '#3b4244', '#b3b9b8', '#dadada', '#8ccf7e', '#e5c76b', '#67b0e8', '#c47fd5', '#ef7d7d', '#6cbfbf', '#e57474', '#9bdead'] },
  { name: 'Gruvbox Material', hero: '#d8a657', colors: ['#1d2021', '#282828', '#32302f', '#3c3836', '#504945', '#665c54', '#7c6f64', '#928374', '#ddc7a1', '#ea6962', '#e78a4e', '#d8a657', '#a9b665', '#89b482', '#7daea3', '#d3869b'] },
  { name: 'Ubuntu', hero: '#e95420', colors: ['#2c001e', '#300a24', '#5e2750', '#77216f', '#333333', '#aea79f', '#c6c0b7', '#dddddd', '#f2f2f2', '#e95420', '#f99b11', '#f9b12c', '#84c9dc', '#3465a4'] },
  { name: 'Adwaita', hero: '#3584e4', colors: ['#241f31', '#3d3846', '#5e5c64', '#77767b', '#9a9996', '#c0bfbc', '#deddda', '#f6f5f4', '#3584e4', '#33d17a', '#f6d32d', '#ff7800', '#e01b24', '#9141ac', '#986a44', '#2190a4'] },
  { name: 'Campbell', hero: '#3b78ff', colors: ['#0c0c0c', '#1f1f1f', '#262626', '#3a3a3a', '#767676', '#cccccc', '#f2f2f2', '#c50f1f', '#e74856', '#13a10e', '#16c60c', '#c19c00', '#f9f1a5', '#0037da', '#3b78ff', '#881798', '#b4009e', '#3a96dd', '#61d6d6'] },
  { name: 'Aqua', hero: '#007aff', colors: ['#1d1d1f', '#3a3a3c', '#636366', '#86868b', '#aeaeb2', '#d1d1d6', '#e5e5ea', '#f2f2f7', '#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#64d2ff', '#007aff', '#5e5ce6', '#ff2d55', '#bf5af2'] },
  { name: 'Luna', hero: '#0054e3', colors: ['#0a246a', '#0054e3', '#235adb', '#316ac5', '#3a6ea5', '#79a8e8', '#b5cdee', '#c8d6e8', '#ece9d8', '#f6f5ee', '#ffffff', '#3c9e3c', '#7ab648', '#f6c344', '#ff8c00', '#d63a21'] },
  { name: 'MS-DOS', hero: '#0000aa', colors: ['#000000', '#0000aa', '#00aa00', '#00aaaa', '#aa0000', '#aa00aa', '#aa5500', '#aaaaaa', '#555555', '#5555ff', '#55ff55', '#55ffff', '#ff5555', '#ff55ff', '#ffff55', '#ffffff'] },
  { name: 'Commodore 64', hero: '#6f5eb4', colors: ['#000000', '#ffffff', '#68372b', '#70a4b2', '#6f3d86', '#588d43', '#352879', '#b8c76f', '#6f4f25', '#433900', '#9a6759', '#444444', '#6c6c6c', '#9ad284', '#6f5eb4', '#b2b2b2'] },
  { name: 'Game Boy', hero: '#9bbc0f', colors: ['#081820', '#0f380f', '#306230', '#346856', '#88c070', '#8bac0f', '#9bbc0f', '#cadc9f', '#e0f8d0'] },
  { name: 'Pip-Boy', hero: '#20c20e', colors: ['#050805', '#0a1408', '#10200d', '#16380f', '#1a5714', '#20c20e', '#41ff00', '#7dff5a', '#b9ffa8', '#d6ffcc', '#ffb000'] },
  { name: 'Amiga Workbench', hero: '#ff8800', colors: ['#000000', '#001133', '#003366', '#0055aa', '#0088cc', '#555555', '#777777', '#aaaaaa', '#cccccc', '#eeeeee', '#ffffff', '#ff8800', '#ffcc55', '#ff5522'] },
  { name: 'ZX Spectrum', hero: '#d80000', colors: ['#000000', '#0000d8', '#d80000', '#d800d8', '#00d800', '#00d8d8', '#d8d800', '#d8d8d8', '#0000ff', '#ff0000', '#ff00ff', '#00ff00', '#00ffff', '#ffff00', '#ffffff'] },
  { name: 'Desert', hero: '#cd5c5c', colors: ['#333333', '#555555', '#666666', '#999999', '#aaaaaa', '#cccccc', '#dddddd', '#eeeeee', '#ffffff', '#cd5c5c', '#ffa0a0', '#f0e68c', '#bdb76b', '#98fb98', '#87ceeb', '#6a5acd', '#ffdead'] },
  { name: 'Twilight', hero: '#cf6a4c', colors: ['#141414', '#1e1e1e', '#262626', '#333333', '#4d4d4d', '#5f5a60', '#7a7268', '#cf6a4c', '#cd8a3c', '#f9ee98', '#8f9d6a', '#7587a6', '#9b859d', '#afc4db', '#f8f8f8', '#cda869'] },
  { name: 'IR_Black', hero: '#96cbfe', colors: ['#000000', '#121212', '#1a1a1a', '#242424', '#333333', '#666666', '#7c7c7c', '#999999', '#f8f8f8', '#ff6c60', '#e18964', '#ffffb6', '#a8ff60', '#96cbfe', '#b474dd', '#ff73fd', '#c6c5fe'] },
  { name: 'Espresso Libre', hero: '#0066ff', colors: ['#2a211c', '#3a312b', '#4a3f38', '#5c5047', '#8a7a6d', '#bda99a', '#d9cbb8', '#e8ddcd', '#f2e8d8', '#0066ff', '#1a921c', '#9bc700', '#efe43d', '#c5656b', '#43a8ed', '#cd9bfa'] },
  { name: 'Railscasts', hero: '#cc7833', colors: ['#232323', '#2b2b2b', '#333333', '#3a3a3a', '#4d4d4d', '#6e6e6e', '#a0a0a0', '#e6e1dc', '#da4939', '#cc7833', '#ffc66d', '#a5c261', '#519f50', '#6d9cbe', '#b6b3eb', '#bc9458'] },
  { name: 'Blackboard', hero: '#ff6400', colors: ['#0c1021', '#141a30', '#1d2440', '#2a3355', '#3a4568', '#6a7590', '#a0a8bf', '#f8f8f8', '#fbde2d', '#d8fa3c', '#61ce3c', '#8da6ce', '#ff6400', '#ff2c70'] },
  { name: 'Sunburst', hero: '#e28964', colors: ['#000000', '#161616', '#262626', '#363636', '#545454', '#8a8a8a', '#c0c0c0', '#f8f8f8', '#c0362c', '#e28964', '#e9c062', '#99cf50', '#3387cc', '#3e87e3', '#9b859d', '#cda869'] },
  { name: 'Tango', hero: '#3465a4', colors: ['#2e3436', '#555753', '#888a85', '#babdb6', '#d3d7cf', '#eeeeec', '#204a87', '#3465a4', '#729fcf', '#ce5c00', '#8f5902', '#c4a000', '#4e9a06', '#8ae234', '#ef2929', '#cc0000', '#75507b', '#ad7fa8', '#06989a'] },
  { name: 'Mocha', hero: '#8ab3b5', colors: ['#3b3228', '#534636', '#645240', '#7e705a', '#b8afad', '#d0c8c6', '#e9e1dd', '#f5eeeb', '#cb6077', '#d28b71', '#f4bc87', '#beb55b', '#7bbda4', '#8ab3b5', '#a89bb9'] },
  { name: 'Eighties', hero: '#6699cc', colors: ['#2d2d2d', '#393939', '#515151', '#747369', '#a09f93', '#d3d0c8', '#e8e6df', '#f2f0ec', '#f2777a', '#f99157', '#ffcc66', '#99cc99', '#66cccc', '#6699cc', '#cc99cc'] },
  { name: 'One Light', hero: '#4078f2', colors: ['#fafafa', '#e5e5e6', '#d4d4d4', '#a0a1a7', '#696c77', '#383a42', '#e45649', '#986801', '#c18401', '#50a14f', '#0184bc', '#4078f2', '#a626a4'] },
  { name: 'Peachpuff', hero: '#a52a2a', colors: ['#ffdab9', '#ffe4cc', '#f5cfa8', '#d4a373', '#a0522d', '#8b4513', '#5c3a21', '#2b2b2b', '#000000', '#a52a2a', '#c00000', '#2e8b57', '#0000ff', '#a020f0', '#ff8c00'] },
  { name: 'Spacemacs', hero: '#4f97d7', colors: ['#1f2022', '#282828', '#444155', '#585858', '#b8b8b8', '#a3a3a3', '#e8e8e8', '#f8f8f8', '#f2241f', '#ffa500', '#b1951d', '#67b11d', '#2d9574', '#4f97d7', '#a31db1'] },
  { name: 'NES', hero: '#0078f8', colors: ['#000000', '#7c7c7c', '#bcbcbc', '#f8f8f8', '#a4e4fc', '#3cbcfc', '#0078f8', '#0000fc', '#b8b8f8', '#6888fc', '#0058f8', '#d8b8f8', '#9878f8', '#6844fc', '#f8b8f8', '#f878f8', '#d800cc', '#f85898', '#e40058', '#f0d0b0', '#f87858', '#f83800', '#fce0a8', '#fca044', '#e45c10', '#f8d878', '#f8b800', '#ac7c00', '#d8f878', '#b8f818', '#00d800', '#b8f8b8', '#58d854', '#00a800', '#00e8d8'] },
  { name: 'Cupcake', hero: '#7297b9', colors: ['#fbf1f2', '#f2f1f4', '#d8d5dd', '#bfb9c6', '#a59fad', '#8b8198', '#72677e', '#585062', '#d57e85', '#ebb790', '#dcb16c', '#a3b367', '#69a9a7', '#7297b9', '#bb99b4'] },
];

// Paletas base NO generadas (su CSS es a mano); swatch = sus 6 tonos claros.
const BASE_PALETTES = [
  { id: 'blue', name: 'Arctic Ice', swatch: ['#c1e8ff', '#7da0ca', '#5483b3', '#2b4b85', '#052659', '#021024'] },
  { id: 'teal', name: 'Sea Glass', swatch: ['#e6f4f4', '#6ba3be', '#0c969c', '#274d60', '#032f30', '#031716'] }
];

// Construye los tokens claro/oscuro de una paleta COMPLETA ({ colors, hero }):
//  - Los NEUTROS (baja croma) arman el "armazon" (night/navy/mid/sky/ice) de forma
//    coherente: se detecta su FAMILIA de matiz dominante.
//  - El color HEROE declarado es el ACENTO (steel), fiel a su matiz y anti-neon.
//  - Los colores vivos que sobran son acentos secundarios (text-accent, glow).
//  - `mist`, `glow` y la escala oscura son sub-tonos derivados.
function buildTokens(colors, heroHex = null) {
  const chroma = (c) => { const h = hsl(c); return h.s * (1 - Math.abs(2 * h.l - 1)); };
  const hueDist = (a, b) => { const d = Math.abs((hsl(a).h - hsl(b).h) * 360); return d > 180 ? 360 - d : d; };
  const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r}, ${g}, ${b}, ${a})`; };

  // 1) Neutros = colores de baja croma; definen el armazon del tema.
  const low = colors.filter((c) => chroma(c) < 0.25);
  const neutrals = low.length >= 3 ? low : [...colors].sort((a, b) => chroma(a) - chroma(b)).slice(0, 3);

  // 2) Familia dominante entre los NEUTROS: el grupo (matiz +/-60) con mas croma.
  let family = null;
  for (const c of neutrals) {
    if (chroma(c) < 0.02) continue;
    const weight = neutrals.filter((x) => hueDist(x, c) <= 60).reduce((sum, x) => sum + chroma(x), 0);
    if (!family || weight > family.weight) family = { anchor: c, weight };
  }
  if (!family) family = { anchor: heroHex || neutrals[0] || colors[0], weight: 0 };

  // Matiz/croma de la familia: promedio circular ponderado por croma (ignora grises).
  const members = neutrals.filter((x) => hueDist(x, family.anchor) <= 60 && chroma(x) > 0.02);
  const pool = members.length ? members : [family.anchor];
  let vx = 0, vy = 0, cSum = 0, wSum = 0;
  for (const x of pool) {
    const w = Math.max(chroma(x), 0.05);
    vx += Math.cos(hsl(x).h * Math.PI * 2) * w;
    vy += Math.sin(hsl(x).h * Math.PI * 2) * w;
    cSum += chroma(x);
    wSum += w;
  }
  let anchorHue = (Math.atan2(vy, vx) / (Math.PI * 2) + 1) % 1;
  const anchorChroma = Math.min(0.7, (cSum / wSum) * 1.15);
  // Temas grises (sin neutros con croma): el matiz del heroe tinta el armazon.
  if (!neutrals.some((x) => chroma(x) > 0.02) && heroHex) anchorHue = hsl(heroHex).h;
  // Sub-tono: cuanto mas grises son los neutros reales, mas se tine el armazon con el
  // matiz del heroe, asi dos temas grises no convergen y cada tema conserva identidad.
  const neutralChroma = pool.reduce((sum, x) => sum + chroma(x), 0) / pool.length;
  if (heroHex && neutralChroma < 0.12) {
    const greyness = 1 - neutralChroma / 0.12;
    const heroH = hsl(heroHex).h;
    let dh = heroH - anchorHue;
    if (dh > 0.5) dh -= 1;
    if (dh < -0.5) dh += 1;
    anchorHue = (anchorHue + dh * (0.3 + 0.4 * greyness) + 1) % 1;
  }

  // 3) Reparto: el HEROE es el acento; los neutros de su familia arman el armazon;
  //    los colores vivos que sobran quedan como acentos secundarios.
  const inFamily = (x) => hueDist(x, family.anchor) <= 60;
  const steelSrc = heroHex || [...colors].sort((a, b) => chroma(b) - chroma(a))[0];
  const chromePool = neutrals.filter(inFamily).sort((a, b) => lum(a) - lum(b));
  const spare = colors
    .filter((x) => !neutrals.includes(x) && x !== steelSrc)
    .sort((a, b) => chroma(b) - chroma(a));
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
      const h = hsl(src);
      // Fuente casi gris: toma el matiz del armazon (tintado con el heroe) para que
      // el tema tenga identidad en vez de un gris sin matiz.
      if (h.s < 0.06) {
        return fromHsl(anchorHue, Math.min(Math.max(anchorChroma * 0.35, satFloor), satCap), targetL);
      }
      return fromHsl(h.h, Math.min(Math.max(h.s, satFloor), satCap), targetL);
    }
    return fromHsl(anchorHue, Math.min(anchorChroma * 0.6, satCap), targetL);
  };

  // 4) Tema claro: armazon coherente + acento vivo.
  let ice = roleColor(roleSrc.ice, 0.92, 0.6);
  const mist = fromHsl(hsl(ice).h, Math.min(hsl(ice).s * 0.7 + 0.02, 0.3), Math.min(0.975, hsl(ice).l + 0.04));
  let night = reachContrast(ice, roleColor(roleSrc.night, 0.14, 0.7), 8);
  let navy = reachContrast('#ffffff', roleColor(roleSrc.navy, 0.22, 0.9, 0.5), 4.5);
  let mid = reachContrast(ice, roleColor(roleSrc.mid, 0.42, 0.6), 5);
  let sky = reachContrast(ice, roleColor(roleSrc.sky, 0.76, 0.5), 1.5);
  // Acento fiel al color real del tema: se conserva su matiz y se dosifica la
  // saturacion (nada neon); la luminosidad parte del color real y solo se ajusta
  // lo necesario para el contraste.
  const accS = Math.min(Math.max(hsl(steelSrc).s * 0.85, 0.32), 0.68);
  let steel = reachContrast('#ffffff', fromHsl(hsl(steelSrc).h, accS, Math.max(Math.min(hsl(steelSrc).l, 0.58), 0.42)), 3);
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
  // El acento del modo oscuro es EL MISMO acento del tema (no un color sobrante,
  // que daba matices raros), atenuado para no encandilar sobre el canvas oscuro.
  const darkAccentSrc = steelSrc;
  // El acento secundario real del tema (un color vivo que sobra) tinta el texto acentuado.
  const textAccentSrc = spare[0] || steelSrc;
  const accDS = Math.min(Math.max(hsl(darkAccentSrc).s * 0.8, 0.34), 0.58);
  const steelD = reachContrast(iceD, fromHsl(hsl(darkAccentSrc).h, accDS, Math.max(Math.min(hsl(darkAccentSrc).l, 0.66), 0.56)), 4.5);
  const midD = reachContrast(iceD, setS(setL(ice, 0.78), Math.min(hsl(ice).s, 0.4)), 6);
  const darkNavySrc = navy;
  const navyD = reachContrast('#ffffff', fromHsl(hsl(darkNavySrc).h, Math.min(Math.max(hsl(darkNavySrc).s * 0.9, 0.5), 0.72), 0.44), 4.5);
  const textStrong = setS(setL(mix(ice, '#ffffff', 0.75), 0.94), 0.15);
  const textAccent = fromHsl(hsl(textAccentSrc).h, Math.min(Math.max(hsl(textAccentSrc).s * 0.8, 0.35), 0.62), 0.8);
  const hover = setL(navyD, Math.max(0.22, hsl(navyD).l - 0.1));
  const canvasTop = setL(iceD, hsl(iceD).l - 0.028);
  const canvasBottom = setL(iceD, hsl(iceD).l + 0.03);
  const glowDark = rgba(mix(iceD, '#ffffff', 0.3), 0.07);
  const dark = { night: nightD, navy: navyD, mid: midD, steel: steelD, sky: skyD, ice: iceD, white: whiteD, mist: mistD, textStrong, textAccent, hover, canvasTop, canvasBottom, glow: glowDark };

  // Provenir (informativo): que color base alimenta cada token.
  const used = new Set([...chromePool, steelSrc, ...spare.slice(0, 4)]);
  const unusedBases = colors.filter((x) => !used.has(x));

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
  return { light, dark, diagnostics, accent: light.steel, extras: spare.slice(0, 3), unusedBases };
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

// Curaduria: la unica fuente es NEW_PALETTES. Contamos cuantas paletas son unicas.
const uniqueCount = new Set(
  NEW_PALETTES.map((p) => p.colors.map((c) => c.toLowerCase()).sort().join(','))
).size;

const results = NEW_PALETTES.map((entry, i) => {
  const id = `p${String(i + 1).padStart(2, '0')}`;
  return { id, name: entry.name, pal: entry.colors, ...buildTokens(entry.colors, entry.hero) };
});

// Metadata completa: las 2 base escritas a mano + las 48 generadas. La muestra de
// las generadas son las 9 principales: la rampa de 6 (claro -> oscuro) mas los
// acentos secundarios reales de la paleta. El orden de la lista NO implica
// jerarquia de color; cada paleta se muestra por su NOMBRE.
const META = [
  ...BASE_PALETTES.map((base) => ({ id: base.id, label: base.name, swatch: base.swatch })),
  ...results.map((r) => {
    const swatch = [r.light.ice, r.light.sky, r.light.steel, r.light.mid, r.light.navy, r.light.night, ...r.extras];
    while (swatch.length < 9) swatch.push(r.light.mist);
    return { id: r.id, label: r.name, swatch };
  })
];
const labelById = new Map(META.map((m) => [m.id, m.label]));

let cssSection = '';
for (const r of results) cssSection += css(r, labelById.get(r.id));

// --------------------------------------------------------------- palettes.js
const entry = (m) => `  { id: '${m.id}', label: '${m.label}', swatch: ${JSON.stringify(m.swatch)} }`;
const js = `/**
 * palettes.js
 * ---------------------------------------------------------------------------
 * Fuente unica de la metadata de paletas del tema. Cada paleta es una paleta
 * COMPLETA ({ name, colors, hero }); se aplica como data-theme="<id>-<modo>"
 * (claro/oscuro) y los tokens viven en style.css. Este modulo lo comparten
 * useTheme.js y VisualSettingsPanel.
 *
 * swatch = las 9 principales: la rampa de 6 (claro -> oscuro) mas 3 acentos
 * secundarios reales de la paleta, para la muestra.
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
console.log(`palettes: ${META.length} totales (2 base + ${results.length} con nombre)`);
console.log(`paletas unicas: ${uniqueCount}`);
const TARGETS = { 'light night/ice': 8, 'light mid/ice': 5, 'light white/navy': 4.5, 'light steel/white': 3, 'dark strong/ice': 9, 'dark mid/ice': 6, 'dark white/navy': 4.5, 'dark steel/ice': 4.5 };
const mins = {};
for (const r of results) for (const [k, v] of Object.entries(r.diagnostics)) mins[k] = Math.min(mins[k] ?? 99, v);
for (const [k, t] of Object.entries(TARGETS)) {
  const m = mins[k];
  console.log(`${m >= t ? 'OK  ' : 'MISS'} ${k}: min=${m.toFixed(2)} target=${t}`);
  if (m < t) for (const r of results) if (r.diagnostics[k] < t) console.log(`       - ${r.name}: ${r.diagnostics[k].toFixed(2)}`);
}
console.log('labels: ' + META.map((m) => m.label).join(', '));

// ------------------------------------------------------------------- audit
// Modo QA: evalua cada paleta generada (ramp, croma, fondos, elevacion, matices).
if (process.argv.includes('--audit')) {
  const sat = (hex) => hsl(hex).s;
  const chroma = (hex) => { const h = hsl(hex); return h.s * (1 - Math.abs(2 * h.l - 1)); };
  const hueDist = (a, b) => { const d = Math.abs((hsl(a).h - hsl(b).h) * 360); return d > 180 ? 360 - d : d; };
  const ORDER = ['night', 'navy', 'mid', 'steel', 'sky', 'ice'];
  console.log(`\n=== AUDIT (${results.length} generadas) ===`);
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
