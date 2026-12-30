import { type AdminLink, MAX_LINKS } from '@cuadrochico/core';
import { useEffect, useState } from 'preact/hooks';
import { adminApi, apiErrorMessage, toApiError } from '../api';

type Row = Omit<AdminLink, 'id'> & { id?: string; key: string };

let seq = 0;
const toRow = (l: AdminLink): Row => ({ ...l, key: l.id });
const blank = (): Row => ({
  key: `nuevo-${++seq}`,
  label: '',
  note: '',
  url: 'https://',
  visible: true,
  clicks7: 0,
  clicksTotal: 0,
});

/**
 * Para gerentes: la página de enlaces (cuadrochicocafe.com, la de la bio de Instagram). Agregar, quitar,
 * ordenar y esconder enlaces, con sus clics. Se guarda todo junto. Se carga al abrirlo.
 */
export function LinksPanel({ token }: { token: string }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [pageUrl, setPageUrl] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!open || rows) return;
    adminApi
      .links(token)
      .then((r) => {
        setRows(r.links.map(toRow));
        setPageUrl(r.pageUrl);
      })
      .catch((e: unknown) => setError(apiErrorMessage(toApiError(e))));
  }, [open]);

  const change = (next: Row[]) => {
    setRows(next);
    setDirty(true);
    setSaved(false);
  };
  const edit = (key: string, patch: Partial<Row>) =>
    change((rows ?? []).map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (i: number, by: number) => {
    const list = [...(rows ?? [])];
    const [row] = list.splice(i, 1);
    if (!row) return;
    list.splice(i + by, 0, row);
    change(list);
  };

  const save = async () => {
    if (!rows) return;
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi.saveLinks(
        token,
        rows.map(({ id, label, note, url, visible }) => ({ id, label, note, url, visible })),
      );
      setRows(r.links.map(toRow));
      setDirty(false);
      setSaved(true);
    } catch (e) {
      setError(apiErrorMessage(toApiError(e)));
    } finally {
      setBusy(false);
    }
  };

  const list = rows ?? [];
  return (
    <details class="s-config" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Página de enlaces</summary>
      <p class="lk-intro">
        La página de inicio, la de la bio de Instagram
        {pageUrl && (
          <>
            {': '}
            <a href={pageUrl} target="_blank" rel="noopener noreferrer">
              {pageUrl.replace(/^https?:\/\//, '')}
            </a>
          </>
        )}
        . Cada enlace dice cuántos clics tuvo. El menú, mayoreo, cómo llegar, la tarjeta de lealtad y las
        redes ya tienen su lugar en la página; cualquier otro sale en «Ven a la barra», en el orden de esta
        lista.
      </p>
      {error && (
        <p class="s-banner" role="alert">
          {error}
        </p>
      )}
      {!rows && !error && <p aria-live="polite">Cargando…</p>}
      <ol class="lk-list">
        {list.map((r, i) => (
          <li key={r.key} class={r.visible ? 'lk-row' : 'lk-row is-hidden'}>
            <label class="lk-field">
              Texto
              <input
                class="lk-input"
                value={r.label}
                maxLength={60}
                onInput={(e) => edit(r.key, { label: e.currentTarget.value })}
              />
            </label>
            <label class="lk-field">
              Detalle (opcional)
              <input
                class="lk-input"
                value={r.note}
                maxLength={90}
                onInput={(e) => edit(r.key, { note: e.currentTarget.value })}
              />
            </label>
            <label class="lk-field">
              Liga
              <input
                class="lk-input"
                type="url"
                inputMode="url"
                value={r.url}
                maxLength={500}
                onInput={(e) => edit(r.key, { url: e.currentTarget.value })}
              />
            </label>
            <p class="lk-clicks">
              {r.clicks7} {r.clicks7 === 1 ? 'clic' : 'clics'} en 7 días · {r.clicksTotal} en total
            </p>
            <div class="lk-tools">
              <label class="lk-check">
                <input
                  class="lk-checkbox"
                  type="checkbox"
                  checked={r.visible}
                  onChange={(e) => edit(r.key, { visible: e.currentTarget.checked })}
                />
                Se ve
              </label>
              <button
                type="button"
                class="btn small lk-first"
                aria-label={`Subir ${r.label}`}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                class="btn small"
                aria-label={`Bajar ${r.label}`}
                disabled={i === list.length - 1}
                onClick={() => move(i, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                class="btn small danger"
                onClick={() => change(list.filter((x) => x.key !== r.key))}
              >
                Quitar
              </button>
            </div>
          </li>
        ))}
      </ol>
      {rows && (
        <div class="lk-actions">
          <button
            type="button"
            class="btn"
            disabled={list.length >= MAX_LINKS}
            onClick={() => change([...list, blank()])}
          >
            Agregar enlace
          </button>
          <button type="button" class="btn primary" disabled={!dirty || busy} onClick={save}>
            {busy ? 'Guardando…' : 'Guardar cambios'}
          </button>
          {saved && (
            <span class="lk-saved" role="status">
              Listo, ya se ve en la página.
            </span>
          )}
        </div>
      )}
    </details>
  );
}
