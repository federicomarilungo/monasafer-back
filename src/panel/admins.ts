import { createHash } from 'crypto';

// Quién ve el panel de uso (Fede, 31/12/2026): solo Fede. El repo es público, así que va el
// sha256 del email y no el email. PANEL_ADMINS (emails separados por coma) suma otros.
const HASHES = new Set([
  '49c020ad2b87ae983de7a8e4aaf2cb90caf5d677e5aacaae38aea380df98b6f7',
]);

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function esAdminPanel(email: string | null | undefined): boolean {
  const e = String(email ?? '')
    .trim()
    .toLowerCase();
  if (!e) return false;
  const extra = (process.env.PANEL_ADMINS ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  return HASHES.has(sha(e)) || extra.includes(e);
}

/** Día y hora en Argentina, que es como se lee el panel. */
const TZ = 'America/Argentina/Buenos_Aires';
const partes = (d: Date) => {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const v = (t: string) => p.find((x) => x.type === t)!.value;
  return { dia: `${v('year')}-${v('month')}-${v('day')}`, hora: v('hour') };
};
export const diaArg = (d: Date) => partes(d).dia;
export const horaArg = (d: Date) => {
  const p = partes(d);
  return `${p.dia}T${p.hora}`;
};
export const ZONA = TZ;
