import { describe, expect, it } from 'vitest';
import { assignLinkIds, isBotAgent, LinksUpdateSchema, linkIcon, renderLinksPage } from '../src';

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
    });
    expect(html).toContain('&lt;b&gt;Hola&lt;/b&gt;');
    expect(html).toContain('&quot;y&quot;');
    expect(html).not.toContain('<b>Hola');
  });
});
