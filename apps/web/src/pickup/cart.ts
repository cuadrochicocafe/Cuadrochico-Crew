/**
 * Carrito del pick-up en el menú digital. Vive en sessionStorage (se pierde al cerrar la pestaña, como el borrador
 * de mayoreo) y el precio siempre se calcula con el menú de ahora: si algo se agota, la línea lo dice.
 */
import {
  type CartLine,
  DEFAULT_PREP_MINUTES,
  type MenuSelection,
  PICKUP_RULES,
  type PublicItem,
  type PublicMenu,
  pickupLeadMinutes,
  selectionTotal,
} from '@cuadrochico/core';

export interface PickupCartLine {
  /** Llave local: producto + opciones (dos iguales se juntan). */
  key: string;
  itemId: string;
  qty: number;
  choices: MenuSelection;
}

const CART_KEY = 'cc-pickup-cart';
const MINE_KEY = 'cc-pickup-mine';

export function loadCart(): PickupCartLine[] {
  try {
    const raw = sessionStorage.getItem(CART_KEY);
    const v = raw ? (JSON.parse(raw) as PickupCartLine[]) : [];
    return Array.isArray(v) ? v.filter((l) => l && typeof l.itemId === 'string' && l.qty > 0) : [];
  } catch {
    return [];
  }
}

export function saveCart(lines: PickupCartLine[]): void {
  try {
    if (lines.length) sessionStorage.setItem(CART_KEY, JSON.stringify(lines));
    else sessionStorage.removeItem(CART_KEY);
  } catch {
    // Modo privado sin almacenamiento: el carrito vive mientras la página esté abierta.
  }
}

const keyOf = (itemId: string, choices: MenuSelection) =>
  `${itemId}|${Object.keys(choices)
    .sort()
    .map((g) => `${g}:${[...(choices[g] ?? [])].sort().join(',')}`)
    .join(';')}`;

export const cartUnits = (lines: readonly PickupCartLine[]) => lines.reduce((s, l) => s + l.qty, 0);

/** Agrega (o junta con una igual) sin pasar del máximo de piezas por pedido. */
export function addToCart(
  lines: readonly PickupCartLine[],
  itemId: string,
  choices: MenuSelection,
  qty: number,
): PickupCartLine[] {
  const room = PICKUP_RULES.maxUnits - cartUnits(lines);
  const n = Math.min(qty, room);
  if (n <= 0) return [...lines];
  const key = keyOf(itemId, choices);
  const same = lines.find((l) => l.key === key);
  if (same) return lines.map((l) => (l === same ? { ...l, qty: l.qty + n } : l));
  return [...lines, { key, itemId, qty: n, choices }];
}

/** Un carrito armado con lo de un pedido (para cambiarlo antes de pagar). */
export function cartFromLines(lines: readonly CartLine[]): PickupCartLine[] {
  return lines.reduce<PickupCartLine[]>((cart, l) => addToCart(cart, l.itemId, l.choices, l.qty), []);
}

export function setQty(lines: readonly PickupCartLine[], key: string, qty: number): PickupCartLine[] {
  if (qty <= 0) return lines.filter((l) => l.key !== key);
  const others = cartUnits(lines.filter((l) => l.key !== key));
  const q = Math.min(qty, PICKUP_RULES.maxUnits - others);
  return lines.map((l) => (l.key === key ? { ...l, qty: Math.max(1, q) } : l));
}

export function findItem(menu: PublicMenu, id: string): PublicItem | undefined {
  for (const s of menu.sections) for (const it of s.items) if (it.id === id) return it;
  return undefined;
}

export interface PricedCartLine extends PickupCartLine {
  name: string;
  optionsLabel: string;
  lineCents: number;
  /** Por qué ya no se puede pedir (agotado, quitado del menú); null si está bien. */
  problem: string | null;
}

/** El carrito con nombres, precios del menú de ahora y lo que ya no se puede pedir. */
export function priceCart(lines: readonly PickupCartLine[], menu: PublicMenu): PricedCartLine[] {
  return lines.map((l) => {
    const item = findItem(menu, l.itemId);
    if (!item)
      return { ...l, name: 'Producto', optionsLabel: '', lineCents: 0, problem: 'Ya no está en el menú.' };
    const labels: string[] = [];
    let problem: string | null = item.available ? null : 'Se acabó por hoy.';
    for (const g of item.groups)
      for (const id of l.choices[g.id] ?? []) {
        const c = g.choices.find((x) => x.id === id);
        if (!c) problem ??= 'Sus opciones cambiaron: quítalo y vuelve a armarlo.';
        else {
          labels.push(c.name);
          if (!c.available) problem ??= `Se acabó: ${c.name}.`;
        }
      }
    return {
      ...l,
      name: item.name,
      optionsLabel: labels.join(' · '),
      lineCents: selectionTotal(item, l.choices) * l.qty,
      problem,
    };
  });
}

/** Minutos de anticipación del carrito (para pedir los horarios de hoy). El servidor lo vuelve a calcular. */
export function cartLeadMinutes(lines: readonly PickupCartLine[], menu: PublicMenu): number {
  const total = priceCart(lines, menu).reduce((s, l) => s + l.lineCents, 0);
  return pickupLeadMinutes(
    lines.map((l) => ({
      qty: l.qty,
      prepMinutes: findItem(menu, l.itemId)?.prepMinutes ?? DEFAULT_PREP_MINUTES.drink,
    })),
    total,
  );
}

/** Pedidos pick-up de hoy hechos en este teléfono (código y liga), para volver a verlos desde el menú. */
export interface MyPickup {
  code: string;
  token: string;
  date: string;
}

export function loadMine(today: string): MyPickup[] {
  try {
    const v = JSON.parse(localStorage.getItem(MINE_KEY) ?? '[]') as MyPickup[];
    return Array.isArray(v) ? v.filter((x) => x?.date === today) : [];
  } catch {
    return [];
  }
}

/** Ya no se muestra en el menú (lo borró el cliente). */
export function forgetMine(code: string, today: string): void {
  try {
    localStorage.setItem(MINE_KEY, JSON.stringify(loadMine(today).filter((x) => x.code !== code)));
  } catch {
    // Sin almacenamiento: no pasa nada.
  }
}

export function rememberMine(p: MyPickup): void {
  try {
    const keep = loadMine(p.date).filter((x) => x.code !== p.code);
    localStorage.setItem(MINE_KEY, JSON.stringify([...keep, p].slice(-5)));
  } catch {
    // Sin almacenamiento: la liga también llega por correo.
  }
}
