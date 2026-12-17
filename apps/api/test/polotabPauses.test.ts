import { env } from 'cloudflare:test';
import { polotabMap } from '@cuadrochico/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onPolotabPauseEvent, syncPolotabPauses } from '../src/polotabPauses';
import { sendDailySummary } from '../src/summary';
import { mockOutbound, type Outbound, POLOTAB_KEY, runCron, testEnv } from './helpers';

let out: Outbound;
const on = () => testEnv({ POLOTAB_API_KEY: POLOTAB_KEY });

beforeEach(async () => {
  out = mockOutbound();
  await env.DB.batch(['polotab_pauses', 'team_catalog_tabs'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const item = (key: string) => polotabMap.items[key]?.itemId ?? '';
const option = (group: string, key: string) => polotabMap.modifierGroups[group]?.options[key]?.itemId ?? '';
const pause = (entityId: string, unavailableUntil = '2030-01-01T00:00:00.000Z') => ({
  id: `pausa-${entityId}`,
  entityId,
  entityType: 'item',
  unavailableUntil,
});
const COLD = ['cold-brew', 'cold-brew-latte', 'cold-brew-tonic', 'cold-brew-jamaica', 'cold-brew-lemonade'];

describe('pausas del POS', () => {
  it('la primera revisión solo guarda; después avisa lo nuevo, agrupado, y lo que regresó', async () => {
    out.polotab.pauses = [pause(item('matcha-latte'))];
    expect(await syncPolotabPauses(on())).toBeNull();
    expect(out.telegram).toEqual([]);

    out.polotab.pauses = [
      pause(item('matcha-latte')),
      ...COLD.map((k) => pause(item(k))),
      pause(option('leche', 'almendra')),
    ];
    const text = await syncPolotabPauses(on());
    expect(text).toBe(
      '⏸️ Pausado en el POS:\n• Sin Cold Brew (pausaron sus 5 productos)\n• Almendra (Tipo de leche)',
    );
    expect(out.telegram).toEqual([text]);

    // Sin cambios: no avisa ni vuelve a pedir el menú.
    const menus = out.polotab.menuRequests;
    expect(await syncPolotabPauses(on())).toBeNull();
    expect(out.polotab.menuRequests).toBe(menus);

    out.polotab.pauses = [pause(item('matcha-latte'))];
    expect(await syncPolotabPauses(on())).toBe(
      '▶️ Disponible otra vez en el POS: Cold Brew (5 productos), Almendra (Tipo de leche)',
    );
  });

  it('el webhook espera a que dejen de llegar avisos y revisa una vez', async () => {
    await syncPolotabPauses(on());
    out.polotab.pauses = [pause(option('jarabe', 'vainilla'))];
    const [first, second] = [onPolotabPauseEvent(on(), 50), onPolotabPauseEvent(on(), 50)];
    // El primero ve que llegó otro después y no hace nada; el último avisa.
    expect(await first).toBeNull();
    expect(await second).toContain('Vainilla');
    expect(out.telegram).toHaveLength(1);
  });

  it('el cron revisa y el resumen de la mañana dice lo que sigue pausado', async () => {
    await runCron(on());
    out.polotab.pauses = COLD.map((k) => pause(item(k)));
    await runCron(on());
    expect(out.telegram.filter((t) => t.startsWith('⏸️'))).toHaveLength(1);
    const summary = await sendDailySummary(on());
    expect(summary).toContain('⏸️ Sigue pausado en el POS (si ya llegó, quítale la pausa):\n• Sin Cold Brew');
  });

  it('sin PoloTab no hace nada', async () => {
    expect(await syncPolotabPauses(testEnv())).toBeNull();
    expect(await sendDailySummary(testEnv())).toBeNull();
  });
});
