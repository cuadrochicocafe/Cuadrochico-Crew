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
  /** Cuántas hay que elegir como mínimo (1 = obligatorio) y como máximo (1 = solo una). */
  min: number;
  max: number;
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
  /** Minutos de preparación (para los horarios de recoger). Menús guardados antes de la etapa 2 no lo traen. */
  prepMinutes?: number;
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

/** Lo que pide el POS para cobrar un producto u opción: id del precio, impuesto y lo que cuesta. */
export interface PosRef {
  priceId: string;
  taxId: string;
  cents: number;
}

/** Una opción ya lista para el pedido del POS. */
export interface PosModifierRef extends PosRef {
  modifierGroupId: string;
  itemId: string;
}

/** Datos del POS de un producto para pedirlo en línea (no se mandan al cliente). */
export interface OrderCatalogItem extends PosRef {
  menuId: string;
  /** Minutos que tarda en prepararse (del POS; si no lo trae, 5 las bebidas y 15 los alimentos). */
  prepMinutes: number;
  /** Por grupo y por opción. Las opciones sin precio en el POS no están: no se pueden pedir en línea. */
  choices: Record<string, Record<string, PosRef>>;
  /** Grupos de una sola opción que el cliente no ve (Tolva, Frío) pero el POS pide: van siempre. */
  fixed: PosModifierRef[];
}

/** Por id de producto. Se guarda junto con el menú digital. */
export interface OrderCatalog {
  items: Record<string, OrderCatalogItem>;
}

/** Minutos de preparación cuando el POS no los trae. */
export const DEFAULT_PREP_MINUTES = { drink: 5, food: 15 };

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

/** Secciones del POS que no van en el menú para clientes (se compara sin acentos ni mayúsculas). */
export const HIDDEN_MENU_SECTIONS = ['pan de pan', 'galleta', 'merch', 'extra', 'queso crema'];
/** Productos que no van aunque estén en otra sección. */
export const HIDDEN_MENU_ITEMS = ['pan de pan', 'merch'];

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const hiddenSection = (name: string) => HIDDEN_MENU_SECTIONS.some((w) => plain(name).includes(w));
const hiddenItem = (name: string) => HIDDEN_MENU_ITEMS.some((w) => plain(name).includes(w));

/** La opción «N/A» del grupo de leches (también «n/a», «NA»). */
const isNoMilk = (choice: string) => plain(choice).replace(/[^a-z]/g, '') === 'na';

/**
 * «N/A» en leches solo existe en el POS para cobrar un americano negro: en el americano se muestra como «Sin
 * leche» y en las demás bebidas no sale.
 */
export function customerChoices(
  itemName: string,
  groupName: string,
  choices: PublicChoice[],
): PublicChoice[] {
  if (!plain(groupName).includes('leche')) return choices;
  if (plain(itemName).includes('americano'))
    return choices.map((c) => (isNoMilk(c.name) ? { ...c, name: 'Sin leche' } : c));
  return choices.filter((c) => !isNoMilk(c.name));
}

/** El grupo Frío/Caliente del POS (se llama «F/C»). */
export const isTemperatureGroup = (g: Pick<PublicGroup, 'choices'>) => {
  const names = g.choices.map((c) => plain(c.name));
  return names.some((n) => n.startsWith('frio')) && names.some((n) => n.startsWith('caliente'));
};

/** Nombre del grupo para el cliente: «F/C» se lee «Temperatura». */
export function customerGroupName(group: Pick<PublicGroup, 'name' | 'choices'>): string {
  return isTemperatureGroup(group) && plain(group.name).replace(/[^a-z]/g, '').length <= 2
    ? 'Temperatura'
    : group.name;
}

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : null);
const firstNum = (x: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) {
    const n = num(x[k]);
    if (n !== null) return n;
  }
  return null;
};

/**
 * Cuántas opciones se eligen en un grupo. Se usan los límites del POS si los manda; si no: una sola, y
 * obligatoria cuando hay una opción sin costo (la leche entera es la de siempre), opcional si todas cuestan
 * (un jarabe se agrega o no).
 */
function groupLimits(raw: Record<string, unknown>, choices: PublicChoice[]): { min: number; max: number } {
  const required = raw.required === true || raw.isRequired === true ? 1 : null;
  // PoloTab los manda en `quantityConstraint` ({ min, max }; max null = sin tope, aquí una sola).
  const qc = isObj(raw.quantityConstraint) ? raw.quantityConstraint : {};
  const min =
    firstNum(qc, ['min']) ??
    firstNum(raw, ['min', 'minimum', 'minSelections', 'minQuantity', 'minChoices']) ??
    required;
  const max =
    firstNum(qc, ['max']) ?? firstNum(raw, ['max', 'maximum', 'maxSelections', 'maxQuantity', 'maxChoices']);
  const cap = max && max > 0 ? Math.min(max, choices.length) : 1;
  const lo = min ?? (choices.some((c) => c.priceCents === 0) ? 1 : 0);
  return { min: Math.min(lo, cap), max: cap };
}

/** El nombre visible: PoloTab puede mandarlo como `name`, `title`, `displayName` o dentro de `item`. */
function labelOf(x: Record<string, unknown>): string {
  return (
    str(x.name) ||
    str(x.title) ||
    str(x.displayName) ||
    str(x.label) ||
    (isObj(x.item) ? str(x.item.name) || str(x.item.title) : '')
  );
}

/** Nombre por id de todo lo que traiga el JSON (para productos u opciones que solo traen el id). */
function namesById(raw: unknown): Map<string, string> {
  const names = new Map<string, string>();
  const walk = (x: unknown, depth: number) => {
    if (depth > 12) return;
    if (Array.isArray(x)) for (const v of x) walk(v, depth + 1);
    else if (isObj(x)) {
      const id = str(x.id);
      const name = labelOf(x);
      if (id && name && !names.has(id)) names.set(id, name);
      for (const v of Object.values(x)) if (typeof v === 'object') walk(v, depth + 1);
    }
  };
  walk(raw, 0);
  return names;
}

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

interface ReadGroup {
  group: PublicGroup;
  /** Por opción; sin las que no traen precio en el POS. */
  refs: Record<string, PosRef>;
  /** Grupo interno del POS (una sola opción gratis): no se muestra, pero va en el pedido si es obligatorio. */
  hidden: boolean;
}

function group(
  raw: unknown,
  channelId: string,
  names: Map<string, string>,
  itemTaxId: string,
): ReadGroup | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id);
  const name = labelOf(raw) || names.get(id) || '';
  if (!id || !name) return null;
  const choices: PublicChoice[] = [];
  const refs: Record<string, PosRef> = {};
  for (const mi of arr(raw.modifierItems)) {
    if (!isObj(mi)) continue;
    const cid = str(mi.id);
    const cname = labelOf(mi) || names.get(cid) || '';
    if (!cid || !cname || choices.some((c) => c.id === cid)) continue;
    const p = pickPolotabPrice(prices(mi.prices), channelId, id);
    const priceCents = p && p.amount > 0 ? cents(p.amount) : 0;
    choices.push({ id: cid, name: cname, priceCents, available: true });
    const taxId = str(mi.taxId) || itemTaxId;
    if (p && taxId) refs[cid] = { priceId: p.id, taxId, cents: priceCents };
  }
  if (!choices.length) return null;
  const { min, max } = groupLimits(raw, choices);
  // Un grupo de una sola opción gratis es un ajuste interno del POS (Tolva, Frío): no le dice nada al cliente.
  const hidden = choices.length === 1 && choices[0]?.priceCents === 0;
  return { group: { id, name, min, max, choices }, refs, hidden };
}

/** Minutos de preparación: `preparationTime` del POS (segundos) o el de siempre según la sección. */
function prepMinutesOf(it: Record<string, unknown>, sectionName: string): number {
  const secs = num(it.preparationTime);
  if (secs) return Math.max(1, Math.ceil(secs / 60));
  return plain(sectionName).includes('aliment') ? DEFAULT_PREP_MINUTES.food : DEFAULT_PREP_MINUTES.drink;
}

/**
 * Arma el menú para clientes desde la respuesta de `GET /menus/v1/channels/{channelId}/menus`. Los productos
 * sin precio en el canal se omiten (suelen ser internos). Las secciones con el mismo nombre se juntan. Regresa
 * `null` si no parece un menú o no trae ningún producto con precio.
 */
export function buildPublicMenu(raw: unknown, channelId: string, now: Date): PublicMenu | null {
  return readPosMenu(raw, channelId, now)?.menu ?? null;
}

/**
 * El menú para clientes y, aparte, lo que pide el POS para cobrar cada producto (ids de precio, impuestos, grupos
 * internos). Un producto sin impuesto o sin id de precio sale en el menú pero no en el catálogo para pedir.
 */
export function readPosMenu(
  raw: unknown,
  channelId: string,
  now: Date,
): { menu: PublicMenu; catalog: OrderCatalog } | null {
  if (!Array.isArray(raw)) return null;
  const names = namesById(raw);
  const sections: PublicSection[] = [];
  const catalog: OrderCatalog = { items: {} };
  const seen = new Set<string>();
  for (const m of raw) {
    if (!isObj(m)) continue;
    const name = labelOf(m) || 'Menú';
    if (hiddenSection(name)) continue;
    const menuGroups = new Map<string, unknown>();
    for (const g of arr(m.modifierGroups)) if (isObj(g) && str(g.id)) menuGroups.set(str(g.id), g);
    const items: PublicItem[] = [];
    for (const it of arr(m.items)) {
      if (!isObj(it)) continue;
      const id = str(it.id);
      const itemName = labelOf(it) || names.get(id) || '';
      if (!id || !itemName || seen.has(id) || hiddenItem(itemName)) continue;
      const price = itemPrice(it.prices, channelId);
      if (!price) continue;
      seen.add(id);
      const taxId = str(it.taxId);
      const groups: PublicGroup[] = [];
      const choiceRefs: Record<string, Record<string, PosRef>> = {};
      const fixed: PosModifierRef[] = [];
      for (const g of arr(it.modifierGroups)) {
        // A veces el producto solo trae el id del grupo y el detalle viene en el menú.
        const full = isObj(g) && !Array.isArray(g.modifierItems) ? (menuGroups.get(str(g.id)) ?? g) : g;
        const read = group(full, channelId, names, taxId);
        if (!read || groups.some((x) => x.id === read.group.id) || choiceRefs[read.group.id]) continue;
        const pg = read.group;
        if (read.hidden) {
          const only = pg.choices[0];
          const ref = only && read.refs[only.id];
          if (pg.min > 0 && only && ref) fixed.push({ ...ref, modifierGroupId: pg.id, itemId: only.id });
          choiceRefs[pg.id] = {};
          continue;
        }
        choiceRefs[pg.id] = read.refs;
        groups.push({
          ...pg,
          name: customerGroupName(pg),
          choices: customerChoices(itemName, pg.name, pg.choices),
        });
      }
      const best = pickPolotabPrice(prices(it.prices), channelId);
      const menuId = (isObj(it.menuItem) && str(it.menuItem.menuId)) || str(m.id);
      if (best && best.amount > 0 && taxId && menuId)
        catalog.items[id] = {
          priceId: best.id,
          taxId,
          cents: cents(best.amount),
          menuId,
          prepMinutes: prepMinutesOf(it, name),
          choices: choiceRefs,
          fixed,
        };
      items.push({
        id,
        name: itemName,
        priceCents: price.cents,
        fromPrice: price.from,
        available: true,
        groups,
        prepMinutes: prepMinutesOf(it, name),
      });
    }
    if (!items.length) continue;
    const same = sections.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (same) same.items.push(...items);
    else sections.push({ id: str(m.id) || name, name, items });
  }
  return sections.length ? { menu: { sections, menuAt: now.toISOString() }, catalog } : null;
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
    sections: menu.sections
      .filter((s) => !hiddenSection(s.name))
      .map((s) => ({
        ...s,
        items: s.items.map((it) => {
          const groups = it.groups.map((g) => ({
            ...g,
            name: customerGroupName(g),
            // Menús guardados antes de la 1.12 no traen límites: una sola, opcional.
            min: g.min ?? 0,
            max: g.max ?? 1,
            // Menús guardados antes de ocultar «N/A» en leches también se limpian al servirlos.
            choices: customerChoices(it.name, g.name, g.choices).map((c) => ({
              ...c,
              available: !paused.has(c.id),
            })),
          }));
          return { ...it, groups, available: !paused.has(it.id) };
        }),
      })),
  };
}

/**
 * Para el admin: qué trae el menú de PoloTab y por qué un producto no entraría al menú digital. Solo nombres y
 * conteos (nada privado), para ajustar la lectura si PoloTab manda los datos con otra forma.
 */
export function describeMenuShape(raw: unknown, channelId: string): string {
  if (!Array.isArray(raw)) {
    const keys = isObj(raw) ? Object.keys(raw).slice(0, 12).join(', ') : typeof raw;
    return `PoloTab no mandó una lista de menús (llegó: ${keys}).`;
  }
  const names = namesById(raw);
  const lines = [`Menús del canal: ${raw.length}.`];
  let noName = 0;
  let noPrice = 0;
  let ok = 0;
  let firstItem: Record<string, unknown> | null = null;
  for (const m of raw) {
    if (!isObj(m)) continue;
    const items = arr(m.items).filter(isObj);
    lines.push(`• «${labelOf(m) || 'sin nombre'}»: ${items.length} productos.`);
    for (const it of items) {
      firstItem ??= it;
      const name = labelOf(it) || names.get(str(it.id)) || '';
      if (!name) noName++;
      else if (!itemPrice(it.prices, channelId)) noPrice++;
      else ok++;
    }
  }
  lines.push(
    `Productos que entran al menú digital: ${ok}. Sin nombre: ${noName}. Sin precio en el canal: ${noPrice}.`,
  );
  if (isObj(raw[0])) lines.push(`Campos de un menú: ${Object.keys(raw[0]).join(', ')}.`);
  if (firstItem) {
    lines.push(`Campos de un producto: ${Object.keys(firstItem).join(', ')}.`);
    const p = arr(firstItem.prices)[0];
    if (isObj(p)) lines.push(`Campos de un precio: ${Object.keys(p).join(', ')}.`);
    const g = arr(firstItem.modifierGroups).find(isObj);
    if (g) lines.push(`Campos de un grupo de opciones: ${Object.keys(g).join(', ')}.`);
  }
  return lines.join('\n');
}

// ---------- Armar una bebida en la ficha del producto

/** Lo elegido en cada grupo: id del grupo → ids de opciones. */
export type MenuSelection = Record<string, string[]>;

/**
 * Lo que sale elegido al abrir la ficha: en los grupos obligatorios, la primera opción disponible sin costo (en
 * el americano, «Sin leche»). Frío o caliente no se adivina: el cliente lo elige.
 */
export function defaultSelection(item: PublicItem): MenuSelection {
  const sel: MenuSelection = {};
  for (const g of item.groups) {
    if (isTemperatureGroup(g)) {
      sel[g.id] = [];
      continue;
    }
    const black = g.choices.find((c) => c.available && c.name === 'Sin leche');
    const free = black ?? g.choices.find((c) => c.available && c.priceCents === 0);
    const first = free ?? g.choices.find((c) => c.available);
    sel[g.id] = g.min > 0 && first ? [first.id] : [];
  }
  return sel;
}

/**
 * Tocar una opción: en grupos de una sola, la cambia (y la quita si se vuelve a tocar y no es obligatoria); en
 * grupos de varias, la agrega o la quita sin pasar del máximo. Las agotadas no se pueden elegir.
 */
export function toggleChoice(
  item: PublicItem,
  sel: MenuSelection,
  groupId: string,
  choiceId: string,
): MenuSelection {
  const g = item.groups.find((x) => x.id === groupId);
  const c = g?.choices.find((x) => x.id === choiceId);
  if (!g || !c?.available) return sel;
  const cur = sel[groupId] ?? [];
  let next: string[];
  if (cur.includes(choiceId)) next = cur.length > g.min ? cur.filter((x) => x !== choiceId) : cur;
  else if (g.max <= 1) next = [choiceId];
  else next = cur.length < g.max ? [...cur, choiceId] : cur;
  return next === cur ? sel : { ...sel, [groupId]: next };
}

/** Precio con lo elegido. */
export function selectionTotal(item: PublicItem, sel: MenuSelection): number {
  let total = item.priceCents;
  for (const g of item.groups)
    for (const id of sel[g.id] ?? []) total += g.choices.find((c) => c.id === id)?.priceCents ?? 0;
  return total;
}

/** Grupos obligatorios sin elegir (p. ej. si se agotaron todas sus opciones). */
export function missingGroups(item: PublicItem, sel: MenuSelection): string[] {
  return item.groups.filter((g) => (sel[g.id]?.length ?? 0) < g.min).map((g) => g.name);
}
