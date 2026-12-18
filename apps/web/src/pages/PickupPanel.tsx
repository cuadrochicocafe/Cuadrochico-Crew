import { type AdminPickupOrder, formatMXN, type PickupStatus } from '@cuadrochico/core';
import { useEffect, useState } from 'preact/hooks';
import { adminApi, apiErrorMessage, toApiError } from '../api';
import { ConfirmDialog } from '../components/ConfirmDialog';

const LABEL: Record<PickupStatus, string> = {
  pending_payment: 'Sin pagar',
  paid: 'Pagado',
  preparing: 'En el POS',
  ready: 'Listo',
  completed: 'Entregado',
  cancelled: 'Cancelado',
  expired: 'Sin pago',
};

const POS_TEXT = {
  waiting: 'PoloTab: entra 40 min antes de la hora (o ya, si es lo antes posible).',
  published: 'PoloTab: ya está en el POS.',
  closed: 'PoloTab: se quitó del POS.',
};

/**
 * Pedidos pick-up de hoy (menú digital). Los ve todo el equipo; un gerente puede cancelar (devuelve el pago en
 * Mercado Pago y lo anula en el POS) o mandarlo al POS si se atoró. Lo demás (listo, entregado) se marca en el POS.
 * Se carga al abrirlo (la barra los ve en el POS) y, abierto, se actualiza cada minuto.
 */
export function PickupPanel({ token, manager }: { token: string; manager: boolean }) {
  const [orders, setOrders] = useState<AdminPickupOrder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<AdminPickupOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const load = () =>
    adminApi
      .pickups(token)
      .then((r) => setOrders(r.orders))
      .catch((e: unknown) => setError(apiErrorMessage(toApiError(e))));

  useEffect(() => {
    if (!open) return;
    load();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 60_000);
    return () => clearInterval(t);
  }, [open]);

  const change = async (send: () => Promise<{ order: AdminPickupOrder }>) => {
    setBusy(true);
    setError(null);
    try {
      const { order } = await send();
      setOrders((list) => list?.map((o) => (o.code === order.code ? order : o)) ?? list);
    } catch (e) {
      setError(apiErrorMessage(toApiError(e)));
      load();
    } finally {
      setBusy(false);
    }
  };

  const list = orders ?? [];
  const paid = list.filter((o) => o.status !== 'pending_payment' && o.status !== 'cancelled');
  return (
    <details class="s-config" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Pick-up en línea de hoy{orders ? ` (${paid.length})` : ''}</summary>
      {error && (
        <p class="s-banner" role="alert">
          {error}
        </p>
      )}
      {orders && !list.length && <p class="s-empty">Hoy todavía no hay pedidos en línea.</p>}
      <ul class="admin-orders">
        {list.map((o) => {
          const active = o.status === 'paid' || o.status === 'preparing' || o.status === 'ready';
          return (
            <li key={o.code}>
              <article class={`s-order pk-adm st-${o.status}`}>
                <header class="s-order-head">
                  <span class="s-time">{o.time}</span>
                  <span class="s-pill">{LABEL[o.status]}</span>
                </header>
                <p class="s-cust">
                  <strong>{o.customerName}</strong> <a href={`tel:${o.customerPhone}`}>{o.customerPhone}</a>
                  <span class="s-code">{o.code}</span>
                </p>
                <ul class="s-drinks">
                  {o.lines.map((l, i) => (
                    <li key={i}>
                      <span class="q">{l.qty}×</span>
                      <span>
                        {l.name}
                        {l.optionsLabel && <span class="opt"> · {l.optionsLabel}</span>}
                      </span>
                    </li>
                  ))}
                  <li class="s-drinks-total">
                    {formatMXN(o.totalCents)} ·{' '}
                    {o.status === 'pending_payment' ? 'esperando pago' : 'pagado con Mercado Pago'}
                  </li>
                </ul>
                {o.notes && <p class="s-note">{o.notes}</p>}
                {o.posStage && (
                  <p class={`s-note s-pos${o.posError ? ' err' : ''}`}>
                    <span>
                      {POS_TEXT[o.posStage]}
                      {o.posError && <span class="s-pos-err">⚠️ {o.posError}</span>}
                    </span>
                  </p>
                )}
                {manager && active && (
                  <div class="s-actions">
                    {o.posStage === 'waiting' && (
                      <button
                        type="button"
                        class="s-btn sec"
                        disabled={busy}
                        onClick={() => change(() => adminApi.pickupPos(token, o.code))}
                      >
                        Mandar al POS ahora
                      </button>
                    )}
                    <button type="button" class="s-btn warn" disabled={busy} onClick={() => setCancelling(o)}>
                      Cancelar y devolver
                    </button>
                  </div>
                )}
              </article>
            </li>
          );
        })}
      </ul>
      {cancelling && (
        <ConfirmDialog
          title={`¿Cancelar el pick-up ${cancelling.code}?`}
          confirmLabel="Sí, cancelar y devolver"
          cancelLabel="No"
          busy={busy}
          onConfirm={async () => {
            await change(() => adminApi.cancelPickup(token, cancelling.code));
            setCancelling(null);
          }}
          onClose={() => setCancelling(null)}
        >
          <p>
            Mercado Pago le devuelve {formatMXN(cancelling.totalCents)} completos a {cancelling.customerName}{' '}
            y el pedido se anula en el POS. No se puede deshacer.
          </p>
        </ConfirmDialog>
      )}
    </details>
  );
}
