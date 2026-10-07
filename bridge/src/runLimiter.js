/**
 * runLimiter.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: limitar cuántas ejecuciones de `opencode` corren a la vez,
 * como un presupuesto de cupos COMPARTIDO entre los proyectos y los workers de
 * Gizmo.
 *
 * Es deliberadamente GENÉRICO: no sabe nada de proyectos, workers ni procesos.
 * Solo administra cupos y ejecuta callbacks de arranque en orden FIFO. Cada
 * manager decide QUÉ lanzar; el limitador decide CUÁNDO.
 *
 * Reglas:
 *  - `max` es la cantidad de ejecuciones simultáneas. `0` significa SIN LÍMITE.
 *  - `enqueue(start)` intenta arrancar ya; si no hay cupo, encola el trabajo y
 *    devuelve `{ started, cancel }`. Con `started: false` el trabajo quedó en la
 *    cola (FIFO) y `cancel()` lo saca sin ejecutarlo.
 *  - `release()` libera un cupo y arranca el siguiente de la cola.
 *  - `setMax(n)` cambia el límite y re-empuja la cola.
 */

/**
 * Normaliza el límite: entero >= 0. `0` = sin límite; un valor inválido
 * (NaN, negativo, no numérico) cae al valor por defecto.
 *
 * @param {unknown} value
 * @param {number} [fallback=3]
 * @returns {number}
 */
function normalizeMax(value, fallback = 3) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

/**
 * Crea un limitador de ejecuciones compartido.
 *
 * @param {{ max?: number }} [options] `max` = cupos simultáneos (0 = sin límite).
 * @returns {{
 *   enqueue: (start: () => void) => { started: boolean, cancel: () => boolean, position: () => number },
 *   release: () => void,
 *   setMax: (n: number) => number,
 *   clear: () => void,
 *   onChange: (listener: () => void) => (() => void),
 *   activeCount: number,
 *   queuedCount: number,
 *   max: number
 * }}
 */
export function createRunLimiter({ max = 3 } = {}) {
  let limit = normalizeMax(max);
  // Cupos ocupados ahora mismo.
  let active = 0;
  // Trabajos esperando cupo, en orden de llegada (FIFO).
  const queue = [];
  // Evita reentrada si un callback de arranque llama a `release()` dentro de
  // `pump()` (por ejemplo, un spawn que falla y libera el cupo al instante).
  let pumping = false;
  // Oyentes avisados cuando cambia la cola o los cupos: los managers releen la
  // POSICIÓN en cola de sus trabajos pendientes y la reemiten al frontend. Un
  // oyente roto no debe romper el limitador.
  const listeners = [];

  /** Avisa a los oyentes que cambió el estado de la cola/cupos. */
  function notify() {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Un oyente roto no rompe el limitador.
      }
    }
  }

  /** ¿Hay cupo para arrancar otra ejecución ahora? (0 = sin límite). */
  function hasRoom() {
    return limit === 0 || active < limit;
  }

  /** Arranca todo lo encolado que entre en el cupo, en orden de llegada. */
  function pump() {
    if (pumping) {
      return;
    }
    pumping = true;
    try {
      while (queue.length > 0 && hasRoom()) {
        const ticket = queue.shift();
        if (ticket.cancelled) {
          continue;
        }
        ticket.started = true;
        active += 1;
        try {
          ticket.start();
        } catch {
          // Si el arranque falla, devolvemos el cupo y seguimos con la cola.
          active = Math.max(0, active - 1);
        }
      }
    } finally {
      pumping = false;
    }
  }

  return {
    /**
     * Encadena un arranque al limitador. Arranca ya si hay cupo; si no, queda en
     * la cola FIFO hasta que `release()` libere un lugar.
     */
    enqueue(start) {
      const ticket = {
        start,
        started: false,
        cancelled: false,
        cancel() {
          if (ticket.started || ticket.cancelled) {
            return false;
          }
          ticket.cancelled = true;
          const index = queue.indexOf(ticket);
          if (index >= 0) {
            queue.splice(index, 1);
          }
          return true;
        }
      };

      if (hasRoom()) {
        ticket.started = true;
        active += 1;
        try {
          start();
        } catch {
          active = Math.max(0, active - 1);
          pump();
        }
      } else {
        queue.push(ticket);
      }
      notify();
      return {
        started: ticket.started,
        cancel: ticket.cancel,
        /**
         * Posición 1-based en la cola FIFO (0 si ya arrancó o se canceló).
         * Cambia a medida que la cola avanza; el manager la relee al refrescar.
         */
        position() {
          if (ticket.started || ticket.cancelled) {
            return 0;
          }
          const index = queue.indexOf(ticket);
          return index >= 0 ? index + 1 : 0;
        }
      };
    },

    /** Libera un cupo ocupado y arranca el siguiente trabajo de la cola. */
    release() {
      if (active > 0) {
        active -= 1;
      }
      pump();
      notify();
    },

    /** Actualiza el límite y re-empuja la cola (0 = sin límite). */
    setMax(next) {
      limit = normalizeMax(next);
      pump();
      notify();
      return limit;
    },

    /** Vacía la cola de trabajos pendientes (no toca los que ya corren). */
    clear() {
      queue.length = 0;
      notify();
    },

    /**
     * Registra un oyente que se dispara cuando cambia la cola o los cupos, y
     * devuelve una función para desuscribirlo.
     */
    onChange(listener) {
      listeners.push(listener);
      return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) {
          listeners.splice(index, 1);
        }
      };
    },

    get activeCount() {
      return active;
    },

    get queuedCount() {
      return queue.length;
    },

    get max() {
      return limit;
    }
  };
}

export default createRunLimiter;
