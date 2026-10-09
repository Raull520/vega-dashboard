/**
 * useDrafts.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: guardar los BORRADORES del compositor (texto + adjuntos) por
 * objetivo, para que sobrevivan a los remontajes de los componentes.
 *
 * `useBridge()` es un FACTORY: solo `App.vue` lo instancia y baja todo por
 * props. Por eso los componentes hijos NO pueden crear su propio estado global
 * llamando a un composable que devuelva `ref`s nuevas: cada llamada crearía
 * estado separado. La solución es un store singleton definido a NIVEL DE
 * MÓDULO (fuera de la función), así todos los `useDrafts()` comparten el mismo
 * objeto `drafts`.
 *
 * Casos que motivan el store: el modo foco de la grilla desmonta la grilla
 * normal, y `MainConsole` se desmonta al cerrar/cambiar de panel. Un `ref`
 * local del compositor moriría en cada remontaje y se perdería el borrador.
 */
import { reactive } from 'vue';

// Borradores por objetivo (texto + adjuntos). Vive a nivel de módulo para
// sobrevivir a remontajes de los componentes (modo foco, cambios de panel).
// La forma de cada entrada es `{ text: string, attachments: [] }`.
const drafts = reactive({});

export function useDrafts() {
  /** Devuelve (creando si hace falta) el borrador de una clave. */
  function ensureDraft(key) {
    if (!key) return { text: '', attachments: [] };
    if (!drafts[key]) drafts[key] = { text: '', attachments: [] };
    return drafts[key];
  }

  /** Texto actual del borrador (cadena vacía si no existe la clave). */
  function getText(key) {
    return ensureDraft(key).text;
  }

  /** Fija el texto del borrador. */
  function setText(key, value) {
    ensureDraft(key).text = value;
  }

  /** Lista de adjuntos del borrador (array reactivo). */
  function getAttachments(key) {
    return ensureDraft(key).attachments;
  }

  /** Reemplaza la lista de adjuntos del borrador. */
  function setAttachments(key, list) {
    ensureDraft(key).attachments = list;
  }

  /**
   * Vacía el borrador completo. Antes de descartar los adjuntos revoca sus
   * URLs de vista previa (ObjectURL) para no filtrar memoria, igual que hace
   * `CommandInput.clearAttachments`.
   */
  function clearDraft(key) {
    const draft = ensureDraft(key);
    for (const attachment of draft.attachments) {
      if (attachment?.previewUrl) {
        URL.revokeObjectURL(attachment.previewUrl);
      }
    }
    draft.text = '';
    draft.attachments = [];
  }

  return { ensureDraft, getText, setText, getAttachments, setAttachments, clearDraft };
}

export default useDrafts;
