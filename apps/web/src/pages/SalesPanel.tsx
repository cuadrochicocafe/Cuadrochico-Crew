import { formatMXN, type SalesDashboard } from '@cuadrochico/core';
import { useState } from 'preact/hooks';
import { adminApi, apiErrorMessage, toApiError } from '../api';

const PERIODS = [7, 28, 90] as const;
const WEEKDAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const PAY: Record<string, string> = {
  cash: 'Efectivo',
  card: 'Tarjeta',
  bank_transfer: 'Transferencia',
  other: 'Otro',
  app: 'App',
  courtesy: 'Cortesía',
  gift_card: 'Tarjeta de regalo',
  loyalty: 'Lealtad',
  delivery_platform: 'Plataforma de entrega',
  mixto: 'Mixto',
  'sin pago': 'Sin pago',
};

/** «12 % más que los 7 días anteriores» (con flecha y palabras: no solo color). */
function delta(cur: number, prev: number, days: number): string {
  if (!prev) return `Sin datos de los ${days} días anteriores`;
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return `Igual que los ${days} días anteriores`;
  return `${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)} % ${pct > 0 ? 'más' : 'menos'} que los ${days} días anteriores`;
}

const dayLabel = (date: string) => {
  const d = new Date(`${date}T12:00:00Z`);
  return `${WEEKDAYS[(d.getUTCDay() + 6) % 7]?.slice(0, 3)} ${d.getUTCDate()}`;
};

const longDate = (date: string) =>
  new Intl.DateTimeFormat('es-MX', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));

function Dashboard({ d }: { d: SalesDashboard }) {
  const avg = d.totals.tickets ? Math.round(d.totals.cents / d.totals.tickets) : 0;
  const prevAvg = d.prev.tickets ? Math.round(d.prev.cents / d.prev.tickets) : 0;
  const maxDay = Math.max(1, ...d.byDay.map((x) => x.cents));
  const flat = d.heat.flat();
  const maxHeat = Math.max(1, ...flat);
  // Solo las horas con ventas (de la primera a la última), para que quepa en el celular.
  const hours = d.heat[0]?.map((_, h) => h).filter((h) => d.heat.some((row) => (row[h] ?? 0) > 0)) ?? [];
  const first = hours[0];
  const last = hours.at(-1);
  const span =
    first === undefined || last === undefined
      ? []
      : Array.from({ length: last - first + 1 }, (_, k) => first + k);
  const payMax = Math.max(1, ...d.pay.map((p) => p.cents));

  return (
    <>
      <div class="sv-tiles">
        <div class="sv-tile">
          <p class="sv-label">Ventas</p>
          <p class="sv-value">{formatMXN(d.totals.cents)}</p>
          <p class="sv-delta">{delta(d.totals.cents, d.prev.cents, d.days)}</p>
        </div>
        <div class="sv-tile">
          <p class="sv-label">Tickets</p>
          <p class="sv-value">{d.totals.tickets}</p>
          <p class="sv-delta">{delta(d.totals.tickets, d.prev.tickets, d.days)}</p>
        </div>
        <div class="sv-tile">
          <p class="sv-label">Ticket promedio</p>
          <p class="sv-value">{formatMXN(avg)}</p>
          <p class="sv-delta">{delta(avg, prevAvg, d.days)}</p>
        </div>
      </div>

      <h3 class="sv-h">Ventas por día</h3>
      <div class="sv-bars" role="img" aria-label="Ventas por día; la tabla de abajo trae los números">
        {d.byDay.map((x) => (
          <div
            key={x.date}
            class="sv-bar"
            title={`${dayLabel(x.date)}: ${formatMXN(x.cents)} · ${x.tickets} tickets`}
            style={{ height: `${Math.max(x.cents ? 2 : 0, (x.cents / maxDay) * 100)}%` }}
          />
        ))}
      </div>
      <div class="sv-axis">
        <span>{dayLabel(d.from)}</span>
        <span>{dayLabel(d.to)}</span>
      </div>
      <details class="sv-table">
        <summary>Ver como tabla</summary>
        <table>
          <thead>
            <tr>
              <th>Día</th>
              <th>Ventas</th>
              <th>Tickets</th>
            </tr>
          </thead>
          <tbody>
            {d.byDay.map((x) => (
              <tr key={x.date}>
                <td>{dayLabel(x.date)}</td>
                <td>{formatMXN(x.cents)}</td>
                <td>{x.tickets}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      <h3 class="sv-h">¿Cuándo se vende más?</h3>
      {span.length === 0 ? (
        <p class="sv-muted">Sin ventas en este periodo.</p>
      ) : (
        <div class="sv-heat-wrap">
          <table class="sv-heat">
            <caption class="sv-muted">
              Tickets por día de la semana y hora (color más fuerte = más tickets)
            </caption>
            <thead>
              <tr>
                <th class="sv-hh" />
                {span.map((h) => (
                  <th key={h} scope="col" class="sv-hh">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.heat.map((row, w) => (
                <tr key={WEEKDAYS[w]}>
                  <th scope="row" class="sv-hh">
                    {WEEKDAYS[w]?.slice(0, 3)}
                  </th>
                  {span.map((h) => {
                    const n = row[h] ?? 0;
                    return (
                      <td
                        key={h}
                        class="sv-cell"
                        title={`${WEEKDAYS[w]} ${h} h: ${n} tickets`}
                        style={{ '--sv-a': `${n ? 12 + Math.round((n / maxHeat) * 88) : 0}%` }}
                      >
                        <span class="sv-sr">{n}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 class="sv-h">Lo más vendido</h3>
      {d.top.length === 0 ? (
        <p class="sv-muted">Todavía no hay productos leídos de las ventas de este periodo.</p>
      ) : (
        <table class="sv-list">
          <thead>
            <tr>
              <th>Producto</th>
              <th>Piezas</th>
              <th>Venta</th>
            </tr>
          </thead>
          <tbody>
            {d.top.map((t) => (
              <tr key={t.name}>
                <td>{t.name}</td>
                <td>{t.qty}</td>
                <td>{t.cents === null ? '—' : formatMXN(t.cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {d.mods.length > 0 && (
        <>
          <h3 class="sv-h">Opciones más pedidas</h3>
          <ul class="sv-mods">
            {d.mods.map((m) => (
              <li key={m.name}>
                {m.name} <span class="sv-muted">× {m.qty}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3 class="sv-h">Formas de pago</h3>
      <ul class="sv-pay">
        {d.pay.map((p) => (
          <li key={p.method} class="sv-pay-item">
            <span class="sv-pay-row">
              <span>{PAY[p.method] ?? p.method}</span>
              <span>
                {formatMXN(p.cents)} <span class="sv-muted">· {p.tickets} tickets</span>
              </span>
            </span>
            <span class="sv-pay-bar" style={{ width: `${(p.cents / payMax) * 100}%` }} />
          </li>
        ))}
      </ul>

      <p class="sv-muted sv-foot">
        Solo ventas completadas del POS.{' '}
        {d.withLines < d.totals.tickets &&
          `${d.totals.tickets - d.withLines} tickets todavía sin productos leídos. `}
        {d.firstDay ? `Hay ventas guardadas desde el ${longDate(d.firstDay)}.` : ''}
        {!d.historyDone && ' Las ventas anteriores del POS se siguen cargando poco a poco.'}
      </p>
    </>
  );
}

/** Para gerentes: ventas del POS de los últimos 7, 28 o 90 días. Se carga al abrirlo. */
export function SalesPanel({ token }: { token: string }) {
  const [days, setDays] = useState<number>(7);
  const [data, setData] = useState<SalesDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = (n: number) => {
    setDays(n);
    setLoading(true);
    setError(null);
    adminApi
      .sales(token, n)
      .then(setData)
      .catch((e: unknown) => setError(apiErrorMessage(toApiError(e))))
      .finally(() => setLoading(false));
  };

  return (
    <details
      class="s-config"
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open && !data && !loading) load(days);
      }}
    >
      <summary>Ventas del POS</summary>
      <fieldset class="sv-periods">
        <legend class="sv-sr">Periodo</legend>
        {PERIODS.map((n) => (
          <button
            key={n}
            type="button"
            class={`s-btn ${n === days ? '' : 'sec'}`}
            aria-pressed={n === days}
            disabled={loading}
            onClick={() => load(n)}
          >
            {n} días
          </button>
        ))}
      </fieldset>
      {loading && <p aria-live="polite">Cargando…</p>}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      {data && !loading && <Dashboard d={data} />}
    </details>
  );
}
