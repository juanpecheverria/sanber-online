import { startApp } from './app.ts';
import { loadConfig } from './config.ts';

const log = (event: string, data: object = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data }));

try {
  const config = loadConfig(process.env);
  const app = await startApp(config);
  log('listening', { url: `http://${config.host}:${app.port}`, env: config.env, version: config.version });
  const stop = async () => { log('stopping'); await app.close(); process.exit(0); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
} catch (error) {
  console.error(`No se pudo iniciar: ${(error as Error).message}`);
  process.exit(1);
}
