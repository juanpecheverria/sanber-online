import type { IncomingMessage } from 'node:http';
import { isIP, isIPv4, isIPv6 } from 'node:net';
import { SETTINGS, type Limit } from './settings.ts';

/** At most `max` in any stretch of `perMs`. What gets refused does not count. */
export class RateLimiter {
  #limit: Limit;
  #hits: number[] = [];
  constructor(limit: Limit) { this.#limit = limit; }

  allow(now: number): boolean {
    if (this.#recent(now).length >= this.#limit.max) return false;
    this.#hits.push(now);
    return true;
  }
  idle(now: number): boolean { return this.#recent(now).length === 0; }

  #recent(now: number): number[] {
    return (this.#hits = this.#hits.filter((at) => now - at < this.#limit.perMs));
  }
}

/** The header is only read behind our own proxy: anybody else could make it up. */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const header = req.headers['cf-connecting-ip'];
  const address = trustProxy && typeof header === 'string' && isIP(header) ? header : req.socket.remoteAddress ?? '';
  return groupIp(address);
}

/** A home gets a whole IPv6 /64, so all of it counts as one address. */
export function groupIp(address: string): string {
  const mapped = address.replace(/^::ffff:/i, '');
  if (isIPv4(mapped) || !isIPv6(address)) return mapped;
  const [head = '', tail] = address.split('%')[0]!.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : [];
    while (groups.length + end.length < 8) groups.push('0');
    groups.push(...end);
  }
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':');
}

export class IpGuard {
  #rules: typeof SETTINGS.limits.ip;
  #byIp = new Map<string, { open: number; connects: RateLimiter; reports: RateLimiter }>();
  constructor(rules = SETTINGS.limits.ip) { this.#rules = rules; }

  get size(): number { return this.#byIp.size; }

  /** If it returns true, call `leave` when the connection closes. */
  enter(ip: string, now: number): boolean {
    let entry = this.#byIp.get(ip);
    if (!entry) this.#byIp.set(ip, entry = { open: 0, connects: new RateLimiter(this.#rules.connects), reports: new RateLimiter(this.#rules.reports) });
    if (entry.open >= this.#rules.maxOpen || !entry.connects.allow(now)) return false;
    entry.open++;
    return true;
  }
  leave(ip: string): void {
    const entry = this.#byIp.get(ip);
    if (entry) entry.open--;
  }
  /** What browsers write in the log. By address, because reconnecting resets the limits of a connection. */
  canReport(ip: string, now: number): boolean { return this.#byIp.get(ip)?.reports.allow(now) ?? false; }
  /** Forgets addresses that are gone, so the list does not grow forever. */
  sweep(now: number): void {
    for (const [ip, entry] of this.#byIp) if (entry.open === 0 && entry.connects.idle(now)) this.#byIp.delete(ip);
  }
}
