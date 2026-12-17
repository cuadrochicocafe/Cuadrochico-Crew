import { describe, expect, it } from 'vitest';
import {
  type AlertEntry,
  defaultSettings,
  parseTeamCatalog,
  type StockItem,
  shortDay,
  taskDueOn,
  teamAlertSamples,
  teamEntryAlert,
  teamEveningReminder,
  teamMorningDigest,
  weekStart,
} from '../src';

const INSUMOS = [
  'Catálogo de insumos,,,,,,',
  'Insumo,Categoría,Proveedor,Cómo lo cuentan,Mínimo (en lo que cuentan),Se cuenta en,Notas',
  'Leche Entera 1.5 L,Lácteos,Alpura,Cartones,12,Ambos,',
  'Vasos 12 oz,Desechables,Costco,Paquetes,2,Cafetería,',
  'Azúcar,Abarrotes,,Bolsas,,Cocina,',
].join('\n');
const PREP = [
  'Preparación,Envase,Capacidad (ml),Cómo se cuenta,Mínimo (ml),Se cuenta en',
  'Jarabe de vainilla,Botella,1000,Botellas + nivel,500,Cafetería',
  'Espuma de manchego,Sifón,1000,Botellas + nivel,500,Cocina',
].join('\n');
const TAREAS = [
  'Momento,Tarea,Frecuencia,Día de la semana,Semanas del mes,Meses,Turno,Quién la hace',
  'apertura,Encender máquina,Diaria,,,,Matutino,',
  'limpieza,Limpieza profunda del molino,Semanal,Jueves,,,Vespertino,Barista',
  'limpieza,Descalcificar,Cada 4 meses,Jueves,3,"4,8,12",Ambos,Gerente',
].join('\n');
const TEMPORADA = [
  'Ingrediente,Bebida,Proveedor principal,Cómo se cuenta,Mínimo,Se cuenta en,Activo,Termina',
  'Puré de guayaba,Guayaba latte,Costco,Frascos,2,Cocina,Sí,28/02/2027',
  'Calabaza,Pumpkin,Costco,Latas,1,Cocina,Sí,2026-11-30',
].join('\n');

// Jueves 17 de diciembre de 2026, 7:31 en Monterrey.
const now = new Date('2026-12-17T13:31:00Z');
const today = '2026-12-17';
const catalog = parseTeamCatalog(
  { insumos: INSUMOS, preparaciones: PREP, tareas: TAREAS, temporada: TEMPORADA },
  today,
);
const ctx = { catalog, findEntry: () => undefined };
const s = (over: Partial<StockItem>): StockItem => ({
  tipo: 'insumo',
  id: 'Leche Entera 1.5 L',
  area: 'Cocina',
  valor: 20,
  ml: null,
  ts: '2026-12-15T15:00:00Z',
  usuario: 'Ana',
  ...over,
});
const conteo = (a: string, ts: string, over: Record<string, unknown> = {}): AlertEntry => ({
  id: `conteo-${a}-${ts}`,
  tipo: 'conteo',
  datos: { v: 1, ts, u: 'Ana', a, p: 0, n: 3, ...over },
});

describe('catálogo para avisos', () => {
  it('lee insumos, preparaciones, tareas y la temporada vigente', () => {
    expect(catalog.insumos.map((i) => i.id)).toEqual([
      'Leche Entera 1.5 L',
      'Vasos 12 oz',
      'Azúcar',
      'Puré de guayaba',
    ]);
    expect(catalog.insumos[0]).toMatchObject({
      minimo: 12,
      area: 'Ambos',
      unidad: 'Cartones',
      proveedor: 'Alpura',
    });
    expect(catalog.insumos[2]?.minimo).toBeNull();
    expect(catalog.prep[0]).toEqual({ id: 'Jarabe de vainilla', minimo: 500, area: 'Cafetería' });
    expect(catalog.tareas).toHaveLength(3);
  });

  it('las tareas tocan con las mismas reglas que la app', () => {
    const [diaria, semanal, cuatrimestral] = catalog.tareas;
    if (!diaria || !semanal || !cuatrimestral) throw new Error('faltan tareas');
    expect(taskDueOn(diaria, today)).toBe(true);
    expect(taskDueOn(semanal, today)).toBe(true);
    expect(taskDueOn(semanal, '2026-12-16')).toBe(false);
    expect(taskDueOn(cuatrimestral, today)).toBe(true); // tercer jueves de diciembre
    expect(taskDueOn(cuatrimestral, '2026-12-10')).toBe(false);
    expect(taskDueOn(semanal, today, '2027-01-01')).toBe(false);
  });

  it('fechas cortas y semana que empieza en lunes', () => {
    expect(shortDay('2026-12-18')).toBe('vie 18 dic');
    expect(weekStart(today)).toBe('2026-12-14');
    expect(weekStart('2026-12-14')).toBe('2026-12-14');
    expect(weekStart('2026-12-20')).toBe('2026-12-14');
  });
});

describe('avisos al momento', () => {
  it('agotado, pedido extra y aviso urgente', () => {
    expect(
      teamEntryAlert({ id: 'a', tipo: 'agotado', datos: { n: ['Leche'], nota: 'Se acabó' } }, 'Ana', ctx),
    ).toBe('🚫 Agotado (Ana): Leche\nNota: Se acabó');
    expect(
      teamEntryAlert({ id: 'b', tipo: 'extra', datos: { texto: 'Hielo', urgencia: 'Urgente' } }, 'Ana', ctx),
    ).toBe('🆘 Pedido urgente (Ana): Hielo');
    expect(
      teamEntryAlert(
        { id: 'c', tipo: 'extra', datos: { texto: 'Servilletas', urgencia: 'Esta semana' } },
        'Ana',
        ctx,
      ),
    ).toBe('🛍️ Pedido extra (Ana) · esta semana: Servilletas');
    expect(
      teamEntryAlert({ id: 'd', tipo: 'aviso', datos: { t: 'Junta', g: 'Normal' } }, 'Ana', ctx),
    ).toBeNull();
    expect(
      teamEntryAlert({ id: 'e', tipo: 'aviso', datos: { t: 'Fuga', g: 'Urgente', u: 'Rudy' } }, 'x', ctx),
    ).toBe('📣 Aviso urgente (Rudy): Fuga');
  });

  it('cierre de turno: lo que no se hizo y las novedades', () => {
    const msg = teamEntryAlert(
      {
        id: 'cierre-1',
        tipo: 'cierre',
        datos: {
          f: today,
          t: 'Matutino',
          u: 'Santi',
          k: [
            { g: 'apertura', n: 'Encender máquina', o: 1 },
            { g: 'cierre', n: 'Lavar jarras', o: 0, m: 'No hubo agua' },
          ],
          r: { 'Fallas o desperfectos de equipo': 'El molino hace ruido', Pendientes: 'Sin novedad' },
        },
      },
      'Santi',
      ctx,
    );
    expect(msg).toBe(
      [
        '🌙 Cierre matutino (Santi) · 1 de 2 tareas hechas',
        '',
        'No se hicieron:',
        '• Lavar jarras: No hubo agua',
        '',
        'Novedades:',
        '• Fallas o desperfectos de equipo: El molino hace ruido',
      ].join('\n'),
    );
  });

  it('conteo semanal completo: lo que quedó por comprar; el parcial no avisa', () => {
    const it = [
      ['i', 'Leche Entera 1.5 L', 8, null],
      ['i', 'Azúcar', 0, null],
    ];
    expect(teamEntryAlert(conteo('Cocina', '2026-12-17T15:00:00Z', { it }), 'Ana', ctx)).toBe(
      [
        '📋 Conteo semanal de Cocina listo (Ana) · 2 cantidades',
        '🛒 Por comprar (1):',
        '• Leche Entera 1.5 L: 8 cartones (mín. 12)',
      ].join('\n'),
    );
    expect(teamEntryAlert(conteo('Cocina', '2026-12-17T15:00:00Z', { it, p: 1 }), 'Ana', ctx)).toBeNull();
  });

  it('preparaciones: solo avisa lo que quedó en el mínimo o abajo', () => {
    const prep = (ml: number) =>
      conteo('Cafetería', '2026-12-17T15:00:00Z', { k: 'prep', it: [['p', 'Jarabe de vainilla', 0, ml]] });
    expect(teamEntryAlert(prep(800), 'Santi', ctx)).toBeNull();
    expect(teamEntryAlert(prep(400), 'Santi', ctx)).toBe(
      '🧪 Preparaciones por hacer (anotó Ana):\n• Jarabe de vainilla: 400 ml (mín. 500 ml)',
    );
  });

  it('horario: peticiones y respuestas', () => {
    const sol: AlertEntry = {
      id: 'horario-1',
      tipo: 'horario',
      datos: {
        k: 'sol',
        t: 'cobertura',
        f: '2026-12-18',
        s: 'Matutino',
        a: 'Ana',
        u: 'Ana',
        ts: '2026-12-17T10:00:00Z',
      },
    };
    const find = (id: string) => (id === sol.id ? sol : undefined);
    expect(teamEntryAlert(sol, 'Ana', ctx)).toBe('📅 Ana pide cobertura: vie 18 dic matutino');
    expect(
      teamEntryAlert(
        { id: 'h2', tipo: 'horario', datos: { k: 'acepta', u: 'Pedro', ref: sol.id } },
        'Pedro',
        {
          catalog,
          findEntry: find,
        },
      ),
    ).toBe('🤝 Pedro cubre a Ana el vie 18 dic matutino');
    expect(
      teamEntryAlert(
        { id: 'h3', tipo: 'horario', datos: { k: 'declina', u: 'Pedro', ref: sol.id } },
        'Pedro',
        {
          catalog,
          findEntry: find,
        },
      ),
    ).toBeNull();
    expect(
      teamEntryAlert(
        {
          id: 'h4',
          tipo: 'horario',
          datos: { k: 'sol', t: 'ausencia', f: today, s: 'Vespertino', a: 'Luis', n: 'Enfermo' },
        },
        'Rudy',
        ctx,
      ),
    ).toBe('🤒 Ausencia de Luis: jue 17 dic vespertino\nNota: Enfermo');
  });
});

describe('resumen de la mañana', () => {
  const base = { now, settings: defaultSettings, catalog, tasksSince: '2026-12-01' };

  it('junta conteo, compras, preparaciones, tareas, cierres y horario', () => {
    const msg = teamMorningDigest({
      ...base,
      stock: [
        s({ valor: 6 }),
        s({ id: 'Vasos 12 oz', area: 'Cafetería', valor: 5 }),
        s({
          tipo: 'prep',
          id: 'Jarabe de vainilla',
          area: 'Cafetería',
          valor: 0,
          ml: 300,
          ts: '2026-12-16T15:00:00Z',
        }),
      ],
      entries: [
        conteo('Cocina', '2026-12-15T15:00:00Z'),
        conteo('Cafetería', '2026-12-08T15:00:00Z'),
        { id: 'c1', tipo: 'cierre', datos: { f: '2026-12-16', t: 'Matutino', u: 'Santi', k: [], r: {} } },
        {
          id: 'h1',
          tipo: 'horario',
          datos: {
            k: 'sol',
            t: 'cobertura',
            f: '2026-12-19',
            s: 'Vespertino',
            a: 'Ana',
            u: 'Ana',
            ts: '2026-12-16T10:00:00Z',
          },
        },
      ],
    });
    expect(msg).toContain('⚠️ Conteo semanal: Cocina ✓ (Ana, mar 15 dic) · Cafetería pendiente');
    expect(msg).toContain(
      '🛒 Por comprar según el último conteo (1):\nAlpura:\n  • Leche Entera 1.5 L: 6 cartones (mín. 12)',
    );
    expect(msg).toContain('🧪 Preparaciones por hacer (1):\n• Jarabe de vainilla: 300 ml (mín. 500 ml)');
    expect(msg).toContain('🕒 Sin anotar en más de 7 días: Espuma de manchego');
    expect(msg).toContain(
      '🧹 Tareas especiales de hoy:\n• Limpieza profunda del molino (vespertino · Barista)\n• Descalcificar (Gerente)',
    );
    expect(msg).toContain('🌙 Cierres de ayer: matutino ✓ (Santi) · vespertino ✗ no llegó');
    expect(msg).toContain('📅 Sin cubrir:\n• sáb 19 dic vespertino · Ana (cobertura)');
  });

  it('el lunes recuerda que toca el conteo y no revisa cierres de un día cerrado', () => {
    // Lunes 28 de diciembre; luego el sábado 26, cuando «ayer» fue Navidad.
    const msg = teamMorningDigest({ ...base, now: new Date('2026-12-28T13:31:00Z'), stock: [], entries: [] });
    expect(msg).toContain('📋 Conteo semanal: toca esta semana');
    const navidad = teamMorningDigest({
      ...base,
      now: new Date('2026-12-26T13:31:00Z'),
      stock: [],
      entries: [],
    });
    expect(navidad).not.toContain('Cierres de ayer');
  });
});

describe('recordatorio de la tarde', () => {
  const settings = defaultSettings;
  it('de miércoles a domingo, solo si falta el conteo', () => {
    expect(teamEveningReminder({ now: new Date('2026-12-15T23:31:00Z'), settings, entries: [] })).toBeNull(); // martes
    expect(teamEveningReminder({ now: new Date('2026-12-17T23:31:00Z'), settings, entries: [] })).toBe(
      '⏰ Falta el conteo semanal de Cocina y Cafetería. Recuerden hacerlo antes del domingo.',
    );
    const hecho = [conteo('Cocina', '2026-12-14T15:00:00Z'), conteo('Cafetería', '2026-12-17T15:00:00Z')];
    expect(
      teamEveningReminder({ now: new Date('2026-12-17T23:31:00Z'), settings, entries: hecho }),
    ).toBeNull();
    expect(
      teamEveningReminder({ now: new Date('2026-12-20T23:31:00Z'), settings, entries: hecho.slice(0, 1) }),
    ).toContain('Hoy es el último día para el conteo semanal de Cafetería');
  });

  it('un conteo parcial o de preparaciones no cuenta como semanal', () => {
    const entries = [
      conteo('Cocina', '2026-12-16T15:00:00Z', { p: 1 }),
      conteo('Cafetería', '2026-12-16T15:00:00Z', { k: 'prep' }),
    ];
    expect(teamEveningReminder({ now: new Date('2026-12-17T23:31:00Z'), settings, entries })).toContain(
      'Cocina y Cafetería',
    );
  });
});

describe('ejemplos para el admin', () => {
  it('un ejemplo marcado de cada aviso al momento, más el recordatorio', () => {
    const texts = teamAlertSamples(now, defaultSettings);
    expect(texts).toHaveLength(13);
    expect(texts.every((t) => t.startsWith('🧪 EJEMPLO\n'))).toBe(true);
    for (const emoji of [
      '🚫',
      '🆘',
      '🛍️',
      '📣',
      '🌙',
      '📋',
      '🧪 Preparaciones',
      '📅',
      '🔁',
      '🤒',
      '🤝',
      '↩️',
      '⏰',
    ])
      expect(texts.some((t) => t.includes(emoji))).toBe(true);
    expect(texts.find((t) => t.includes('📅'))).toContain('vie 18 dic matutino');
  });
});
