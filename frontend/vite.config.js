/**
 * vite.config.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: configurar Vite para el frontend.
 * Registra el plugin de Vue y el plugin de Tailwind CSS v4.
 */
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [vue(), tailwindcss()]
});
