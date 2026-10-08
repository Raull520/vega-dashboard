/**
 * logClassify.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: clasificar de forma PURA las líneas de `opencode run` que
 * corresponden al "pensamiento" del agente (razonamiento y tool calls), para
 * que el bridge las emita con el stream `thought` y el frontend las agrupe en
 * un bloque colapsable.
 *
 * No toca procesos, red ni estado: es una función pura y fácil de testear.
 */

// Patrones de "pensamiento". opencode los imprime con `--thinking --print-logs`:
//  - "+ Thought: 1.8s"  → bloque de razonamiento (con posible indentación).
//  - "⊙ engram_mem_save [...]" → una tool call.
export const THOUGHT_PATTERNS = [
  /^\s*\+\s*Thought\b/i, // razonamiento de opencode: "+ Thought: 1.8s"
  /^\s*⊙/ // tool call: "⊙ engram_mem_save [...]"
];

/** ¿La línea es de pensamiento (razonamiento o tool call)? */
export function isThoughtLine(line) {
  return typeof line === 'string' && THOUGHT_PATTERNS.some((re) => re.test(line));
}
