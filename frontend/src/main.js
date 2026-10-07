/**
 * main.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: crear la aplicación Vue y montarla en el DOM.
 * Es el punto de entrada del frontend.
 */
import { createApp } from 'vue';
import App from './App.vue';
// Iconos: Font Awesome SOLO Solid (la app no usa `fa-brands` ni `fa-regular`).
// En FA 7 las reglas base y los glifos viven en `fontawesome.min.css`, mientras
// que `solid.min.css` aporta la tipografía y la familia Solid. Se importan ambos
// (en vez de `all.min.css`) para incluir únicamente la fuente fa-solid-900.
import '@fortawesome/fontawesome-free/css/fontawesome.min.css';
import '@fortawesome/fontawesome-free/css/solid.min.css';
import './style.css';

// Montamos el componente raíz dentro del <div id="app"> del index.html.
createApp(App).mount('#app');
