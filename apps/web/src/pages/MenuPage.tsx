import {
  defaultSelection,
  formatMXN,
  localDate,
  type MenuSelection,
  missingGroups,
  PICKUP_RULES,
  type PublicGroup,
  type PublicItem,
  type PublicMenu,
  photoFor,
  type Settings,
  selectionTotal,
  todayStatus,
  toggleChoice,
} from '@cuadrochico/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, apiErrorMessage, toApiError } from '../api';
import { CheckoutSheet } from '../pickup/CheckoutSheet';
import {
  addToCart,
  cartUnits,
  loadCart,
  loadMine,
  type PickupCartLine,
  priceCart,
  saveCart,
} from '../pickup/cart';
import { useSheet } from '../pickup/sheet';

/** Cada cuánto se vuelve a preguntar mientras la página está a la vista (una pausa en el POS debe verse pronto). */
const REFRESH_MS = 20_000;

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'empty' }
  | { status: 'ready'; menu: PublicMenu; pickup: boolean };

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const groupHint = (g: PublicGroup) =>
  g.min >= 1 && g.max === 1
    ? 'elige 1'
    : g.max === 1
      ? 'opcional'
      : g.min >= 1
        ? `elige de ${g.min} a ${g.max}`
        : `opcional, hasta ${g.max}`;

interface SheetProps {
  item: PublicItem;
  /** Se puede pedir en línea; `room` = piezas que todavía caben en el pedido. */
  pickup: boolean;
  room: number;
  onAdd: (choices: MenuSelection, qty: number) => void;
  onClose: () => void;
}

/** Ficha de un producto: se arma la bebida tocando las opciones y se ve el precio al momento. */
function ProductSheet({ item, pickup, room, onAdd, onClose }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [picked, setPicked] = useState<MenuSelection>(() => defaultSelection(item));
  const [qty, setQty] = useState(1);
  useSheet(ref);

  // El menú se actualiza solo: si algo elegido se agota mientras la ficha está abierta, se quita.
  const sel: MenuSelection = {};
  for (const g of item.groups)
    sel[g.id] = (picked[g.id] ?? []).filter((id) => g.choices.some((c) => c.id === id && c.available));
  const missing = missingGroups(item, sel);
  // Falta elegir (p. ej. frío o caliente) no es lo mismo que «se acabó» (todas sus opciones agotadas).
  const soldOut = item.groups.filter((g) => missing.includes(g.name) && !g.choices.some((c) => c.available));
  const toPick = missing.filter((m) => !soldOut.some((g) => g.name === m));
  const n = Math.min(qty, Math.max(room, 1));
  const titleId = `dm-sheet-${item.id}`;
  const photo = photoFor(item.name);

  return (
    <dialog
      ref={ref}
      class="dm-sheet"
      aria-labelledby={titleId}
      // closedby="any": tocar fuera también cierra (Esc y el gesto de regresar ya lo hacen).
      {...{ closedby: 'any' }}
      onClose={onClose}
    >
      <div class="dm-sheet-head">
        <h2 id={titleId}>{item.name}</h2>
        <button type="button" class="dm-close" aria-label="Cerrar" onClick={() => ref.current?.close()}>
          ×
        </button>
      </div>
      {photo && <img class="dm-photo" src={photo.src} alt="" width={800} height={600} decoding="async" />}
      {!item.available && <p class="dm-sold">Se acabó por hoy.</p>}
      {item.available &&
        item.groups.map((g) => {
          const single = g.min >= 1 && g.max === 1;
          return (
            <fieldset key={g.id} class="dm-fieldset">
              <legend>
                {g.name} <span class="dm-hint">· {groupHint(g)}</span>
              </legend>
              <div class="dm-chips">
                {g.choices.map((c) => {
                  const on = sel[g.id]?.includes(c.id) ?? false;
                  return (
                    <label key={c.id} class={`dm-opt${on ? ' is-on' : ''}${c.available ? '' : ' is-off'}`}>
                      <input
                        type={single ? 'radio' : 'checkbox'}
                        name={`${item.id}-${g.id}`}
                        checked={on}
                        disabled={!c.available}
                        onChange={() => setPicked(toggleChoice(item, sel, g.id, c.id))}
                      />
                      <span class="dm-opt-name">{c.name}</span>
                      <span class="dm-opt-price">
                        {c.available ? (c.priceCents > 0 ? `+${formatMXN(c.priceCents)}` : '') : 'se acabó'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
      <div class="dm-sheet-foot">
        {soldOut.length > 0 && <p class="dm-sold">Se acabó: {soldOut.map((g) => g.name).join(', ')}.</p>}
        {pickup && item.available && toPick.length > 0 && (
          <p class="dm-sold">Elige {toPick.join(' y ').toLowerCase()}.</p>
        )}
        {pickup && item.available && (
          <fieldset class="pk-qty pk-qty-sheet">
            <legend class="sv-sr">Cantidad</legend>
            <button type="button" aria-label="Uno menos" disabled={n <= 1} onClick={() => setQty(n - 1)}>
              −
            </button>
            <span class="pk-qty-n" aria-live="polite">
              {n}
            </span>
            <button type="button" aria-label="Uno más" disabled={n >= room} onClick={() => setQty(n + 1)}>
              +
            </button>
          </fieldset>
        )}
        <p class="dm-total">
          Total <strong>{formatMXN(selectionTotal(item, sel) * (pickup ? n : 1))}</strong>
        </p>
        {pickup ? (
          <>
            <button
              type="button"
              class="dm-cta"
              disabled={!item.available || missing.length > 0 || room < 1}
              onClick={() => {
                onAdd(sel, n);
                ref.current?.close();
              }}
            >
              Agregar al pedido
            </button>
            {room < 1 && (
              <p class="dm-note">Tu pedido ya tiene {PICKUP_RULES.maxUnits} piezas, el máximo en línea.</p>
            )}
          </>
        ) : (
          <>
            <button type="button" class="dm-cta" disabled>
              Pedir en línea · muy pronto
            </button>
            <p class="dm-note">Por ahora, pídelo en la barra.</p>
          </>
        )}
      </div>
    </dialog>
  );
}

/** Miniatura de la lista: la foto del producto o, si aún no tiene, el vaso. */
function Mini({ name }: { name: string }) {
  const photo = photoFor(name);
  if (photo)
    return (
      <img class="dm-mini" src={photo.mini} alt="" width={240} height={240} loading="lazy" decoding="async" />
    );
  return (
    <span class="dm-mini dm-mini-empty" aria-hidden="true">
      <img src="/logo_vaso.svg" alt="" width={20} height={26} />
    </span>
  );
}

function Item({ item, onOpen }: { item: PublicItem; onOpen: (id: string) => void }) {
  const price = `${item.fromPrice ? 'desde ' : ''}${formatMXN(item.priceCents)}`;
  if (!item.available)
    return (
      <li class="dm-item is-off">
        <div class="dm-line">
          <Mini name={item.name} />
          <div class="dm-row">
            <h3 class="dm-name">{item.name}</h3>
            <span class="dm-price">Se acabó por hoy</span>
          </div>
        </div>
      </li>
    );
  return (
    <li class="dm-item">
      <button type="button" class="dm-item-btn dm-line" onClick={() => onOpen(item.id)}>
        <Mini name={item.name} />
        <span class="dm-text">
          <span class="dm-row">
            <span class="dm-name">{item.name}</span>
            <span class="dm-price">{price}</span>
          </span>
          <span class="dm-more">{item.groups.length ? 'Personalizar ›' : 'Ver ›'}</span>
        </span>
      </button>
    </li>
  );
}

const TZ = 'America/Monterrey';

/** `settings` llega cuando ya cargó el catálogo: con él se dice si hoy está abierto (el mismo aviso de la home). */
export function MenuPage({ settings }: { settings?: Settings }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [openId, setOpenId] = useState<string | null>(null);
  const [cart, setCartState] = useState<PickupCartLine[]>(loadCart);
  const [checkout, setCheckout] = useState(false);
  const mine = loadMine(localDate(new Date(), TZ));
  const setCart = (lines: PickupCartLine[]) => {
    setCartState(lines);
    saveCart(lines);
  };

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .menu()
        .then((r) => {
          if (alive)
            setState(
              r.menu ? { status: 'ready', menu: r.menu, pickup: r.pickup === true } : { status: 'empty' },
            );
        })
        .catch((e: unknown) => {
          // Si ya había menú, se queda el que estaba (la señal puede ir y venir).
          if (alive)
            setState((s) =>
              s.status === 'ready' ? s : { status: 'error', message: apiErrorMessage(toApiError(e)) },
            );
        });
    load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  if (state.status === 'loading') return <p aria-live="polite">Cargando el menú…</p>;
  if (state.status === 'error')
    return (
      <div role="alert" class="error">
        <p>{state.message}</p>
      </div>
    );
  if (state.status === 'empty')
    return <p>El menú no está disponible en este momento. Vuelve en un ratito.</p>;

  const { sections } = state.menu;
  const pickup = state.pickup;
  const units = cartUnits(cart);
  const cartTotal = priceCart(cart, state.menu).reduce((s, l) => s + l.lineCents, 0);
  // La ficha usa el producto del menú más reciente: si se agota mientras está abierta, se ve ahí mismo.
  const today = settings ? todayStatus(new Date(), settings) : null;
  const open = openId ? sections.flatMap((x) => x.items).find((it) => it.id === openId) : undefined;
  return (
    <section class="dm" aria-labelledby="dm-title">
      <div class="dm-top band">
        {today && <p class={today.state === 'open' ? 'dm-st on' : 'dm-st'}>{today.text}</p>}
        <h1 id="dm-title" class="dm-title">
          Menú
        </h1>
        <p class="dm-note">
          {pickup
            ? 'Lo que ves está en la barra ahorita y se actualiza solo. Pide y paga aquí, y pasa por él hoy.'
            : 'Lo que ves está en la barra ahorita y se actualiza solo.'}
        </p>
      </div>
      {mine.length > 0 && (
        <ul class="pk-mine">
          {mine.map((m) => (
            <li key={m.code} class="pk-mine-item">
              <a
                class="pk-mine-link"
                href={`/pickup/${encodeURIComponent(m.code)}?t=${encodeURIComponent(m.token)}`}
              >
                Ver mi pedido {m.code} ›
              </a>
            </li>
          ))}
        </ul>
      )}
      {sections.length > 1 && (
        <nav class="dm-nav" aria-label="Secciones del menú">
          {sections.map((s) => (
            <a key={s.id} class="dm-chip" href={`#${slug(s.name)}`}>
              {s.name}
            </a>
          ))}
        </nav>
      )}
      {sections.map((s) => (
        <section key={s.id} id={slug(s.name)} class="dm-section" aria-label={s.name}>
          <h2>{s.name}</h2>
          <ul class="dm-list">
            {s.items.map((it) => (
              <Item key={it.id} item={it} onOpen={setOpenId} />
            ))}
          </ul>
        </section>
      ))}
      {open && (
        <ProductSheet
          key={open.id}
          item={open}
          pickup={pickup}
          room={PICKUP_RULES.maxUnits - units}
          onAdd={(choices, qty) => setCart(addToCart(cart, open.id, choices, qty))}
          onClose={() => setOpenId(null)}
        />
      )}
      {pickup && units > 0 && !checkout && (
        <div class="pk-bar">
          <p class="pk-bar-text">
            <strong class="pk-bar-sum">
              {units} {units === 1 ? 'pieza' : 'piezas'} · {formatMXN(cartTotal)}
            </strong>
            <span class="pk-bar-sub">Pasas por él hoy a la barra</span>
          </p>
          <button type="button" class="pk-bar-btn" onClick={() => setCheckout(true)}>
            Ver pedido
          </button>
        </div>
      )}
      {pickup && checkout && (
        <CheckoutSheet
          menu={state.menu}
          lines={cart}
          onLines={(lines) => {
            setCart(lines);
            if (!lines.length) setCheckout(false);
          }}
          onClose={() => setCheckout(false)}
        />
      )}
    </section>
  );
}
