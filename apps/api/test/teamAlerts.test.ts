import { env } from 'cloudflare:test';
import type { StaffLoginResponse } from '@cuadrochico/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DAILY_SUMMARY_CRON, sendDailySummary } from '../src/summary';
import { sendTeamReminder, TEAM_REMINDER_CRON } from '../src/teamAlerts';
import { call, mockOutbound, type Outbound, runCron, STAFF, testEnv } from './helpers';

let out: Outbound;
beforeEach(async () => {
  out = mockOutbound();
  await env.DB.batch(
    ['staff_logins', 'team_entries', 'team_stock', 'team_activity', 'team_catalog_tabs'].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

const INSUMOS = [
  'Insumo,Categoría,Proveedor,Cómo lo cuentan,Mínimo,Se cuenta en',
  'Leche Entera 1.5 L,Lácteos,Alpura,Cartones,12,Ambos',
  'Vasos 12 oz,Desechables,Costco,Paquetes,2,Cafetería',
].join('\n');
const PREP = [
  'Preparación,Envase,Capacidad,Cómo se cuenta,Mínimo,Se cuenta en',
  'Jarabe,Botella,1000,Botellas + nivel,500,Cafetería',
].join('\n');

async function seedCatalog() {
  const at = new Date().toISOString();
  await env.DB.batch(
    [
      ['insumos', '1648174302', INSUMOS],
      ['preparaciones', '763189205', PREP],
    ].map(([key, gid, csv]) =>
      env.DB.prepare(
        'INSERT INTO team_catalog_tabs (tab_key, gid, csv, rows, ok_at, tried_at) VALUES (?, ?, ?, 2, ?, ?)',
      ).bind(key, gid, csv, at, at),
    ),
  );
}

async function session(who: { name: string; pin: string }): Promise<string> {
  const res = await call('/api/staff/login', { method: 'POST', json: { name: who.name, pin: who.pin } });
  return ((await res.json()) as StaffLoginResponse).token;
}
async function post(token: string, entries: unknown[]) {
  const res = await call(
    '/api/equipo/buzon',
    { method: 'POST', json: { entries }, headers: { authorization: `Bearer ${token}` } },
    testEnv(),
  );
  expect(res.status).toBe(200);
}

describe('avisos del equipo al momento', () => {
  it('conteo semanal con lo que quedó por comprar', async () => {
    await seedCatalog();
    const sofia = await session(STAFF.barista);
    await post(sofia, [
      {
        id: 'conteo-1',
        tipo: 'conteo',
        datos: {
          v: 1,
          ts: new Date().toISOString(),
          u: 'Sofía',
          a: 'Cocina',
          p: 0,
          n: 1,
          it: [['i', 'Leche Entera 1.5 L', 5, null]],
        },
      },
    ]);
    expect(out.telegram).toEqual([
      '📋 Conteo semanal de Cocina listo (Sofía) · 1 cantidad\n🛒 Por comprar (1):\n• Leche Entera 1.5 L: 5 cartones (mín. 12)',
    ]);
  });

  it('cierre de turno y respuesta a una petición de horario guardada antes', async () => {
    const sofia = await session(STAFF.barista);
    const rudy = await session(STAFF.manager);
    await post(sofia, [
      {
        id: 'horario-1',
        tipo: 'horario',
        datos: {
          v: 1,
          k: 'sol',
          t: 'cobertura',
          f: '2026-12-18',
          s: 'Matutino',
          a: 'Sofía',
          u: 'Sofía',
          ts: new Date().toISOString(),
        },
      },
    ]);
    await post(rudy, [
      {
        id: 'horario-2',
        tipo: 'horario',
        datos: { v: 1, k: 'acepta', u: 'Rudy', ref: 'horario-1', ts: new Date().toISOString() },
      },
      {
        id: 'cierre-1',
        tipo: 'cierre',
        datos: {
          v: 1,
          f: '2026-12-17',
          t: 'Vespertino',
          u: 'Rudy',
          k: [{ g: 'cierre', n: 'Barrer', o: 1 }],
          r: {},
        },
      },
    ]);
    expect(out.telegram).toEqual([
      '📅 Sofía pide cobertura: vie 18 dic matutino',
      '🤝 Rudy cubre a Sofía el vie 18 dic matutino',
      '🌙 Cierre vespertino (Rudy) · 1 de 1 tareas hechas',
    ]);
  });
});

describe('resumen y recordatorio del equipo', () => {
  // Jueves 17 de diciembre de 2026.
  const morning = new Date('2026-12-17T13:31:00Z');
  const evening = new Date('2026-12-17T23:31:00Z');

  it('sin catálogo del equipo no manda nada', async () => {
    expect(await sendTeamReminder(testEnv(), evening)).toBeNull();
    expect(await sendDailySummary(testEnv(), morning)).toBeNull();
    expect(out.telegram).toHaveLength(0);
  });

  it('el resumen de la mañana sale aunque no haya pedidos', async () => {
    await seedCatalog();
    await env.DB.prepare(
      `INSERT INTO team_stock (tipo, item_id, area, value, ml, counted_at, counted_by, entry_id)
       VALUES ('insumo', 'Vasos 12 oz', 'Cafetería', 1, NULL, '2026-12-15T15:00:00Z', 'Sofía', 'c1')`,
    ).run();
    const text = await sendDailySummary(testEnv(), morning);
    expect(text).toMatch(/^☀️ Buenos días\n\n👥 Equipo/);
    expect(text).toContain('⚠️ Conteo semanal: Cocina pendiente · Cafetería pendiente');
    expect(text).toContain('Costco:\n  • Vasos 12 oz: 1 paquetes (mín. 2)');
    expect(text).toContain('🕒 Sin anotar en más de 7 días: Jarabe');
    expect(out.telegram).toEqual([text]);
  });

  it('el recordatorio de la tarde solo sale si falta el conteo', async () => {
    await seedCatalog();
    expect(await sendTeamReminder(testEnv(), evening)).toContain(
      'Falta el conteo semanal de Cocina y Cafetería',
    );
    const sofia = await session(STAFF.barista);
    await post(
      sofia,
      ['Cocina', 'Cafetería'].map((a) => ({
        id: `conteo-${a === 'Cocina' ? 1 : 2}`,
        tipo: 'conteo',
        datos: { v: 1, ts: '2026-12-16T15:00:00Z', u: 'Sofía', a, p: 0, n: 0 },
      })),
    );
    out.telegram.length = 0;
    expect(await sendTeamReminder(testEnv(), evening)).toBeNull();
    expect(out.telegram).toHaveLength(0);
  });

  it('cada cron hace lo suyo', async () => {
    await seedCatalog();
    await runCron(testEnv(), TEAM_REMINDER_CRON);
    await runCron(testEnv(), DAILY_SUMMARY_CRON);
    // El recordatorio depende del día de la semana; el resumen sale siempre que hay catálogo.
    expect(out.telegram.some((t) => t.includes('👥 Equipo'))).toBe(true);
    expect(out.telegram.filter((t) => t.startsWith('⏰')).length).toBeLessThanOrEqual(1);
  });
});
