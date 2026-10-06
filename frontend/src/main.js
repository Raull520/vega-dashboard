/**
 * main.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: crear la aplicación Vue y montarla en el DOM.
 * Es el punto de entrada del frontend.
 */
import { createApp } from 'vue';
import App from './App.vue';
// Iconos: se importa una sola vez la hoja de estilos de Font Awesome.
import '@fortawesome/fontawesome-free/css/all.min.css';
import './style.css';

// Montamos el componente raíz dentro del <div id="app"> del index.html.
createApp(App).mount('#app');
