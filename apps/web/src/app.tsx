import type { Menu, Settings } from '@cuadrochico/core';
import { useEffect, useState } from 'preact/hooks';
import { api, apiErrorMessage, toApiError } from './api';
import { contactLink, endDot, toCoreSettings } from './lib';
import { AdminPage } from './pages/AdminPage';
import { MenuPage } from './pages/MenuPage';
import { OrderPage } from './pages/OrderPage';
import { PickupPage } from './pages/PickupPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { matchRoute, navigate, useLocation } from './router';
import { ShopFlow } from './shop/ShopFlow';

type Catalog =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; menu: Menu; settings: Settings };

export function App() {
  const loc = useLocation();
  const route = matchRoute(loc.path);
  // Páginas que no necesitan el catálogo de mayoreo para mostrarse.
  const standalone = route.name === 'privacy' || route.name === 'menu' || route.name === 'pickup';
  const [catalog, setCatalog] = useState<Catalog>({ status: 'loading' });

  const load = () => {
    setCatalog({ status: 'loading' });
    api
      .catalog()
      .then((c) => setCatalog({ status: 'ready', menu: c.menu, settings: toCoreSettings(c.settings) }))
      .catch((e: unknown) => setCatalog({ status: 'error', message: apiErrorMessage(toApiError(e)) }));
  };
  useEffect(load, []);

  // El menú y el pick-up son de clientes de la barra: su logo regresa al menú, no a mayoreo.
  const home = route.name === 'menu' || route.name === 'pickup' ? '/menu' : '/';

  // El título de la pestaña: el menú y el pick-up no son de mayoreo.
  const title =
    route.name === 'menu'
      ? 'Menú · Cuadrochico'
      : route.name === 'pickup'
        ? 'Tu pedido · Cuadrochico'
        : route.name === 'admin'
          ? 'Administración · Cuadrochico'
          : route.name === 'privacy'
            ? 'Aviso de privacidad · Cuadrochico'
            : 'Pedidos de mayoreo · Cuadrochico';
  useEffect(() => {
    document.title = title;
  }, [title]);

  return (
    <>
      <a class="skip" href="#main">
        Saltar al contenido
      </a>
      <header class="site-header">
        <a
          href={home}
          onClick={(e) => {
            if (route.name === 'order-flow') return;
            e.preventDefault();
            navigate(home);
          }}
        >
          <img src="/logo_cuadrochico.svg" alt="Cuadrochico" width={160} height={42} />
        </a>
        {route.name === 'menu' || route.name === 'pickup' ? (
          <p class="tagline">
            Café de especialidad · <span class="hand">Monterrey</span>
          </p>
        ) : (
          <p class="tagline">
            Pedidos de mayoreo · <span class="hand">todo frío</span>
          </p>
        )}
      </header>
      <main id="main">
        {route.name === 'menu' && <MenuPage />}
        {route.name === 'pickup' && (
          <PickupPage
            code={route.code}
            token={loc.query.get('t') ?? ''}
            paymentId={loc.query.get('payment_id') ?? loc.query.get('collection_id') ?? ''}
          />
        )}
        {route.name === 'privacy' && (
          <PrivacyPage settings={catalog.status === 'ready' ? catalog.settings : undefined} />
        )}
        {!standalone && catalog.status === 'loading' && <p aria-live="polite">Cargando…</p>}
        {!standalone && catalog.status === 'error' && (
          <div role="alert" class="error">
            <p>{catalog.message}</p>
            <button type="button" class="btn" onClick={load}>
              Intentar de nuevo
            </button>
          </div>
        )}
        {!standalone && catalog.status === 'ready' && (
          <>
            {route.name === 'order-flow' && <ShopFlow menu={catalog.menu} settings={catalog.settings} />}
            {route.name === 'order' && (
              <OrderPage settings={catalog.settings} code={route.code} token={loc.query.get('t') ?? ''} />
            )}
            {route.name === 'admin' && (
              <AdminPage settings={catalog.settings} highlight={loc.query.get('pedido')} />
            )}
            {route.name === 'not-found' && (
              <p>
                No encontramos esta página. <a href="/">Haz un pedido</a>.
              </p>
            )}
          </>
        )}
      </main>
      {catalog.status === 'ready' && (
        <footer class="site-footer">
          <img src="/logo_vaso.svg" alt="" width={36} height={46} />
          <p>
            {catalog.settings.fulfillment.pickup.address}
            {endDot(catalog.settings.fulfillment.pickup.address)}{' '}
            <a href={contactLink(catalog.settings).href} target="_blank" rel="noopener noreferrer">
              {contactLink(catalog.settings).label}
            </a>
            {' · '}
            <a href="/privacidad">Aviso de privacidad</a>
          </p>
        </footer>
      )}
    </>
  );
}
