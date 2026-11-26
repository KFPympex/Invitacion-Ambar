import { loadEnvFile, loadConfig } from './config.js';
import { createApp } from './app.js';
import { startKeepAlive } from './lib/keepalive.js';

loadEnvFile();

let cfg;
try {
  cfg = loadConfig();
} catch (err) {
  console.error(`\n✖ Configuración incompleta: ${err.message}\n`);
  process.exit(1);
}

const { app, close } = await createApp(cfg);

const server = app.listen(cfg.port, cfg.host, () => {
  console.log(`✦ Una noche bajo las estrellas — http://localhost:${cfg.port}`);
  console.log(`  Panel de administración: http://localhost:${cfg.port}/admin/`);
  console.log(`  Base de datos: ${cfg.tursoUrl ? 'Turso (nube)' : 'archivo local data/invitacion.db'}`);
  console.log(`  Almacenamiento de fotos: ${cfg.storageDriver}`);
});

const keepAlive = startKeepAlive({ url: cfg.keepAliveUrl });

function shutdown() {
  keepAlive.stop();
  server.close(() => {
    close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
