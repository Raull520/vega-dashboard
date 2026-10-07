<script setup>
/**
 * ModelPicker.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: selector de IA (modelo) y variante para una consola (proyecto
 * o chat principal). Como el catálogo tiene miles de modelos, se busca por
 * texto y se muestran solo las coincidencias.
 *
 * El panel se monta con `Teleport` al `body` y con posición calculada a partir
 * del botón: así no lo recorta el `overflow-hidden` de las tarjetas y funciona
 * igual en tarjetas angostas.
 *
 * No conoce el bridge: recibe la lista `models` y emite `change` con la elección
 * `{ model, variant }` (un `model` vacío = volver al default del agente).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  // Catálogo: [{ provider, model, id, variants: [...] }].
  models: {
    type: Array,
    default: () => []
  },
  // Modelo actual (id `provider/model`), o '' si usa el default del agente.
  model: {
    type: String,
    default: ''
  },
  // Variante actual, o ''.
  variant: {
    type: String,
    default: ''
  },
  // ¿Deshabilitado? (p. ej. mientras el worker trabaja)
  disabled: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['change']);

const open = ref(false);
const query = ref('');
const pendingModel = ref('');
const pendingVariant = ref('');
// Referencia al botón y estilo calculado del panel flotante.
const trigger = ref(null);
const popoverStyle = ref({});

// Al abrir, partimos de la elección actual.
watch(open, (isOpen) => {
  if (isOpen) {
    pendingModel.value = props.model || '';
    pendingVariant.value = props.variant || '';
    query.value = '';
  }
});

// Etiqueta compacta: el nombre del modelo (sin provider) + variante.
const modelLabel = computed(() => {
  if (!props.model) {
    return 'Default de gentle-ai';
  }
  const short = props.model.includes('/')
    ? props.model.split('/').slice(1).join('/')
    : props.model;
  return props.variant ? `${short} · ${props.variant}` : short;
});

// Entrada del catálogo del modelo elegido en el panel (para sus variantes).
const selectedEntry = computed(
  () => props.models.find((entry) => entry.id === pendingModel.value) || null
);

// Modelos filtrados por búsqueda (limitados para no renderizar miles).
const filtered = computed(() => {
  const term = query.value.trim().toLowerCase();
  const list = term
    ? props.models.filter((entry) => entry.id.toLowerCase().includes(term))
    : props.models;
  return list.slice(0, 60);
});

/**
 * Calcula la posición del panel flotante a partir del botón: alineado a su
 * borde derecho, sin salirse de la ventana y con alto máximo hasta el pie.
 */
function positionPopover() {
  const el = trigger.value;
  if (!el || typeof window === 'undefined') {
    return;
  }
  const rect = el.getBoundingClientRect();
  const width = Math.min(288, window.innerWidth - 16);
  let left = rect.right - width;
  left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
  const top = rect.bottom + 4;
  const maxHeight = Math.max(180, window.innerHeight - top - 12);
  popoverStyle.value = {
    position: 'fixed',
    top: `${top}px`,
    left: `${left}px`,
    width: `${width}px`,
    maxHeight: `${maxHeight}px`
  };
}

async function toggle() {
  if (props.disabled) {
    return;
  }
  open.value = !open.value;
  if (open.value) {
    await nextTick();
    positionPopover();
  }
}

// Reposiciona mientras está abierto (resize o scroll de la grilla).
function onViewportChange() {
  if (open.value) {
    positionPopover();
  }
}

onMounted(() => {
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('scroll', onViewportChange, true);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onViewportChange);
  window.removeEventListener('scroll', onViewportChange, true);
});

function chooseModel(id) {
  pendingModel.value = id;
  const entry = props.models.find((item) => item.id === id);
  pendingVariant.value = entry && entry.variants.length > 0 ? entry.variants[0] : '';
}

function clearChoice() {
  pendingModel.value = '';
  pendingVariant.value = '';
}

function apply() {
  emit('change', { model: pendingModel.value, variant: pendingVariant.value });
  open.value = false;
}
</script>

<template>
  <div class="inline-block">
    <button
      ref="trigger"
      type="button"
      class="flex max-w-[190px] items-center gap-1.5 rounded border border-steel/70 bg-white px-2 py-0.5 text-[10px] font-semibold text-navy transition hover:bg-ice disabled:opacity-40"
      :title="model ? `${model}${variant ? ' · ' + variant : ''}` : 'Usar la IA automática del agente'"
      :disabled="disabled"
      @click="toggle"
    >
      <i class="fa-solid fa-microchip text-steel" aria-hidden="true"></i>
      <span class="truncate">{{ modelLabel }}</span>
      <i class="fa-solid fa-chevron-down text-[8px] text-steel" aria-hidden="true"></i>
    </button>

    <Teleport to="body">
      <!-- Fondo para cerrar al hacer click afuera. -->
      <div v-if="open" class="fixed inset-0 z-[60]" @click="open = false"></div>

      <div
        v-if="open"
        class="z-[70] overflow-y-auto rounded-lg border border-sky/60 bg-white p-2 shadow-xl shadow-night/20"
        :style="popoverStyle"
      >
        <input
          v-model="query"
          type="text"
          placeholder="Buscar modelo…"
          aria-label="Buscar modelo"
          class="w-full rounded border border-sky/70 bg-ice/40 px-2 py-1 text-[11px] text-night placeholder:text-sky focus:border-steel focus:outline-none"
        />

        <button
          type="button"
          class="mt-1.5 w-full rounded px-2 py-1 text-left text-[11px] transition"
          :class="pendingModel === '' ? 'bg-navy text-white' : 'text-night hover:bg-ice'"
          @click="clearChoice"
        >
          Default de gentle-ai (automático)
        </button>

        <ul class="mt-1 max-h-56 overflow-y-auto rounded border border-sky/40">
          <li v-for="entry in filtered" :key="entry.id">
            <button
              type="button"
              class="w-full px-2 py-1 text-left transition"
              :class="pendingModel === entry.id ? 'bg-navy text-white' : 'text-night hover:bg-ice'"
              :title="entry.id"
              @click="chooseModel(entry.id)"
            >
              <span class="block truncate text-[11px] font-medium">{{ entry.model }}</span>
              <span
                class="block truncate text-[10px]"
                :class="pendingModel === entry.id ? 'text-white/70' : 'text-sky'"
              >{{ entry.provider }}</span>
            </button>
          </li>
          <li v-if="filtered.length === 0" class="px-2 py-3 text-center text-[11px] text-sky">
            Nada coincide con la búsqueda.
          </li>
        </ul>

        <!-- Variantes del modelo elegido. -->
        <div v-if="selectedEntry && selectedEntry.variants.length > 0" class="mt-1.5">
          <p class="text-[10px] font-semibold text-sky">Variante</p>
          <div class="mt-1 flex flex-wrap gap-1">
            <button
              v-for="value in selectedEntry.variants"
              :key="value"
              type="button"
              class="rounded-full border px-2 py-0.5 text-[10px] font-semibold transition"
              :class="pendingVariant === value ? 'border-navy bg-navy text-white' : 'border-sky/70 bg-ice/50 text-mid hover:bg-ice'"
              @click="pendingVariant = value"
            >
              {{ value }}
            </button>
          </div>
        </div>

        <div class="mt-2 flex justify-end gap-1.5">
          <button
            type="button"
            class="rounded border border-steel bg-white px-2.5 py-1 text-[11px] font-semibold text-navy transition hover:bg-ice"
            @click="open = false"
          >
            Cancelar
          </button>
          <button
            type="button"
            class="rounded border border-navy bg-navy px-2.5 py-1 text-[11px] font-semibold text-white transition hover:border-mid hover:bg-mid"
            @click="apply"
          >
            Aplicar
          </button>
        </div>
      </div>
    </Teleport>
  </div>
</template>
