/**
 * echo-stdin.js
 * ---------------------------------------------------------------------------
 * Fixture de test: escribe en stdout todo lo que llega por stdin. Verifica que
 * `spawnCommand` entrega `stdinText` intacto, incluso a través de `cmd.exe`.
 */
process.stdin.pipe(process.stdout);
