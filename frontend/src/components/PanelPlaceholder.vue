<script setup>
/**
 * PanelPlaceholder.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: marcador de posición para los paneles que todavía no tienen
 * funcionalidad (Monitoreo de Consumo y Normativas en esta etapa). Muestra un
 * estado neutro "Próximamente" con el título y, opcionalmente, un icono.
 */
defineProps({
  // Título visible del panel.
  title: {
    type: String,
    required: true
  },
  // Clase del icono de Font Awesome (ej. 'fa-gauge-high'). Opcional.
  icon: {
    type: String,
    default: ''
  }
});
</script>

<template>
  <div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
    <i v-if="icon" class="fa-solid text-3xl text-sky" :class="icon" aria-hidden="true"></i>
    <h3 class="text-sm font-semibold text-night">{{ title }}</h3>
    <p class="max-w-xs text-xs text-mid">Próximamente</p>
  </div>
</template>
