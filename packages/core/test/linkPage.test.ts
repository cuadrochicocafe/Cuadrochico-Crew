import { describe, expect, it } from 'vitest';
import {
  assignLinkIds,
  defaultSettings,
  isBotAgent,
  LinksUpdateSchema,
  linkIcon,
  renderLinksPage,
  todayHoursText,
} from '../src';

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
    const html = renderLinksPage({
      links: [{ id: 'x', label: '<b>Hola</b>', note: '"y"', url: 'https://a.mx' }],
      origin: 'https://cuadrochicocafe.com',
      address: 'Av. Fundadores',
      today: null,
    });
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

  it('las redes van al pie y el primero va destacado', () => {
    const html = renderLinksPage({
      links: [
        { id: 'menu', label: 'Menú', note: '', url: 'https://pedidos.cuadrochicocafe.com/menu' },
        { id: 'instagram', label: 'Instagram', note: '', url: 'https://www.instagram.com/cuadrochicocafe/' },
        { id: 'mayoreo', label: 'Mayoreo', note: '', url: 'https://pedidos.cuadrochicocafe.com/' },
      ],
      origin: 'https://cuadrochicocafe.com',
      address: 'x',
      today: 'Hoy abrimos de 8:00 a 21:00',
    });
    expect(html).toContain('<a class="r f" href="/ir/menu">');
    expect(html).toContain('<p class="s"><a href="/ir/instagram">Instagram</a></p>');
    expect(html).toContain('Hoy abrimos de 8:00 a 21:00');
  });
});
