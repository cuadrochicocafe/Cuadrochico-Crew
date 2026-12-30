/**
 * Home de cuadrochicocafe.com (antes página de enlaces). Los enlaces los arma un gerente en el admin (agregar,
 * quitar, ordenar, esconder) y cada clic se cuenta al pasar por /ir/ID; la home los acomoda en su lugar (pedir,
 * mayoreo, cómo llegar, lealtad, redes). Se arma en el servidor (sin JavaScript), para que abra rápido en el
 * navegador de Instagram con señal débil.
 */
import { z } from 'zod';
import { formatMXN } from './pricing';
import type { PublicItem, PublicMenu } from './publicMenu';
import { closedHoliday, localDate, weekdayOf, zonedToUtc } from './schedule';
import type { Settings, Weekday } from './schema';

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

/** Estado de hoy: abierto, abre más tarde, cerrado o feriado, con el texto para la página. */
export type OpenState = 'open' | 'later' | 'closed' | 'holiday';
export interface TodayStatus {
  state: OpenState;
  text: string;
}

const hhmm = (t: string) => t.replace(/^0(\d)/, '$1');

/** Horario del local (el de Google) si está en la configuración; si no, el de pick-up. */
export const storeHoursOf = (settings: Settings): Settings['hours'] => settings.storeHours ?? settings.hours;

/**
 * El horario de hoy en palabras y según la hora: «Hoy abrimos de 8:00 a 21:00» antes de abrir, «Abierto hasta las
 * 21:00» mientras está abierto, «Ya cerramos por hoy» después, o el feriado.
 */
export function todayStatus(now: Date, settings: Settings): TodayStatus {
  const date = localDate(now, settings.timezone);
  const holiday = closedHoliday(date, settings);
  if (holiday) return { state: 'holiday', text: `Hoy cerramos por ${holiday}` };
  const windows = settings.closedDates.includes(date) ? [] : (storeHoursOf(settings)[weekdayOf(date)] ?? []);
  if (!windows.length) return { state: 'closed', text: 'Hoy no abrimos' };
  const at = (t: string) => zonedToUtc(date, t, settings.timezone).getTime();
  const t = now.getTime();
  const open = windows.find(([a, b]) => t >= at(a) && t < at(b));
  if (open) return { state: 'open', text: `Abierto hasta las ${hhmm(open[1])}` };
  const next = windows.find(([a]) => t < at(a));
  if (!next) return { state: 'closed', text: 'Ya cerramos por hoy' };
  if (next !== windows[0]) return { state: 'later', text: `Volvemos a las ${hhmm(next[0])}` };
  return {
    state: 'later',
    text: `Hoy abrimos ${windows.map(([a, b]) => `de ${hhmm(a)} a ${hhmm(b)}`).join(' y ')}`,
  };
}

export function todayHoursText(now: Date, settings: Settings): string {
  return todayStatus(now, settings).text;
}

const WEEK: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY: Record<Weekday, string> = {
  mon: 'lunes',
  tue: 'martes',
  wed: 'miércoles',
  thu: 'jueves',
  fri: 'viernes',
  sat: 'sábado',
  sun: 'domingo',
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** El horario de la semana, juntando los días seguidos iguales: «Lunes a viernes · 8:00 a 21:00». */
export function weekHours(settings: Settings): { days: string; hours: string }[] {
  const week = storeHoursOf(settings);
  const out: { days: string; hours: string }[] = [];
  let start = 0;
  for (let i = 1; i <= WEEK.length; i++) {
    const key = (d: Weekday | undefined) => JSON.stringify(d ? (week[d] ?? []) : null);
    if (i < WEEK.length && key(WEEK[i]) === key(WEEK[start])) continue;
    const first = WEEK[start] as Weekday;
    const last = WEEK[i - 1] as Weekday;
    const n = i - start;
    const days =
      n === 1 ? DAY[first] : n === 2 ? `${DAY[first]} y ${DAY[last]}` : `${DAY[first]} a ${DAY[last]}`;
    const w = week[first] ?? [];
    out.push({
      days: cap(days),
      hours: w.length ? w.map(([a, b]) => `${hhmm(a)} a ${hhmm(b)}`).join(' y ') : 'Cerrado',
    });
    start = i;
  }
  return out;
}

/**
 * Las bebidas de temporada del menú en vivo: la sección del POS cuyo nombre dice «temporada». null si no hay
 * menú, no hay sección o está vacía (la home no muestra la parte).
 */
export function seasonDrinks(menu: PublicMenu | null | undefined, max = 8): PublicItem[] | null {
  if (!menu) return null;
  const plain = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const items = menu.sections.find((s) => plain(s.name).includes('temporada'))?.items ?? [];
  return items.length ? items.slice(0, max) : null;
}

export interface HomePageInput {
  links: readonly PublicLink[];
  /** La base de datos falló: las ligas van directas, sin pasar por /ir/ID. */
  direct?: boolean;
  /** Dirección pública de la home (vista previa y canónica), sin diagonal final. */
  origin: string;
  /** Dirección de la app de pedidos (/menu y mayoreo), sin diagonal final. */
  appUrl: string;
  settings: Settings;
  now: Date;
  season: readonly PublicItem[] | null;
}

/** Qué enlace del admin va en cada lugar de la home; los que no tienen lugar salen en la lista de la visita. */
export function homeSlots(links: readonly PublicLink[]) {
  const kind = (l: PublicLink) => linkIcon(l.url, l.label);
  const take = (k: LinkIcon) => links.find((l) => kind(l) === k);
  const order = take('menu');
  const bulk = take('bulk');
  const maps = take('maps');
  const card = take('card');
  const social = links.filter((l) => SOCIAL.includes(kind(l)));
  const placed = new Set([order, bulk, maps, card, ...social]);
  return { order, bulk, maps, card, social, more: links.filter((l) => !placed.has(l)) };
}

/** Las redes van como texto al pie. */
const SOCIAL: readonly LinkIcon[] = ['instagram', 'tiktok', 'facebook'];

const SCHEMA_DAYS: Record<Weekday, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

/** Datos estructurados de cafetería (schema.org) para buscadores y mapas. */
function cafeJsonLd(input: HomePageInput, social: readonly PublicLink[]): string {
  const { settings, origin, appUrl } = input;
  const pickup = settings.fulfillment.pickup;
  const parts = pickup.address.split(/,\s*/);
  const city = parts.findIndex((p) => /monterrey/i.test(p));
  const data = {
    '@context': 'https://schema.org',
    '@type': 'CafeOrCoffeeShop',
    name: 'Cuadrochico',
    alternateName: 'Cuadrochico · Barra de café',
    url: `${origin}/`,
    image: `${origin}/home/vista-previa.jpg`,
    logo: `${origin}/logo_cuadrochico.svg`,
    servesCuisine: 'Café',
    hasMenu: `${appUrl}/menu`,
    address: {
      '@type': 'PostalAddress',
      streetAddress: (city > 0 ? parts.slice(0, city) : parts).join(', '),
      addressLocality: 'Monterrey',
      addressRegion: 'N.L.',
      addressCountry: 'MX',
    },
    ...(pickup.mapsUrl ? { hasMap: pickup.mapsUrl } : {}),
    openingHoursSpecification: WEEK.flatMap((d) =>
      (storeHoursOf(settings)[d] ?? []).map(([opens, closes]) => ({
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: SCHEMA_DAYS[d],
        opens,
        closes,
      })),
    ),
    ...(social.length ? { sameAs: social.map((l) => l.url) } : {}),
  };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

const W = (src: string, sizes: readonly number[]) =>
  sizes.map((w) => `/home/${src}-${w}.webp ${w}w`).join(', ');

/**
 * HTML de la home de cuadrochicocafe.com: «la barra azul». Todo se sirve sobre el azul de la barra; el botón
 * de pedir va arriba; abajo, en concreto, lo de temporada (del menú en vivo), mayoreo con los descuentos de la
 * configuración y la visita. Sin JavaScript; cada enlace del admin pasa por /ir/ID para contar el clic.
 */
export function renderHomePage(input: HomePageInput): string {
  const { links, direct, origin, appUrl, settings, now, season } = input;
  const slots = homeSlots(links);
  const href = (l: PublicLink) => (direct ? esc(l.url) : `/ir/${esc(encodeURIComponent(l.id))}`);
  const orderHref = slots.order ? href(slots.order) : esc(`${appUrl}/menu`);
  const bulkHref = slots.bulk ? href(slots.bulk) : esc(`${appUrl}/`);
  const mapsHref = slots.maps ? href(slots.maps) : esc(settings.fulfillment.pickup.mapsUrl);
  const status = todayStatus(now, settings);
  const address = settings.fulfillment.pickup.address;
  const street = address.split(/,\s*/).slice(0, 2).join(', ');
  const title = 'Cuadrochico · Barra de café en Monterrey';
  const desc =
    'Barra de café en Av. Fundadores, Monterrey. Pide en línea y recoge en la barra. Las frías para llevar te las sellamos en lata.';
  const tiers = [...settings.discountTiers].sort((a, b) => a.minDrinks - b.minDrinks);
  const delivery = settings.fulfillment.delivery.enabled;

  const seasonHtml = season?.length
    ? `<section class="p temp" aria-labelledby="t-temp">
<h2 id="t-temp">De temporada</h2>
<ul>${season
        .map(
          (i) =>
            `<li${i.available ? '' : ' class="off"'}><span>${esc(i.name)}${i.available ? '' : ' <em>Se acabó por hoy</em>'}</span><span class="pr">${i.fromPrice ? 'desde ' : ''}${esc(formatMXN(i.priceCents))}</span></li>`,
        )
        .join('')}</ul>
<a class="lnk" href="${orderHref}">Pedir una para recoger</a>
</section>`
    : '';

  const tiersHtml = tiers.length
    ? `<dl class="tiers">${tiers
        .map((t) => `<div><dt>${t.minDrinks}+</dt><dd>bebidas<br>${t.percent} % menos</dd></div>`)
        .join('')}</dl>`
    : '';

  const goLinks = [
    `<li><a href="${mapsHref}">${esc(slots.maps?.label ?? 'Cómo llegar')}</a></li>`,
    ...[slots.card, ...slots.more]
      .filter((l): l is PublicLink => !!l)
      .map(
        (l) =>
          `<li><a href="${href(l)}">${esc(l.label)}</a>${l.note ? `<span>${esc(l.note)}</span>` : ''}</li>`,
      ),
  ].join('');
  const socials = slots.social.map((l) => `<a href="${href(l)}">${esc(l.label)}</a>`).join('');

  return `<!doctype html>
<html lang="es-MX">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0662d6">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(origin)}/">
<meta property="og:type" content="website">
<meta property="og:locale" content="es_MX">
<meta property="og:site_name" content="Cuadrochico">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(origin)}/">
<meta property="og:image" content="${esc(origin)}/home/vista-previa.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Cuatro latas de Cuadrochico sobre la barra azul">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/logo_vaso.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/outfit-600.woff2" as="font" type="font/woff2" crossorigin>
<script type="application/ld+json">${cafeJsonLd(input, slots.social)}</script>
<style>
@font-face{font-family:O;src:url(/fonts/outfit-400.woff2) format("woff2");font-weight:400;font-display:swap}
@font-face{font-family:O;src:url(/fonts/outfit-600.woff2) format("woff2");font-weight:600;font-display:swap}
:root{--azul:#0662d6;--naranja:#f0641e;--marino:#13293d;--concreto:#dcdad5;--gris:#3e4c59;--luz:#ffe9a8}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--azul);color:#fff;font:400 1.0625rem/1.5 O,system-ui,-apple-system,"Segoe UI",sans-serif}
h1,h2,p,ul,dl,dd,figure{margin:0}
a{color:inherit;text-underline-offset:.22em;text-decoration-thickness:1px}
a:focus-visible{outline:3px solid currentColor;outline-offset:3px}
.cta:focus-visible{outline-color:#fff}
.btn:focus-visible{outline-color:var(--marino)}
img{display:block;max-width:100%;height:auto}
.side{padding:1.25rem 1.25rem 1.75rem}
.wm{width:100%;filter:brightness(0) invert(1)}
.sub{margin-top:.75rem}
.st{display:inline-block;align-self:flex-start;margin-top:1.25rem;padding:.3rem .75rem;border:2px solid #fff;font-weight:600}
.st.on{background:var(--luz);border-color:var(--luz);color:var(--marino)}
.cta{display:flex;align-items:center;justify-content:center;min-height:3.5rem;margin-top:1rem;padding:.75rem 1rem;background:var(--naranja);color:var(--marino);font-size:1.25rem;font-weight:600;text-decoration:none}
.cta:hover{background:#ff7a33}
.cta-n{margin-top:.6rem}
.lata{padding:1.5rem 1.25rem 2.75rem}
.lata h2{max-width:16ch;font-size:clamp(2rem,9vw,3.6rem);font-weight:600;line-height:1.04;letter-spacing:-.015em}
.lata p{max-width:32rem;margin-top:.9rem}
.paper{background:var(--concreto);color:var(--marino)}
.p{padding:2.5rem 1.25rem}
.p+.p{border-top:2px solid var(--marino)}
.p h2{font-size:1.9rem;font-weight:600;line-height:1.1}
.temp ul{max-width:44rem;list-style:none;padding:0;margin-top:1rem;border-top:1px solid var(--marino)}
.temp li{display:flex;justify-content:space-between;gap:1rem;padding:.75rem 0;border-bottom:1px solid #a3a09a}
.temp .pr{font-weight:600;white-space:nowrap}
.temp .off{color:var(--gris)}
.temp em{display:block;font-style:normal;font-size:.9rem}
.lnk{display:inline-flex;align-items:center;min-height:2.75rem;margin-top:.5rem;font-weight:600}
.evt p{max-width:34rem;margin-top:.75rem}
.tiers{display:grid;grid-template-columns:repeat(auto-fit,minmax(5.5rem,1fr));margin-top:1.25rem;border-top:2px solid var(--marino)}
.tiers div{padding:.75rem .75rem .25rem 0}
.tiers dt{font-size:2.4rem;font-weight:600;line-height:1}
.tiers dd{margin-top:.3rem;font-size:.95rem;line-height:1.3}
.btn{display:inline-flex;align-items:center;min-height:3rem;margin-top:1.5rem;padding:.7rem 1.4rem;background:var(--marino);color:#fff;font-weight:600;text-decoration:none}
.btn:hover{background:#1f3d59}
.evt figure,.visit figure{margin-top:2rem}
.visit address{margin-top:.75rem;font-style:normal}
.hrs{margin-top:1rem}
.hrs div{display:flex;flex-wrap:wrap;gap:0 .75rem}
.hrs dt{font-weight:600}
.go{list-style:none;padding:0;margin-top:1rem}
.go li{border-top:1px solid #a3a09a}
.go li:last-child{border-bottom:1px solid #a3a09a}
.go a{display:inline-flex;align-items:center;min-height:2.9rem;font-weight:600}
.go span{display:block;margin-top:-.45rem;padding-bottom:.6rem;color:var(--gris);font-size:.95rem}
.soc{display:flex;gap:1.5rem;margin-top:1.25rem}
.soc a{display:inline-flex;align-items:center;min-height:2.75rem;font-weight:600}
.ft{display:flex;align-items:center;gap:1rem;padding:1.5rem 1.25rem 2.25rem;font-size:.95rem}
.ft img{width:3rem;flex:none}
@media (min-width:40em){
.side,.lata,.p,.ft{padding-left:2.5rem;padding-right:2.5rem}
.side{padding-top:2rem}
.cta{max-width:26rem}
.evt,.visit{display:grid;grid-template-columns:3fr 2fr;gap:2.5rem;align-items:start}
.evt figure,.visit figure{margin-top:0}
.visit figure{order:-1}
.visit{grid-template-columns:2fr 3fr}
}
@media (min-width:64em){
.wrap{display:grid;grid-template-columns:minmax(24rem,5fr) 7fr}
.side{position:sticky;top:0;display:flex;flex-direction:column;justify-content:center;height:100vh;padding:3rem}
.lata{padding:2.25rem 3.5rem 3.5rem}
.p,.ft{padding-left:3.5rem;padding-right:3.5rem}
.p{padding-top:3.5rem;padding-bottom:3.5rem}
}
@media (prefers-reduced-motion:no-preference){.cta,.btn{transition:background-color .15s}}
</style>
</head>
<body>
<div class="wrap">
<header class="side">
<h1><img class="wm" src="/logo_cuadrochico.svg" alt="Cuadrochico" width="954" height="248"></h1>
<p class="sub">${esc(street)}</p>
<p class="st${status.state === 'open' ? ' on' : ''}">${esc(status.text)}</p>
<a class="cta" href="${orderHref}">Pedir para recoger</a>
<p class="cta-n">${esc(slots.order?.note || 'Pide en línea y pasa por ella a la barra.')}</p>
</header>
<main>
<figure class="hero"><img src="/home/latas-800.webp" srcset="${W('latas', [480, 800, 1200])}" sizes="(min-width:64em) 58vw, 100vw" width="1200" height="1032" alt="Cuatro latas de Cuadrochico, rosa, cobre, verde y azul, paradas sobre la barra azul" fetchpriority="high"></figure>
<section class="lata" aria-labelledby="t-lata">
<h2 id="t-lata">Las frías para llevar te las sellamos en lata, aquí en la barra.</h2>
<p>La preparamos, la cerramos aquí mismo y te la llevas sin que se te derrame en el camino.</p>
</section>
<div class="paper">
${seasonHtml}
<section class="p evt" aria-labelledby="t-evt">
<div>
<h2 id="t-evt">Para tu evento</h2>
<p>Desde ${settings.minDrinks} bebidas para la oficina o una fiesta. ${delivery ? 'Pasas por ellas o te las llevamos.' : 'Las apartas en línea y pasas por ellas.'}</p>
${tiersHtml}
<a class="btn" href="${bulkHref}">Cotizar mayoreo</a>
</div>
<figure><img src="/home/charola-480.webp" srcset="${W('charola', [480, 900])}" sizes="(min-width:64em) 24vw, (min-width:40em) 36vw, 100vw" width="900" height="800" alt="Una charola de cartón con cuatro latas de Cuadrochico" loading="lazy" decoding="async"></figure>
</section>
<section class="p visit" aria-labelledby="t-visit">
<div>
<h2 id="t-visit">Ven a la barra</h2>
<address>${esc(address)}</address>
<dl class="hrs">${weekHours(settings)
    .map((h) => `<div><dt>${esc(h.days)}</dt><dd>${esc(h.hours)}</dd></div>`)
    .join('')}</dl>
<ul class="go">${goLinks}</ul>
${socials ? `<p class="soc">${socials}</p>` : ''}
</div>
<figure><img src="/home/fachada-480.webp" srcset="${W('fachada', [480, 800])}" sizes="(min-width:64em) 20vw, (min-width:40em) 30vw, 100vw" width="800" height="907" alt="La fachada del local 04 con el rótulo de Cuadrochico encendido; afuera, un cliente trabaja en una silla de campamento azul" loading="lazy" decoding="async"></figure>
</section>
<footer class="ft"><img src="/logo_vaso.svg" alt="" width="48" height="62" loading="lazy"><p>Cuadrochico · Barra de café en Monterrey</p></footer>
</div>
</main>
</div>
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
