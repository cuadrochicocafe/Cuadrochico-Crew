import {
  defaultSelection,
  formatMXN,
  type MenuSelection,
  missingGroups,
  type PublicGroup,
  type PublicItem,
  type PublicMenu,
  selectionTotal,
  toggleChoice,
} from '@cuadrochico/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, apiErrorMessage, toApiError } from '../api';

/** Cada cuánto se vuelve a preguntar mientras la página está a la vista (una pausa en el POS debe verse pronto). */
const REFRESH_MS = 20_000;

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'empty' }
  | { status: 'ready'; menu: PublicMenu };

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Cierra la ficha al tocar fuera también donde el navegador aún no entiende `closedby="any"`. */
function lightDismissFallback(dialog: HTMLDialogElement): () => void {
  if ('closedBy' in HTMLDialogElement.prototype) return () => {};
  // Se mira la posición del dedo, no el elemento: el propio <dialog> recibe los toques en su relleno.
  const outside = (e: PointerEvent) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  const down = (e: PointerEvent) => {
    pressedOutside = outside(e);
  };
  const up = (e: PointerEvent) => {
    if (pressedOutside && outside(e)) dialog.close();
  };
  dialog.addEventListener('pointerdown', down);
  dialog.addEventListener('pointerup', up);
  return () => {
    dialog.removeEventListener('pointerdown', down);
    dialog.removeEventListener('pointerup', up);
  };
}

const groupHint = (g: PublicGroup) =>
  g.min >= 1 && g.max === 1
    ? 'elige 1'
    : g.max === 1
      ? 'opcional'
      : g.min >= 1
        ? `elige de ${g.min} a ${g.max}`
        : `opcional, hasta ${g.max}`;

/** Ficha de un producto: se arma la bebida tocando las opciones y se ve el precio al momento. */
function ProductSheet({ item, onClose }: { item: PublicItem; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [picked, setPicked] = useState<MenuSelection>(() => defaultSelection(item));

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    d.showModal();
    const undo = lightDismissFallback(d);
    return () => {
      undo();
      if (d.open) d.close();
    };
  }, []);

  // El menú se actualiza solo: si algo elegido se agota mientras la ficha está abierta, se quita.
  const sel: MenuSelection = {};
  for (const g of item.groups)
    sel[g.id] = (picked[g.id] ?? []).filter((id) => g.choices.some((c) => c.id === id && c.available));
  const missing = missingGroups(item, sel);
  const titleId = `dm-sheet-${item.id}`;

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
        {missing.length > 0 && <p class="dm-sold">Se acabó: {missing.join(', ')}.</p>}
        <p class="dm-total">
          Total <strong>{formatMXN(selectionTotal(item, sel))}</strong>
        </p>
        <button type="button" class="dm-cta" disabled>
          Pedir en línea · muy pronto
        </button>
        <p class="dm-note">Por ahora, pídelo en la barra.</p>
      </div>
    </dialog>
  );
}

function Item({ item, onOpen }: { item: PublicItem; onOpen: (id: string) => void }) {
  const price = `${item.fromPrice ? 'desde ' : ''}${formatMXN(item.priceCents)}`;
  if (!item.available)
    return (
      <li class="dm-item is-off">
        <div class="dm-row">
          <h3 class="dm-name">{item.name}</h3>
          <span class="dm-price">Se acabó por hoy</span>
        </div>
      </li>
    );
  return (
    <li class="dm-item">
      <button type="button" class="dm-item-btn" onClick={() => onOpen(item.id)}>
        <span class="dm-row">
          <span class="dm-name">{item.name}</span>
          <span class="dm-price">{price}</span>
        </span>
        <span class="dm-more">{item.groups.length ? 'Personalizar ›' : 'Ver ›'}</span>
      </button>
    </li>
  );
}

export function MenuPage() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .menu()
        .then((r) => {
          if (alive) setState(r.menu ? { status: 'ready', menu: r.menu } : { status: 'empty' });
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
  // La ficha usa el producto del menú más reciente: si se agota mientras está abierta, se ve ahí mismo.
  const open = openId ? sections.flatMap((x) => x.items).find((it) => it.id === openId) : undefined;
  return (
    <section class="dm" aria-labelledby="dm-title">
      <h1 id="dm-title" class="dm-title">
        Menú
      </h1>
      <p class="dm-note">Lo que ves está disponible ahorita en la barra; se actualiza solo.</p>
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
      {open && <ProductSheet key={open.id} item={open} onClose={() => setOpenId(null)} />}
    </section>
  );
}
