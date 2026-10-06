/**
 * fake-opencode.js
 * ---------------------------------------------------------------------------
 * Doble de prueba de `opencode`. NO llama a ningún modelo ni abre la TUI:
 * solo imprime en JSON los argumentos que recibió, para que el test verifique
 * que el entrecomillado de Windows llega intacto al proceso hijo.
 */
console.log(JSON.stringify(process.argv.slice(2)));
