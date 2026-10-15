/**
 * clipboardNotes.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: la lógica PURA del bloc de notas del panel Portapapeles
 * (`ClipboardPanel.vue`). Una nota es `{ id, number, name, text, createdAt }` y
 * la lista se guarda en `localStorage` bajo `vega:clipboardNotes`, así el
 * contenido sobrevive a cerrar el panel, recargar la página y cerrar la app.
 *
 * `number` es el NÚMERO de la nota (`#1`, `#2`, …) y se guarda con ella: es un
 * identificador estable, no una posición. Si borrás `#2`, las otras conservan su
 * número y la próxima nota nueva sigue la cuenta desde el mayor (`#4`), sin
 * pisar el número de nadie. NO es editable: lo asigna `nextNoteNumber`.
 *
 * `name` es el NOMBRE PROPIO que el usuario le pone a la nota ("Respuesta CRM",
 * "Comando deploy"). Es opcional: vacío significa "sin nombre" y el panel muestra
 * solo el `#N`. Acompaña al número, no lo reemplaza, así el identificador estable
 * y la numeración automática siguen intactos. Lo edita `renameNote`.
 *
 * Vive aparte del componente por dos motivos:
 *  1. es lógica sin DOM ni Vue, así se puede testear con `node` (ver
 *     `scripts/clipboard-notes.test.js`);
 *  2. las funciones de storage aceptan un `storage` inyectable (mismo contrato
 *     mínimo que `localStorage`) para poder testear cuota llena y storage roto.
 *
 * Reglas: nada de acá lanza. Un storage bloqueado, ausente o lleno se degrada a
 * `[]` (al leer) o a `{ ok: false, error }` (al escribir).
 */

// Clave de localStorage de la lista de notas.
export const NOTES_STORAGE_KEY = 'vega:clipboardNotes';
// Tope de notas guardadas: al llegar, la más vieja se descarta. Acota el tamaño
// del localStorage (que ronda los 5 MB) sin sorpresas.
export const MAX_NOTES = 200;
// Tope del NOMBRE propio de una nota. Es una etiqueta de encabezado, no un
// párrafo: acota el ancho del header y lo que se guarda.
export const MAX_NOTE_NAME = 60;

/** ¿Es un nombre de nota usable? Entero positivo (1, 2, 3, …). */
function isValidNumber(value) {
  return Number.isInteger(value) && value > 0;
}

/**
 * Sanea el NOMBRE propio de una nota. El encabezado es de UNA línea, así que
 * cualquier salto de línea o corrida de espacios se colapsa a un espacio simple;
 * después se recortan los extremos y se acota a `MAX_NOTE_NAME`.
 *
 * Un resultado vacío es válido y significa "sin nombre": el panel muestra solo el
 * `#N`. Nada de acá lanza (recibe `undefined` sin problema).
 *
 * @param {unknown} value
 * @returns {string}
 */
export function sanitizeNoteName(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NOTE_NAME);
}

/**
 * Genera un id único y ordenable (`<ms>-<aleatorio>`). El sello de tiempo va
 * primero para que el orden lexicográfico acompañe al temporal.
 */
export function makeNoteId(now = Date.now()) {
  return `${now}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Arma una nota nueva. El texto se guarda TAL CUAL (sin trim): si alguien pega un
 * JSON con indentación, la indentación es parte de lo que quiso guardar.
 */
export function makeNote(text, now = Date.now(), id = makeNoteId(now), number = 1) {
  return { id, number, name: '', text: String(text ?? ''), createdAt: now };
}

/**
 * El NÚMERO que le toca a la próxima nota: el mayor guardado + 1 (así nunca
 * repite un número vivo), o `1` si todavía no hay ninguna numerada.
 */
export function nextNoteNumber(notes) {
  let max = 0;
  for (const note of notes || []) {
    const candidate = note ? Number(note.number) : 0;
    if (isValidNumber(candidate) && candidate > max) {
      max = candidate;
    }
  }
  return max + 1;
}

/**
 * Sanea lo leído de `localStorage`: descarta lo que no sea un array de notas con
 * texto útil, completa el id/fecha/número/name faltantes y acota la cantidad a
 * `MAX_NOTES`. Es la única puerta de entrada de datos externos, por eso es
 * defensiva.
 *
 * Los NÚMEROS faltantes (notas guardadas antes de que existieran, o un storage
 * tocado a mano) se completan RECORRIENDO DESDE EL FINAL, porque la lista viene
 * de más nueva a más vieja: así la nota más vieja recibe el número más bajo y la
 * numeración acompaña el orden de creación.
 */
export function sanitizeNotes(raw) {
  if (!Array.isArray(raw)) {
    return [];
  }
  const clean = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    if (typeof entry.text !== 'string' || entry.text.trim() === '') {
      continue;
    }
    const createdAt = Number.isFinite(entry.createdAt) && entry.createdAt > 0 ? entry.createdAt : 0;
    const hasId =
      (typeof entry.id === 'string' && entry.id !== '') ||
      (typeof entry.id === 'number' && Number.isFinite(entry.id));
    clean.push({
      id: hasId ? String(entry.id) : makeNoteId(createdAt),
      number: isValidNumber(entry.number) ? entry.number : null,
      // Las notas guardadas antes de que existiera el nombre llegan sin el campo:
      // se completan con '' (sin nombre), no se descartan.
      name: sanitizeNoteName(entry.name),
      text: entry.text,
      createdAt
    });
    if (clean.length === MAX_NOTES) {
      break;
    }
  }
  // Completa los nombres que faltan de más vieja a más nueva.
  let max = 0;
  for (const note of clean) {
    if (note.number && note.number > max) {
      max = note.number;
    }
  }
  for (let index = clean.length - 1; index >= 0; index -= 1) {
    if (clean[index].number === null) {
      max += 1;
      clean[index].number = max;
    }
  }
  return clean;
}

/**
 * Devuelve la lista con una nota nueva al FRENTE (lo más reciente primero), con
 * su número asignado, sin nombre propio y recortada al tope. Un texto vacío o de
 * solo espacios no agrega nada.
 */
export function addNote(notes, text, now = Date.now(), id = makeNoteId(now)) {
  if (typeof text !== 'string' || text.trim() === '') {
    return notes;
  }
  return [makeNote(text, now, id, nextNoteNumber(notes)), ...notes].slice(0, MAX_NOTES);
}

/** Devuelve la lista sin la nota del id pedido (id inexistente = lista igual). */
export function removeNote(notes, id) {
  return notes.filter((note) => note.id !== id);
}

/**
 * Le pone (o le saca) el NOMBRE propio a una nota. Devuelve una lista NUEVA: no
 * muta la original, así el panel puede guardarla y seguir con su reactividad.
 *
 * El `number` NO se toca: sigue siendo el identificador estable. Un nombre vacío
 * (o de solo espacios) deja la nota SIN nombre, y el panel vuelve a mostrar solo
 * el `#N`. Un id que no existe devuelve la lista igual.
 *
 * @param {Array<object>} notes
 * @param {string} id
 * @param {string} name
 * @returns {Array<object>}
 */
export function renameNote(notes, id, name) {
  const clean = sanitizeNoteName(name);
  return (notes || []).map((note) => (note.id === id ? { ...note, name: clean } : note));
}

/** `localStorage` si está disponible; `null` si no (Node, modo privado, etc.). */
function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/** Lee la lista guardada. Cualquier problema se degrada a una lista vacía. */
export function loadNotes(storage = defaultStorage()) {
  if (!storage) {
    return [];
  }
  try {
    const raw = storage.getItem(NOTES_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    return sanitizeNotes(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * Guarda la lista. Nunca lanza: en el navegador, un texto muy grande puede
 * agotar la cuota del localStorage y ese error se reporta como `{ ok: false }`
 * para que el panel lo muestre en vez de romperse en silencio.
 */
export function persistNotes(notes, storage = defaultStorage()) {
  if (!storage) {
    return { ok: false, error: 'Este navegador no tiene almacenamiento local disponible.' };
  }
  try {
    storage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes));
    return { ok: true };
  } catch (err) {
    const name = err && err.name ? String(err.name) : '';
    const quota = name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
    return {
      ok: false,
      error: quota
        ? 'No hay espacio para guardar: borrá alguna nota o acortá la más larga.'
        : `No se pudo guardar el portapapeles: ${err && err.message ? err.message : 'error desconocido'}.`
    };
  }
}

export default {
  NOTES_STORAGE_KEY,
  MAX_NOTES,
  MAX_NOTE_NAME,
  makeNote,
  makeNoteId,
  sanitizeNoteName,
  nextNoteNumber,
  sanitizeNotes,
  addNote,
  removeNote,
  renameNote,
  loadNotes,
  persistNotes
};
