import { randomInt } from 'node:crypto';

const ALLOWED = /^[A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ ._-]{3,16}$/;
const NICKNAMES = ['Tano', 'Flaco', 'Colo', 'Pelado', 'Turco', 'Gallego', 'Ruso', 'Zurdo', 'Chino', 'Rulo', 'Pocho', 'Cabezón'];
/** Basic filter: whole words only, so "Diputado" is fine. */
const BLOCKED = new Set(['puta', 'puto', 'mierda', 'pija', 'verga', 'trolo', 'trola', 'nazi', 'hitler', 'violador', 'pedofilo', 'nigger', 'faggot']);
const LOOKALIKES: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's' };

/** Returns the name ready to be saved, or null if it is not acceptable. */
export function cleanName(raw: string): string | null {
  const name = raw.normalize('NFC').trim().replace(/ +/g, ' ');
  if (!ALLOWED.test(name) || !/[^ ._-]/.test(name)) return null;
  const plain = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[01345]/g, (c) => LOOKALIKES[c]!);
  const words = plain.split(/[ ._-]+/);
  return [...words, words.join('')].some((w) => BLOCKED.has(w) || BLOCKED.has(w.replace(/s$/, ''))) ? null : name;
}

export const suggestName = (): string => `${NICKNAMES[randomInt(NICKNAMES.length)]} ${randomInt(10, 100)}`;
