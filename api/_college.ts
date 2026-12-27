/** Pure helpers for college verification (no I/O, unit-tested with mocked Google responses). */

const STOP = new Set(['the', 'of', 'and', 'for', 'in', 'at', 'a', 'govt', 'government', 'campus']);
const EDU_TYPES = new Set(['university', 'school', 'secondary_school', 'primary_school']);

export const normalize = (s: string) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
export const slugify = (s: string) => normalize(s).replace(/ /g, '-');
const tokens = (s: string) => normalize(s).split(' ').filter((t) => t && !STOP.has(t));

export interface GooglePlace {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  types?: string[];
}
export interface Candidate { placeId: string; name: string; address: string }

export function validateInput(name: unknown, city: unknown): { name: string; city: string } | null {
  if (typeof name !== 'string' || typeof city !== 'string') return null;
  const n = name.replace(/\s+/g, ' ').trim();
  const c = city.replace(/\s+/g, ' ').trim();
  if (n.length < 6 || n.length > 150 || c.length < 2 || c.length > 80) return null;
  if (!/^[\p{L}\p{N} .,'&()\-/]+$/u.test(n) || !/^[\p{L}\p{N} .,'\-]+$/u.test(c)) return null;
  return { name: n, city: c };
}

/** Keeps only Pakistani educational institutions whose name resembles the submission and whose address mentions the city. */
export function filterCandidates(places: GooglePlace[], name: string, city: string): Candidate[] {
  const want = tokens(name);
  const cityToks = tokens(city);
  const out: Candidate[] = [];
  for (const p of places) {
    const pname = p.displayName?.text ?? '';
    const addr = p.formattedAddress ?? '';
    if (!p.id || !pname) continue;
    if (!(p.types ?? []).some((t) => EDU_TYPES.has(t))) continue;
    if (!/pakistan/i.test(addr)) continue;
    const have = new Set(tokens(pname));
    const hit = want.filter((t) => have.has(t)).length;
    if (!want.length || hit / want.length < 0.6) continue;
    const addrN = normalize(addr);
    if (cityToks.length && !cityToks.every((t) => addrN.includes(t))) continue;
    out.push({ placeId: p.id, name: pname, address: addr });
  }
  return out;
}

export type Decision =
  | { kind: 'not_found' }
  | { kind: 'ambiguous'; candidates: Candidate[] }
  | { kind: 'verified'; placeId: string };

export function decide(candidates: Candidate[], chosenPlaceId?: string): Decision {
  if (!candidates.length) return { kind: 'not_found' };
  if (chosenPlaceId) {
    const c = candidates.find((x) => x.placeId === chosenPlaceId);
    return c ? { kind: 'verified', placeId: c.placeId } : { kind: 'ambiguous', candidates };
  }
  if (candidates.length === 1) return { kind: 'verified', placeId: candidates[0].placeId };
  return { kind: 'ambiguous', candidates };
}

export function allowedOrigin(origin: string | undefined, allowed: string | undefined): boolean {
  if (!origin || !allowed) return true;
  return allowed.split(',').map((s) => s.trim()).filter(Boolean).includes(origin);
}
