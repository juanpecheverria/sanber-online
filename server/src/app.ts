import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Config } from './config.ts';
import { openDatabase } from './db.ts';
import { createHandler } from './http.ts';
import { createLobby } from './lobby.ts';
import { openLog } from './log.ts';
import { createMetrics } from './metrics.ts';
import { createResults } from './results.ts';
import { createSessions } from './sessions.ts';
import { SETTINGS } from './settings.ts';
import { createThinker } from './thinker.ts';
import { attachWebSocket } from './ws.ts';

export async function startApp(config: Config) {
  const db = openDatabase(config.dbFile);
  const { log, close: closeLog } = openLog(config.logDir);
  const count = createMetrics(db);
  const thinker = createThinker({ onError: (reason) => log('internal_error', { reason }) });
  const lobby = createLobby({ results: createResults(db), log, count, think: thinker.think });
  const server = createServer(createHandler(config.webDir, () => ({ ok: true, version: config.version, connections: sockets.count() })));
  let origins = new Set(config.allowedOrigins);
  const sockets = attachWebSocket(server, {
    config, log, lobby, count, sessions: createSessions(db),
    isAllowedOrigin: (origin) => origin !== undefined && origins.has(origin),
  });
  server.listen(config.port, config.host);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  if (config.env === 'development') origins = new Set([...origins, `http://localhost:${port}`, `http://127.0.0.1:${port}`]);
  const ticks = setInterval(() => {
    // One failure must not end everybody's matches.
    try { lobby.tick(); } catch (error) {
      console.error(error);
      log('internal_error', { reason: (error as Error).message });
    }
  }, SETTINGS.lobby.tickMs);
  log('server_start', { version: config.version });
  return {
    port,
    close: async () => {
      clearInterval(ticks);
      lobby.close();
      await thinker.close();
      await sockets.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      log('server_stop');
      closeLog();
      db.close();
    },
  };
}
