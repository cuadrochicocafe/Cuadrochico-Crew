import { formatMXN, type PublicItem, type PublicMenu } from '@cuadrochico/core';
import { useEffect, useState } from 'preact/hooks';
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

function Item({ item }: { item: PublicItem }) {
  const price = `${item.fromPrice ? 'desde ' : ''}${formatMXN(item.priceCents)}`;
  return (
    <li class={`dm-item${item.available ? '' : ' is-off'}`}>
      <div class="dm-row">
        <h3 class="dm-name">{item.name}</h3>
        <span class="dm-price">{item.available ? price : 'Se acabó por hoy'}</span>
      </div>
      {item.available && item.groups.length > 0 && (
        <details class="dm-opts">
          <summary>Opciones</summary>
          {item.groups.map((g) => (
            <div key={g.id} class="dm-group">
              <p class="dm-group-name">{g.name}</p>
              <ul>
                {g.choices.map((c) => (
                  <li key={c.id} class={c.available ? '' : 'is-off'}>
                    <span class="dm-choice">{c.name}</span>
                    {c.available ? (
                      c.priceCents > 0 && <span class="dm-extra"> +{formatMXN(c.priceCents)}</span>
                    ) : (
                      <span class="dm-extra"> · se acabó</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      )}
    </li>
  );
}

export function MenuPage() {
  const [state, setState] = useState<State>({ status: 'loading' });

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
              <Item key={it.id} item={it} />
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
