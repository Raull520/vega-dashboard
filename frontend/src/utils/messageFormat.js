/**
 * messageFormat.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: dar formato seguro (sin dependencias) al texto que produce
 * el modelo para mostrarlo en las burbujas del chat. Como el texto es salida
 * de un modelo, NUNCA se confía como HTML: primero se escapa y recién después
 * se insertan las etiquetas propias.
 *
 * Soporta un subconjunto "markdown-lite": **negrita**, `código inline`,
 * títulos (#, ##, ###), listas con viñetas (- / *), listas numeradas (1.),
 * bloques de código (```) y tablas con tuberías (| a | b |). También quita
 * los códigos de escape ANSI y extrae listas numeradas para usarlas como
 * opciones accionables.
 */

/** Escapa los caracteres peligrosos de HTML. */
export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Quita los códigos de escape ANSI/CSI de una cadena (por ejemplo `[93m[1m`),
 * incluidas las secuencias OSC. Deja texto plano legible.
 */
export function stripAnsi(text) {
  return String(text ?? '')
    // OSC: ESC ] ... (termina en BEL o en ESC \).
    .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)?/g, '')
    // CSI: ESC [ ... letra final (colores, movimientos de cursor, etc.).
    .replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, '')
    // Otras secuencias de escape de dos caracteres.
    .replace(/\u001B[@-Z\\-_]/g, '')
    // ESC suelto.
    .replace(/\u001B/g, '');
}

/**
 * Aplica el formato inline (código y negrita) a un texto YA escapado.
 * El código inline se procesa primero para que su contenido no se reformatee.
 */
function formatInline(escapedHtml) {
  const codes = [];
  let out = escapedHtml.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code);
    return `\u0000${codes.length - 1}\u0000`;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-night">$1</strong>');
  out = out.replace(/\u0000(\d+)\u0000/g, (_, index) => {
    const code = codes[Number(index)];
    return `<code class="console-font rounded bg-ice/60 px-1 text-[11px] text-navy">${code}</code>`;
  });
  return out;
}

/** ¿La línea es el separador de una tabla markdown (por ejemplo |---|---|)? */
function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{2,}[-\s:|]*$/.test(line);
}

/** Divide una fila de tabla por `|` y recorta los extremos. */
function splitRow(line) {
  let row = line.trim();
  if (row.startsWith('|')) {
    row = row.slice(1);
  }
  if (row.endsWith('|')) {
    row = row.slice(0, -1);
  }
  return row.split('|').map((cell) => cell.trim());
}

/** Arma el HTML de una tabla con encabezado y filas. */
function renderTable(header, rows) {
  const head = header
    .map(
      (cell) =>
        `<th class="border border-sky/50 bg-ice/40 px-2 py-1 text-left font-semibold text-navy">${formatInline(cell)}</th>`
    )
    .join('');
  const body = rows
    .map(
      (row) =>
        `<tr>${row
          .map((cell) => `<td class="border border-sky/50 px-2 py-1 align-top">${formatInline(cell)}</td>`)
          .join('')}</tr>`
    )
    .join('');
  return `<div class="my-1 overflow-x-auto"><table class="w-full border-collapse text-[11px] text-night"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/**
 * Convierte texto markdown-lite en HTML SEGURO (ya escapado). Conserva los
 * saltos de línea simples y devuelve una cadena lista para `v-html`.
 */
export function formatMessageHtml(text) {
  const escaped = escapeHtml(stripAnsi(text));
  const lines = escaped.split('\n');
  const parts = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    // Bloque de código con vallas ```.
    if (/^\s*```/.test(line)) {
      const codeLines = [];
      index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) {
        index += 1; // cierra la valla
      }
      parts.push(
        `<pre class="console-font my-1 overflow-x-auto whitespace-pre rounded bg-night/90 px-2 py-1.5 text-[11px] leading-snug text-ice">${codeLines.join('\n')}</pre>`
      );
      continue;
    }

    // Tabla de tuberías (encabezado + fila separadora).
    if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const header = splitRow(line);
      const rows = [];
      index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim() !== '') {
        rows.push(splitRow(lines[index]));
        index += 1;
      }
      parts.push(renderTable(header, rows));
      continue;
    }

    // Título (#, ##, ###).
    const heading = line.match(/^\s*(#{1,3})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const size = level === 1 ? 'text-sm' : level === 2 ? 'text-xs' : 'text-[11px]';
      parts.push(
        `<p class="mb-0.5 mt-1.5 font-semibold text-navy ${size}">${formatInline(heading[2])}</p>`
      );
      index += 1;
      continue;
    }

    // Lista con viñetas (- o *).
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*[-*]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-*]\s+/, ''));
        index += 1;
      }
      parts.push(
        `<ul class="my-0.5 list-disc space-y-0.5 pl-4 marker:text-steel">${items
          .map((item) => `<li>${formatInline(item)}</li>`)
          .join('')}</ul>`
      );
      continue;
    }

    // Lista numerada (1. / 1)).
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+[.)]\s+/, ''));
        index += 1;
      }
      parts.push(
        `<ol class="my-0.5 list-decimal space-y-0.5 pl-4 marker:text-steel">${items
          .map((item) => `<li>${formatInline(item)}</li>`)
          .join('')}</ol>`
      );
      continue;
    }

    // Línea común: se conserva el salto de línea simple.
    parts.push(`${formatInline(line)}<br>`);
    index += 1;
  }

  return parts.join('');
}

/**
 * Extrae las opciones de una lista numerada (líneas `1.` / `1)`).
 * Con `trailingOnly`, solo cuenta el bloque numerado que está al final del
 * texto. Devuelve [] si hay menos de 2 opciones: no toda lista numerada es una
 * pregunta accionable.
 */
export function extractNumberedOptions(text, { trailingOnly = false } = {}) {
  const lines = stripAnsi(text).split('\n');
  const numbered = (line) => {
    const match = line.match(/^\s*\d+[.)]\s+(.*\S)\s*$/);
    return match ? match[1].trim() : null;
  };

  const options = [];
  if (trailingOnly) {
    // Recorre desde el final, salteando líneas vacías.
    let end = lines.length - 1;
    while (end >= 0 && lines[end].trim() === '') {
      end -= 1;
    }
    const block = [];
    while (end >= 0) {
      const value = numbered(lines[end]);
      if (value === null) {
        break;
      }
      block.unshift(value);
      end -= 1;
    }
    options.push(...block);
  } else {
    for (const line of lines) {
      const value = numbered(line);
      if (value !== null) {
        options.push(value);
      }
    }
  }

  return options.length >= 2 ? options : [];
}

/**
 * ¿La opción es del tipo "otra respuesta"? Esas NO se envían como texto literal:
 * al seleccionarlas, el usuario escribe su propia respuesta. La detección es por
 * palabras clave: "otra/otro" al principio, o "indicame/indicá", "especificá/
 * especifica", "escribí/escribi" o "personalizado/a" en cualquier parte. Ojo:
 * "Pasar a otra tarea" NO matchea (no empieza con "otra" ni trae esas palabras).
 */
export function isFreeTextOption(text) {
  const value = String(text ?? '').trim();
  return /^(otra|otro)\b|\b(indic[aá]me|especific[aá]|escrib[ií]|personalizad[oa])\b/i.test(value);
}
