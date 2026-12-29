import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Config } from './config.ts';
import { createHandler } from './http.ts';
import { attachWebSocket } from './ws.ts';

export async function startApp(config: Config) {
  const server = createServer(createHandler(config.webDir, () => ({ ok: true, version: config.version, connections: sockets.count() })));
  let origins = new Set(config.allowedOrigins);
  const sockets = attachWebSocket(server, config, (origin) => origin !== undefined && origins.has(origin));
  server.listen(config.port, config.host);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  if (config.env === 'development') origins = new Set([...origins, `http://localhost:${port}`, `http://127.0.0.1:${port}`]);
  return {
    port,
    close: async () => {
      await sockets.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
