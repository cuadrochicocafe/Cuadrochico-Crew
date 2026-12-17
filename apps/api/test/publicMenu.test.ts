import { env } from 'cloudflare:test';
import { type PublicMenuResponse, polotabMap } from '@cuadrochico/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncPolotabPrices } from '../src/polotab';
import { syncPolotabPauses } from '../src/polotabPauses';
import { refreshPublicMenu } from '../src/publicMenu';
import { call, mockOutbound, type Outbound, POLOTAB_KEY, testEnv } from './helpers';

let out: Outbound;
const on = () => testEnv({ POLOTAB_API_KEY: POLOTAB_KEY });

beforeEach(async () => {
  out = mockOutbound();
  await env.DB.batch(
    ['pos_menu', 'polotab_pauses', 'polotab_prices'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

const menu = async () => {
  const res = await call('/api/menu', {}, on());
  expect(res.status).toBe(200);
  return ((await res.json()) as PublicMenuResponse).menu;
};
const items = async () => (await menu())?.sections.flatMap((s) => s.items) ?? [];

describe('GET /api/menu', () => {
  it('sin PoloTab configurado ni menú guardado regresa null', async () => {
    const res = await call('/api/menu', {}, testEnv());
    expect(((await res.json()) as PublicMenuResponse).menu).toBeNull();
  });

  it('se llena con la lectura de precios y apaga lo pausado', async () => {
    await syncPolotabPrices(on());
    const all = await items();
    const matcha = all.find((i) => i.id === polotabMap.items['matcha-latte']?.itemId);
    expect(matcha).toMatchObject({
      name: polotabMap.items['matcha-latte']?.name,
      priceCents: 8500,
      available: true,
    });
    expect(all.length).toBe(Object.keys(polotabMap.items).length);

    const almendra = polotabMap.modifierGroups.leche?.options.almendra?.itemId ?? '';
    out.polotab.pauses = [
      { id: 'p1', entityId: matcha?.id, entityType: 'item', unavailableUntil: '2030-01-01T00:00:00.000Z' },
      { id: 'p2', entityId: almendra, entityType: 'item', unavailableUntil: '2030-01-01T00:00:00.000Z' },
    ];
    await syncPolotabPauses(on());
    const after = await items();
    expect(after.find((i) => i.id === matcha?.id)?.available).toBe(false);
    const leche = after
      .find((i) => i.id !== matcha?.id)
      ?.groups.find((g) => g.id === polotabMap.modifierGroups.leche?.modifierGroupId);
    expect(leche?.choices.find((c) => c.id === almendra)?.available).toBe(false);
  });

  it('se puede guardar en caché unos segundos', async () => {
    const res = await call('/api/menu', {}, on());
    expect(res.headers.get('cache-control')).toBe('public, max-age=10');
  });
});

describe('Revisar menú digital (admin)', () => {
  it('lee el menú ahora, lo guarda y dice qué encontró', async () => {
    const r = await refreshPublicMenu(on());
    expect(r.ok).toBe(true);
    expect(r.detail).toContain('Listo: el menú digital quedó actualizado');
    expect(r.detail).toContain(
      `Productos que entran al menú digital: ${Object.keys(polotabMap.items).length}.`,
    );
    expect((await items()).length).toBe(Object.keys(polotabMap.items).length);
  });

  it('sin llave de PoloTab lo dice', async () => {
    expect(await refreshPublicMenu(testEnv())).toEqual({
      ok: false,
      detail: 'PoloTab no está configurado (falta POLOTAB_API_KEY).',
    });
  });
});

describe('menú en vivo (sin depender del webhook)', () => {
  const pauseOf = (entityId: string | undefined) => ({
    id: `p-${entityId}`,
    entityId,
    entityType: 'item',
    unavailableUntil: '2030-01-01T00:00:00.000Z',
  });
  const matchaId = polotabMap.items['matcha-latte']?.itemId;
  const chaiId = polotabMap.items['chai-latte']?.itemId;
  const isOn = async (id: string | undefined) => (await items()).find((i) => i.id === id)?.available;

  it('al abrir el menú revisa las pausas y lo agotado sale de inmediato', async () => {
    await syncPolotabPrices(on());
    out.polotab.pauses = [pauseOf(matchaId)];
    expect(await isOn(matchaId)).toBe(false);
    // Lo primero que se guarda no se avisa (ya estaba pausado antes de empezar a revisar).
    expect(out.telegram).toEqual([]);
  });

  it('no pregunta a PoloTab más de una vez cada 30 s; después sí', async () => {
    await syncPolotabPrices(on());
    expect(await isOn(chaiId)).toBe(true);
    out.polotab.pauses = [pauseOf(chaiId)];
    expect(await isOn(chaiId)).toBe(true);
    await env.DB.prepare("UPDATE polotab_pauses SET checked_at = '2000-01-01T00:00:00.000Z'").run();
    expect(await isOn(chaiId)).toBe(false);
    // Una pausa nueva vista así también avisa al chat de gerentes.
    expect(out.telegram.at(-1)).toContain('⏸️ Pausado en el POS');
  });

  it('si todavía no hay menú guardado, lo lee', async () => {
    await menu();
    await vi.waitFor(async () => expect((await items()).length).toBeGreaterThan(0));
  });
});
