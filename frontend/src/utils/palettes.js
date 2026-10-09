/**
 * palettes.js
 * ---------------------------------------------------------------------------
 * Fuente unica de la metadata de paletas del tema. Cada paleta es un juego de
 * 6 tonos; se aplica como data-theme="<id>-<modo>" (claro/oscuro) y los tokens
 * viven en style.css. Este modulo lo comparten useTheme.js y VisualSettingsPanel.
 *
 * swatch = [fondo claro, acento, texto oscuro] para la muestra del panel.
 */
export const PALETTES = [
  { id: 'blue', label: 'Azul', swatch: ["#c1e8ff","#5483b3","#021024"] },
  { id: 'teal', label: 'Teal', swatch: ["#e6f4f4","#0c969c","#031716"] },
  { id: 'p01', label: 'Paleta #1', swatch: ['#feedcd', '#e94416', '#051f45'] },
  { id: 'p02', label: 'Paleta #2', swatch: ['#fee7cd', '#df6f06', '#4f0f02'] },
  { id: 'p03', label: 'Paleta #3', swatch: ['#fce7cf', '#e77518', '#342d1d'] },
  { id: 'p04', label: 'Paleta #4', swatch: ['#eae2e1', '#9e6166', '#490a09'] },
  { id: 'p05', label: 'Paleta #5', swatch: ['#fdf0ce', '#559e80', '#1d2135'] },
  { id: 'p06', label: 'Paleta #6', swatch: ['#dfe9ec', '#a2705d', '#34251e'] },
  { id: 'p07', label: 'Paleta #7', swatch: ['#e6efdc', '#769d49', '#2a381a'] },
  { id: 'p08', label: 'Paleta #8', swatch: ['#dae8f1', '#5889a7', '#182e39'] },
  { id: 'p09', label: 'Paleta #9', swatch: ['#dcecef', '#589fa7', '#0c3c46'] },
  { id: 'p10', label: 'Paleta #10', swatch: ['#deeded', '#2d9eac', '#1a3038'] },
  { id: 'p11', label: 'Paleta #11', swatch: ['#e1e4ea', '#049ac8', '#1c2935'] },
  { id: 'p12', label: 'Paleta #12', swatch: ['#dee4ed', '#4f7eb0', '#2f2325'] },
  { id: 'p13', label: 'Paleta #13', swatch: ['#fde3ce', '#9b6490', '#040d3a'] },
  { id: 'p14', label: 'Paleta #14', swatch: ['#d2e1f9', '#3f96c0', '#03114e'] },
  { id: 'p15', label: 'Paleta #15', swatch: ['#fee9cd', '#d66629', '#1a3638'] },
  { id: 'p16', label: 'Paleta #16', swatch: ['#ede1de', '#e31c1c', '#381c1a'] },
  { id: 'p17', label: 'Paleta #17', swatch: ['#ede7de', '#bd8229', '#4e2303'] },
  { id: 'p18', label: 'Paleta #18', swatch: ['#fedfcd', '#9d626a', '#260804'] },
  { id: 'p19', label: 'Paleta #19', swatch: ['#e2e8e9', '#778888', '#4b0610'] },
  { id: 'p20', label: 'Paleta #20', swatch: ['#e4ecfc', '#ac8953', '#052718'] },
  { id: 'p21', label: 'Paleta #21', swatch: ['#fcd5cf', '#60799f', '#1d1d34'] },
  { id: 'p22', label: 'Paleta #22', swatch: ['#dfe2ec', '#5d85a2', '#031b4f'] },
  { id: 'p23', label: 'Paleta #23', swatch: ['#edcffc', '#935ca3', '#041c24'] },
  { id: 'p24', label: 'Paleta #24', swatch: ['#dfe9ec', '#537fac', '#36211c'] },
  { id: 'p25', label: 'Paleta #25', swatch: ['#fee7cd', '#e67419', '#33211e'] },
  { id: 'p26', label: 'Paleta #26', swatch: ['#dcedef', '#2d9f8f', '#34271d'] },
  { id: 'p27', label: 'Paleta #27', swatch: ['#ddedee', '#059ba1', '#381f1a'] },
  { id: 'p28', label: 'Paleta #28', swatch: ['#fbe6d0', '#579b9a', '#33251e'] },
  { id: 'p29', label: 'Paleta #29', swatch: ['#cefbfd', '#68629d', '#02114f'] },
  { id: 'p30', label: 'Paleta #30', swatch: ['#fbe4d0', '#8a7c75', '#322420'] },
  { id: 'p31', label: 'Paleta #31', swatch: ['#dfe5ec', '#61839e', '#480a15'] }
];

export const PALETTE_IDS = PALETTES.map((palette) => palette.id);
