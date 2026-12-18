import { formatMXN, type PickupStatus, type PublicPickupOrder } from '@cuadrochico/core';
import { useEffect, useState } from 'preact/hooks';
import { api, apiErrorMessage, toApiError } from '../api';
import { cartFromLines, forgetMine, loadCart, saveCart } from '../pickup/cart';
import { navigate } from '../router';

/** Mientras el pedido avanza, se vuelve a preguntar cada 15 segundos (el POS cambia «listo» en cualquier momento). */
const REFRESH_MS = 15_000;
const LIVE: readonly PickupStatus[] = ['pending_payment', 'paid', 'preparing', 'ready'];
const PAID: readonly PickupStatus[] = ['paid', 'preparing', 'ready', 'completed'];

const STEPS: { status: PickupStatus; label: string }[] = [
  { status: 'paid', label: 'Pagado' },
  { status: 'preparing', label: 'En preparación' },
  { status: 'ready', label: 'Listo' },
];
const stepIndex = (s: PickupStatus) =>
  s === 'completed' ? STEPS.length : STEPS.findIndex((x) => x.status === s);

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; order: PublicPickupOrder };

/** Página del pedido pick-up: a ella vuelve el cliente desde Mercado Pago y la liga del correo. */
export function PickupPage({ code, token, paymentId }: { code: string; token: string; paymentId: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  /** Borra el pedido sin pagar; con `edit`, lo regresa al carrito (junto a lo que ya hubiera) y va al menú. */
  const remove = async (edit: boolean) => {
    if (state.status !== 'ready') return;
    if (!edit && !window.confirm('¿Borrar este pedido? No se te cobra nada y se libera la hora.')) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.deletePickup(code, token);
      forgetMine(code, res.order.date);
      if (edit) {
        saveCart(cartFromLines([...loadCart(), ...res.cart]));
        navigate('/menu');
        return;
      }
      setState({ status: 'ready', order: res.order });
    } catch (e) {
      setActionError(apiErrorMessage(toApiError(e)));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const load = () =>
      api
        // Solo la primera vez lleva el id del pago (al volver de Mercado Pago, para confirmarlo sin esperar).
        .pickup(code, token, first ? paymentId || undefined : undefined)
        .then((r) => {
          first = false;
          if (!alive) return;
          setState({ status: 'ready', order: r.order });
          if (LIVE.includes(r.order.status)) timer = setTimeout(tick, REFRESH_MS);
        })
        .catch((e: unknown) => {
          if (!alive) return;
          setState((s) =>
            s.status === 'ready' ? s : { status: 'error', message: apiErrorMessage(toApiError(e)) },
          );
          timer = setTimeout(tick, REFRESH_MS);
        });
    const tick = () => {
      if (document.visibilityState === 'visible') load();
      else timer = setTimeout(tick, REFRESH_MS);
    };
    load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer);
        load();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [code, token]);

  if (state.status === 'loading') return <p aria-live="polite">Buscando tu pedido…</p>;
  if (state.status === 'error')
    return (
      <div role="alert" class="error">
        <p>{state.message}</p>
        <p>
          <a href="/menu">Ir al menú</a>
        </p>
      </div>
    );

  const o = state.order;
  const step = stepIndex(o.status);
  const ended = o.status === 'cancelled' || o.status === 'expired';
  return (
    <section class="pk-page" aria-labelledby="pk-status">
      <p class="pk-code">
        Pedido <strong>{o.code}</strong> · {o.customerName}
      </p>
      <div class={`pk-status pk-st-${o.status}`} aria-live="polite">
        <h1 id="pk-status">{o.statusTitle}</h1>
        <p>{o.statusDetail}</p>
        {o.status === 'pending_payment' && (
          <p class="pk-time">
            Recoge hoy a las <strong>{o.time}</strong>
          </p>
        )}
      </div>
      {!ended && o.status !== 'pending_payment' && (
        <ol class="pk-steps" aria-label="Cómo va tu pedido">
          {STEPS.map((s, i) => (
            <li
              key={s.status}
              class={i <= step ? 'pk-step is-done' : 'pk-step'}
              aria-current={i === step ? 'step' : undefined}
            >
              {s.label}
            </li>
          ))}
        </ol>
      )}
      {o.status === 'pending_payment' && o.checkoutUrl && (
        <a class="dm-cta pk-pay" href={o.checkoutUrl}>
          Pagar {formatMXN(o.totalCents)} con Mercado Pago
        </a>
      )}
      {(o.status === 'pending_payment' || o.status === 'expired') && (
        <div class="pk-actions">
          <button type="button" class="pk-action" disabled={busy} onClick={() => remove(true)}>
            {o.status === 'expired' ? 'Volver a pedirlo' : 'Cambiar pedido'}
          </button>
          {o.status === 'pending_payment' && (
            <button type="button" class="pk-action" disabled={busy} onClick={() => remove(false)}>
              Borrar pedido
            </button>
          )}
        </div>
      )}
      {actionError && (
        <p role="alert" class="error">
          {actionError}
        </p>
      )}
      <ul class="pk-lines">
        {o.lines.map((l, i) => (
          <li key={i} class="pk-line">
            <div class="pk-line-main">
              <span class="pk-line-name">
                {l.qty} × {l.name}
              </span>
              {l.optionsLabel && <span class="pk-line-opts">{l.optionsLabel}</span>}
            </div>
            <span class="pk-line-price">{formatMXN(l.lineCents)}</span>
          </li>
        ))}
      </ul>
      <p class="dm-total">
        {PAID.includes(o.status) ? 'Total pagado' : 'Total'} <strong>{formatMXN(o.totalCents)}</strong>
      </p>
      <p class="dm-note">Dónde: {o.pickupAddress}</p>
      <p>
        <a href="/menu">‹ Volver al menú</a>
      </p>
    </section>
  );
}
