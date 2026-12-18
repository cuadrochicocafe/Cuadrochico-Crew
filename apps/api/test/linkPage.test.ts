import { env } from 'cloudflare:test';
import type { AdminLinksResponse } from '@cuadrochico/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { admin, call, callUrl, STAFF } from './helpers';

const BROWSER =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram';

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM link_clicks'),
    env.DB.prepare('DELETE FROM links'),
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
    expect(html.indexOf('Menú y pedidos para recoger')).toBeLessThan(html.indexOf('Instagram'));
    expect(html).toContain('href="/ir/menu"');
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
    expect(html.indexOf('Tarjeta de lealtad')).toBeLessThan(html.indexOf('>Menú<'));
  });

  it('no acepta ligas raras', async () => {
    const res = await admin('/api/admin/links', {
      method: 'PUT',
      json: { links: [{ label: 'Malo', url: 'javascript:alert(1)' }] },
    });
    expect(res.status).toBe(400);
  });
});
