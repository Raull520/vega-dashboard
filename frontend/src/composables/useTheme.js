/**
 * useTheme.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: administrar el tema visual del dashboard. Un tema es la
 * combinación de una PALETA (familia de color) y un MODO (claro u oscuro):
 *
 *   - Paletas: `blue` (la actual) y `teal` (la nueva).
 *   - Modos:   `light` (claro) y `dark` (oscuro).
 *
 * El resultado se aplica como `data-theme="<paleta>-<modo>"` en <html>, que
 * activa los overrides de tokens definidos en `style.css`. La elección se
 * persiste en localStorage.
 *
 * Es un store simple a nivel de módulo: cualquier componente que llame a
 * `useTheme()` comparte el mismo estado reactivo (no hay dos copias del tema).
 */
import { computed, ref } from 'vue';
import { PALETTE_IDS } from '../utils/palettes.js';

// Clave de localStorage propia de Vega para el tema elegido.
const THEME_KEY = 'vega:theme';
// Paletas y modos soportados (la lista de paletas vive en utils/palettes.js).
const PALETTES = PALETTE_IDS;
const MODES = ['light', 'dark'];
// Tema por defecto: la paleta actual en claro.
const DEFAULT_THEME = { palette: 'blue', mode: 'light' };

/** Lee el valor crudo guardado (best-effort). */
function loadRaw() {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

/**
 * Normaliza el valor guardado a `{ palette, mode }`. Acepta el formato nuevo
 * (`blue-dark`) y migra los valores viejos (`light`/`dark`) a la paleta azul.
 */
function normalize(raw) {
  if (raw === 'dark') {
    return { palette: 'blue', mode: 'dark' };
  }
  if (raw === 'light') {
    return { palette: 'blue', mode: 'light' };
  }
  const [palette, mode] = String(raw || '').split('-');
  if (PALETTES.includes(palette) && MODES.includes(mode)) {
    return { palette, mode };
  }
  return { ...DEFAULT_THEME };
}

/**
 * Aplica el tema al <html>. Siempre escribimos `data-theme`; cuando la
 * combinación no tiene un bloque de overrides propio (p. ej. `blue-light`) rige
 * la paleta base de `@theme`.
 */
function applyTheme(value) {
  if (typeof document === 'undefined') {
    return;
  }
  document.documentElement.dataset.theme = value;
}

const stored = normalize(loadRaw());
const palette = ref(stored.palette);
const mode = ref(stored.mode);
// Combinación actual (`<paleta>-<modo>`), derivada de las dos anteriores.
const theme = computed(() => `${palette.value}-${mode.value}`);

// Se aplica una vez al cargar el módulo para que el tema guardado esté activo
// desde el primer render (sin parpadeo).
applyTheme(theme.value);

/** Persiste la combinación actual (best-effort). */
function persist() {
  try {
    localStorage.setItem(THEME_KEY, theme.value);
  } catch {
    // Persistencia best-effort: el tema igual se aplica en esta sesión.
  }
}

export function useTheme() {
  /** Cambia la paleta conservando el modo actual. */
  function setPalette(next) {
    if (!PALETTES.includes(next)) {
      return;
    }
    palette.value = next;
    applyTheme(theme.value);
    persist();
  }

  /** Cambia el modo (claro/oscuro) conservando la paleta actual. */
  function setMode(next) {
    if (!MODES.includes(next)) {
      return;
    }
    mode.value = next;
    applyTheme(theme.value);
    persist();
  }

  return { palette, mode, theme, setPalette, setMode, palettes: PALETTES, modes: MODES };
}
