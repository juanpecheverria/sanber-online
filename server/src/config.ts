import { readFileSync } from 'node:fs';

export interface Config {
  env: 'development' | 'production';
  host: string;
  port: number;
  /** Empty in development means "localhost on the listening port". */
  allowedOrigins: string[];
  webDir: string;
  /** SQLite file, or ":memory:". */
  dbFile: string;
  /** Null writes no logs. */
  logDir: string | null;
  /** Only behind Cloudflare: reads the player's address from its header. */
  trustProxy: boolean;
  version: string;
  helloTimeoutMs: number;
  pingIntervalMs: number;
}

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const appEnv = env.APP_ENV ?? 'development';
  if (appEnv !== 'development' && appEnv !== 'production') throw new Error(`APP_ENV inválido: ${appEnv}`);
  if (appEnv === 'production') {
    const missing = ['HOST', 'PORT', 'ALLOWED_ORIGINS', 'WEB_DIR', 'DB_FILE', 'LOG_DIR', 'TRUST_PROXY'].filter((k) => !env[k]);
    if (missing.length) throw new Error(`Faltan variables de entorno: ${missing.join(', ')}`);
  }
  const port = Number(env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT inválido: ${env.PORT}`);
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const o of allowedOrigins) {
    if (!URL.canParse(o) || new URL(o).origin !== o) throw new Error(`ALLOWED_ORIGINS tiene una dirección inválida: ${o}`);
  }
  const trustProxy = env.TRUST_PROXY ?? '0';
  if (trustProxy !== '0' && trustProxy !== '1') throw new Error(`TRUST_PROXY tiene que ser 0 o 1: ${trustProxy}`);
  return {
    env: appEnv, host: env.HOST ?? '127.0.0.1', port, allowedOrigins, version,
    webDir: env.WEB_DIR ?? 'build/web-release',
    dbFile: env.DB_FILE ?? 'data/bar.sqlite',
    logDir: env.LOG_DIR ?? 'logs',
    trustProxy: trustProxy === '1',
    helloTimeoutMs: 5000, pingIntervalMs: 15000,
  };
}
