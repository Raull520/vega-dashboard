<script setup>
/**
 * CommandInput.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: campo de texto para escribir una instrucción y enviarla a
 * OpenCode. Al enviar, limpia el campo y avisa al componente padre.
 * Se ubica al pie de la vista del módulo (barra de comando compacta).
 */
import { ref } from 'vue';

const props = defineProps({
  placeholder: {
    type: String,
    default: 'Escribí una instrucción y presioná Enter'
  },
  disabled: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['send']);
// Texto que está escribiendo el usuario.
const text = ref('');

// Valida y emite el texto; después vacía el campo.
function submit() {
  const value = text.value.trim();
  if (!value || props.disabled) {
    return;
  }
  emit('send', value);
  text.value = '';
}
</script>

<template>
  <div class="flex items-center gap-2">
    <i class="fa-solid fa-chevron-right select-none text-[10px] text-steel" aria-hidden="true"></i>
    <input
      v-model="text"
      type="text"
      :placeholder="placeholder"
      :disabled="disabled"
      class="console-font min-w-0 flex-1 rounded border border-sky/70 bg-white px-2 py-1 text-xs text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50 disabled:opacity-50"
      @keydown.enter.prevent="submit"
    />
    <button
      type="button"
      class="flex items-center gap-1.5 rounded border border-navy bg-navy px-2 py-1 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
      :disabled="disabled"
      title="Enviar la instrucción"
      aria-label="Enviar la instrucción"
      @click="submit"
    >
      <i class="fa-solid fa-paper-plane text-[10px]" aria-hidden="true"></i>
      Enviar
    </button>
  </div>
</template>
