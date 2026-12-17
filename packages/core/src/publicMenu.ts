import { pickPolotabPrice } from './polotab';
import type { PauseSnapshot } from './polotabPauses';

/*
 * Menú digital para clientes (etapa 1: solo ver). Sale del menú del canal POS de PoloTab: secciones (los menús
 * del canal), productos con precio y sus opciones. Lo pausado en el POS se marca como «Se acabó por hoy».
 * Se guarda ya armado (pesa mucho menos que el JSON de PoloTab) y la disponibilidad se pone al servirlo.
 */

export interface PublicChoice {
  id: string;
  name: string;
  /** Lo que suma al precio (0 si no cambia). */
  priceCents: number;
  available: boolean;
}

export interface PublicGroup {
  id: string;
  name: string;
  choices: PublicChoice[];
}

export interface PublicItem {
  id: string;
  name: string;
  priceCents: number;
  /** El precio cambia según el tamaño u otra elección: se muestra «desde». */
  fromPrice: boolean;
  available: boolean;
  groups: PublicGroup[];
}

export interface PublicSection {
  id: string;
  name: string;
  items: PublicItem[];
}

export interface PublicMenu {
  sections: PublicSection[];
  /** Cuándo se leyó el menú de PoloTab (ISO UTC). */
  menuAt: string;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

interface Price {
  id: string;
  amount: number;
  ownerType?: string | null;
  channelId?: string | null;
  contextId?: string | null;
  deletedAt?: string | null;
}

const prices = (x: unknown): Price[] =>
  arr(x).filter(
    (p): p is Price => isObj(p) && typeof p.id === 'string' && typeof p.amount === 'number',
  ) as Price[];

const cents = (amount: number) => Math.round(amount * 100);

/** Precio de un producto: el del canal; si solo tiene precios por tamaño, el más bajo («desde»). */
function itemPrice(raw: unknown, channelId: string): { cents: number; from: boolean } | null {
  const list = prices(raw);
  const best = pickPolotabPrice(list, channelId);
  const live = list.filter(
    (p) => !p.deletedAt && (!p.channelId || p.channelId === channelId) && p.amount > 0,
  );
  const amounts = [...new Set(live.map((p) => p.amount))];
  if (best && best.amount > 0)
    return { cents: cents(best.amount), from: amounts.some((a) => a > best.amount) };
  if (!amounts.length) return null;
  return { cents: cents(Math.min(...amounts)), from: amounts.length > 1 };
}

function group(raw: unknown, channelId: string): PublicGroup | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id);
  const name = str(raw.name);
  if (!id || !name) return null;
  const choices: PublicChoice[] = [];
  for (const mi of arr(raw.modifierItems)) {
    if (!isObj(mi)) continue;
    const cid = str(mi.id);
    const cname = str(mi.name);
    if (!cid || !cname || choices.some((c) => c.id === cid)) continue;
    const p = pickPolotabPrice(prices(mi.prices), channelId, id);
    choices.push({
      id: cid,
      name: cname,
      priceCents: p && p.amount > 0 ? cents(p.amount) : 0,
      available: true,
    });
  }
  // Un grupo de una sola opción gratis es un ajuste interno del POS (Tolva, Frío): no le dice nada al cliente.
  if (!choices.length || (choices.length === 1 && choices[0]?.priceCents === 0)) return null;
  return { id, name, choices };
}

/**
 * Arma el menú para clientes desde la respuesta de `GET /menus/v1/channels/{channelId}/menus`. Los productos
 * sin precio en el canal se omiten (suelen ser internos). Las secciones con el mismo nombre se juntan. Regresa
 * `null` si no parece un menú o no trae ningún producto con precio.
 */
export function buildPublicMenu(raw: unknown, channelId: string, now: Date): PublicMenu | null {
  if (!Array.isArray(raw)) return null;
  const sections: PublicSection[] = [];
  const seen = new Set<string>();
  for (const m of raw) {
    if (!isObj(m)) continue;
    const name = str(m.name) || 'Menú';
    const menuGroups = new Map<string, unknown>();
    for (const g of arr(m.modifierGroups)) if (isObj(g) && str(g.id)) menuGroups.set(str(g.id), g);
    const items: PublicItem[] = [];
    for (const it of arr(m.items)) {
      if (!isObj(it)) continue;
      const id = str(it.id);
      const itemName = str(it.name);
      if (!id || !itemName || seen.has(id)) continue;
      const price = itemPrice(it.prices, channelId);
      if (!price) continue;
      seen.add(id);
      const groups: PublicGroup[] = [];
      for (const g of arr(it.modifierGroups)) {
        // A veces el producto solo trae el id del grupo y el detalle viene en el menú.
        const full = isObj(g) && !Array.isArray(g.modifierItems) ? (menuGroups.get(str(g.id)) ?? g) : g;
        const pg = group(full, channelId);
        if (pg && !groups.some((x) => x.id === pg.id)) groups.push(pg);
      }
      items.push({
        id,
        name: itemName,
        priceCents: price.cents,
        fromPrice: price.from,
        available: true,
        groups,
      });
    }
    if (!items.length) continue;
    const same = sections.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (same) same.items.push(...items);
    else sections.push({ id: str(m.id) || name, name, items });
  }
  return sections.length ? { sections, menuAt: now.toISOString() } : null;
}

/** Ids pausados ahora mismo según la última revisión de pausas (las ya vencidas no cuentan). */
export function pausedIds(snapshot: PauseSnapshot | null, now: Date): Set<string> {
  return new Set(
    (snapshot?.entities ?? []).filter((e) => Date.parse(e.until) > now.getTime()).map((e) => e.id),
  );
}

/**
 * Marca lo pausado: productos y opciones. No apaga un producto porque se acaben todas las opciones de un grupo
 * (no sabemos si el grupo es obligatorio): el equipo pausa el producto si ya no se puede preparar.
 */
export function withAvailability(menu: PublicMenu, paused: ReadonlySet<string>): PublicMenu {
  return {
    ...menu,
    sections: menu.sections.map((s) => ({
      ...s,
      items: s.items.map((it) => {
        const groups = it.groups.map((g) => ({
          ...g,
          choices: g.choices.map((c) => ({ ...c, available: !paused.has(c.id) })),
        }));
        return { ...it, groups, available: !paused.has(it.id) };
      }),
    })),
  };
}
