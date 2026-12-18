/**
 * Página de enlaces (cuadrochicocafe.com), como Beacons o Linktree pero nuestra: un gerente la arma en el admin
 * (agregar, quitar, ordenar, esconder) y cada clic se cuenta al pasar por /ir/ID. La página se arma en el
 * servidor (sin JavaScript), para que abra rápido en el navegador de Instagram con señal débil.
 */
import { z } from 'zod';

/** Enlaces en la página, como máximo. */
export const MAX_LINKS = 30;

const safeUrl = z
  .string()
  .trim()
  .max(500)
  .refine((u) => {
    try {
      const p = new URL(u).protocol;
      return p === 'https:' || p === 'http:' || p === 'mailto:' || p === 'tel:';
    } catch {
      return false;
    }
  }, 'liga no válida (empieza con https://)');

export const LinkInputSchema = z.object({
  /** Se conserva al editar (los clics van con el id). Uno nuevo lo pone el servidor. */
  id: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .optional(),
  label: z.string().trim().min(1, 'falta el texto').max(60),
  note: z.string().trim().max(90).default(''),
  url: safeUrl,
  visible: z.boolean().default(true),
});
export type LinkInput = z.infer<typeof LinkInputSchema>;

export const LinksUpdateSchema = z.object({
  links: z.array(LinkInputSchema).max(MAX_LINKS, `hasta ${MAX_LINKS} enlaces`),
});

export interface PublicLink {
  id: string;
  label: string;
  note: string;
  url: string;
}

export type LinkIcon =
  | 'instagram'
  | 'tiktok'
  | 'whatsapp'
  | 'facebook'
  | 'maps'
  | 'menu'
  | 'bulk'
  | 'card'
  | 'mail'
  | 'phone'
  | 'link';

/** El ícono sale solo de la liga o del texto (no hay que elegirlo en el admin). */
export function linkIcon(url: string, label = ''): LinkIcon {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'link';
  }
  if (u.protocol === 'mailto:') return 'mail';
  if (u.protocol === 'tel:') return 'phone';
  const host = u.hostname.replace(/^www\./, '');
  if (host.endsWith('instagram.com')) return 'instagram';
  if (host.endsWith('tiktok.com')) return 'tiktok';
  if (host === 'wa.me' || host.endsWith('whatsapp.com')) return 'whatsapp';
  if (host.endsWith('facebook.com')) return 'facebook';
  if (host === 'maps.app.goo.gl' || u.pathname.startsWith('/maps') || host.startsWith('maps.')) return 'maps';
  if (/menú|menu/i.test(label) || u.pathname === '/menu') return 'menu';
  if (/mayoreo|evento/i.test(label)) return 'bulk';
  if (/lealtad|tarjeta|loyalty|wallet/i.test(label)) return 'card';
  return 'link';
}

/** Un id corto y legible a partir del texto («Menú y pick-up» → «menu-y-pick-up»), único en la lista. */
export function linkId(label: string, taken: ReadonlySet<string>): string {
  const base =
    label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'enlace';
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** Ids para los nuevos y sin repetir (si llegan dos iguales, el segundo se vuelve nuevo). */
export function assignLinkIds(links: readonly LinkInput[]): (LinkInput & { id: string })[] {
  const taken = new Set<string>();
  return links.map((l) => {
    const id = l.id && !taken.has(l.id) ? l.id : linkId(l.label, taken);
    taken.add(id);
    return { ...l, id };
  });
}

/** Clics que parecen de robots (vista previa de Instagram, WhatsApp, buscadores): no se cuentan. */
export function isBotAgent(ua: string | null | undefined): boolean {
  return (
    !ua || /bot|crawl|spider|preview|facebookexternalhit|whatsapp|slurp|curl|wget|python|headless/i.test(ua)
  );
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

const ICONS: Record<LinkIcon, string> = {
  instagram:
    '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/>',
  tiktok: '<path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5"/><path d="M14 3c.5 2.8 2.3 4.5 5 4.8"/>',
  whatsapp:
    '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9 9.5c.3 2 2.5 4.2 4.5 4.5l1-1.2 1.8.8c-.2 1.1-1 1.7-2 1.7-3 0-6.3-3.3-6.3-6.3 0-1 .6-1.8 1.7-2l.8 1.8z"/>',
  facebook:
    '<path d="M14 21v-8h3l.5-3.5H14V7.8c0-1 .4-1.8 1.8-1.8h1.8V3a20 20 0 0 0-2.6-.2c-2.6 0-4.3 1.6-4.3 4.5v2.2H8V13h2.7v8"/>',
  maps: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  menu: '<path d="M5 8h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 9.5h1.5a2.3 2.3 0 0 1 0 4.6H16"/><path d="M8 3.5c0 1-.8 1.2-.8 2.2M11 3.5c0 1-.8 1.2-.8 2.2"/>',
  bulk: '<path d="M4 9h16l-1.5 11h-13z"/><path d="M8 9V6a4 4 0 0 1 8 0v3"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18"/><path d="M7 15h4"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5l8.5 6.5 8.5-6.5"/>',
  phone:
    '<path d="M5 4h3.5l1.5 4-2 1.3a11 11 0 0 0 6.7 6.7L16 14l4 1.5V19a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  link: '<path d="M10 14l4-4"/><path d="M8.5 11.5l-2 2a3.5 3.5 0 0 0 5 5l2-2"/><path d="M15.5 12.5l2-2a3.5 3.5 0 0 0-5-5l-2 2"/>',
};

const icon = (k: LinkIcon) =>
  `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>`;

export interface LinksPageInput {
  links: readonly PublicLink[];
  /** Origen público de la página (para la vista previa al compartir), sin diagonal final. */
  origin: string;
  address: string;
}

/** HTML de la página de enlaces. Cada botón pasa por /ir/ID (cuenta el clic y redirige). */
export function renderLinksPage({ links, origin, address }: LinksPageInput): string {
  const title = 'Cuadrochico · Café de especialidad en Monterrey';
  const desc = 'Menú, pedidos para recoger, pedidos de mayoreo, ubicación y redes de Cuadrochico.';
  const items = links
    .map(
      (l) =>
        `<li><a class="b" href="/ir/${esc(encodeURIComponent(l.id))}" rel="noopener">${icon(linkIcon(l.url, l.label))}<span class="t"><span class="l">${esc(l.label)}</span>${l.note ? `<span class="n">${esc(l.note)}</span>` : ''}</span></a></li>`,
    )
    .join('');
  return `<!doctype html>
<html lang="es-MX">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#13293D">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:locale" content="es_MX">
<meta property="og:site_name" content="Cuadrochico">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(origin)}/">
<meta property="og:image" content="${esc(origin)}/vista-previa.png">
<meta name="twitter:card" content="summary">
<link rel="icon" href="/logo_vaso.svg" type="image/svg+xml">
<style>
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;background:#f6f2ea;color:#13293d;font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:30rem;margin:0 auto;padding:2.5rem 1.25rem 2rem;text-align:center}
.logo{display:block;width:180px;height:auto;margin:0 auto .5rem}
.tag{margin:0 0 1.75rem;color:#4a5a6a}
ul{list-style:none;margin:0;padding:0;display:grid;gap:.75rem}
.b{display:flex;align-items:center;gap:.85rem;min-height:3.5rem;padding:.7rem 1rem;border:1.5px solid #13293d;border-radius:16px;background:#fffdf8;color:#13293d;text-decoration:none;text-align:left;box-shadow:0 1px 2px rgb(19 41 61/.06),0 6px 20px rgb(19 41 61/.08)}
.b:active{transform:scale(.99)}
.b:focus-visible{outline:3px solid #d2652d;outline-offset:2px}
.i{flex:none;width:1.5rem;height:1.5rem;color:#d2652d}
.t{display:flex;flex-direction:column;min-width:0}
.l{font-weight:600}
.n{font-size:.88rem;color:#4a5a6a}
footer{margin-top:2rem;font-size:.85rem;color:#4a5a6a}
</style>
</head>
<body>
<main>
<img class="logo" src="/logo_cuadrochico.svg" alt="Cuadrochico" width="180" height="47">
<p class="tag">Café de especialidad · Monterrey</p>
<ul>${items}</ul>
<footer>${esc(address)}</footer>
</main>
</body>
</html>`;
}

// ---------- Admin

/** GET /api/admin/links y respuesta de PUT: todos, con sus clics. */
export interface AdminLink extends PublicLink {
  visible: boolean;
  /** Clics de los últimos 7 días (hoy incluido) y de siempre. */
  clicks7: number;
  clicksTotal: number;
}

export interface AdminLinksResponse {
  links: AdminLink[];
  /** Dirección de la página, para abrirla desde el admin. */
  pageUrl: string;
}
