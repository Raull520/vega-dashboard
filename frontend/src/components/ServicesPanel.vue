<script>
/**
 * Estado del panel de Servicios a NIVEL DE MÓDULO (singleton).
 * ---------------------------------------------------------------------------
 * `App.vue` monta este panel con `v-if="activePanel === 'services'"` DENTRO del
 * slot del menú radial, así que cerrar el panel DESMONTA el componente y un `ref`
 * local moriría con él. Como el usuario espera volver y encontrarse el último
 * servicio elegido y los datos que estaba probando, el estado vive fuera del
 * componente (a nivel de MÓDULO), igual que el store singleton de `useDrafts.js`.
 *
 * El `<script setup>` de abajo lo consume con un destructuring: son los MISMOS
 * `ref`/`reactive`, así que la reactividad no cambia.
 */
import { reactive, ref } from 'vue';

// Clave de localStorage donde se recuerda si la lista de APIs está plegada.
const APIS_COLLAPSED_KEY = 'vega:servicesApisCollapsed';

/** Lee del localStorage si la lista de APIs estaba plegada (best-effort). */
function loadApisCollapsed() {
  try {
    return localStorage.getItem(APIS_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

// --- Lista de APIs administradas --------------------------------------------
const apis = ref([]);
const apisLoading = ref(false);
const selectedUrl = ref(null);
const newApiUrl = ref('');
const adding = ref(false);
const addError = ref('');
const apisCollapsed = ref(loadApisCollapsed());

// --- Spec de la API elegida -------------------------------------------------
const loadedSpec = ref(null);
const specLoading = ref(false);
const specError = ref('');
const specFetchedAt = ref(0);

// --- Buscador y acordeón por tag --------------------------------------------
const search = ref('');
const openTags = reactive({});
const tagLimits = reactive({});

// --- Endpoint elegido y los valores que se están probando --------------------
// `formValues` espeja las mismas secciones/orden que `SECTIONS` del
// `<script setup>`: un objeto vacío por sección como modelo inicial.
const selectedEndpoint = ref(null);
const formValues = reactive({ query: {}, path: {}, header: {}, cookie: {}, body: {} });
const missingFields = ref([]);
const sending = ref(false);

// --- Respuesta, confirmación pendiente e historial ---------------------------
const response = ref(null);
const pendingRequest = ref(null);
const history = ref([]);

// Objeto único que el `<script setup>` destructure una sola vez.
const servicesState = {
  apis,
  apisLoading,
  selectedUrl,
  newApiUrl,
  adding,
  addError,
  apisCollapsed,
  loadedSpec,
  specLoading,
  specError,
  specFetchedAt,
  search,
  openTags,
  tagLimits,
  selectedEndpoint,
  formValues,
  missingFields,
  sending,
  response,
  pendingRequest,
  history
};
</script>

<script setup>
/**
 * ServicesPanel.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el panel "Servicios" del menú radial (caja flotante): un
 * explorador y probador de APIs OpenAPI/Swagger. Administra la lista de rutas de
 * Swagger, la carga de a UNA API por vez, el buscador + acordeón por tag de
 * endpoints, el detalle con formulario ADAPTATIVO generado desde el spec y el
 * envío real de pruebas por el proxy del bridge (evita el CORS del navegador).
 *
 * No conoce el WebSocket: usa las funciones REST a nivel de módulo de
 * `useBridge.js` (mismo patrón que `fetchCommands`). El marco (título + cerrar) lo
 * aporta `RadialMenu`; acá vive sólo el contenido, que se monta en el slot del
 * menú radial desde `App.vue`.
 *
 * El formulario se arma recursivamente: un campo `object` se renderiza como un
 * fieldset anidado y un `array` como filas repetibles (+ / −). Los controles
 * salen del `form` que el bridge ya resolvió (con `$ref`/enums aplanados).
 */
import { computed, h, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  addServiceApi,
  fetchServiceApis,
  fetchServiceSpec,
  removeServiceApi,
  runServiceRequest
} from '../composables/useBridge.js';

const emit = defineEmits(['close']);

// Secciones del formulario, en el orden en que se muestran.
const SECTIONS = ['query', 'path', 'header', 'cookie', 'body'];
// Etiquetas en español de cada sección.
const SECTION_LABELS = {
  query: 'Parámetros de consulta',
  path: 'Parámetros de ruta',
  header: 'Cabeceras',
  cookie: 'Cookies',
  body: 'Cuerpo'
};
// Cantidad de endpoints que se renderizan por grupo antes de "Mostrar más".
// Con specs de 2400+ endpoints, esto mantiene el render liviano.
const GROUP_LIMIT = 100;
// Color del badge por método HTTP (el rojo queda para DELETE, que es el riesgo).
const METHOD_CLASSES = {
  GET: 'bg-green-600',
  POST: 'bg-blue-600',
  PUT: 'bg-orange-500',
  PATCH: 'bg-orange-500',
  DELETE: 'bg-red-600',
  HEAD: 'bg-mid',
  OPTIONS: 'bg-mid',
  TRACE: 'bg-mid'
};

// --- Estado persistente (definido a nivel de MÓDULO, ver el `<script>`) ------
// Al cerrar el panel el componente se desmonta: este estado sobrevive, así el
// último servicio elegido y los datos que se estaban probando siguen ahí al
// reabrirlo. Los `ref`/`reactive` son los mismos; sólo cambia dónde viven.
const {
  apis,
  apisLoading,
  selectedUrl,
  newApiUrl,
  adding,
  addError,
  apisCollapsed,
  loadedSpec,
  specLoading,
  specError,
  specFetchedAt,
  search,
  openTags,
  tagLimits,
  selectedEndpoint,
  formValues,
  missingFields,
  sending,
  response,
  pendingRequest,
  history
} = servicesState;

/** Plegar/desplegar la lista de APIs y recordar la elección. */
function toggleApis() {
  apisCollapsed.value = !apisCollapsed.value;
  try {
    localStorage.setItem(APIS_COLLAPSED_KEY, apisCollapsed.value ? '1' : '0');
  } catch {
    // Persistencia best-effort.
  }
}

// --- Estado local del componente (no necesita sobrevivir al cierre) ---------
// Reloj local para el sello "actualizado hace X".
const now = ref(Date.now());
const copied = ref(false);

let clockTimer = null;
let copiedTimer = null;

// --- Helpers puros ---------------------------------------------------------

/** Clase del badge según el método (default: acento neutro). */
function methodClass(method) {
  return METHOD_CLASSES[String(method || '').toUpperCase()] || 'bg-mid';
}

/** ¿El método modifica estado y por eso pide confirmación? */
function isMutating(method) {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method || '').toUpperCase());
}

/** Escapa un texto para usarlo dentro de un RegExp (nombres de path params). */
function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Serializa un valor para mostrarlo lindo (JSON si se puede). */
function pretty(value) {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** Etiqueta relativa "hace X". Usa el reloj local (`now`) para ser reactiva. */
function relativeTime(ts) {
  const diff = Math.max(0, now.value - Number(ts || 0));
  const secs = Math.round(diff / 1000);
  if (secs < 1) return 'ahora';
  if (secs < 60) return `hace ${secs} s`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.round(mins / 60);
  return `hace ${hours} h`;
}

/**
 * Etiqueta legible del TIPO de un campo, para el chip de la UI y el visor de
 * Schema: `array<string>`, `array<string(uuid)>`, `array<object>`, `string(uuid)`,
 * `integer(int32)`, etc. El item de un array sale de `itemsType`/`itemsFormat`
 * (que el bridge ya resolvió); un array de objetos se muestra como `array<object>`.
 */
function typeLabel(field) {
  if (!field) {
    return '';
  }
  if (field.control === 'list') {
    if (Array.isArray(field.nested) && field.nested.length > 0) {
      return 'array<object>';
    }
    let inner = field.itemsType || 'object';
    if (field.itemsFormat) {
      inner += `(${field.itemsFormat})`;
    }
    return `array<${inner}>`;
  }
  const base = field.type || 'object';
  return field.format ? `${base}(${field.format})` : base;
}

/**
 * Valor de ejemplo genérico para un tipo (estilo FastAPI docs): enum → primer
 * valor, integer/number → 0, boolean → false, uuid → UUID en cero,
 * date-time/date → fecha actual, string → "string".
 */
function samplePrimitive(type, format, enumValues) {
  if (Array.isArray(enumValues) && enumValues.length) {
    return enumValues[0];
  }
  if (type === 'integer' || type === 'number') {
    return 0;
  }
  if (type === 'boolean') {
    return false;
  }
  if (format === 'uuid') {
    return '00000000-0000-0000-0000-000000000000';
  }
  if (format === 'date-time') {
    return new Date().toISOString().slice(0, 16);
  }
  if (format === 'date') {
    return new Date().toISOString().slice(0, 10);
  }
  return 'string';
}

/** Valor de ejemplo genérico de un campo, según su control/tipo/enum. */
function sampleValue(field) {
  if (field.control === 'list') {
    return samplePrimitive(field.itemsType, field.itemsFormat, field.itemsEnum);
  }
  if (Array.isArray(field.enum) && field.enum.length) {
    return field.enum[0];
  }
  if (field.control === 'checkbox') {
    return false;
  }
  if (field.control === 'number') {
    return 0;
  }
  return samplePrimitive(field.type, field.format, null);
}

/**
 * Siembra el modelo del formulario con la forma anidada del schema: cada
 * `object` arranca como `{}` y cada `array` como `[]`. Con `withSamples` además
 * pre-carga un valor de ejemplo en cada campo (y una fila en cada array), para
 * poder probar de una sin completar todo a mano. El render solo LEE (nunca muta
 * durante el render) y la reactividad queda estable.
 */
function seedModel(fields, model, withSamples = false) {
  for (const field of fields || []) {
    if (field.control === 'fieldset') {
      if (!model[field.name] || typeof model[field.name] !== 'object' || Array.isArray(model[field.name])) {
        model[field.name] = {};
      }
      seedModel(field.nested, model[field.name], withSamples);
    } else if (field.control === 'list') {
      if (!Array.isArray(model[field.name])) {
        model[field.name] = [];
      }
      if (withSamples && model[field.name].length === 0) {
        const itemIsObject = Array.isArray(field.nested) && field.nested.length > 0;
        if (itemIsObject) {
          const item = {};
          seedModel(field.nested, item, withSamples);
          model[field.name].push(item);
        } else {
          model[field.name].push(sampleValue(field));
        }
      }
    } else if (
      withSamples &&
      (model[field.name] === undefined || model[field.name] === '' || model[field.name] === null)
    ) {
      model[field.name] = sampleValue(field);
    }
  }
}

/** Campos del formulario de una sección del endpoint elegido. */
function formFields(section) {
  return selectedEndpoint.value?.form?.[section] || [];
}

/** ¿Hay algo que mostrar en esta sección? */
function hasSection(section) {
  return formFields(section).length > 0;
}

/**
 * Aplana el árbol del formulario a filas para el visor de Schema, guardando la
 * guía de árbol (`prefix`) que dibuja QUIÉN va dentro de quién: `├─`/`└─` para
 * cada hijo y `│` para los ancestros que todavía tienen hermanos. Un objeto
 * (fieldset) o un array de objetos (list con `nested`) baja un nivel.
 */
function flattenSchema(fields, depth, prefix, acc) {
  const list = fields || [];
  list.forEach((field, index) => {
    const isLast = index === list.length - 1;
    // Los campos de primer nivel no llevan rama (la sección ya los agrupa).
    const branch = depth === 0 ? '' : isLast ? '└─ ' : '├─ ';
    acc.push({
      key: `${depth}-${field.name}-${acc.length}`,
      depth,
      prefix: prefix + branch,
      name: field.name,
      type: typeLabel(field),
      required: Boolean(field.required)
    });
    const isContainer = field.control === 'fieldset' || field.control === 'list';
    if (isContainer && Array.isArray(field.nested) && field.nested.length > 0) {
      const childPrefix = depth === 0 ? '' : prefix + (isLast ? '   ' : '│  ');
      flattenSchema(field.nested, depth + 1, childPrefix, acc);
    }
  });
  return acc;
}

/**
 * Revisa (recursivamente) los campos obligatorios vacíos y acumula sus rutas.
 * Los `list` obligatorios exigen al menos una fila.
 */
function collectMissing(fields, model, prefix, acc) {
  for (const field of fields || []) {
    const value = model ? model[field.name] : undefined;
    if (field.control === 'fieldset') {
      collectMissing(field.nested, value || {}, `${prefix}${field.name}.`, acc);
    } else if (field.control === 'list') {
      if (field.required && (!Array.isArray(value) || value.length === 0)) {
        acc.push(`${prefix}${field.name}`);
      }
    } else if (field.required) {
      const empty =
        value === undefined ||
        value === null ||
        value === '' ||
        (typeof value === 'string' && value.trim() === '');
      if (empty) {
        acc.push(`${prefix}${field.name}`);
      }
    }
  }
  return acc;
}

/**
 * --- Componente recursivo de campo ----------------------------------------
 * Se define inline (con `h`) para mantener la recursión (fieldset dentro de
 * list dentro de fieldset) sin crear otro SFC. El `model` es el objeto reactivo
 * dueño del campo; el control lee/escribe `model[field.name]`.
 */
function coercePrimitive(field, value) {
  if (field.control === 'number') {
    const num = Number(value);
    return Number.isFinite(num) ? num : value;
  }
  if (field.control === 'checkbox') {
    return Boolean(value);
  }
  return value;
}

/** Coerciona el ítem de un array según su `itemsType` (numérico o tal cual). */
function coerceListItem(field, value) {
  if (field.itemsType === 'integer' || field.itemsType === 'number') {
    const num = Number(value);
    return Number.isFinite(num) ? num : value;
  }
  return value;
}

/** Arma un objeto (para el body) desde la lista de campos y su modelo. */
function buildObject(fields, model) {
  const out = {};
  for (const field of fields || []) {
    const value = model ? model[field.name] : undefined;
    if (field.control === 'fieldset') {
      out[field.name] = buildObject(field.nested, value || {});
    } else if (field.control === 'list') {
      const arr = Array.isArray(value) ? value : [];
      out[field.name] = field.nested && field.nested.length
        ? arr.map((item) => buildObject(field.nested, item || {}))
        : arr.map((item) => coerceListItem(field, item));
    } else {
      if (value === undefined || value === null || value === '') {
        continue;
      }
      out[field.name] = coercePrimitive(field, value);
    }
  }
  return out;
}

// Clases de los controles (literales para que Tailwind las conserve).
const INPUT_CLASS =
  'w-full rounded border border-sky/70 bg-white px-2 py-1 text-xs text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50';

/** Renderiza un fieldset anidado (recursivo) con su leyenda compacta. */
function renderFieldset(field, model, depth) {
  const child = model[field.name] && typeof model[field.name] === 'object' ? model[field.name] : {};
  const required = field.required ? h('span', { class: 'text-red-600' }, '*') : null;
  return h(
    'fieldset',
    {
      class: `col-span-12 min-w-0 ${
        depth === 0
          ? 'rounded-lg border border-sky/50 bg-ice/30 p-2'
          : 'rounded border border-sky/40 bg-white/70 p-2'
      }`
    },
    [
      h('legend', { class: 'flex items-center gap-1 px-1 text-[10px] font-semibold text-mid' }, [
        h('span', { class: 'console-font' }, field.name),
        h('span', { class: 'rounded bg-ice/70 px-1 text-[9px] font-normal text-mid' }, typeLabel(field)),
        required
      ]),
      field.description
        ? h('p', { class: 'mb-1 px-1 text-[9px] leading-tight text-sky' }, field.description)
        : null,
      h(
        'div',
        { class: 'grid grid-cols-12 gap-x-3 gap-y-2' },
        (field.nested || []).map((nested) =>
          h(ServiceField, { field: nested, model: child, depth: depth + 1 })
        )
      )
    ]
  );
}

/** Renderiza un array como filas repetibles (+ / −), de primitivos u objetos. */
function renderList(field, model, depth) {
  const list = Array.isArray(model[field.name]) ? model[field.name] : [];
  const itemIsObject = Array.isArray(field.nested) && field.nested.length > 0;
  const itemIsNumber = field.itemsType === 'integer' || field.itemsType === 'number';
  const rows = list.map((item, index) => {
    const inner = itemIsObject
      ? h('fieldset', { class: 'min-w-0 flex-1 rounded border border-sky/40 bg-white/70 p-2' }, [
          h('legend', { class: 'px-1 text-[10px] text-sky' }, `#${index + 1}`),
          ...field.nested.map((nested) =>
            h(ServiceField, { field: nested, model: item, depth: depth + 1 })
          )
        ])
      : h('input', {
          type: itemIsNumber ? 'number' : 'text',
          value: item ?? '',
          class: `${INPUT_CLASS} flex-1`,
          onInput: (event) => {
            list[index] = event.target.value;
          }
        });
    return h('div', { class: 'flex items-start gap-1' }, [
      inner,
      h(
        'button',
        {
          type: 'button',
          class: 'shrink-0 rounded border border-sky/60 px-1.5 py-0.5 text-[11px] text-red-600 transition hover:bg-red-100',
          title: 'Quitar',
          'aria-label': 'Quitar',
          onClick: () => list.splice(index, 1)
        },
        '−'
      )
    ]);
  });
  return h('div', { class: 'space-y-1' }, [
    ...rows,
    h(
      'button',
      {
        type: 'button',
        class: 'rounded border border-steel/70 px-2 py-0.5 text-[11px] font-semibold text-navy transition hover:bg-ice',
        onClick: () => {
          const item = itemIsObject ? {} : '';
          if (itemIsObject) {
            seedModel(field.nested, item);
          }
          list.push(item);
        }
      },
      '+ Agregar'
    )
  ]);
}

/** Renderiza el control adaptativo de un campo según su `control`. */
function renderControl(field, model, depth) {
  const value = model ? model[field.name] : undefined;
  switch (field.control) {
    case 'checkbox':
      return h('input', {
        type: 'checkbox',
        checked: Boolean(value),
        class: 'h-3.5 w-3.5 rounded border-sky text-navy focus:ring-steel',
        onChange: (event) => {
          model[field.name] = event.target.checked;
        }
      });
    case 'select':
      return h(
        'select',
        {
          value: value ?? '',
          class: INPUT_CLASS,
          onChange: (event) => {
            model[field.name] = event.target.value;
          }
        },
        [
          h('option', { value: '' }, '—'),
          ...(field.enum || []).map((option) => h('option', { value: option }, String(option)))
        ]
      );
    case 'number':
      return h('input', {
        type: 'number',
        value: value ?? '',
        class: INPUT_CLASS,
        onInput: (event) => {
          model[field.name] = event.target.value;
        }
      });
    case 'datetime':
      return h('input', {
        type: 'datetime-local',
        value: value ?? '',
        class: INPUT_CLASS,
        onInput: (event) => {
          model[field.name] = event.target.value;
        }
      });
    case 'date':
    case 'password':
    case 'email':
      return h('input', {
        type: field.control,
        value: value ?? '',
        class: INPUT_CLASS,
        onInput: (event) => {
          model[field.name] = event.target.value;
        }
      });
    case 'list':
      return renderList(field, model, depth);
    case 'fieldset':
      return renderFieldset(field, model, depth);
    case 'uuid':
    case 'text':
    default:
      return h('input', {
        type: 'text',
        value: value ?? '',
        placeholder: field.control === 'uuid' ? 'UUID' : '',
        class: `${INPUT_CLASS} ${field.control === 'uuid' ? 'console-font' : ''}`,
        onInput: (event) => {
          model[field.name] = event.target.value;
        }
      });
  }
}

// Componente recursivo: renderiza la etiqueta (nombre + chip de tipo) + el
// control, con la descripción como ayuda. Se referencia a sí mismo desde
// `renderFieldset`/`renderList` para anidar.
const ServiceField = {
  name: 'ServiceField',
  props: {
    field: { type: Object, required: true },
    model: { type: Object, required: true },
    depth: { type: Number, default: 0 }
  },
  setup(props) {
    return () => {
      const { field, model, depth } = props;
      // Un fieldset trae su propia leyenda compacta (no repetimos el nombre).
      if (field.control === 'fieldset') {
        return renderFieldset(field, model, depth);
      }
      const required = field.required ? h('span', { class: 'text-red-600' }, '*') : null;
      const typeChip = h(
        'span',
        { class: 'rounded bg-ice px-1 text-[9px] font-normal text-mid' },
        typeLabel(field)
      );
      // Un checkbox lleva la etiqueta a la derecha (ocupa una celda de la grilla).
      if (field.control === 'checkbox') {
        return h('label', { class: 'col-span-12 flex items-center gap-1.5 py-0.5 text-[11px] text-night md:col-span-4' }, [
          renderControl(field, model, depth),
          h('span', { class: 'console-font' }, field.name),
          typeChip,
          required
        ]);
      }
      // Grilla de 12: los arrays ("+ Agregar") ocupan 6; el resto, 4.
      const span = field.control === 'list' ? 'md:col-span-6' : 'md:col-span-4';
      return h('div', { class: `col-span-12 min-w-0 ${span}` }, [
        h('label', { class: 'mb-0.5 flex items-center gap-1 text-[10px] font-semibold text-mid' }, [
          h('span', { class: 'console-font' }, field.name),
          typeChip,
          required
        ]),
        field.description
          ? h('p', { class: 'mb-0.5 text-[9px] leading-tight text-sky' }, field.description)
          : null,
        renderControl(field, model, depth)
      ]);
    };
  }
};

// --- Derivados de la UI ----------------------------------------------------

// Grupos por tag con el filtro de búsqueda aplicado. Respeta el cupo por grupo
// (GROUP_LIMIT) para no renderizar miles de filas de una sola vez.
const groupedEndpoints = computed(() => {
  const spec = loadedSpec.value;
  if (!spec || !Array.isArray(spec.endpoints)) {
    return [];
  }
  const query = search.value.trim().toLowerCase();
  const filtered = spec.endpoints.filter((endpoint) => {
    if (!query) {
      return true;
    }
    const path = String(endpoint.path || '').toLowerCase();
    const summary = String(endpoint.summary || '').toLowerCase();
    return path.includes(query) || summary.includes(query);
  });
  const map = new Map();
  const order = [];
  for (const endpoint of filtered) {
    const tag = (Array.isArray(endpoint.tags) && endpoint.tags[0]) || 'Sin tag';
    if (!map.has(tag)) {
      map.set(tag, []);
      order.push(tag);
    }
    map.get(tag).push(endpoint);
  }
  return order.map((tag) => {
    const all = map.get(tag);
    const limit = tagLimits[tag] ?? GROUP_LIMIT;
    return {
      tag,
      total: all.length,
      visible: all.slice(0, limit),
      hasMore: all.length > limit
    };
  });
});

// Árbol del Schema del endpoint elegido: filas planas con su nivel de sangría.
// Se arma desde el `form` ya resuelto (sin volver a mirar `$ref`).
const schemaRows = computed(() => {
  const form = selectedEndpoint.value?.form;
  if (!form) {
    return [];
  }
  const rows = [];
  for (const section of SECTIONS) {
    const fields = form[section];
    if (!Array.isArray(fields) || fields.length === 0) {
      continue;
    }
    rows.push({ key: `section-${section}`, section: true, name: SECTION_LABELS[section] });
    flattenSchema(fields, 0, '', rows);
  }
  return rows;
});

// Campos del endpoint agrupados por tipo, para dibujarlos en bloques separados:
// los simples juntos (col-4), los arrays ("+ Agregar") juntos (col-6) y los
// objetos anidados a ancho completo. Así no se intercalan ni se ven sueltos.
const groupedFields = computed(() => {
  const out = {};
  for (const section of SECTIONS) {
    const fields = selectedEndpoint.value?.form?.[section] || [];
    out[section] = {
      simple: fields.filter((field) => field.control !== 'list' && field.control !== 'fieldset'),
      arrays: fields.filter((field) => field.control === 'list'),
      objects: fields.filter((field) => field.control === 'fieldset')
    };
  }
  return out;
});

// Índice rápido del historial: nada; se recorre tal cual (lista corta, tope 50).

// --- Carga de datos --------------------------------------------------------

/** Trae la lista de APIs del bridge. */
async function loadApis() {
  apisLoading.value = true;
  const res = await fetchServiceApis();
  apisLoading.value = false;
  if (!res.ok) {
    specError.value = res.error || 'No se pudo obtener la lista de servicios.';
    return;
  }
  apis.value = res.apis;
}

/** Carga (y opcionalmente refresca) el spec de una API. */
async function loadSpec(url, refresh) {
  if (!url) {
    return;
  }
  specLoading.value = true;
  specError.value = '';
  selectedEndpoint.value = null;
  response.value = null;
  missingFields.value = [];
  const res = await fetchServiceSpec(url, refresh);
  specLoading.value = false;
  if (!res.ok) {
    specError.value = res.error || 'No se pudo cargar el spec.';
    return;
  }
  loadedSpec.value = res.spec;
  specFetchedAt.value = res.fetchedAt || Date.now();
  now.value = Date.now();
  // Reiniciamos el acordeón y abrimos el primer grupo para orientar al usuario.
  for (const key of Object.keys(openTags)) delete openTags[key];
  for (const key of Object.keys(tagLimits)) delete tagLimits[key];
  search.value = '';
  const firstTag = groupedEndpoints.value[0]?.tag;
  if (firstTag) {
    openTags[firstTag] = true;
  }
  // Reflejamos los metadatos reales en la entrada de la lista.
  const entry = apis.value.find((api) => api.url === url);
  if (entry && res.spec) {
    entry.title = res.spec.title || entry.title;
    entry.version = res.spec.version || entry.version;
    entry.paths = (res.spec.endpoints || []).length;
  }
}

/** Selecciona una API de la lista y carga su spec. */
function selectApi(api) {
  selectedUrl.value = api.url;
  loadSpec(api.url, false);
}

/** Refresca el spec de la API seleccionada (refresh=1, ignora la cache). */
function refreshSpec() {
  loadSpec(selectedUrl.value, true);
}

/** Agrega una API pegando su URL de Swagger. */
async function handleAddApi() {
  const url = newApiUrl.value.trim();
  if (!url) {
    addError.value = 'Pegá la URL del Swagger.';
    return;
  }
  adding.value = true;
  addError.value = '';
  const res = await addServiceApi({ url });
  adding.value = false;
  if (!res.ok) {
    addError.value = res.error || 'No se pudo agregar la API.';
    return;
  }
  if (res.api && !apis.value.some((api) => api.url === res.api.url)) {
    apis.value.push(res.api);
  }
  newApiUrl.value = '';
}

/** Elimina una API de la lista. */
async function handleRemoveApi(api) {
  const res = await removeServiceApi(api.url);
  if (!res.ok) {
    specError.value = res.error || 'No se pudo eliminar la API.';
    return;
  }
  apis.value = apis.value.filter((entry) => entry.url !== api.url);
  if (selectedUrl.value === api.url) {
    selectedUrl.value = null;
    loadedSpec.value = null;
    selectedEndpoint.value = null;
    response.value = null;
  }
}

/** Abre/cierra un grupo de tag en el acordeón. */
function toggleTag(tag) {
  openTags[tag] = !openTags[tag];
}

/** Muestra más endpoints de un grupo (sube el cupo). */
function showMore(tag) {
  tagLimits[tag] = (tagLimits[tag] ?? GROUP_LIMIT) + GROUP_LIMIT;
}

/** Elige un endpoint y arma su formulario pre-cargado con valores de ejemplo. */
function selectEndpoint(endpoint) {
  selectedEndpoint.value = endpoint;
  for (const section of SECTIONS) {
    formValues[section] = {};
    seedModel(endpoint.form?.[section], formValues[section], true);
  }
  response.value = null;
  missingFields.value = [];
}

// --- Armado y envío del request -------------------------------------------

/** Agrega las claves de un objeto a `URLSearchParams` (arrays → repetidas). */
function appendQuery(params, values) {
  if (!values || typeof values !== 'object') {
    return;
  }
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') {
          params.append(key, String(item));
        }
      }
    } else if (typeof value !== 'object') {
      params.append(key, String(value));
    }
  }
}

/** Arma la URL final: `apiBase` + path (con params sustituidos) + query. */
function buildUrl(endpoint) {
  const base = String(loadedSpec.value?.apiBase || '').replace(/\/+$/, '');
  let path = endpoint.path || '';
  for (const [key, value] of Object.entries(formValues.path || {})) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    path = path.replace(new RegExp(`\\{${escapeRegExp(key)}\\}`, 'g'), encodeURIComponent(String(value)));
  }
  let combined;
  if (/^https?:\/\//i.test(path)) {
    combined = path;
  } else {
    const cleanPath = String(path).replace(/^\/+/, '');
    combined = base && cleanPath ? `${base}/${cleanPath}` : base || path;
  }
  const params = new URLSearchParams();
  appendQuery(params, formValues.query);
  const queryString = params.toString();
  if (!queryString) {
    return combined;
  }
  return `${combined}${combined.includes('?') ? '&' : '?'}${queryString}`;
}

/** Arma las cabeceras a partir de la sección `header`. */
function buildHeaders() {
  const headers = {};
  for (const [key, value] of Object.entries(formValues.header || {})) {
    if (value === undefined || value === null || value === '' || typeof value === 'object') {
      continue;
    }
    headers[key] = String(value);
  }
  return headers;
}

/** Ejecuta un request y guarda la respuesta + el historial. */
async function execute(request, endpoint) {
  sending.value = true;
  missingFields.value = [];
  const result = await runServiceRequest(request);
  sending.value = false;
  response.value = result;
  history.value.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    method: request.method,
    path: endpoint?.path || request.url,
    url: request.url,
    at: Date.now(),
    status: result?.status,
    timeMs: result?.timeMs,
    ok: result?.ok,
    response: result
  });
  if (history.value.length > 50) {
    history.value = history.value.slice(0, 50);
  }
}

/** Valida los obligatorios y dispara la prueba (con confirmación si modifica). */
function probar() {
  const endpoint = selectedEndpoint.value;
  if (!endpoint) {
    return;
  }
  const missing = [
    ...collectMissing(endpoint.form?.query, formValues.query, 'query.', []),
    ...collectMissing(endpoint.form?.path, formValues.path, 'path.', []),
    ...collectMissing(endpoint.form?.header, formValues.header, 'header.', []),
    ...collectMissing(endpoint.form?.cookie, formValues.cookie, 'cookie.', []),
    ...collectMissing(endpoint.form?.body, formValues.body, '', [])
  ];
  if (missing.length > 0) {
    missingFields.value = missing;
    return;
  }

  const headers = buildHeaders();
  const hasBody = hasSection('body') && !['GET', 'HEAD'].includes(String(endpoint.method || '').toUpperCase());
  const request = {
    method: endpoint.method,
    url: buildUrl(endpoint),
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body: hasBody ? buildObject(endpoint.form.body, formValues.body) : undefined
  };
  if (isMutating(endpoint.method)) {
    pendingRequest.value = request;
  } else {
    execute(request, endpoint);
  }
}

/** Confirma y ejecuta un request que modifica estado. */
function confirmRequest() {
  const request = pendingRequest.value;
  pendingRequest.value = null;
  if (request) {
    execute(request, selectedEndpoint.value);
  }
}

/** Copia la respuesta al portapapeles (best-effort) y avisa en el botón. */
async function copyResponse() {
  const text = pretty(response.value?.body);
  try {
    await navigator.clipboard.writeText(text);
    copied.value = true;
    if (copiedTimer) {
      clearTimeout(copiedTimer);
    }
    copiedTimer = setTimeout(() => {
      copied.value = false;
    }, 1500);
  } catch {
    // Sin permiso de portapapeles: no rompemos la UI.
  }
}

/** Reabre en el visor la respuesta de una prueba del historial. */
function openHistory(entry) {
  response.value = entry.response;
}

/** Cierra el panel con Escape (el menú radial también lo cierra con la X). */
function onKeydown(event) {
  if (event.key === 'Escape') {
    if (pendingRequest.value) {
      pendingRequest.value = null;
    } else {
      emit('close');
    }
  }
}

onMounted(() => {
  // Los flags/valores persistidos se recuperan tal cual, salvo la confirmación
  // pendiente: es un modal de una interacción y reaparecer solo al reabrir
  // sería desconcertante (el formulario sigue intacto, basta volver a probar).
  pendingRequest.value = null;
  now.value = Date.now();
  loadApis();
  clockTimer = setInterval(() => {
    now.value = Date.now();
  }, 30000);
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  if (clockTimer) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
  if (copiedTimer) {
    clearTimeout(copiedTimer);
    copiedTimer = null;
  }
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <!-- Panel del menú radial: caja flotante, igual que Módulos o Portapapeles. El
       marco, el título y el botón de cerrar los aporta `RadialMenu`; acá vive el
       contenido y nada más. -->
  <div class="flex h-full min-h-0 flex-col">
    <!-- Toolbar: API activa, sello de actualización y Actualizar. -->
    <div class="flex shrink-0 items-center gap-2 border-b border-sky/50 px-2 py-1.5">
      <i class="fa-solid fa-satellite-dish text-[11px] text-steel" aria-hidden="true"></i>
      <span v-if="loadedSpec" class="min-w-0 truncate text-[11px] text-mid">
        {{ loadedSpec.title }}
        <span class="text-sky">{{ loadedSpec.version }}</span>
      </span>
      <span v-else class="min-w-0 truncate text-[11px] text-sky">Elegí una API de la lista</span>
      <span v-if="specFetchedAt" class="hidden shrink-0 text-[10px] text-sky sm:inline">
        · actualizado {{ relativeTime(specFetchedAt) }}
      </span>
      <div class="flex-1"></div>
      <button
        type="button"
        class="flex shrink-0 items-center gap-1.5 rounded-md border border-steel bg-white px-2.5 py-1 text-[11px] font-semibold text-navy transition hover:bg-ice disabled:opacity-40"
        :disabled="!selectedUrl || specLoading"
        title="Volver a traer el spec (sin cache)"
        @click="refreshSpec"
      >
        <i class="fa-solid fa-rotate-right" :class="{ 'vega-pulse': specLoading }" aria-hidden="true"></i>
        Actualizar
      </button>
    </div>

    <!-- Cuerpo: columna izquierda (APIs + endpoints) y derecha (detalle/respuesta). -->
    <div class="flex min-h-0 flex-1 flex-col lg:flex-row">
      <!-- Columna izquierda. -->
      <aside class="flex min-h-0 w-full shrink-0 flex-col border-b border-sky/50 lg:w-[400px] lg:border-b-0 lg:border-r">
        <!-- Lista de APIs administradas (plegable; recuerda si está plegada). -->
        <div
          class="flex min-h-0 flex-col border-b border-sky/50 p-2"
          :class="apisCollapsed ? 'shrink-0' : 'flex-1'"
        >
          <div class="mb-1 flex items-center gap-1.5">
            <button
              type="button"
              class="flex shrink-0 items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-sky transition hover:text-navy"
              :title="apisCollapsed ? 'Mostrar APIs' : 'Ocultar APIs'"
              @click="toggleApis"
            >
              <i
                class="fa-solid text-[9px]"
                :class="apisCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'"
                aria-hidden="true"
              ></i>
              <i class="fa-solid fa-server" aria-hidden="true"></i>
              APIs
              <span v-if="apis.length" class="font-normal text-sky">({{ apis.length }})</span>
            </button>
            <!-- Alta de API en la MISMA fila del título: pegás la URL y Enter. -->
            <input
              v-model="newApiUrl"
              type="text"
              placeholder="Pegar URL de Swagger…"
              spellcheck="false"
              class="console-font min-w-0 flex-1 rounded border border-sky/70 bg-ice/50 px-2 py-1 text-[11px] text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
              @keydown.enter="handleAddApi"
            />
            <button
              type="button"
              class="flex shrink-0 items-center gap-1 rounded-md border border-navy bg-navy px-2 py-1 text-[11px] font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
              :disabled="adding"
              @click="handleAddApi"
            >
              <i class="fa-solid" :class="adding ? 'fa-spinner vega-pulse' : 'fa-plus'" aria-hidden="true"></i>
              Agregar
            </button>
          </div>
          <p v-if="addError" class="mb-1 flex items-center gap-1.5 text-[10px] text-red-700">
            <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
            {{ addError }}
          </p>
          <div v-show="!apisCollapsed" class="min-h-0 flex-1 overflow-y-auto">
            <p v-if="apisLoading" class="flex items-center gap-1.5 px-1 py-1 text-[11px] text-sky">
              <i class="fa-solid fa-spinner vega-pulse" aria-hidden="true"></i>
              Cargando servicios…
            </p>
            <p v-else-if="apis.length === 0" class="px-1 py-1 text-[11px] text-sky">
              No hay APIs cargadas.
            </p>
            <div
              v-for="api in apis"
              :key="api.url"
              class="group flex items-center gap-1.5 rounded-md border px-2 py-1.5 transition"
              :class="api.url === selectedUrl ? 'border-navy bg-ice/60' : 'border-transparent hover:bg-ice/40'"
            >
              <button
                type="button"
                class="min-w-0 flex-1 text-left"
                :title="api.url"
                @click="selectApi(api)"
              >
                <span class="block truncate text-xs font-semibold text-night">
                  {{ api.title || api.url }}
                </span>
                <span class="flex items-center gap-1.5 text-[10px] text-mid">
                  <span v-if="api.version">{{ api.version }}</span>
                  <span v-if="api.paths" class="text-sky">{{ api.paths }} endpoints</span>
                </span>
              </button>
              <button
                type="button"
                class="shrink-0 rounded p-1 text-sky opacity-0 transition hover:bg-red-100 hover:text-red-600 group-hover:opacity-100"
                title="Eliminar la API"
                aria-label="Eliminar la API"
                @click.stop="handleRemoveApi(api)"
              >
                <i class="fa-solid fa-trash" aria-hidden="true"></i>
              </button>
            </div>
          </div>
        </div>

        <!-- Buscador de endpoints. -->
        <div class="shrink-0 border-b border-sky/50 p-2">
          <div class="flex items-center gap-1.5 rounded border border-sky/70 bg-ice/50 px-2">
            <i class="fa-solid fa-magnifying-glass text-[11px] text-sky" aria-hidden="true"></i>
            <input
              v-model="search"
              type="text"
              placeholder="Buscar por ruta o resumen…"
              spellcheck="false"
              class="min-w-0 flex-1 bg-transparent py-1 text-[11px] text-night placeholder:text-sky focus:outline-none"
            />
          </div>
        </div>

        <!-- Endpoints agrupados por tag (acordeón). -->
        <div class="min-h-0 flex-1 overflow-y-auto p-2">
          <p v-if="specError" class="mb-1 flex items-start gap-1.5 rounded border border-red-300 bg-red-100 px-2 py-1 text-[11px] text-red-700">
            <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
            <span>{{ specError }}</span>
          </p>
          <p v-if="specLoading" class="flex items-center gap-1.5 px-1 py-2 text-[11px] text-sky">
            <i class="fa-solid fa-spinner vega-pulse" aria-hidden="true"></i>
            Cargando el spec… esto puede tardar unos segundos.
          </p>
          <p v-else-if="!loadedSpec" class="px-1 py-2 text-[11px] text-sky">
            Elegí una API de la lista para ver sus endpoints.
          </p>
          <p v-else-if="groupedEndpoints.length === 0" class="px-1 py-2 text-[11px] text-sky">
            Ningún endpoint coincide con la búsqueda.
          </p>
          <section v-for="group in groupedEndpoints" :key="group.tag" class="mb-0.5">
            <button
              type="button"
              class="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left transition hover:bg-ice/40"
              @click="toggleTag(group.tag)"
            >
              <i
                class="fa-solid text-[9px] text-sky"
                :class="openTags[group.tag] ? 'fa-chevron-down' : 'fa-chevron-right'"
                aria-hidden="true"
              ></i>
              <span class="flex-1 truncate text-[11px] font-semibold text-navy">{{ group.tag }}</span>
              <span class="text-[10px] text-sky">{{ group.total }}</span>
            </button>
            <div v-if="openTags[group.tag]" class="mt-0.5 space-y-0.5">
              <button
                v-for="endpoint in group.visible"
                :key="endpoint.method + ' ' + endpoint.path"
                type="button"
                class="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left transition"
                :class="selectedEndpoint === endpoint ? 'bg-ice' : 'hover:bg-ice/50'"
                @click="selectEndpoint(endpoint)"
              >
                <span
                  class="inline-block w-14 shrink-0 rounded px-1 py-0.5 text-center text-[9px] font-bold text-white"
                  :class="methodClass(endpoint.method)"
                >
                  {{ endpoint.method }}
                </span>
                <span class="console-font min-w-0 flex-1 truncate text-[11px] text-night" :title="endpoint.path">
                  {{ endpoint.path }}
                </span>
              </button>
              <button
                v-if="group.hasMore"
                type="button"
                class="w-full rounded px-1.5 py-1 text-left text-[10px] font-semibold text-steel transition hover:bg-ice/40"
                @click="showMore(group.tag)"
              >
                Mostrar más ({{ group.total - group.visible.length }})
              </button>
            </div>
          </section>
        </div>
      </aside>

      <!-- Columna derecha: detalle + formulario + respuesta. -->
      <section class="flex min-h-0 flex-1 flex-col overflow-hidden">
        <!-- Sin endpoint elegido. -->
        <div v-if="!selectedEndpoint" class="flex flex-1 items-center justify-center p-6 text-center">
          <div class="text-[12px] text-sky">
            <i class="fa-solid fa-satellite-dish mb-2 block text-2xl text-steel/70" aria-hidden="true"></i>
            Elegí una API y un endpoint para ver qué pide y probarlo.
          </div>
        </div>

        <!-- Endpoint elegido. -->
        <template v-else>
          <!-- Barra FIJA (navbar): método + ruta + resumen + Probar a la derecha.
               No scrollea: siempre queda visible. -->
          <div class="flex shrink-0 items-center gap-2 border-b border-sky/50 bg-white px-3 py-2">
            <span
              class="inline-block shrink-0 rounded px-2 py-0.5 text-[10px] font-bold text-white"
              :class="methodClass(selectedEndpoint.method)"
            >
              {{ selectedEndpoint.method }}
            </span>
            <div class="min-w-0 flex-1">
              <p class="console-font break-all text-xs font-semibold text-night">{{ selectedEndpoint.path }}</p>
              <p v-if="selectedEndpoint.summary" class="mt-0.5 truncate text-[11px] text-mid">{{ selectedEndpoint.summary }}</p>
            </div>
            <button
              type="button"
              class="flex shrink-0 items-center gap-1.5 rounded-md border border-navy bg-navy px-3 py-1.5 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
              :disabled="sending"
              :title="isMutating(selectedEndpoint.method) ? 'Este método modifica datos: se pide confirmación' : 'Probar'"
              @click="probar"
            >
              <i class="fa-solid" :class="sending ? 'fa-spinner vega-pulse' : 'fa-paper-plane'" aria-hidden="true"></i>
              {{ sending ? 'Probando…' : 'Probar' }}
            </button>
          </div>

          <!-- Contenido scrolleable del endpoint. -->
          <div class="min-h-0 flex-1 overflow-y-auto p-3">
            <!-- Validación de obligatorios (arriba, para que se vea). -->
            <p
              v-if="missingFields.length"
              class="mb-3 flex items-start gap-1.5 rounded border border-red-300 bg-red-100 px-2 py-1.5 text-[11px] text-red-700"
            >
              <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
              <span>Faltan campos obligatorios: {{ missingFields.join(', ') }}</span>
            </p>

            <!-- Respuesta (ARRIBA del schema, para verla apenas probás). -->
            <div
              v-if="response || history.length > 0"
              class="mb-3 rounded-lg border border-sky/50 bg-ice/20 p-3"
            >
              <!-- Respuesta. -->
              <div v-if="response">
                <div class="mb-1.5 flex flex-wrap items-center gap-2">
                  <span class="text-[11px] font-semibold uppercase tracking-wide text-sky">Respuesta</span>
                  <span
                    v-if="response.status !== undefined && response.status !== null"
                    class="rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
                    :class="response.ok ? 'bg-green-600' : 'bg-red-600'"
                  >
                    {{ response.status }}
                  </span>
                  <span v-if="response.timeMs !== undefined" class="console-font text-[10px] text-mid">
                    {{ response.timeMs }} ms
                  </span>
                  <button
                    type="button"
                    class="ml-auto flex items-center gap-1 rounded border border-steel/70 bg-white px-2 py-0.5 text-[10px] font-semibold text-navy transition hover:bg-ice"
                    @click="copyResponse"
                  >
                    <i class="fa-solid" :class="copied ? 'fa-check' : 'fa-copy'" aria-hidden="true"></i>
                    {{ copied ? 'Copiado' : 'Copiar' }}
                  </button>
                </div>

                <p v-if="response.error" class="mb-1.5 flex items-start gap-1.5 rounded border border-red-300 bg-red-100 px-2 py-1 text-[11px] text-red-700">
                  <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
                  <span>{{ response.error }}</span>
                </p>

                <details v-if="response.headers" class="mb-1.5 rounded border border-sky/50 bg-white">
                  <summary class="cursor-pointer px-2 py-1 text-[10px] font-semibold text-mid">Cabeceras</summary>
                  <div class="border-t border-sky/40 px-2 py-1">
                    <p
                      v-for="(value, key) in response.headers"
                      :key="key"
                      class="console-font break-all text-[10px] leading-relaxed text-night"
                    >
                      <span class="text-steel">{{ key }}:</span> {{ value }}
                    </p>
                  </div>
                </details>

                <pre class="console-font max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-sky/50 bg-white px-2 py-1.5 text-[10px] leading-relaxed text-night">{{ pretty(response.body) || '(sin cuerpo)' }}</pre>
              </div>

              <!-- Historial de pruebas. -->
              <div v-if="history.length > 0" class="mt-3">
                <p class="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-sky">
                  <i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i>
                  Historial de pruebas
                </p>
                <div class="space-y-0.5">
                  <button
                    v-for="entry in history"
                    :key="entry.id"
                    type="button"
                    class="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left transition hover:bg-ice/50"
                    @click="openHistory(entry)"
                  >
                    <span
                      class="inline-block w-14 shrink-0 rounded px-1 py-0.5 text-center text-[9px] font-bold text-white"
                      :class="methodClass(entry.method)"
                    >
                      {{ entry.method }}
                    </span>
                    <span class="console-font min-w-0 flex-1 truncate text-[10px] text-night" :title="entry.url">
                      {{ entry.path }}
                    </span>
                    <span
                      v-if="entry.status !== undefined && entry.status !== null"
                      class="shrink-0 rounded px-1 py-0.5 text-[9px] font-bold text-white"
                      :class="entry.ok ? 'bg-green-600' : 'bg-red-600'"
                    >
                      {{ entry.status }}
                    </span>
                    <span class="shrink-0 text-[10px] text-sky">{{ relativeTime(entry.at) }}</span>
                  </button>
                </div>
              </div>
            </div>

          <!-- Schema: árbol colapsable "nombre : tipo" del formulario resuelto. -->
          <details class="mt-3 rounded-lg border border-sky/50 bg-ice/20">
            <summary class="cursor-pointer px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-mid">
              <i class="fa-solid fa-sitemap mr-1" aria-hidden="true"></i>
              Schema
            </summary>
            <div class="border-t border-sky/40 px-2 py-1.5">
              <p v-if="schemaRows.length === 0" class="text-[10px] text-sky">Este endpoint no pide datos.</p>
              <!-- Dos columnas: los esquemas largos aprovechan el ancho en vez
                   de armar una tira vertical interminable. -->
              <div v-else class="gap-x-6 md:columns-2">
                <template v-for="row in schemaRows" :key="row.key">
                  <p
                    v-if="row.section"
                    class="mt-1.5 break-inside-avoid border-b border-sky/30 pb-0.5 text-[10px] font-bold uppercase tracking-wide text-navy"
                  >
                    {{ row.name }}
                  </p>
                  <p
                    v-else
                    class="console-font whitespace-pre break-inside-avoid text-[11px] leading-5 text-night"
                  >
                    <span class="text-sky">{{ row.prefix }}</span><span class="font-bold text-night">{{ row.name }}</span><span class="text-sky"> : </span><span class="font-semibold text-mid">{{ row.type }}</span><span v-if="row.required" class="font-bold text-red-600"> *</span>
                  </p>
                </template>
              </div>
            </div>
          </details>

          <!-- Formularios por sección (query/path/header/cookie/body). -->
          <template v-for="section in SECTIONS" :key="section">
            <div v-if="hasSection(section)" class="mt-3">
              <h4 class="mb-1 text-[11px] font-semibold text-navy">{{ SECTION_LABELS[section] }}</h4>
              <div class="space-y-2 rounded-lg border border-sky/50 bg-mist p-2">
                <!-- Campos simples, agrupados (3 por fila). -->
                <div v-if="groupedFields[section].simple.length" class="grid grid-cols-12 gap-x-3 gap-y-2">
                  <ServiceField
                    v-for="field in groupedFields[section].simple"
                    :key="section + '.s.' + field.name"
                    :field="field"
                    :model="formValues[section]"
                    :depth="0"
                  />
                </div>
                <!-- Arrays / "+ Agregar", agrupados (2 por fila). -->
                <div v-if="groupedFields[section].arrays.length" class="grid grid-cols-12 gap-x-3 gap-y-2">
                  <ServiceField
                    v-for="field in groupedFields[section].arrays"
                    :key="section + '.a.' + field.name"
                    :field="field"
                    :model="formValues[section]"
                    :depth="0"
                  />
                </div>
                <!-- Objetos anidados, a ancho completo. -->
                <ServiceField
                  v-for="field in groupedFields[section].objects"
                  :key="section + '.o.' + field.name"
                  :field="field"
                  :model="formValues[section]"
                  :depth="0"
                />
              </div>
            </div>
          </template>

          </div>
        </template>
      </section>
    </div>

    <!-- Confirmación para métodos que modifican (POST/PUT/PATCH/DELETE). -->
    <div
      v-if="pendingRequest"
      class="fixed inset-0 z-[130] flex items-center justify-center bg-night/50 p-4"
      @click.self="pendingRequest = null"
    >
      <div class="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-sky/60 bg-white shadow-xl">
        <div class="flex items-center gap-2 border-b border-sky/50 px-4 py-3">
          <i class="fa-solid fa-triangle-exclamation text-sm text-red-600" aria-hidden="true"></i>
          <h3 class="text-sm font-semibold text-night">Confirmar prueba</h3>
        </div>
        <div class="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3">
          <p class="text-[11px] text-mid">
            Este método modifica datos en el servicio. Revisá antes de disparar:
          </p>
          <p class="flex items-center gap-2">
            <span
              class="inline-block rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
              :class="methodClass(pendingRequest.method)"
            >
              {{ pendingRequest.method }}
            </span>
            <span class="console-font break-all text-[11px] text-night">{{ pendingRequest.url }}</span>
          </p>
          <div v-if="pendingRequest.body !== undefined">
            <p class="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky">Cuerpo (JSON)</p>
            <pre class="console-font max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-sky/50 bg-ice/40 px-2 py-1.5 text-[10px] leading-relaxed text-night">{{ pretty(pendingRequest.body) }}</pre>
          </div>
        </div>
        <div class="flex items-center justify-end gap-2 border-t border-sky/50 px-4 py-3">
          <button
            type="button"
            class="rounded-md border border-steel bg-white px-3 py-1.5 text-xs font-semibold text-navy transition hover:bg-ice"
            @click="pendingRequest = null"
          >
            Cancelar
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-md border border-navy bg-navy px-3 py-1.5 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid"
            @click="confirmRequest"
          >
            <i class="fa-solid fa-paper-plane" aria-hidden="true"></i>
            Ejecutar
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
