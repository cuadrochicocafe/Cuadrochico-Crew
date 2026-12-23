import {
  formatMXN,
  type MarginDashboard,
  type MarginModRow,
  type MarginRow,
  type MenuClass,
} from '@cuadrochico/core';
import { useState } from 'preact/hooks';
import { adminApi, apiErrorMessage, toApiError } from '../api';

const PERIODS = [7, 28, 90] as const;

const CLASSES: { key: MenuClass; title: string; tip: string }[] = [
  { key: 'star', title: 'Estrellas', tip: 'Se venden mucho y dejan buen margen: cuídalas, que no cambien.' },
  {
    key: 'plowhorse',
    title: 'Caballos',
    tip: 'Se venden mucho pero dejan poco: sube un poco el precio o baja el costo.',
  },
  {
    key: 'puzzle',
    title: 'Rompecabezas',
    tip: 'Dejan buen margen pero se venden poco: muévelos en el menú o promuévelos.',
  },
  { key: 'dog', title: 'Perros', tip: 'Se venden poco y dejan poco: quítalos o rediséñalos.' },
];

/** Pesos cerrados para que la tabla quepa en el celular. */
const pesos = (cents: number) => formatMXN(Math.round(cents / 100) * 100);

const pct = (n: number | null) => (n === null ? '—' : `${n.toLocaleString('es-MX')} %`);

type Linkable = Pick<MarginRow | MarginModRow, 'itemId' | 'name' | 'recipe' | 'skip'>;

/** Elegir la receta de un producto u opción: automático (por nombre), una receta, o «no lleva receta». */
function LinkSelect({
  row,
  kind,
  recipes,
  busy,
  onPick,
}: {
  row: Linkable;
  kind: 'item' | 'mod';
  recipes: MarginDashboard['recipes'];
  busy: boolean;
  onPick: (kind: 'item' | 'mod', itemId: string, recipeKey: string | null) => void;
}) {
  const value = row.skip ? '-' : row.recipe?.manual ? row.recipe.key : 'auto';
  return (
    <select
      class="mg-select"
      aria-label={`Receta de ${row.name}`}
      value={value}
      disabled={busy}
      onChange={(e) => {
        const v = (e.currentTarget as HTMLSelectElement).value;
        onPick(kind, row.itemId, v === 'auto' ? null : v === '-' ? '' : v);
      }}
    >
      <option value="auto">
        {row.recipe && !row.recipe.manual ? `Por nombre: ${row.recipe.name}` : 'Sin receta (elige una)'}
      </option>
      <option value="-">No lleva receta</option>
      {recipes.map((r) => (
        <option key={r.key} value={r.key}>
          {r.name} · {formatMXN(kind === 'mod' ? r.ingredientsCents : r.cents)}
        </option>
      ))}
    </select>
  );
}

function Report({
  d,
  busy,
  onPick,
}: {
  d: MarginDashboard;
  busy: boolean;
  onPick: (kind: 'item' | 'mod', itemId: string, recipeKey: string | null) => void;
}) {
  const costed = d.rows.filter((r) => r.marginCents !== null);
  const pending = d.rows.filter((r) => !r.recipe && !r.skip);
  const incomplete = d.recipes.filter((r) => r.missing.length);
  const usedKeys = new Set(d.rows.flatMap((r) => (r.recipe ? [r.recipe.key] : [])));

  return (
    <>
      <div class="sv-tiles">
        <div class="sv-tile">
          <p class="sv-label">Margen bruto</p>
          <p class="sv-value">{pct(d.totals.marginPct)}</p>
          <p class="sv-delta">{pesos(d.totals.marginCents)} sobre la venta sin IVA</p>
        </div>
        <div class="sv-tile">
          <p class="sv-label">Venta sin IVA</p>
          <p class="sv-value">{pesos(d.totals.netCents)}</p>
          <p class="sv-delta">Costo de insumos y envase: {pesos(d.totals.costCents)}</p>
        </div>
        <div class="sv-tile">
          <p class="sv-label">Venta con costo</p>
          <p class="sv-value">{pct(d.totals.coveredPct)}</p>
          <p class="sv-delta">
            {pending.length
              ? `${pending.length} ${pending.length === 1 ? 'producto' : 'productos'} sin receta`
              : 'Todo lo vendido tiene receta'}
          </p>
        </div>
      </div>

      {d.matrix && (
        <>
          <h3 class="sv-h">Matriz del menú</h3>
          <p class="sv-muted">
            Popular: {d.matrix.minQty.toLocaleString('es-MX')} piezas o más en el periodo. Buen margen:{' '}
            {formatMXN(d.matrix.avgMarginCents)} o más por pieza (el promedio).
          </p>
          <div class="mg-matrix">
            {CLASSES.map((c) => {
              const list = costed.filter((r) => r.class === c.key);
              return (
                <section key={c.key} class={`mg-cell mg-${c.key}`}>
                  <h4>
                    {c.title} <span class="sv-muted">· {list.length}</span>
                  </h4>
                  <p class="sv-muted">{c.tip}</p>
                  {list.length > 0 && (
                    <ul>
                      {list.map((r) => (
                        <li key={r.itemId}>{r.name}</li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}

      <h3 class="sv-h">Por producto</h3>
      {costed.length === 0 ? (
        <p class="sv-muted">
          Todavía no hay productos con receta y venta en este periodo. Liga las recetas abajo, en «Sin
          receta».
        </p>
      ) : (
        <div class="mg-scroll">
          <table class="sv-list mg-table">
            <thead>
              <tr>
                <th>Producto</th>
                <th>Venta sin IVA</th>
                <th>Margen</th>
              </tr>
            </thead>
            <tbody>
              {costed.map((r) => (
                <tr key={r.itemId}>
                  <td>
                    {r.name}
                    <span class="mg-sub">
                      {r.qty} pzas · costo {formatMXN(r.unitCostCents ?? 0)} c/u
                      {r.missing.length > 0 && ` · ⚠ falta precio de ${r.missing.join(', ')}`}
                    </span>
                  </td>
                  <td>
                    {pesos(r.netCents ?? 0)}
                    <span class="mg-sub">costo {pesos(r.costCents ?? 0)}</span>
                  </td>
                  <td>
                    {pct(r.marginPct)}
                    <span class="mg-sub">{pesos(r.marginCents ?? 0)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pending.length > 0 && (
        <>
          <h3 class="sv-h">Sin receta ({pending.length})</h3>
          <p class="sv-muted">
            Productos del POS que no se ligaron solos (el nombre no es igual al de la receta). Elige su
            receta, o «No lleva receta» para lo que no se costea (merch, bolsas de grano).
          </p>
          <ul class="mg-links">
            {pending.map((r) => (
              <li key={r.itemId} class="mg-link">
                <span>
                  {r.name}{' '}
                  <span class="sv-muted">
                    · {r.qty} pzas{r.salesCents !== null ? ` · ${formatMXN(r.salesCents)}` : ''}
                  </span>
                </span>
                <LinkSelect row={r} kind="item" recipes={d.recipes} busy={busy} onPick={onPick} />
              </li>
            ))}
          </ul>
        </>
      )}

      {d.mods.length > 0 && (
        <>
          <h3 class="sv-h">Opciones</h3>
          <p class="sv-muted">
            Una opción con receta suma sus insumos al producto (un shot extra, jarabe). Las que no cuestan
            (sin azúcar, caliente) déjalas sin receta.
          </p>
          <ul class="mg-links">
            {d.mods.map((m) => (
              <li key={m.itemId} class="mg-link">
                <span>
                  {m.name}{' '}
                  <span class="sv-muted">
                    · {m.qty} veces
                    {m.unitCostCents !== null ? ` · ${formatMXN(m.unitCostCents)} c/u` : ''}
                  </span>
                </span>
                <LinkSelect row={m} kind="mod" recipes={d.recipes} busy={busy} onPick={onPick} />
              </li>
            ))}
          </ul>
        </>
      )}

      <details class="sv-table">
        <summary>Cambiar la receta de un producto</summary>
        <ul class="mg-links">
          {d.rows
            .filter((r) => r.recipe || r.skip)
            .map((r) => (
              <li key={r.itemId} class="mg-link">
                <span>{r.name}</span>
                <LinkSelect row={r} kind="item" recipes={d.recipes} busy={busy} onPick={onPick} />
              </li>
            ))}
        </ul>
      </details>

      {incomplete.length > 0 && (
        <>
          <h3 class="sv-h">Recetas con ingredientes sin precio</h3>
          <p class="sv-muted">
            Su costo sale más bajo de lo real. Agrega el precio en la app del equipo › Costos.
          </p>
          <ul class="mg-missing">
            {incomplete
              .sort((a, b) => Number(usedKeys.has(b.key)) - Number(usedKeys.has(a.key)))
              .map((r) => (
                <li key={r.key}>
                  <strong>{r.name}</strong>: {r.missing.join(', ')}
                </li>
              ))}
          </ul>
        </>
      )}

      <p class="sv-muted sv-foot">
        Costo con los precios de hoy de la app del equipo (insumos, envase para llevar y costo fijo, como la
        Calculadora). La venta del POS trae IVA ({d.iva} %): el margen se calcula sin él. Solo ventas
        completadas.
      </p>
    </>
  );
}

/** Para gerentes: margen por producto con el costo de las recetas, y la matriz del menú. */
export function MarginPanel({ token }: { token: string }) {
  const [days, setDays] = useState<number>(28);
  const [data, setData] = useState<MarginDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = (n: number) => {
    setDays(n);
    setLoading(true);
    setError(null);
    return adminApi
      .margin(token, n)
      .then(setData)
      .catch((e: unknown) => setError(apiErrorMessage(toApiError(e))))
      .finally(() => setLoading(false));
  };

  const pick = (kind: 'item' | 'mod', itemId: string, recipeKey: string | null) => {
    setSaving(true);
    setError(null);
    adminApi
      .linkRecipe(token, { itemId, kind, recipeKey })
      .then(() => adminApi.margin(token, days))
      .then(setData)
      .catch((e: unknown) => setError(apiErrorMessage(toApiError(e))))
      .finally(() => setSaving(false));
  };

  return (
    <details
      class="s-config"
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open && !data && !loading) load(days);
      }}
    >
      <summary>Margen por producto</summary>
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
      {saving && <p aria-live="polite">Guardando…</p>}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      {data && !loading && <Report d={data} busy={saving} onPick={pick} />}
    </details>
  );
}
