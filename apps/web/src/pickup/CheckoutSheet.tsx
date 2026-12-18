import {
  formatMXN,
  PICKUP_RULES,
  PickupInputSchema,
  type PickupSlotsResponse,
  type PublicMenu,
} from '@cuadrochico/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, apiErrorMessage, toApiError } from '../api';
import { mountTurnstile, TURNSTILE_SITE_KEY } from '../turnstile';
import {
  cartLeadMinutes,
  cartUnits,
  type PickupCartLine,
  priceCart,
  rememberMine,
  saveCart,
  setQty,
} from './cart';
import { useSheet } from './sheet';

interface Customer {
  name: string;
  phone: string;
  email: string;
  notes: string;
}

const CUSTOMER_KEY = 'cc-pickup-customer';
const EMPTY: Customer = { name: '', phone: '', email: '', notes: '' };

function loadCustomer(): Customer {
  try {
    return { ...EMPTY, ...(JSON.parse(sessionStorage.getItem(CUSTOMER_KEY) ?? '{}') as Partial<Customer>) };
  } catch {
    return EMPTY;
  }
}

type Field = 'name' | 'phone' | 'email';
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function validate(c: Customer): Partial<Record<Field, string>> {
  const r = PickupInputSchema.shape.customer.safeParse(c);
  const errors: Partial<Record<Field, string>> = {};
  if (!r.success) for (const i of r.error.issues) errors[i.path[0] as Field] ??= capitalize(i.message);
  return errors;
}

type Slots =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: PickupSlotsResponse };

interface Props {
  menu: PublicMenu;
  lines: PickupCartLine[];
  onLines: (lines: PickupCartLine[]) => void;
  onClose: () => void;
}

/** Hoja para terminar el pedido: revisar, elegir hora, datos y pagar en Mercado Pago. */
export function CheckoutSheet({ menu, lines, onLines, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useSheet(ref);
  const priced = priceCart(lines, menu);
  const total = priced.reduce((s, l) => s + l.lineCents, 0);
  const units = cartUnits(lines);
  const lead = cartLeadMinutes(lines, menu);
  const blocked = priced.some((l) => l.problem);

  const [slots, setSlots] = useState<Slots>({ status: 'loading' });
  const [time, setTime] = useState<string>('asap');
  const [customer, setCustomer] = useState<Customer>(loadCustomer);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [captchaFailed, setCaptchaFailed] = useState(false);
  const widget = useRef<HTMLDivElement>(null);

  const loadSlots = () =>
    api
      .pickupSlots(lead)
      .then((data) => setSlots({ status: 'ready', data }))
      .catch((e: unknown) =>
        setSlots((s) =>
          s.status === 'ready' ? s : { status: 'error', message: apiErrorMessage(toApiError(e)) },
        ),
      );

  // Los horarios dependen de la anticipación que pide el pedido y se van llenando: se vuelven a pedir cada minuto.
  useEffect(() => {
    loadSlots();
    const t = setInterval(loadSlots, 60_000);
    return () => clearInterval(t);
  }, [lead]);

  useEffect(() => {
    try {
      sessionStorage.setItem(CUSTOMER_KEY, JSON.stringify(customer));
    } catch {
      // Sin almacenamiento: no pasa nada.
    }
  }, [customer]);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || !widget.current) return;
    return mountTurnstile(widget.current, setToken, () => setCaptchaFailed(true));
  }, []);

  const day = slots.status === 'ready' ? slots.data.day : null;
  const open = day?.slots.filter((s) => s.available) ?? [];
  // Si la hora elegida se llenó o ya pasó, se regresa a «lo antes posible».
  useEffect(() => {
    if (time !== 'asap' && day && !open.some((s) => s.time === time)) setTime('asap');
  }, [day]);

  const errors = validate(customer);
  const set = (k: keyof Customer) => (e: Event) =>
    setCustomer({ ...customer, [k]: (e.currentTarget as HTMLInputElement).value });

  const submit = async (e: Event) => {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (Object.keys(errors).length || blocked || !day?.asap) return;
    if (TURNSTILE_SITE_KEY && !token) {
      setError(
        captchaFailed
          ? 'No pudimos verificar que no eres un robot. Recarga la página.'
          : 'Un momento, estamos verificando tu conexión. Vuelve a intentar en unos segundos.',
      );
      return;
    }
    setBusy(true);
    try {
      const res = await api.createPickup({
        customer: { name: customer.name, phone: customer.phone, email: customer.email },
        time,
        notes: customer.notes,
        lines: lines.map((l) => ({ itemId: l.itemId, qty: l.qty, choices: l.choices })),
        ...(token ? { captchaToken: token } : {}),
      });
      rememberMine({ code: res.code, token: res.accessToken, date: day.date });
      saveCart([]);
      window.location.assign(res.checkoutUrl);
    } catch (err) {
      const apiErr = toApiError(err);
      setError(apiErrorMessage(apiErr));
      if (apiErr.error === 'pickup_slot') loadSlots();
      setBusy(false);
    }
  };

  const asapLabel = day?.asap ? `Lo antes posible · como a las ${day.asap}` : 'Lo antes posible';

  return (
    <dialog ref={ref} class="dm-sheet" aria-labelledby="pk-title" {...{ closedby: 'any' }} onClose={onClose}>
      <div class="dm-sheet-head">
        <h2 id="pk-title">Tu pedido</h2>
        <button type="button" class="dm-close" aria-label="Cerrar" onClick={() => ref.current?.close()}>
          ×
        </button>
      </div>
      <form class="pk-form" onSubmit={submit} noValidate>
        <ul class="pk-lines">
          {priced.map((l) => (
            <li key={l.key} class={`pk-line${l.problem ? ' is-off' : ''}`}>
              <div class="pk-line-main">
                <span class="pk-line-name">{l.name}</span>
                {l.optionsLabel && <span class="pk-line-opts">{l.optionsLabel}</span>}
                {l.problem && <span class="pk-line-problem">{l.problem}</span>}
              </div>
              <fieldset class="pk-qty">
                <legend class="sv-sr">{`Cantidad de ${l.name}`}</legend>
                <button
                  type="button"
                  aria-label={l.qty === 1 ? `Quitar ${l.name}` : `Uno menos de ${l.name}`}
                  onClick={() => onLines(setQty(lines, l.key, l.qty - 1))}
                >
                  −
                </button>
                <span class="pk-qty-n" aria-live="polite">
                  {l.qty}
                </span>
                <button
                  type="button"
                  aria-label={`Uno más de ${l.name}`}
                  disabled={units >= PICKUP_RULES.maxUnits}
                  onClick={() => onLines(setQty(lines, l.key, l.qty + 1))}
                >
                  +
                </button>
              </fieldset>
              <span class="pk-line-price">{formatMXN(l.lineCents)}</span>
            </li>
          ))}
        </ul>
        {units >= PICKUP_RULES.maxUnits && (
          <p class="dm-note">
            En línea son hasta {PICKUP_RULES.maxUnits} piezas. Para más, haz un{' '}
            <a href="/">pedido de mayoreo</a>.
          </p>
        )}

        <fieldset class="dm-fieldset">
          <legend>
            ¿Cuándo lo recoges? <span class="dm-hint">· hoy, en la barra</span>
          </legend>
          {slots.status === 'loading' && <p class="dm-note">Buscando horarios…</p>}
          {slots.status === 'error' && <p class="dm-sold">{slots.message}</p>}
          {slots.status === 'ready' && slots.data.message && <p class="dm-sold">{slots.data.message}</p>}
          {day?.asap && (
            <div class="pk-times">
              <label class={`dm-opt${time === 'asap' ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  name="pk-time"
                  checked={time === 'asap'}
                  onChange={() => setTime('asap')}
                />
                <span class="dm-opt-name">{asapLabel}</span>
              </label>
              <label class={`dm-opt pk-later${time !== 'asap' ? ' is-on' : ''}`}>
                <span class="dm-opt-name pk-later-label">Más tarde</span>
                <select
                  aria-label="Hora para recoger"
                  value={time === 'asap' ? '' : time}
                  onChange={(e) => setTime((e.currentTarget as HTMLSelectElement).value || 'asap')}
                >
                  <option value="">elige hora</option>
                  {open.map((s) => (
                    <option key={s.time} value={s.time}>
                      {s.time}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </fieldset>

        <fieldset class="dm-fieldset pk-fields">
          <legend>Tus datos</legend>
          <label>
            Nombre <span class="dm-hint">(lo decimos al entregarlo)</span>
            <input value={customer.name} onInput={set('name')} autoComplete="given-name" maxLength={60} />
            {touched && errors.name && <span class="pk-err">{errors.name}</span>}
          </label>
          <label>
            Teléfono
            <input
              value={customer.phone}
              onInput={set('phone')}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
            />
            {touched && errors.phone && <span class="pk-err">{errors.phone}</span>}
          </label>
          <label>
            Correo <span class="dm-hint">(te mandamos la liga para seguir tu pedido)</span>
            <input
              value={customer.email}
              onInput={set('email')}
              type="email"
              inputMode="email"
              autoComplete="email"
            />
            {touched && errors.email && <span class="pk-err">{errors.email}</span>}
          </label>
          <label>
            Nota para la barra <span class="dm-hint">(opcional)</span>
            <input value={customer.notes} onInput={set('notes')} maxLength={200} />
          </label>
        </fieldset>
        <div ref={widget} />

        <div class="dm-sheet-foot">
          {error && (
            <p class="dm-sold" role="alert">
              {error}
            </p>
          )}
          {blocked && <p class="dm-sold">Quita lo que se acabó para continuar.</p>}
          <p class="dm-total">
            Total <strong>{formatMXN(total)}</strong>
          </p>
          <button type="submit" class="dm-cta" disabled={busy || blocked || !day?.asap || !lines.length}>
            {busy ? 'Abriendo Mercado Pago…' : `Pagar ${formatMXN(total)} con Mercado Pago`}
          </button>
          <p class="dm-note">
            Pagas completo en línea. Apartamos tu hora {PICKUP_RULES.holdMinutes} minutos para que termines de
            pagar.
          </p>
        </div>
      </form>
    </dialog>
  );
}
