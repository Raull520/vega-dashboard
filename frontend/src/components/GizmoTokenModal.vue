<script setup>
/**
 * GizmoTokenModal.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: permitir reemplazar, desde la interfaz, el token vencido de
 * uno o más entornos de Acme (DEMO/APP) sin editar archivos a mano.
 *
 * Muestra un campo de contraseña por entorno fallido y un botón
 * "Guardar y reintentar". Valida cada token contra la API del bridge antes de
 * persistirlo; si algún entorno falla, muestra su error en línea. Al guardar
 * todo OK emite `saved` (el padre refresca las tareas) y `close`.
 *
 * El componente NO conoce el bridge: recibe `saveToken` como función async
 * `({ environment, token }) => ({ ok, error })`.
 *
 * Regla de color: el rojo se reserva para el error de validación.
 */
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';

const props = defineProps({
  // ¿Está abierto el modal?
  open: {
    type: Boolean,
    default: false
  },
  // Entornos a reemplazar: lista de `{ name, error }`.
  environments: {
    type: Array,
    default: () => []
  },
  // Guarda y valida un token (async). Requerida para poder guardar.
  saveToken: {
    type: Function,
    default: null
  }
});

const emit = defineEmits(['close', 'saved']);

// Valores escritos por entorno (`name` -> token) y errores en línea.
const tokens = reactive({});
const errors = reactive({});
// Estado de guardado y error general (formulario vacío o sin conexión).
const saving = ref(false);
const generalError = ref('');

// Al abrir, limpiamos los campos y errores de los entornos a mostrar.
watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) {
      return;
    }
    for (const environment of props.environments) {
      tokens[environment.name] = '';
      errors[environment.name] = '';
    }
    generalError.value = '';
  },
  { immediate: true }
);

/** Cierra el modal (botón, backdrop o Escape). */
function close() {
  emit('close');
}

/** Guarda y valida los tokens que el usuario haya cargado. */
async function save() {
  if (saving.value || typeof props.saveToken !== 'function') {
    return;
  }
  const entries = props.environments
    .map((environment) => ({
      name: environment.name,
      token: (tokens[environment.name] || '').trim()
    }))
    .filter((entry) => entry.token);

  if (entries.length === 0) {
    generalError.value = 'Ingresá al menos un token.';
    return;
  }

  saving.value = true;
  generalError.value = '';
  let allOk = true;

  for (const entry of entries) {
    errors[entry.name] = '';
    const result = await props.saveToken({ environment: entry.name, token: entry.token });
    if (!result?.ok) {
      errors[entry.name] = result?.error || 'No se pudo validar el token.';
      allOk = false;
    }
  }

  saving.value = false;
  if (allOk) {
    emit('saved');
    close();
  }
}

/** Cierra con Escape cuando el modal está abierto. */
function onKeydown(event) {
  if (event.key === 'Escape' && props.open) {
    close();
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 flex items-center justify-center bg-night/40 p-4"
    @click.self="close"
  >
    <div class="flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-sky/60 bg-white shadow-xl shadow-night/20">
      <!-- Cabecera. -->
      <div class="flex items-center justify-between gap-3 border-b border-sky/50 px-4 py-3">
        <div class="flex items-center gap-2">
          <i class="fa-solid fa-key text-sm text-steel" aria-hidden="true"></i>
          <h2 class="text-sm font-semibold text-night">Reemplazar token</h2>
        </div>
        <button
          type="button"
          class="rounded px-1.5 py-0.5 text-sm text-sky transition hover:text-night"
          title="Cerrar"
          aria-label="Cerrar"
          @click="close"
        >
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>

      <!-- Cuerpo: un campo por entorno. -->
      <div class="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        <p class="text-[11px] text-mid">
          Pegá el token nuevo del entorno vencido. Se valida contra Acme antes
          de guardarlo; no se muestra ni se registra.
        </p>

        <div v-for="environment in environments" :key="environment.name">
          <label
            class="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-night"
            :for="`gizmo-token-${environment.name}`"
          >
            <i class="fa-solid fa-layer-group text-steel" aria-hidden="true"></i>
            {{ environment.name }}
          </label>
          <input
            :id="`gizmo-token-${environment.name}`"
            v-model="tokens[environment.name]"
            type="password"
            autocomplete="off"
            spellcheck="false"
            :placeholder="`Token de ${environment.name}`"
            class="w-full rounded-lg border border-sky/70 bg-ice/50 px-2.5 py-1.5 text-xs text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
          />
          <!-- Error de validación de ESTE entorno. -->
          <p
            v-if="errors[environment.name]"
            class="mt-1 flex items-start gap-1.5 text-[11px] text-red-700"
          >
            <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
            <span>{{ errors[environment.name] }}</span>
          </p>
        </div>

        <p
          v-if="generalError"
          class="flex items-start gap-1.5 text-[11px] text-red-700"
        >
          <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
          <span>{{ generalError }}</span>
        </p>
      </div>

      <!-- Pie: cancelar o guardar. -->
      <div class="flex items-center justify-end gap-2 border-t border-sky/50 px-4 py-3">
        <button
          type="button"
          class="rounded-md border border-steel bg-white px-3 py-1.5 text-xs font-semibold text-navy transition hover:bg-ice"
          @click="close"
        >
          Cancelar
        </button>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-md border border-navy bg-navy px-3 py-1.5 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
          :disabled="saving"
          @click="save"
        >
          <i class="fa-solid" :class="saving ? 'fa-spinner vega-pulse' : 'fa-floppy-disk'" aria-hidden="true"></i>
          {{ saving ? 'Guardando…' : 'Guardar y reintentar' }}
        </button>
      </div>
    </div>
  </div>
</template>
