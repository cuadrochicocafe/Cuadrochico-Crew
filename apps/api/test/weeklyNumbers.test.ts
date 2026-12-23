import { env } from 'cloudflare:test';
import type { AdminTestResponse } from '@cuadrochico/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendWeeklyNumbers } from '../src/summary';
import { admin, mockOutbound, type Outbound, testEnv } from './helpers';

let out: Outbound;
const owners = () => testEnv({ TELEGRAM_OWNERS_CHAT_ID: '-200' });

beforeEach(async () => {
  out = mockOutbound();
  await env.DB.batch(['pos_sales', 'pos_menu', 'pos_history'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.prepare(
    `INSERT INTO pos_sales (id, created_at, status, total_cents, data_json, fetched_at, lines_json, pay_method)
     VALUES ('s1', '2026-12-16T18:00:00.000Z', 'completed', 11600, '{}', '', '[{"i":"l","n":"Latte","q":2,"c":11600,"m":[]}]', 'card')`,
  ).run();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('números de la semana por Telegram', () => {
  // Lunes 21 de diciembre, 7:31 en Monterrey.
  const monday = new Date('2026-12-21T13:31:00.000Z');

  it('los lunes manda la semana que terminó ayer, solo al chat de dueños', async () => {
    expect(await sendWeeklyNumbers(owners(), monday)).toBe(true);
    expect(out.telegramChats).toEqual(['-200']);
    expect(out.telegram[0]).toMatch(/^📊 Números de la semana \(lun 14 dic a dom 20 dic\)/);
    expect(out.telegram[0]).toContain('Ventas: $116');
    expect(out.telegram[0]).toContain('1. Latte · 2');
  });

  it('otro día, o sin chat de dueños, no manda nada (nunca al chat del equipo)', async () => {
    expect(await sendWeeklyNumbers(owners(), new Date('2026-12-22T13:31:00.000Z'))).toBe(false);
    expect(await sendWeeklyNumbers(testEnv(), monday)).toBe(false);
    expect(out.telegram).toEqual([]);
  });

  it('el admin lo puede ver cuando quiera', async () => {
    const res = await admin('/api/admin/estado/prueba', { method: 'POST', json: { channel: 'numeros' } });
    const body = (await res.json()) as AdminTestResponse;
    expect(body.ok).toBe(true);
    expect(body.detail).toMatch(/^📊 Números de la semana/);
    expect(body.detail).toContain('falta TELEGRAM_OWNERS_CHAT_ID');
    expect(out.telegram).toEqual([]);
  });
});
