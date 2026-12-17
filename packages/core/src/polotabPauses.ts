import { localDate } from './schedule';
import { shortDay } from './teamAlerts';

/*
 * Pausas del POS (PoloTab): cuando algo se acaba, el equipo pausa en el POS el producto o la opción (leche de
 * almendra, un jarabe, el grano decaf…). Aquí, sin red ni D1:
 * - leer qué está pausado (`GET /menus/v1/unavailable_entities`) y los nombres del menú expandido;
 * - agrupar: si se pausan todos los productos cuyo nombre lleva «Cold Brew», el aviso dice «Sin Cold Brew»
 *   en vez de listar cada bebida;
 * - armar el aviso de lo que cambió y la línea del resumen de la mañana.
 */

export type PauseType = 'item' | 'size';

export interface PauseEntity {
  id: string;
  type: PauseType;
  name: string;
  /** Hasta cuándo (ISO UTC). */
  until: string;
  /** Desde cuándo lo vimos pausado (ISO UTC). */
  since: string;
}

export interface PosProduct {
  id: string;
  name: string;
}

/** Lo que se guarda entre revisiones. */
export interface PauseSnapshot {
  entities: PauseEntity[];
  /** Productos del menú (no opciones), para saber si se pausaron «todos los que dicen Cold Brew». */
  products: PosProduct[];
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');

/**
 * Nombres por id de todo lo que trae el menú expandido (productos, opciones, tamaños, grupos) y la lista de
 * productos. Se recorre todo el JSON porque solo necesitamos `id` y `name`.
 */
export function posMenuNames(raw: unknown): { names: Record<string, string>; products: PosProduct[] } {
  const names: Record<string, string> = {};
  const walk = (x: unknown, depth: number) => {
    if (depth > 12) return;
    if (Array.isArray(x)) for (const v of x) walk(v, depth + 1);
    else if (isObj(x)) {
      const id = str(x.id);
      const name = str(x.name);
      if (id && name && !(id in names)) names[id] = name;
      // Las opciones llevan el nombre de su grupo: «Almendra (Leche)», «Decaf (Grano)».
      if (name && Array.isArray(x.modifierItems))
        for (const mi of x.modifierItems) {
          const miId = isObj(mi) ? str(mi.id) : '';
          const miName = isObj(mi) ? str(mi.name) : '';
          if (miId && miName && !(miId in names)) names[miId] = `${miName} (${name})`;
        }
      for (const v of Object.values(x)) if (typeof v === 'object') walk(v, depth + 1);
    }
  };
  walk(raw, 0);
  const products = new Map<string, PosProduct>();
  if (Array.isArray(raw))
    for (const m of raw)
      if (isObj(m) && Array.isArray(m.items))
        for (const it of m.items) {
          const id = isObj(it) ? str(it.id) : '';
          const name = isObj(it) ? str(it.name) : '';
          if (id && name && !products.has(id)) products.set(id, { id, name });
        }
  return { names, products: [...products.values()] };
}

/**
 * Pausas vigentes. La API manda solo las activas, pero igual se descartan las ya vencidas y las que traen
 * `unavailableUntil: null` (así marca PoloTab una pausa que se quitó).
 */
export function parsePosPauses(raw: unknown, now: Date): { id: string; type: PauseType; until: string }[] {
  const list = Array.isArray(raw)
    ? raw
    : isObj(raw)
      ? (Object.values(raw).find((v): v is unknown[] => Array.isArray(v)) ?? [])
      : [];
  const out = new Map<string, { id: string; type: PauseType; until: string }>();
  for (const r of list) {
    if (!isObj(r)) continue;
    const id = str(r.entityId);
    const type = r.entityType === 'size' ? 'size' : r.entityType === 'item' ? 'item' : null;
    const until = str(r.unavailableUntil);
    const t = Date.parse(until);
    if (!id || !type || Number.isNaN(t) || t <= now.getTime()) continue;
    const prev = out.get(id);
    if (!prev || until > prev.until) out.set(id, { id, type, until: new Date(t).toISOString() });
  }
  return [...out.values()];
}

/** Junta lo pausado ahora con lo de la revisión anterior (conserva desde cuándo y el nombre si ya no viene). */
export function buildPauseSnapshot(
  current: { id: string; type: PauseType; until: string }[],
  menu: { names: Record<string, string>; products: PosProduct[] },
  prev: PauseSnapshot | null,
  now: Date,
): PauseSnapshot {
  const before = new Map((prev?.entities ?? []).map((e) => [e.id, e]));
  return {
    entities: current.map((c) => {
      const old = before.get(c.id);
      return {
        ...c,
        name: menu.names[c.id] ?? old?.name ?? (c.type === 'size' ? 'un tamaño' : 'un producto sin nombre'),
        since: old?.since ?? now.toISOString(),
      };
    }),
    products: menu.products.length ? menu.products : (prev?.products ?? []),
  };
}

// ---------- Agrupar por lo que tienen en común los nombres

const STOP = new Set([
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'con',
  'sin',
  'y',
  'e',
  'en',
  'a',
  'al',
  'o',
  'para',
  'the',
  'and',
  'oz',
  'ml',
  'chico',
  'mediano',
  'grande',
  'frio',
  'fria',
  'caliente',
  'helado',
  'helada',
]);
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const words = (name: string) => name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Frases de 1 a 3 palabras de un nombre (sin empezar ni terminar en «de», «con»…, ni solo números). */
function phrases(name: string): Map<string, string> {
  const w = words(name);
  const out = new Map<string, string>();
  for (let i = 0; i < w.length; i++)
    for (let n = 1; n <= 3 && i + n <= w.length; n++) {
      const part = w.slice(i, i + n);
      const f = part.map(fold);
      if (STOP.has(f[0] ?? '') || STOP.has(f.at(-1) ?? '') || f.every((x) => /^\d+$/.test(x))) continue;
      if (f.join('').length < 3) continue;
      const k = f.join(' ');
      if (!out.has(k)) out.set(k, part.join(' '));
    }
  return out;
}

export interface PauseGroup {
  /** «Cold Brew», como viene en el nombre del primer producto. */
  label: string;
  ids: string[];
}

/**
 * Grupos de productos pausados que comparten una frase del nombre, cuando **todos** los productos del menú
 * con esa frase están en `ids` (al menos 2). Lo que no entra en un grupo queda en `rest`.
 */
export function groupPausedProducts(
  ids: string[],
  products: PosProduct[],
): { groups: PauseGroup[]; rest: string[] } {
  const paused = new Set(ids);
  const byPhrase = new Map<string, { label: string; ids: string[] }>();
  for (const p of products)
    for (const [k, label] of phrases(p.name)) {
      const g = byPhrase.get(k) ?? { label, ids: [] };
      if (!g.ids.includes(p.id)) g.ids.push(p.id);
      byPhrase.set(k, g);
    }
  const candidates = [...byPhrase.entries()]
    .filter(([, g]) => g.ids.length >= 2 && g.ids.every((id) => paused.has(id)))
    .sort(([ka, a], [kb, b]) => b.ids.length - a.ids.length || kb.split(' ').length - ka.split(' ').length);
  const covered = new Set<string>();
  const groups: PauseGroup[] = [];
  for (const [, g] of candidates) {
    if (g.ids.every((id) => covered.has(id))) continue;
    groups.push({ label: g.label, ids: g.ids });
    for (const id of g.ids) covered.add(id);
  }
  return { groups, rest: ids.filter((id) => !covered.has(id)) };
}

// ---------- Textos

const hourLabel = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('es-MX', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** «hasta las 9:00 p.m.», «hasta el vie 18 dic» o '' si es indefinida (más de 30 días). */
export function untilLabel(until: string, now: Date, timeZone: string): string {
  const t = Date.parse(until);
  if (Number.isNaN(t) || t - now.getTime() > 30 * 86_400_000) return '';
  const day = localDate(new Date(t), timeZone);
  return day === localDate(now, timeZone)
    ? `hasta las ${hourLabel(until, timeZone)}`
    : `hasta el ${shortDay(day)}, ${hourLabel(until, timeZone)}`;
}

const productWord = (n: number) => (n === 1 ? '1 producto' : `${n} productos`);

/** Líneas para lo pausado (agrupado); `onlyIds`: mostrar solo grupos o elementos que incluyan alguno de estos. */
function pauseLines(
  entities: PauseEntity[],
  products: PosProduct[],
  now: Date,
  timeZone: string,
  onlyIds?: Set<string>,
): string[] {
  const productIds = new Set(products.map((p) => p.id));
  const items = entities.filter((e) => e.type === 'item');
  const { groups, rest } = groupPausedProducts(
    items.filter((e) => productIds.has(e.id)).map((e) => e.id),
    products,
  );
  const show = (ids: string[]) => !onlyIds || ids.some((id) => onlyIds.has(id));
  const byId = new Map(entities.map((e) => [e.id, e]));
  const lines = groups
    .filter((g) => show(g.ids))
    .map((g) => `Sin ${g.label} (pausaron sus ${productWord(g.ids.length)})`);
  const single = (e: PauseEntity) => {
    const u = untilLabel(e.until, now, timeZone);
    return `${e.type === 'size' ? `Tamaño ${e.name}` : e.name}${u ? ` · ${u}` : ''}`;
  };
  // Primero las opciones (leches, jarabes, grano): casi siempre son el insumo que se acabó.
  const options = items.filter((e) => !productIds.has(e.id));
  for (const e of [...options, ...entities.filter((x) => x.type === 'size')])
    if (show([e.id])) lines.push(single(e));
  for (const id of rest) {
    const e = byId.get(id);
    if (e && show([id])) lines.push(single(e));
  }
  return lines;
}

/** Aviso de lo que cambió entre dos revisiones, o `null` si nada cambió. */
export function pauseChangeMessage(
  prev: PauseSnapshot,
  curr: PauseSnapshot,
  now: Date,
  timeZone: string,
): string | null {
  const before = new Set(prev.entities.map((e) => e.id));
  const after = new Set(curr.entities.map((e) => e.id));
  const added = new Set(curr.entities.filter((e) => !before.has(e.id)).map((e) => e.id));
  const removed = prev.entities.filter((e) => !after.has(e.id));
  const out: string[] = [];
  if (added.size) {
    out.push('⏸️ Pausado en el POS:');
    out.push(...pauseLines(curr.entities, curr.products, now, timeZone, added).map((l) => `• ${l}`));
  }
  if (removed.length) {
    const productIds = new Set(curr.products.map((p) => p.id));
    const { groups, rest } = groupPausedProducts(
      removed.filter((e) => e.type === 'item' && productIds.has(e.id)).map((e) => e.id),
      curr.products,
    );
    const names = [
      ...groups.map((g) => `${g.label} (${productWord(g.ids.length)})`),
      ...removed
        .filter((e) => !(e.type === 'item' && productIds.has(e.id)) || rest.includes(e.id))
        .map((e) => (e.type === 'size' ? `Tamaño ${e.name}` : e.name)),
    ];
    if (out.length) out.push('');
    out.push(`▶️ Disponible otra vez en el POS: ${names.join(', ')}`);
  }
  return out.length ? out.join('\n') : null;
}

/** Línea del resumen de la mañana con lo que sigue pausado, o `null` si no hay nada. */
export function pausedDigest(snapshot: PauseSnapshot | null, now: Date, timeZone: string): string | null {
  const live = (snapshot?.entities ?? []).filter((e) => Date.parse(e.until) > now.getTime());
  if (!snapshot || !live.length) return null;
  const lines = pauseLines(live, snapshot.products, now, timeZone);
  return [
    '⏸️ Sigue pausado en el POS (si ya llegó, quítale la pausa):',
    ...lines.slice(0, 15).map((l) => `• ${l}`),
    ...(lines.length > 15 ? [`• …y ${lines.length - 15} más`] : []),
  ].join('\n');
}
