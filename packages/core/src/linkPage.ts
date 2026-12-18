/**
 * Página de enlaces (cuadrochicocafe.com), como Beacons o Linktree pero nuestra: un gerente la arma en el admin
 * (agregar, quitar, ordenar, esconder) y cada clic se cuenta al pasar por /ir/ID. La página se arma en el
 * servidor (sin JavaScript), para que abra rápido en el navegador de Instagram con señal débil.
 */
import { z } from 'zod';
import { closedHoliday, localDate, weekdayOf, zonedToUtc } from './schedule';
import type { Settings } from './schema';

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
  /** «Hoy abrimos de 8:00 a 21:00», «Hoy cerramos»… (null si no se sabe). */
  today: string | null;
}

/** Las redes van como texto al pie, no como botones grandes. */
const SOCIAL: readonly LinkIcon[] = ['instagram', 'tiktok', 'facebook'];

const hhmm = (t: string) => t.replace(/^0(\d)/, '$1');

/**
 * El horario de hoy para la página, en palabras y según la hora: «Hoy abrimos de 8:00 a 21:00» antes de abrir,
 * «Abierto hasta las 21:00» mientras está abierto, «Ya cerramos por hoy» después.
 */
export function todayHoursText(now: Date, settings: Settings): string {
  const date = localDate(now, settings.timezone);
  const holiday = closedHoliday(date, settings);
  if (holiday) return `Hoy cerramos por ${holiday}`;
  const windows = settings.closedDates.includes(date) ? [] : (settings.hours[weekdayOf(date)] ?? []);
  if (!windows.length) return 'Hoy no abrimos';
  const at = (t: string) => zonedToUtc(date, t, settings.timezone).getTime();
  const t = now.getTime();
  const open = windows.find(([a, b]) => t >= at(a) && t < at(b));
  if (open) return `Abierto hasta las ${hhmm(open[1])}`;
  const next = windows.find(([a]) => t < at(a));
  if (!next) return 'Ya cerramos por hoy';
  if (next !== windows[0]) return `Volvemos a las ${hhmm(next[0])}`;
  return `Hoy abrimos ${windows.map(([a, b]) => `de ${hhmm(a)} a ${hhmm(b)}`).join(' y ')}`;
}

/**
 * HTML de la página de enlaces: como una carta de café impresa, no como botones de plantilla. El primer enlace va
 * destacado; las redes van como texto al pie. Cada liga pasa por /ir/ID (cuenta el clic y redirige).
 */
export function renderLinksPage({ links, origin, address, today }: LinksPageInput): string {
  const title = 'Cuadrochico · Barra de café en Monterrey';
  const desc = 'Menú y pedidos para recoger, pedidos de mayoreo, cómo llegar y redes de Cuadrochico.';
  const href = (l: PublicLink) => `/ir/${esc(encodeURIComponent(l.id))}`;
  const social = links.filter((l) => SOCIAL.includes(linkIcon(l.url, l.label)));
  const main = links.filter((l) => !social.includes(l));
  const [first, ...rest] = main;
  const row = (l: PublicLink, cls: string) =>
    `<li><a class="${cls}" href="${href(l)}"><span class="l">${esc(l.label)}</span>${l.note ? `<span class="n">${esc(l.note)}</span>` : ''}<span class="a" aria-hidden="true">→</span></a></li>`;
  const list = [first ? row(first, 'r f') : '', ...rest.map((l) => row(l, 'r'))].join('');
  const socials = social
    .map((l) => `<a href="${href(l)}">${esc(l.label)}</a>`)
    .join('<span aria-hidden="true"> · </span>');
  return `<!doctype html>
<html lang="es-MX">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#f6f2ea">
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
<link rel="preload" href="/fonts/playfair-700.woff2" as="font" type="font/woff2" crossorigin>
<style>
@font-face{font-family:P;src:url(/fonts/playfair-700.woff2) format("woff2");font-weight:700;font-display:swap}
@font-face{font-family:O;src:url(/fonts/outfit-400.woff2) format("woff2");font-weight:400;font-display:swap}
@font-face{font-family:O;src:url(/fonts/outfit-600.woff2) format("woff2");font-weight:600;font-display:swap}
@font-face{font-family:C;src:url(/fonts/caveat-600.woff2) format("woff2");font-weight:600;font-display:swap}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#f6f2ea;color:#13293d;font:400 16px/1.45 O,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:28rem;margin:0 auto;padding:2.75rem 1.5rem 2.5rem}
header{text-align:center;margin-bottom:2rem}
.logo{display:block;width:196px;height:auto;margin:0 auto}
.k{margin:.9rem 0 0;font-size:.72rem;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:#4a5a6a}
.h{display:inline-block;margin:.6rem 0 0;font:600 1.45rem/1.1 C,"Comic Sans MS",cursive;color:#b4501c;transform:rotate(-1.5deg)}
ul{list-style:none;margin:0;padding:0;border-top:1px solid #cfc5b3}
li{border-bottom:1px solid #cfc5b3}
.r{display:grid;grid-template-columns:1fr auto;column-gap:1rem;padding:1.05rem .1rem;color:inherit;text-decoration:none}
.l{font:700 1.3rem/1.2 P,Georgia,serif}
.n{grid-column:1;margin-top:.2rem;font-size:.92rem;color:#4a5a6a}
.a{grid-column:2;grid-row:1/span 2;align-self:center;font-size:1.25rem;color:#b4501c;transition:transform .15s}
.r:active .a,.r:hover .a{transform:translateX(3px)}
.f{margin:0 -1.5rem;padding:1.35rem 1.5rem;background:#13293d;color:#f6f2ea}
.f .n{color:#d9d3c7}
.f .a{color:#f0a26f}
li:has(.f){border-bottom:0}
ul:has(.f){border-top:0}
a:focus-visible{outline:3px solid #d2652d;outline-offset:-3px}
.s{margin:1.75rem 0 0;text-align:center;font-weight:600}
.s a{color:#13293d;text-underline-offset:3px}
footer{display:flex;gap:.85rem;align-items:center;margin-top:2.25rem;font-size:.88rem;color:#4a5a6a}
footer img{flex:none}
</style>
</head>
<body>
<main>
<header>
<img class="logo" src="/logo_cuadrochico.svg" alt="Cuadrochico, barra de café" width="196" height="51">
<p class="k">Café de especialidad · Monterrey</p>
${today ? `<p class="h">${esc(today)}</p>` : ''}
</header>
<ul>${list}</ul>
${socials ? `<p class="s">${socials}</p>` : ''}
<footer><img src="/logo_vaso.svg" alt="" width="34" height="44"><span>${esc(address)}</span></footer>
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
