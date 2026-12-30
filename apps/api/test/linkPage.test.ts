import { env } from 'cloudflare:test';
import type { AdminLinksResponse } from '@cuadrochico/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { admin, call, callUrl, STAFF, testEnv } from './helpers';

const BROWSER =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram';

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM link_clicks'),
    env.DB.prepare('DELETE FROM links'),
    env.DB.prepare('DELETE FROM pos_menu'),
    env.DB.prepare('DELETE FROM polotab_pauses'),
    env.DB.prepare(
      `INSERT INTO links (id, label, note, url, position, visible, updated_at) VALUES
       ('menu', 'Menú y pedidos para recoger', 'Pide en línea', 'https://pedidos.cuadrochicocafe.com/menu', 1, 1, 'x'),
       ('instagram', 'Instagram', '@cuadrochicocafe', 'https://www.instagram.com/cuadrochicocafe/', 2, 1, 'x'),
       ('viejo', 'Escondido', '', 'https://example.com/', 3, 0, 'x')`,
    ),
  ]);
});

const list = async () => ((await (await admin('/api/admin/links')).json()) as AdminLinksResponse).links;

describe('página de enlaces', () => {
  it('cuadrochicocafe.com muestra los enlaces visibles, en orden, por /ir/', async () => {
    const res = await callUrl('https://cuadrochicocafe.com/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    const html = await res.text();
    expect(html).toContain('<a class="cta" href="/ir/menu">Pedir para recoger</a>');
    expect(html).toContain('<a href="/ir/instagram">Instagram</a>');
    expect(html).not.toContain('Escondido');
    expect(html).toContain('og:url" content="https://cuadrochicocafe.com/"');
  });

  it('en pedidos.… la raíz sigue siendo la app (mayoreo); /enlaces funciona en cualquier dirección', async () => {
    expect((await callUrl('https://pedidos.cuadrochicocafe.com/')).status).toBe(404); // sin ASSETS en pruebas
    expect(await (await call('/enlaces')).text()).toContain('Instagram');
  });

  it('www. manda al dominio sin www.', async () => {
    const res = await callUrl('https://www.cuadrochicocafe.com/?utm_source=ig');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://cuadrochicocafe.com/?utm_source=ig');
  });

  it('/ir/ID cuenta el clic y redirige; robots y vistas previas no cuentan', async () => {
    const res = await callUrl('https://cuadrochicocafe.com/ir/instagram', {
      headers: { 'user-agent': BROWSER },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://www.instagram.com/cuadrochicocafe/');
    await callUrl('https://cuadrochicocafe.com/ir/instagram', { headers: { 'user-agent': BROWSER } });
    await callUrl('https://cuadrochicocafe.com/ir/instagram', {
      headers: { 'user-agent': 'facebookexternalhit/1.1' },
    });
    expect((await list()).find((l) => l.id === 'instagram')).toMatchObject({ clicks7: 2, clicksTotal: 2 });
    const gone = await callUrl('https://cuadrochicocafe.com/ir/no-existe');
    expect(gone.headers.get('location')).toBe('/enlaces');
  });
});

describe('admin de enlaces', () => {
  it('todos la ven; solo un gerente la cambia', async () => {
    const login = await call('/api/staff/login', { method: 'POST', json: STAFF.barista });
    const { token } = (await login.json()) as { token: string };
    const seen = await call('/api/admin/links', { headers: { authorization: `Bearer ${token}` } });
    expect(seen.status).toBe(200);
    const put = await call('/api/admin/links', {
      method: 'PUT',
      json: { links: [] },
      headers: { authorization: `Bearer ${token}` },
    });
    expect(put.status).toBe(403);
  });

  it('guarda orden, nuevos y escondidos; los clics se quedan con su enlace', async () => {
    await callUrl('https://cuadrochicocafe.com/ir/menu', { headers: { 'user-agent': BROWSER } });
    const res = await admin('/api/admin/links', {
      method: 'PUT',
      json: {
        links: [
          {
            id: 'instagram',
            label: 'Instagram',
            note: '',
            url: 'https://www.instagram.com/cuadrochicocafe/',
            visible: false,
          },
          { label: 'Tarjeta de lealtad', note: 'Suma visitas', url: 'https://ejemplo.com/tarjeta' },
          { id: 'menu', label: 'Menú', url: 'https://pedidos.cuadrochicocafe.com/menu' },
        ],
      },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as AdminLinksResponse;
    expect(body.links.map((l) => [l.id, l.visible])).toEqual([
      ['instagram', false],
      ['tarjeta-de-lealtad', true],
      ['menu', true],
    ]);
    expect(body.links.find((l) => l.id === 'menu')?.clicksTotal).toBe(1);
    const html = await (await callUrl('https://cuadrochicocafe.com/')).text();
    expect(html).not.toContain('Instagram');
    expect(html).toContain('<a href="/ir/tarjeta-de-lealtad">Tarjeta de lealtad</a>');
    expect(html).toContain('<a class="cta" href="/ir/menu">');
  });

  it('no acepta ligas raras', async () => {
    const res = await admin('/api/admin/links', {
      method: 'PUT',
      json: { links: [{ label: 'Malo', url: 'javascript:alert(1)' }] },
    });
    expect(res.status).toBe(400);
  });
});

const drink = (id: string, name: string, priceCents: number) => ({
  id,
  name,
  priceCents,
  fromPrice: false,
  available: true,
  groups: [],
});
const saveMenu = (menuJson: string) =>
  env.DB.prepare("INSERT INTO pos_menu (id, menu_json, saved_at) VALUES (1, ?, '2026-12-21T15:00:00Z')")
    .bind(menuJson)
    .run();

describe('home: temporada del menú en vivo', () => {
  it('con sección de temporada salen sus bebidas con precio', async () => {
    await saveMenu(
      JSON.stringify({
        menuAt: '2026-12-21T15:00:00Z',
        sections: [
          { id: 's1', name: 'Calientes', items: [drink('i1', 'Latte', 6000)] },
          {
            id: 's2',
            name: 'Temporada',
            items: [drink('i2', 'Matcha jamaica', 8500), drink('i3', 'Ponche frío', 7500)],
          },
        ],
      }),
    );
    const html = await (await callUrl('https://cuadrochicocafe.com/')).text();
    expect(html).toContain('De temporada');
    expect(html).toContain('<span>Matcha jamaica</span><span class="pr">$85</span>');
    expect(html).toContain('<span>Ponche frío</span><span class="pr">$75</span>');
    expect(html).not.toContain('Latte');
  });

  it('sin sección de temporada o sin menú guardado, no sale la parte', async () => {
    expect(await (await callUrl('https://cuadrochicocafe.com/')).text()).not.toContain('De temporada');
    await saveMenu(
      JSON.stringify({
        menuAt: 'x',
        sections: [{ id: 's1', name: 'Frías', items: [drink('i1', 'Cold brew', 6500)] }],
      }),
    );
    const html = await (await callUrl('https://cuadrochicocafe.com/')).text();
    expect(html).not.toContain('De temporada');
    expect(html).toContain('Pedir para recoger');
  });

  it('si el menú guardado está roto, la home sale igual sin esa parte', async () => {
    await saveMenu('esto no es json');
    const res = await callUrl('https://cuadrochicocafe.com/');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('De temporada');
    expect(html).toContain('<a class="cta" href="/ir/menu">');
  });
});

describe('home: estado de hoy', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const at = async (iso: string) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(iso));
    return (await callUrl('https://cuadrochicocafe.com/')).text();
  };

  it('abierto, cerrado y feriado', async () => {
    expect(await at('2026-12-21T16:00:00Z')).toContain('<p class="st on">Abierto hasta las 21:00</p>');
    expect(await at('2026-12-22T03:30:00Z')).toContain('<p class="st">Ya cerramos por hoy</p>');
    expect(await at('2026-12-24T16:00:00Z')).toContain('<p class="st">Hoy cerramos por Nochebuena</p>');
  });
});

describe('home: base de datos caída', () => {
  const broken = {
    prepare() {
      throw new Error('D1 no responde');
    },
    batch() {
      throw new Error('D1 no responde');
    },
  } as unknown as D1Database;

  it('sale la versión mínima con ligas directas, nunca en blanco', async () => {
    const res = await callUrl('https://cuadrochicocafe.com/', {}, testEnv({ DB: broken }));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<a class="cta" href="https://pedidos.test/menu">Pedir para recoger</a>');
    expect(html).toContain('<a class="btn" href="https://pedidos.test/">Cotizar mayoreo</a>');
    expect(html).toContain('Ven a la barra');
    expect(html).not.toContain('/ir/');
    expect(html).not.toContain('De temporada');
  });

  it('/ir/ID sin base de datos regresa a la home en vez de fallar', async () => {
    const res = await callUrl('https://cuadrochicocafe.com/ir/menu', {}, testEnv({ DB: broken }));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/enlaces');
  });
});
