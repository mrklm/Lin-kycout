// Dates locales (fuseau Europe/Paris par défaut), indépendantes du fuseau du conteneur.

export interface PartiesLocales {
  jour: string;    // AAAA-MM-JJ
  heure: number;   // 0..23
  minute: number;  // 0..59
}

const formats = new Map<string, Intl.DateTimeFormat>();

function format(fuseau: string): Intl.DateTimeFormat {
  let f = formats.get(fuseau);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: fuseau, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    formats.set(fuseau, f);
  }
  return f;
}

export function partiesLocales(ts: number, fuseau: string): PartiesLocales {
  const p: Record<string, string> = {};
  for (const { type, value } of format(fuseau).formatToParts(ts)) p[type] = value;
  return { jour: `${p.year}-${p.month}-${p.day}`, heure: Number(p.hour), minute: Number(p.minute) };
}

/** Décale une date AAAA-MM-JJ de n jours. */
export function ajouterJours(jour: string, n: number): string {
  const d = new Date(`${jour}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Nombre de jours du mois AAAA-MM. */
export function joursDansMois(mois: string): number {
  const [a, m] = mois.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
}
