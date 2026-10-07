<script setup>
/**
 * ConsumptionPanel.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el panel "Monitoreo de Consumo" del menú radial. En base
 * a los PROYECTOS ACTIVOS (los workers de Gizmo), muestra qué modelo y variante
 * usa cada uno, cuántos tokens lleva usados y cuánto costó.
 *
 * Solo lee el estado que ya difunde el bridge (`gizmo:module` → `gizmoModules`):
 * no pide nada nuevo ni expone credenciales.
 */
import { computed } from 'vue';

const props = defineProps({
  // Workers de Gizmo por objetivo (`gizmoModules` del bridge).
  gizmoModules: {
    type: Object,
    default: () => ({})
  },
  // Módulos cargados (para mostrar el nombre legible de cada proyecto).
  modules: {
    type: Array,
    default: () => []
  }
});

// Etiqueta legible del estado del worker.
const STATE_LABELS = {
  queued: 'en cola',
  working: 'trabajando',
  awaiting: 'esperando',
  done: 'listo',
  error: 'error',
  idle: 'inactivo'
};

/**
 * Una fila por proyecto activo. Excluimos `__main__` (orquestador, no usa Gizmo) y
 * mostramos `__gizmo__` como "Gizmo (asistente)".
 */
const rows = computed(() => {
  const entries = Object.values(props.gizmoModules || {}).filter(
    (entry) => entry?.projectId && entry.projectId !== '__main__'
  );
  return entries.map((entry) => {
    const module = props.modules.find((item) => item.id === entry.projectId);
    const name =
      module?.name ||
      (entry.projectId === '__gizmo__' ? 'Gizmo (asistente)' : entry.projectId);
    const usage = entry.usage || { tokens: 0, cost: 0, percent: 0 };
    return {
      projectId: entry.projectId,
      name,
      state: entry.state || 'idle',
      model: entry.model || '—',
      variant: entry.variant || '—',
      tokens: usage.tokens || 0,
      percent: usage.percent || 0,
      cost: usage.cost || 0
    };
  });
});

const totals = computed(() =>
  rows.value.reduce(
    (acc, row) => ({ tokens: acc.tokens + row.tokens, cost: acc.cost + row.cost }),
    { tokens: 0, cost: 0 }
  )
);

/** Formatea un número con separador de miles. */
function formatNumber(value) {
  return Number(value || 0).toLocaleString();
}
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden">
    <div class="flex items-center justify-between border-b border-sky/50 px-3 py-2">
      <span class="flex items-center gap-1.5 text-[11px] font-semibold text-night">
        <i class="fa-solid fa-gauge-high text-steel" aria-hidden="true"></i>
        Monitoreo de Consumo
      </span>
      <span class="console-font text-[10px] text-mid">
        Total: {{ formatNumber(totals.tokens) }} tokens · ${{ totals.cost.toFixed(4) }}
      </span>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-3">
      <p v-if="rows.length === 0" class="py-8 text-center text-xs text-mid">
        No hay proyectos activos todavía. Cargá módulos y mandales un prompt.
      </p>

      <table v-else class="w-full table-fixed border-collapse text-[11px]">
        <thead>
          <tr class="text-left text-sky">
            <th class="px-1 py-1 font-medium">Proyecto</th>
            <th class="w-24 px-1 py-1 font-medium">Estado</th>
            <th class="px-1 py-1 font-medium">Modelo</th>
            <th class="w-20 px-1 py-1 font-medium">Variante</th>
            <th class="w-24 px-1 py-1 text-right font-medium">Tokens</th>
            <th class="w-20 px-1 py-1 text-right font-medium">Costo</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.projectId" class="border-t border-sky/30">
            <td class="px-1 py-1">
              <span class="block truncate text-night" :title="row.projectId">{{ row.name }}</span>
            </td>
            <td class="px-1 py-1">
              <span
                class="inline-block rounded border px-1 py-0.5 text-[10px] font-semibold"
                :class="row.state === 'error' ? 'border-red-300 bg-red-100 text-red-700' : 'border-sky/60 bg-ice text-mid'"
              >
                {{ STATE_LABELS[row.state] || row.state }}
              </span>
            </td>
            <td class="px-1 py-1">
              <span class="console-font block truncate text-night" :title="row.model">{{ row.model }}</span>
            </td>
            <td class="px-1 py-1">
              <span class="console-font block truncate text-mid">{{ row.variant }}</span>
            </td>
            <td class="console-font px-1 py-1 text-right text-mid">
              {{ formatNumber(row.tokens) }}
              <span v-if="row.percent > 0" class="text-sky">({{ row.percent }}%)</span>
            </td>
            <td class="console-font px-1 py-1 text-right text-mid">${{ row.cost.toFixed(4) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
