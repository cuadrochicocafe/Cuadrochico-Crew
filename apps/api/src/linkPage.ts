/**
 * Página de enlaces: cuadrochicocafe.com (y /enlaces en cualquier dirección de la app). La lista vive en D1 y la
 * edita un gerente en el admin; /ir/ID cuenta el clic y redirige. Reglas y HTML en core/linkPage.ts.
 */
import {
  type AdminLink,
  type AdminLinksResponse,
  type ApiError,
  addDays,
  assignLinkIds,
  isBotAgent,
  LinksUpdateSchema,
  localDate,
  type PublicLink,
  renderLinksPage,
  todayHoursText,
} from '@cuadrochico/core';
import { type Context, Hono } from 'hono';
import { type AppEnv, type Env, settingsFor } from './env';

type C = Context<AppEnv>;

/** El dominio principal: ahí la raíz es la página de enlaces (en pedidos.… la raíz sigue siendo mayoreo). */
export const LINKS_HOSTS = new Set(['cuadrochicocafe.com']);
const WWW = 'www.cuadrochicocafe.com';

interface LinkRow {
  id: string;
  label: string;
  note: string;
  url: string;
  position: number;
  visible: number;
}

const toPublic = (r: LinkRow): PublicLink => ({ id: r.id, label: r.label, note: r.note, url: r.url });

async function allLinks(db: D1Database): Promise<LinkRow[]> {
  const { results } = await db.prepare('SELECT * FROM links ORDER BY position, id').all<LinkRow>();
  return results;
}

const securityHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=31536000',
  'x-frame-options': 'DENY',
};

/** La página. Si la base de datos falla, una versión mínima con lo esencial (nunca en blanco). */
export async function linksPage(c: C): Promise<Response> {
  const settings = settingsFor(c.env);
  const origin = new URL(c.req.url).origin;
  let links: PublicLink[];
  try {
    links = (await allLinks(c.env.DB)).filter((r) => r.visible).map(toPublic);
  } catch (err) {
    console.error('página de enlaces', err);
    links = [
      { id: 'menu', label: 'Menú y pedidos para recoger', note: '', url: '/menu' },
      { id: 'mayoreo', label: 'Pedidos de mayoreo', note: '', url: '/' },
    ];
  }
  const html = renderLinksPage({
    links,
    origin,
    address: settings.fulfillment.pickup.address,
    today: todayHoursText(new Date(), settings),
  });
  return c.html(html, 200, {
    ...securityHeaders,
    'content-security-policy':
      "default-src 'none'; img-src 'self'; font-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    // Sin caché: un cambio del admin se ve al recargar (la página es una sola consulta chica).
    'cache-control': 'no-cache',
  });
}

export const linkRoutes = new Hono<AppEnv>();

// www. → sin www.
linkRoutes.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  if (url.hostname === WWW) {
    url.hostname = 'cuadrochicocafe.com';
    return c.redirect(url.toString(), 301);
  }
  await next();
});

linkRoutes.get('/enlaces', linksPage);

/** Cuenta el clic (si no parece robot) y manda a la liga. Uno que ya no existe va a la página. */
linkRoutes.get('/ir/:id', async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare('SELECT url FROM links WHERE id = ?').bind(id).first<{ url: string }>();
  if (!row) return c.redirect('/enlaces', 302);
  if (!isBotAgent(c.req.header('user-agent'))) {
    const day = localDate(new Date(), settingsFor(c.env).timezone);
    const count = c.env.DB.prepare(
      `INSERT INTO link_clicks (link_id, day, clicks) VALUES (?, ?, 1)
       ON CONFLICT (link_id, day) DO UPDATE SET clicks = clicks + 1`,
    )
      .bind(id, day)
      .run()
      .catch((err) => console.error('clic de enlace', err));
    try {
      c.executionCtx.waitUntil(count);
    } catch {
      await count;
    }
  }
  return new Response(null, {
    status: 302,
    headers: { location: row.url, 'cache-control': 'no-store', ...securityHeaders },
  });
});

// ---------- Admin (montado bajo /api/admin/links, después del login)

export const adminLinkRoutes = new Hono<AppEnv>();

const fail = (c: C, status: 400 | 403, body: ApiError) => c.json(body, status);

async function adminLinks(env: Env, origin: string): Promise<AdminLinksResponse> {
  const settings = settingsFor(env);
  const today = localDate(new Date(), settings.timezone);
  const since = addDays(today, -6);
  const [rows, clicks] = await Promise.all([
    allLinks(env.DB),
    env.DB.prepare(
      `SELECT link_id, SUM(clicks) AS total, SUM(CASE WHEN day >= ? THEN clicks ELSE 0 END) AS week
       FROM link_clicks GROUP BY link_id`,
    )
      .bind(since)
      .all<{ link_id: string; total: number; week: number }>(),
  ]);
  const byId = new Map(clicks.results.map((r) => [r.link_id, r]));
  const links: AdminLink[] = rows.map((r) => ({
    ...toPublic(r),
    visible: !!r.visible,
    clicks7: byId.get(r.id)?.week ?? 0,
    clicksTotal: byId.get(r.id)?.total ?? 0,
  }));
  return { links, pageUrl: env.LINKS_URL ?? `${origin}/enlaces` };
}

adminLinkRoutes.get('/', async (c) => c.json(await adminLinks(c.env, new URL(c.req.url).origin)));

/** Guarda la lista completa (orden incluido). Solo gerentes. Los clics se quedan con el id. */
adminLinkRoutes.put('/', async (c) => {
  if (c.get('actor').role !== 'manager')
    return fail(c, 403, {
      error: 'forbidden',
      message: 'Solo un gerente puede cambiar la página de enlaces.',
    });
  const parsed = LinksUpdateSchema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success)
    return fail(c, 400, {
      error: 'validation',
      issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
    });
  const links = assignLinkIds(parsed.data.links);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM links'),
    ...links.map((l, i) =>
      c.env.DB.prepare(
        'INSERT INTO links (id, label, note, url, position, visible, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).bind(l.id, l.label, l.note, l.url, i + 1, l.visible ? 1 : 0, now),
    ),
  ]);
  return c.json(await adminLinks(c.env, new URL(c.req.url).origin));
});
