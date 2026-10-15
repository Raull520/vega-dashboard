/**
 * clipboard-notes.test.js
 * ---------------------------------------------------------------------------
 * Verifica la lógica PURA del bloc de notas del panel Portapapeles
 * (`frontend/src/utils/clipboardNotes.js`) sin tocar el DOM ni el navegador:
 *  1. `sanitizeNotes` descarta basura y entradas sin texto útil.
 *  2. `sanitizeNotes` acota la cantidad a `MAX_NOTES`.
 *  3. `addNote` pone la nota nueva al FRENTE y conserva el texto tal cual.
 *  4. `addNote` ignora un texto vacío o de solo espacios.
 *  5. `addNote` recorta la nota más vieja al llegar al tope.
 *  6. `removeNote` quita por id sin tocar el resto.
 *  7. `loadNotes` devuelve `[]` ante storage roto, JSON inválido o ausente.
 *  8. `persistNotes` nunca lanza: ante una cuota llena devuelve `{ ok: false }`.
 *  9. Round-trip: lo persistido se vuelve a leer igual.
 * 10. Cada nota lleva su NÚMERO (`#1`, `#2`, …): se asigna al crearla, es
 *     estable ante borrados y NO se renumera.
 * 11. El NOMBRE propio: se sanea, se edita con `renameNote`, se puede dejar
 *     vacío, y NO altera el número.
 *
 * Uso: `node scripts/clipboard-notes.test.js` (o `npm run test:clipboard-notes`)
 */
import assert from 'node:assert/strict';

import {
  MAX_NOTES,
  MAX_NOTE_NAME,
  NOTES_STORAGE_KEY,
  addNote,
  loadNotes,
  makeNote,
  nextNoteNumber,
  persistNotes,
  removeNote,
  renameNote,
  sanitizeNoteName,
  sanitizeNotes
} from '../src/utils/clipboardNotes.js';

// Contadores simples para el resumen final.
let passed = 0;
let failed = 0;

/** Ejecuta un paso del test y reporta PASS/FAIL sin frenar los siguientes. */
function step(label, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS  ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL  ${label}`);
    console.log(`      ${err.message}`);
  }
}

/** Storage falso en memoria: mismo contrato mínimo que `localStorage`. */
function fakeStorage(initial = null) {
  const map = new Map();
  if (initial !== null) {
    map.set(NOTES_STORAGE_KEY, initial);
  }
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    }
  };
}

step('sanitizeNotes: descarta basura que no es un array de notas', () => {
  assert.deepEqual(sanitizeNotes(null), []);
  assert.deepEqual(sanitizeNotes(undefined), []);
  assert.deepEqual(sanitizeNotes('texto'), []);
  assert.deepEqual(sanitizeNotes(42), []);
  assert.deepEqual(sanitizeNotes({ text: 'no soy un array' }), []);
});

step('sanitizeNotes: descarta entradas sin texto útil y conserva las válidas', () => {
  const clean = sanitizeNotes([
    { id: 'a', text: 'JSON pegado', createdAt: 1700000000000 },
    { id: 'b', text: '   ', createdAt: 1700000000001 },
    { id: 'c', text: '', createdAt: 1700000000002 },
    { id: 'd', createdAt: 1700000000003 },
    null,
    'suelto',
    { id: 'e', text: 'otra nota', createdAt: 1700000000004 }
  ]);
  assert.equal(clean.length, 2);
  assert.equal(clean[0].text, 'JSON pegado');
  assert.equal(clean[0].id, 'a');
  assert.equal(clean[1].text, 'otra nota');
  assert.equal(clean[1].createdAt, 1700000000004);
});

step('sanitizeNotes: completa id y createdAt cuando faltan o son inválidos', () => {
  const [note] = sanitizeNotes([{ text: 'sin metadatos', id: '', createdAt: 'ayer' }]);
  assert.equal(note.text, 'sin metadatos');
  assert.equal(typeof note.id, 'string');
  assert.notEqual(note.id, '');
  assert.equal(note.createdAt, 0);
});

step('sanitizeNotes: acota la cantidad al tope', () => {
  const many = Array.from({ length: MAX_NOTES + 25 }, (_, i) => ({
    id: `n${i}`,
    text: `nota ${i}`,
    createdAt: i
  }));
  const clean = sanitizeNotes(many);
  assert.equal(clean.length, MAX_NOTES);
  assert.equal(clean[0].id, 'n0');
});

step('makeNote: arma id y fecha, y conserva el texto tal cual', () => {
  const note = makeNote('  con espacios  ', 1700000000000, 'id-fijo', 7);
  assert.equal(note.id, 'id-fijo');
  assert.equal(note.text, '  con espacios  ');
  assert.equal(note.createdAt, 1700000000000);
  assert.equal(note.number, 7);
});

step('addNote: la nota nueva va PRIMERO y conserva el texto exacto', () => {
  const first = addNote([], 'primera', 1700000000000, 'a');
  const second = addNote(first, 'segunda', 1700000000001, 'b');
  assert.equal(second.length, 2);
  assert.equal(second[0].id, 'b');
  assert.equal(second[1].id, 'a');
  assert.equal(second[1].text, 'primera');
});

step('addNote: ignora un texto vacío o de solo espacios', () => {
  const notes = addNote([], 'algo', 1700000000000, 'a');
  assert.equal(addNote(notes, '', 1700000000001, 'b').length, 1);
  assert.equal(addNote(notes, '    ', 1700000000002, 'c').length, 1);
  assert.equal(addNote(notes, null, 1700000000003, 'd').length, 1);
});

step('addNote: recorta la nota más vieja al llegar al tope', () => {
  let notes = [];
  for (let i = 0; i < MAX_NOTES; i += 1) {
    notes = addNote(notes, `nota ${i}`, i, `n${i}`);
  }
  assert.equal(notes.length, MAX_NOTES);
  const overflow = addNote(notes, 'la más nueva', MAX_NOTES, 'nueva');
  assert.equal(overflow.length, MAX_NOTES);
  assert.equal(overflow[0].id, 'nueva');
  assert.equal(
    overflow.some((note) => note.id === 'n0'),
    false,
    'la más vieja debe quedar afuera'
  );
});

step('nextNoteNumber: arranca en 1 y sigue desde el mayor guardado', () => {
  assert.equal(nextNoteNumber([]), 1);
  assert.equal(nextNoteNumber([{ number: 1 }]), 2);
  assert.equal(nextNoteNumber([{ number: 2 }, { number: 5 }]), 6);
  // Números inválidos o ausentes no rompen la cuenta.
  assert.equal(nextNoteNumber([{ number: 0 }, { number: 'x' }, {}]), 1);
});

step('addNote: numera cada nota por su orden de creación (#1, #2, …)', () => {
  let notes = [];
  notes = addNote(notes, 'primera', 1, 'a');
  notes = addNote(notes, 'segunda', 2, 'b');
  notes = addNote(notes, 'tercera', 3, 'c');
  assert.deepEqual(
    notes.map((note) => note.number),
    [3, 2, 1]
  );
  assert.equal(notes[0].text, 'tercera');
});

step('removeNote: NO renumera las que quedan (el #N de la nota es estable)', () => {
  let notes = [];
  notes = addNote(notes, 'uno', 1, 'a');
  notes = addNote(notes, 'dos', 2, 'b');
  notes = addNote(notes, 'tres', 3, 'c');
  const left = removeNote(notes, 'b');
  assert.deepEqual(
    left.map((note) => note.number),
    [3, 1]
  );
  // Y la próxima nota sigue la cuenta desde el mayor que quedó.
  assert.equal(addNote(left, 'cuatro', 4, 'd')[0].number, 4);
});

step('sanitizeNotes: numera las notas viejas por orden de creación', () => {
  const clean = sanitizeNotes([
    { id: 'c', text: 'más nueva', createdAt: 3 },
    { id: 'b', text: 'del medio', createdAt: 2, number: 0 },
    { id: 'a', text: 'más vieja', createdAt: 1 }
  ]);
  // La más vieja recibe el número más bajo.
  assert.deepEqual(
    clean.map((note) => note.number),
    [3, 2, 1]
  );
});

step('sanitizeNotes: respeta los números ya guardados', () => {
  const clean = sanitizeNotes([
    { id: 'c', text: 'tercera', createdAt: 3, number: 3 },
    { id: 'b', text: 'segunda', createdAt: 2, number: 2 },
    { id: 'a', text: 'primera', createdAt: 1, number: 1 }
  ]);
  assert.deepEqual(
    clean.map((note) => note.number),
    [3, 2, 1]
  );
});

step('sanitizeNotes: suma los números que faltan a partir del mayor guardado', () => {
  const clean = sanitizeNotes([
    { id: 'b', text: 'nueva sin nombre', createdAt: 3 },
    { id: 'a', text: 'vieja con nombre', createdAt: 1, number: 7 }
  ]);
  assert.deepEqual(
    clean.map((note) => note.number),
    [8, 7]
  );
});

step('removeNote: quita por id sin tocar el resto', () => {
  const notes = [
    { id: 'a', text: 'uno', createdAt: 1 },
    { id: 'b', text: 'dos', createdAt: 2 },
    { id: 'c', text: 'tres', createdAt: 3 }
  ];
  const left = removeNote(notes, 'b');
  assert.equal(left.length, 2);
  assert.deepEqual(
    left.map((note) => note.id),
    ['a', 'c']
  );
  assert.equal(removeNote(notes, 'no-existe').length, 3);
});

step('loadNotes: devuelve [] ante JSON inválido, storage ausente o que falla', () => {
  assert.deepEqual(loadNotes(fakeStorage('{esto no es json')), []);
  assert.deepEqual(loadNotes(fakeStorage(JSON.stringify({ no: 'es array' }))), []);
  assert.deepEqual(loadNotes(null), []);
  assert.deepEqual(
    loadNotes({
      getItem() {
        throw new Error('storage bloqueado');
      }
    }),
    []
  );
});

step('persistNotes: nunca lanza; con cuota llena devuelve ok:false', () => {
  const notes = [makeNote('algo', 1700000000000, 'a')];
  assert.equal(persistNotes(notes, null).ok, false);

  const full = {
    setItem() {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    }
  };
  const result = persistNotes(notes, full);
  assert.equal(result.ok, false);
  assert.equal(typeof result.error, 'string');
  assert.equal(result.error.length > 0, true);
});

step('round-trip: lo persistido se vuelve a leer igual', () => {
  const storage = fakeStorage();
  const notes = addNote(
    addNote([], 'primera nota', 1700000000000, 'a'),
    'segunda nota',
    1700000000001,
    'b'
  );
  assert.equal(persistNotes(notes, storage).ok, true);
  assert.deepEqual(loadNotes(storage), notes);
});

// --- NOMBRE propio de la nota ---------------------------------------------
step('makeNote: una nota nueva nace SIN nombre', () => {
  assert.equal(makeNote('hola').name, '');
});

step('sanitizeNoteName: recorta, colapsa a una línea y acota el largo', () => {
  assert.equal(sanitizeNoteName('  Respuesta CRM  '), 'Respuesta CRM');
  assert.equal(sanitizeNoteName('linea1\nlinea2'), 'linea1 linea2');
  assert.equal(sanitizeNoteName('muchos     espacios'), 'muchos espacios');
  assert.equal(sanitizeNoteName(''), '');
  assert.equal(sanitizeNoteName(undefined), '');
  assert.equal(sanitizeNoteName(null), '');
  assert.equal(sanitizeNoteName(42), '42');
  assert.equal(sanitizeNoteName('x'.repeat(200)).length, MAX_NOTE_NAME);
});

step('sanitizeNotes: completa el nombre faltante sin descartar la nota', () => {
  // Notas guardadas ANTES de que existiera el nombre.
  const notes = sanitizeNotes([{ id: 'a', number: 1, text: 'vieja', createdAt: 10 }]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].name, '');
  assert.equal(notes[0].text, 'vieja');
});

step('sanitizeNotes: sanea el nombre que viene del storage', () => {
  const notes = sanitizeNotes([{ id: 'a', number: 1, text: 'x', name: '  Mi   nota ', createdAt: 10 }]);
  assert.equal(notes[0].name, 'Mi nota');
});

step('renameNote: pone el nombre y NO toca el número', () => {
  const notes = [makeNote('texto', 10, 'a', 7)];
  const next = renameNote(notes, 'a', '  Comando deploy  ');
  assert.equal(next[0].name, 'Comando deploy');
  assert.equal(next[0].number, 7, 'el #N sigue intacto');
  assert.equal(next[0].text, 'texto');
});

step('renameNote: no muta la lista original (devuelve una nueva)', () => {
  const notes = [makeNote('texto', 10, 'a', 1)];
  renameNote(notes, 'a', 'Nombre');
  assert.equal(notes[0].name, '', 'la nota original no cambió');
});

step('renameNote: un nombre vacío deja la nota SIN nombre', () => {
  const notes = [makeNote('texto', 10, 'a', 1)];
  const named = renameNote(notes, 'a', 'Algo');
  assert.equal(renameNote(named, 'a', '   ')[0].name, '');
});

step('renameNote: un id desconocido devuelve la lista igual', () => {
  const notes = [makeNote('texto', 10, 'a', 1)];
  const next = renameNote(notes, 'no-existe', 'Nombre');
  assert.equal(next.length, 1);
  assert.equal(next[0].name, '');
});

step('renameNote: solo cambia la nota pedida', () => {
  const notes = [makeNote('uno', 10, 'a', 1), makeNote('dos', 20, 'b', 2)];
  const next = renameNote(notes, 'b', 'La segunda');
  assert.equal(next[0].name, '');
  assert.equal(next[1].name, 'La segunda');
});

step('renameNote: lista vacía o inválida no lanza', () => {
  assert.deepEqual(renameNote([], 'a', 'x'), []);
  assert.deepEqual(renameNote(null, 'a', 'x'), []);
});

step('round-trip: el nombre sobrevive a guardar y volver a leer', () => {
  const storage = fakeStorage();
  const notes = renameNote([makeNote('texto', 10, 'a', 3)], 'a', 'Sobrevive');
  assert.equal(persistNotes(notes, storage).ok, true);
  const loaded = loadNotes(storage);
  assert.equal(loaded[0].name, 'Sobrevive');
  assert.equal(loaded[0].number, 3);
});

step('renombrar NO renumera: el #N de las demás queda igual', () => {
  const notes = [makeNote('uno', 10, 'a', 1), makeNote('dos', 20, 'b', 2)];
  const next = renameNote(notes, 'a', 'Primera');
  assert.deepEqual(next.map((note) => note.number), [1, 2]);
  assert.equal(nextNoteNumber(next), 3, 'el próximo número sigue la cuenta del mayor');
});

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);
