import { describe, expect, it } from 'vitest';
import {
  checkSlot,
  closedHoliday,
  dayAvailability,
  defaultSettings,
  holidayOn,
  mexicanHolidays,
  type Settings,
  slotProblemMessage,
} from '../src';

describe('feriados oficiales de México', () => {
  it('calcula los lunes móviles y las fechas fijas', () => {
    expect(mexicanHolidays(2027).map((h) => h.date)).toEqual([
      '2027-01-01',
      '2027-02-01',
      '2027-03-15',
      '2027-05-01',
      '2027-09-16',
      '2027-11-15',
      '2027-12-25',
    ]);
    expect(mexicanHolidays(2026).map((h) => h.date)).toContain('2026-11-16');
  });

  it('el 1 de octubre solo cuando cambia la presidencia (cada 6 años desde 2024)', () => {
    expect(holidayOn('2030-10-01')).toBe('Transmisión del Poder Ejecutivo');
    expect(holidayOn('2027-10-01')).toBeNull();
  });

  it('dice el nombre del feriado y null en días normales', () => {
    expect(holidayOn('2027-03-15')).toBe('Natalicio de Benito Juárez');
    expect(holidayOn('2027-03-16')).toBeNull();
  });
});

describe('sin entregas en feriados', () => {
  const settings: Settings = structuredClone(defaultSettings);
  const now = new Date('2027-01-05T12:00:00-06:00');

  it('el día feriado no tiene horarios y se explica por qué', () => {
    // 1 de febrero de 2027 es lunes: normalmente hay entregas.
    const day = dayAvailability('2027-02-01', now, settings);
    expect(day).toEqual({
      date: '2027-02-01',
      slots: [],
      problem: 'holiday',
      holiday: 'Día de la Constitución',
    });
    expect(slotProblemMessage('holiday', settings)).toMatch(/feriados no hacemos entregas/);
    expect(dayAvailability('2027-02-02', now, settings).problem).toBeUndefined();
  });

  it('se puede apagar con closeOnHolidays', () => {
    const s = structuredClone(settings);
    s.closeOnHolidays = false;
    expect(dayAvailability('2027-02-01', now, s).problem).toBeUndefined();
  });

  it('Nochebuena y Fin de año se cierran cada año como feriado', () => {
    const dec = new Date('2027-12-01T12:00:00-06:00');
    expect(dayAvailability('2027-12-24', dec, settings)).toEqual({
      date: '2027-12-24',
      slots: [],
      problem: 'holiday',
      holiday: 'Nochebuena',
    });
    expect(dayAvailability('2027-12-31', dec, settings).holiday).toBe('Fin de año');
    expect(dayAvailability('2027-12-25', dec, settings).holiday).toBe('Navidad');
    expect(closedHoliday('2027-12-23', settings)).toBeNull();
    expect(checkSlot('2027-12-24', '12:00', 12, dec, settings)).toBe('holiday');
    // No dependen de closeOnHolidays: son cierres propios de la barra.
    expect(closedHoliday('2027-12-31', { ...settings, closeOnHolidays: false })).toBe('Fin de año');
  });
});
