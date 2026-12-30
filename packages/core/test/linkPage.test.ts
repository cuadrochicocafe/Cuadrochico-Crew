import { describe, expect, it } from 'vitest';
import {
  assignLinkIds,
  defaultSettings,
  isBotAgent,
  LinksUpdateSchema,
  linkIcon,
  type PublicMenu,
  renderHomePage,
  seasonDrinks,
  todayHoursText,
  todayStatus,
  weekHours,
} from '../src';

const LINKS = [
  {
    id: 'menu',
    label: 'Menú y pedidos para recoger',
    note: 'Pide en línea',
    url: 'https://pedidos.cuadrochicocafe.com/menu',
  },
  { id: 'instagram', label: 'Instagram', note: '', url: 'https://www.instagram.com/cuadrochicocafe/' },
  { id: 'mayoreo', label: 'Pedidos de mayoreo', note: '', url: 'https://pedidos.cuadrochicocafe.com/' },
  {
    id: 'como-llegar',
    label: 'Cómo llegar',
    note: '',
    url: 'https://www.google.com/maps/search/?api=1&query=x',
  },
  {
    id: 'tarjeta-de-lealtad',
    label: 'Tarjeta de lealtad',
    note: 'Suma visitas',
    url: 'https://cuadrochico.motivecard.com/registro',
  },
  { id: 'posada', label: 'Posada 2026', note: '', url: 'https://example.com/posada' },
];
const MON_10AM = new Date('2026-12-21T16:00:00Z');
const home = (over: Partial<Parameters<typeof renderHomePage>[0]> = {}) =>
  renderHomePage({
    links: LINKS,
    origin: 'https://cuadrochicocafe.com',
    appUrl: 'https://pedidos.cuadrochicocafe.com',
    settings: defaultSettings,
    now: MON_10AM,
    season: null,
    ...over,
  });
const item = (name: string, priceCents: number, available = true) => ({
  id: name,
  name,
  priceCents,
  fromPrice: false,
  available,
  groups: [],
});

describe('página de enlaces', () => {
  it('ícono según la liga', () => {
    expect(linkIcon('https://www.instagram.com/cuadrochicocafe/')).toBe('instagram');
    expect(linkIcon('https://www.tiktok.com/@cuadrochicocafe')).toBe('tiktok');
    expect(linkIcon('https://wa.me/5218100000000')).toBe('whatsapp');
    expect(linkIcon('https://www.google.com/maps/search/?api=1&query=x')).toBe('maps');
    expect(linkIcon('https://pedidos.cuadrochicocafe.com/menu')).toBe('menu');
    expect(linkIcon('https://pedidos.cuadrochicocafe.com/')).toBe('link');
    expect(linkIcon('https://pedidos.cuadrochicocafe.com/', 'Pedidos de mayoreo')).toBe('bulk');
    expect(linkIcon('https://ejemplo.com/t', 'Tarjeta de lealtad')).toBe('card');
    expect(linkIcon('mailto:hola@cuadrochicocafe.com')).toBe('mail');
  });

  it('ids legibles y sin repetir', () => {
    const out = assignLinkIds([
      { id: 'menu', label: 'Menú', note: '', url: 'https://a.mx', visible: true },
      { label: 'Menú', note: '', url: 'https://a.mx', visible: true },
      { id: 'menu', label: 'Cómo llegar', note: '', url: 'https://a.mx', visible: true },
    ]);
    expect(out.map((l) => l.id)).toEqual(['menu', 'menu-2', 'como-llegar']);
  });

  it('solo ligas http(s), correo o teléfono', () => {
    const ok = (url: string) => LinksUpdateSchema.safeParse({ links: [{ label: 'x', url }] }).success;
    expect(ok('https://cuadrochicocafe.com')).toBe(true);
    expect(ok('tel:+528100000000')).toBe(true);
    expect(ok('javascript:alert(1)')).toBe(false);
    expect(ok('cuadrochicocafe.com')).toBe(false);
  });

  it('robots fuera del conteo', () => {
    expect(isBotAgent('facebookexternalhit/1.1')).toBe(true);
    expect(isBotAgent('WhatsApp/2.23')).toBe(true);
    expect(isBotAgent(null)).toBe(true);
    expect(isBotAgent('Mozilla/5.0 (iPhone) Instagram 300')).toBe(false);
  });

  it('escapa el texto', () => {
    const html = home({ links: [{ id: 'x', label: '<b>Hola</b>', note: '"y"', url: 'https://a.mx' }] });
    expect(html).toContain('&lt;b&gt;Hola&lt;/b&gt;');
    expect(html).toContain('&quot;y&quot;');
    expect(html).not.toContain('<b>Hola');
  });
});

describe('horario de hoy', () => {
  it('según la hora, con feriados', () => {
    const at = (iso: string) => todayHoursText(new Date(iso), defaultSettings);
    // Lunes 21 de diciembre de 2026 en Monterrey (UTC−6); abre 08:00–21:00.
    expect(at('2026-12-21T13:00:00Z')).toBe('Hoy abrimos de 8:00 a 21:00'); // 07:00
    expect(at('2026-12-21T16:00:00Z')).toBe('Abierto hasta las 21:00'); // 10:00
    expect(at('2026-12-22T03:30:00Z')).toBe('Ya cerramos por hoy'); // 21:30
    expect(at('2026-12-24T16:00:00Z')).toBe('Hoy cerramos por Nochebuena');
  });

  it('estado: abierto, más tarde, cerrado y feriado', () => {
    const at = (iso: string) => todayStatus(new Date(iso), defaultSettings).state;
    expect(at('2026-12-21T16:00:00Z')).toBe('open');
    expect(at('2026-12-21T13:00:00Z')).toBe('later');
    expect(at('2026-12-22T03:30:00Z')).toBe('closed');
    expect(at('2026-12-24T16:00:00Z')).toBe('holiday');
    expect(
      todayStatus(new Date('2026-12-21T16:00:00Z'), { ...defaultSettings, closedDates: ['2026-12-21'] }),
    ).toEqual({
      state: 'closed',
      text: 'Hoy no abrimos',
    });
  });

  it('el horario del local (storeHours) manda en la home; sin él, el de pick-up', () => {
    const storeHours = { ...defaultSettings.hours, sun: [['10:00', '18:00']] as [string, string][] };
    const settings = { ...defaultSettings, storeHours };
    expect(defaultSettings.storeHours?.mon).toEqual([['08:00', '21:00']]); // el de Google
    expect(defaultSettings.storeHours?.sat).toEqual([['09:00', '20:00']]);
    expect(
      todayStatus(new Date('2026-12-27T15:30:00Z'), { ...defaultSettings, storeHours: undefined }).state,
    ).toBe('open');
    expect(weekHours(settings).at(-1)).toEqual({ days: 'Domingo', hours: '10:00 a 18:00' });
    // Domingo 27 de diciembre, 9:30 en Monterrey: pick-up abre 9:00, el local (en esta prueba) a las 10:00.
    const sunday = new Date('2026-12-27T15:30:00Z');
    expect(todayStatus(sunday, settings)).toEqual({ state: 'later', text: 'Hoy abrimos de 10:00 a 18:00' });
    expect(home({ settings })).toContain('"dayOfWeek":"Sunday","opens":"10:00","closes":"18:00"');
  });

  it('horario de la semana juntando días iguales', () => {
    expect(weekHours(defaultSettings)).toEqual([
      { days: 'Lunes a viernes', hours: '8:00 a 21:00' },
      { days: 'Sábado y domingo', hours: '9:00 a 20:00' },
    ]);
    const storeHours = { ...defaultSettings.hours, wed: [] as [string, string][] };
    expect(weekHours({ ...defaultSettings, storeHours }).map((h) => `${h.days} ${h.hours}`)).toEqual([
      'Lunes y martes 8:00 a 21:00',
      'Miércoles Cerrado',
      'Jueves y viernes 8:00 a 21:00',
      'Sábado y domingo 9:00 a 20:00',
    ]);
  });
});

describe('home', () => {
  it('cada enlace en su lugar y por /ir/ID; los que sobran salen en la visita', () => {
    const html = home();
    expect(html).toContain('<a class="cta" href="/ir/menu">Pedir para recoger</a>');
    expect(html).toContain('<p class="cta-n">Pide en línea</p>');
    expect(html).toContain('<a class="btn" href="/ir/mayoreo">Cotizar mayoreo</a>');
    expect(html).toContain('<a href="/ir/como-llegar">Cómo llegar</a>');
    expect(html).toContain(
      '<a href="/ir/tarjeta-de-lealtad">Tarjeta de lealtad</a><span>Suma visitas</span>',
    );
    expect(html).toContain('<a href="/ir/posada">Posada 2026</a>');
    expect(html).toContain('<p class="soc"><a href="/ir/instagram">Instagram</a></p>');
    expect(html).not.toMatch(/href="https:\/\/(pedidos|www\.instagram)/);
    // Nada de la app interna ni del admin.
    expect(html).not.toMatch(/admin|github\.io/);
  });

  it('si esconden el menú o mayoreo en el admin, los botones siguen con liga directa', () => {
    const html = home({ links: [] });
    expect(html).toContain('<a class="cta" href="https://pedidos.cuadrochicocafe.com/menu">');
    expect(html).toContain('<a class="btn" href="https://pedidos.cuadrochicocafe.com/">');
    expect(html).toContain(`href="${defaultSettings.fulfillment.pickup.mapsUrl}">Cómo llegar`);
  });

  it('sin base de datos: ligas directas, sin /ir/', () => {
    const html = home({ direct: true });
    expect(html).toContain('<a class="cta" href="https://pedidos.cuadrochicocafe.com/menu">');
    expect(html).not.toContain('/ir/');
  });

  it('estado de hoy: encendido solo cuando está abierto', () => {
    expect(home()).toContain('<p class="st on">Abierto hasta las 21:00</p>');
    expect(home({ now: new Date('2026-12-22T03:30:00Z') })).toContain(
      '<p class="st">Ya cerramos por hoy</p>',
    );
    expect(home({ now: new Date('2026-12-24T16:00:00Z') })).toContain(
      '<p class="st">Hoy cerramos por Nochebuena</p>',
    );
  });

  it('temporada con precio; lo agotado lo dice; sin temporada no sale la parte', () => {
    const html = home({
      season: [item('Matcha jamaica', 8500), { ...item('Cold brew naranja', 7000, false), fromPrice: true }],
    });
    expect(html).toContain('De temporada');
    expect(html).toContain('<span>Matcha jamaica</span><span class="pr">$85</span>');
    expect(html).toContain('Cold brew naranja <em>Se acabó por hoy</em>');
    expect(html).toContain('desde $70');
    expect(home({ season: null })).not.toContain('De temporada');
  });

  it('la sección de temporada sale del menú en vivo por nombre', () => {
    const menu = (name: string, items = [item('Matcha', 8500)]): PublicMenu => ({
      menuAt: 'x',
      sections: [
        { id: 'a', name: 'Calientes', items: [item('Latte', 6000)] },
        { id: 'b', name, items },
      ],
    });
    expect(seasonDrinks(menu('Bebidas de Temporada'))?.map((i) => i.name)).toEqual(['Matcha']);
    expect(seasonDrinks(menu('TEMPORADA ❄️'))).toHaveLength(1);
    expect(seasonDrinks(menu('Frías'))).toBeNull();
    expect(seasonDrinks(menu('Temporada', []))).toBeNull();
    expect(seasonDrinks(null)).toBeNull();
  });

  it('mayoreo con el mínimo y los descuentos de la configuración', () => {
    const html = home();
    expect(html).toContain(`Desde ${defaultSettings.minDrinks} bebidas`);
    for (const t of defaultSettings.discountTiers)
      expect(html).toContain(`<dt>${t.minDrinks}+</dt><dd>bebidas<br>${t.percent} % menos`);
    const other = home({
      settings: { ...defaultSettings, minDrinks: 10, discountTiers: [{ minDrinks: 30, percent: 20 }] },
    });
    expect(other).toContain('Desde 10 bebidas');
    expect(other).toContain('<dt>30+</dt><dd>bebidas<br>20 % menos');
    expect(other).not.toContain('<dt>6+</dt>');
  });

  it('vista previa al compartir y datos estructurados de cafetería', () => {
    const html = home();
    expect(html).toContain('og:image" content="https://cuadrochicocafe.com/home/vista-previa.jpg"');
    const ld = JSON.parse(
      html.split('<script type="application/ld+json">')[1]?.split('</script>')[0] ?? '{}',
    );
    expect(ld['@type']).toBe('CafeOrCoffeeShop');
    expect(ld.address.streetAddress).toBe('Av. Fundadores 5296, Torre Elysium, Col. Miguel Hidalgo');
    expect(ld.openingHoursSpecification).toHaveLength(7);
    expect(ld.sameAs).toEqual(['https://www.instagram.com/cuadrochicocafe/']);
    expect(html).not.toMatch(/<script(?! type="application\/ld\+json")/);
  });
});
