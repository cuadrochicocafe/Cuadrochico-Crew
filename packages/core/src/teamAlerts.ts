import type { StockItem } from './inbox';
import { addDays, closedHoliday, localDate } from './schedule';
import type { Settings } from './schema';
import { parseCsv } from './team';

/*
 * Avisos de la app del equipo para el chat de gerentes (Telegram):
 * - al momento: agotados, pedidos extra, avisos urgentes, cierres de turno, conteos y cambios de horario;
 * - resumen de la mañana: conteo semanal, compras, preparaciones, tareas especiales, cierres de ayer y horario;
 * - recordatorio de la tarde: el conteo semanal si sigue pendiente.
 * Lee el catálogo con las mismas reglas que la app (index.html, objeto Logic).
 */

// ---------- Catálogo (mismas columnas que lee la app)

export type TeamArea = 'Cocina' | 'Cafetería' | 'Ambos';
export const TEAM_AREAS = ['Cocina', 'Cafetería'] as const;

export interface CatalogInsumo {
  id: string;
  proveedor: string;
  /** Cómo lo cuentan (cartones, bolsas…). */
  unidad: string;
  minimo: number | null;
  area: TeamArea;
}

export interface CatalogPrep {
  id: string;
  /** En ml. */
  minimo: number | null;
  area: TeamArea;
}

export interface CatalogTask {
  momento: string;
  tarea: string;
  frecuencia: string;
  dia: string;
  semanas: string;
  meses: string;
  turno: string;
  quien: string;
}

export interface TeamCatalogData {
  insumos: CatalogInsumo[];
  prep: CatalogPrep[];
  tareas: CatalogTask[];
}

const fold = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim()
    .toLowerCase();

const num = (x: string | undefined): number | null => {
  if (x === undefined || x.trim() === '') return null;
  const n = Number(x.replace(',', '.'));
  return Number.isNaN(n) ? null : n;
};

/** Filas debajo del encabezado que empieza con `first`, con las columnas en minúsculas y sin acentos. */
function table(csv: string | null | undefined, first: string): Record<string, string>[] {
  if (!csv) return [];
  const rows = parseCsv(csv);
  const h = rows.findIndex((r) => fold(r[0]) === fold(first));
  if (h < 0) return [];
  const head = (rows[h] ?? []).map(fold);
  return rows
    .slice(h + 1)
    .filter((r) => (r[0] ?? '').trim())
    .map((r) => {
      const o: Record<string, string> = {};
      head.forEach((k, i) => {
        if (k) o[k] = String(r[i] ?? '').trim();
      });
      return o;
    });
}

/** Columna cuyo nombre empieza con `prefix` (así toleran «Mínimo (cartones)», «Día(s) de pedido»…). */
const col = (o: Record<string, string>, prefix: string) => {
  const k = Object.keys(o).find((x) => x.startsWith(prefix));
  return k === undefined ? '' : (o[k] ?? '');
};

const areaOf = (v: string): TeamArea => {
  const f = fold(v);
  return f === 'cafeteria' ? 'Cafetería' : f === 'ambos' ? 'Ambos' : 'Cocina';
};

/** Dónde se evalúa lo que se cuenta en «Ambos»: en Cocina, como la app. */
export const areaEval = (a: TeamArea): 'Cocina' | 'Cafetería' => (a === 'Cafetería' ? 'Cafetería' : 'Cocina');

/** Acepta 2027-02-28, 28/02/2027 o 28/2/27; si no se entiende, ''. */
function isoDate(v: string): string {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${(m[2] ?? '').padStart(2, '0')}-${(m[3] ?? '').padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[1]) >= 1 && Number(m[1]) <= 31) {
    const y = (m[3] ?? '').length === 2 ? `20${m[3]}` : (m[3] ?? '');
    return `${y}-${(m[2] ?? '').padStart(2, '0')}-${(m[1] ?? '').padStart(2, '0')}`;
  }
  return '';
}

export interface TeamCatalogCsv {
  insumos?: string | null;
  preparaciones?: string | null;
  tareas?: string | null;
  temporada?: string | null;
}

/** Catálogo para los avisos. Los ingredientes de temporada activos (y sin vencer) cuentan como insumos. */
export function parseTeamCatalog(csv: TeamCatalogCsv, today: string): TeamCatalogData {
  const insumos: CatalogInsumo[] = table(csv.insumos, 'Insumo')
    .map((o) => ({
      id: o.insumo ?? '',
      proveedor: o.proveedor ?? '',
      unidad: col(o, 'como lo cuentan'),
      minimo: num(col(o, 'minimo')),
      area: areaOf(col(o, 'se cuenta en')),
    }))
    .filter((i) => i.id);
  const known = new Set(insumos.map((i) => fold(i.id)));
  for (const o of table(csv.temporada, 'Ingrediente')) {
    const id = o.ingrediente ?? '';
    const fin = isoDate(col(o, 'termina') || col(o, 'fin'));
    if (!id || known.has(fold(id)) || fold(col(o, 'activo')) === 'no' || (fin && fin < today)) continue;
    known.add(fold(id));
    insumos.push({
      id,
      proveedor: col(o, 'proveedor principal'),
      unidad: col(o, 'como se cuenta') || 'Piezas',
      minimo: num(col(o, 'minimo')),
      area: areaOf(col(o, 'se cuenta en')),
    });
  }
  const prep: CatalogPrep[] = table(csv.preparaciones, 'Preparación')
    .map((o) => ({
      id: o.preparacion ?? '',
      minimo: num(col(o, 'minimo')),
      area: areaOf(col(o, 'se cuenta en')),
    }))
    .filter((p) => p.id);
  const tareas: CatalogTask[] = table(csv.tareas, 'Momento')
    .map((o) => ({
      momento: o.momento ?? '',
      tarea: col(o, 'tarea'),
      frecuencia: col(o, 'frecuencia'),
      dia: col(o, 'dia de la semana'),
      semanas: col(o, 'semanas'),
      meses: col(o, 'meses'),
      turno: col(o, 'turno'),
      quien: col(o, 'quien'),
    }))
    .filter((t) => t.tarea);
  return { insumos, prep, tareas };
}

// ---------- Fechas

const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const parts = (date: string) => date.split('-').map(Number) as [number, number, number];
/** 0 = domingo. */
const dow = (date: string) => {
  const [y, m, d] = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

/** «jue 18 dic» de una fecha YYYY-MM-DD; el texto tal cual si no es fecha. */
export function shortDay(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const [, m, d] = parts(date);
  return `${DIAS_CORTOS[dow(date)]} ${d} ${MESES[m - 1]}`;
}

/** Lunes de la semana de `date` (la semana del conteo empieza en lunes). */
export const weekStart = (date: string) => addDays(date, -((dow(date) + 6) % 7));

/** Si una tarea toca ese día (mismas reglas que `Logic.tocaHoy` de la app). */
export function taskDueOn(t: CatalogTask, date: string, since = ''): boolean {
  const dia = fold(t.dia);
  if (dia && dia !== 'todos' && dia !== DIAS[dow(date)]) return false;
  const [, m, d] = parts(date);
  const sem = fold(t.semanas);
  if (
    sem &&
    sem !== 'todas' &&
    !sem
      .split(',')
      .map((x) => Number(x.trim()))
      .includes(Math.ceil(d / 7))
  )
    return false;
  const mes = fold(t.meses);
  if (
    mes &&
    mes !== 'todos' &&
    !mes
      .split(',')
      .map((x) => Number(x.trim()))
      .includes(m)
  )
    return false;
  if (fold(t.frecuencia) !== 'diaria' && since && date < since) return false;
  return true;
}

// ---------- Textos

const str = (x: unknown, max = 200) => {
  const s = typeof x === 'string' ? x.trim() : '';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const fmtNum = (n: number) => String(Math.round(n * 100) / 100);
/** 800 ml, 1.5 L. */
export const fmtMl = (ml: number) => (ml >= 1000 ? `${fmtNum(ml / 1000)} L` : `${Math.round(ml)} ml`);
const listUpTo = (items: string[], max: number) =>
  items.slice(0, max).join(', ') + (items.length > max ? ` y ${items.length - max} más` : '');
const bullets = (items: string[], max: number) => [
  ...items.slice(0, max).map((x) => `• ${x}`),
  ...(items.length > max ? [`• …y ${items.length - max} más`] : []),
];

const insumoLine = (i: CatalogInsumo, valor: number) =>
  `${i.id}: ${fmtNum(valor)}${i.unidad ? ` ${i.unidad.toLowerCase()}` : ''} (mín. ${fmtNum(i.minimo ?? 0)})`;
const prepLine = (p: CatalogPrep, ml: number) => `${p.id}: ${fmtMl(ml)} (mín. ${fmtMl(p.minimo ?? 0)})`;

// ---------- Avisos al momento

export interface AlertEntry {
  id: string;
  tipo: string;
  datos: Record<string, unknown>;
}

export interface EntryAlertContext {
  catalog: TeamCatalogData | null;
  /** Busca una entrada anterior por id (las respuestas de horario apuntan a la petición). */
  findEntry: (id: string) => AlertEntry | undefined;
}

const who = (d: Record<string, unknown>, actor: string) => str(d.u, 60) || actor;

function countAlert(d: Record<string, unknown>, actor: string, cat: TeamCatalogData | null): string | null {
  const area = str(d.a, 40);
  if (!area || d.p) return null;
  const items = Array.isArray(d.it) ? (d.it as unknown[]).filter(Array.isArray) : [];
  if (d.k === 'prep') {
    // Las preparaciones se anotan seguido y por partes: solo se avisa si algo quedó en el mínimo o abajo.
    const low = items.flatMap((r) => {
      const [t, id, , ml] = r as unknown[];
      const p = t === 'p' ? cat?.prep.find((x) => x.id === id) : undefined;
      return p && p.minimo !== null && finite(ml) && ml <= p.minimo ? [prepLine(p, ml)] : [];
    });
    if (!low.length) return null;
    return [`🧪 Preparaciones por hacer (anotó ${who(d, actor)}):`, ...bullets(low, 10)].join('\n');
  }
  const n = items.length || (finite(d.n) ? d.n : 0);
  const head = `📋 Conteo semanal de ${area} listo (${who(d, actor)}) · ${plural(n, 'cantidad', 'cantidades')}`;
  if (!cat) return head;
  const low = items.flatMap((r) => {
    const [t, id, valor] = r as unknown[];
    const i = t === 'i' ? cat.insumos.find((x) => x.id === id) : undefined;
    return i && i.minimo !== null && finite(valor) && valor <= i.minimo ? [insumoLine(i, valor)] : [];
  });
  return low.length
    ? [head, `🛒 Por comprar (${low.length}):`, ...bullets(low, 15)].join('\n')
    : `${head}\nNada por debajo del mínimo.`;
}

function closeAlert(d: Record<string, unknown>, actor: string): string {
  const tasks = Array.isArray(d.k)
    ? (d.k as unknown[]).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    : [];
  const notDone = tasks.filter((t) => t.o !== 1);
  const turno = str(d.t, 40).toLowerCase() || 'de turno';
  const out = [
    `🌙 Cierre ${turno} (${who(d, actor)}) · ${tasks.length - notDone.length} de ${tasks.length} tareas hechas`,
  ];
  const skipped = [
    ...(Array.isArray(d.x) ? d.x.map((x) => str(x, 40)) : []),
    ...(d.ro ? ['Novedades'] : []),
  ].filter(Boolean);
  if (skipped.length) out.push(`Registro parcial; no se registró: ${skipped.join(', ')}`);
  if (notDone.length) {
    out.push('', 'No se hicieron:');
    out.push(
      ...bullets(
        notDone.map((t) => `${str(t.n, 120)}${str(t.m) ? `: ${str(t.m)}` : ''}`),
        10,
      ),
    );
  }
  const rel = d.r && typeof d.r === 'object' ? (d.r as Record<string, unknown>) : {};
  const notes = Object.entries(rel).filter(([, v]) => str(v) && str(v) !== 'Sin novedad');
  if (notes.length) {
    out.push('', 'Novedades:');
    out.push(
      ...bullets(
        notes.map(([k, v]) => `${str(k, 80)}: ${str(v, 300)}`),
        10,
      ),
    );
  }
  return out.join('\n');
}

const TURNO = (s: unknown) => str(s, 20).toLowerCase();
const solWhen = (d: Record<string, unknown>) => `${shortDay(str(d.f, 10))} ${TURNO(d.s)}`.trim();

function scheduleAlert(
  d: Record<string, unknown>,
  actor: string,
  find: EntryAlertContext['findEntry'],
): string | null {
  if (d.k === 'sol') {
    const quien = str(d.a, 60) || who(d, actor);
    const nota = str(d.n) ? `\nNota: ${str(d.n)}` : '';
    if (d.t === 'ausencia') return `🤒 Ausencia de ${quien}: ${solWhen(d)}${nota}`;
    const para = str(d.para, 60);
    if (d.t === 'cambio') {
      const otro = str(d.f2, 10) ? ` por ${shortDay(str(d.f2, 10))} ${TURNO(d.s2)}`.trimEnd() : '';
      return `🔁 ${quien} pide cambio de turno: ${solWhen(d)}${otro}${para ? ` · con ${para}` : ''}${nota}`;
    }
    return `📅 ${quien} pide cobertura: ${solWhen(d)}${para ? ` · se lo pidió a ${para}` : ''}${nota}`;
  }
  const ref = typeof d.ref === 'string' ? find(d.ref) : undefined;
  const sol = ref?.tipo === 'horario' ? ref.datos : null;
  if (!sol) return null;
  const de = str(sol.a, 60) || str(sol.u, 60);
  if (d.k === 'acepta')
    return sol.t === 'cambio'
      ? `🤝 ${who(d, actor)} acepta el cambio con ${de} (${solWhen(sol)})`
      : `🤝 ${who(d, actor)} cubre a ${de} el ${solWhen(sol)}`;
  if (d.k === 'cancela') return `↩️ ${who(d, actor)} canceló la petición de ${de} del ${solWhen(sol)}`;
  // «No puedo» solo importa cuando la petición era para esa persona: ahí queda sin cubrir.
  if (d.k === 'declina' && str(sol.para, 60) && fold(sol.para) === fold(who(d, actor)))
    return `❌ ${who(d, actor)} no puede tomar el turno de ${de} (${solWhen(sol)}): sigue sin cubrir`;
  return null;
}

/** Texto para el chat de gerentes por una entrada nueva del buzón, o `null` si no amerita aviso. */
export function teamEntryAlert(e: AlertEntry, actor: string, ctx: EntryAlertContext): string | null {
  const d = e.datos;
  switch (e.tipo) {
    case 'agotado': {
      const n = Array.isArray(d.n) ? d.n.map((x) => str(x, 80)).filter(Boolean) : [];
      if (!n.length) return null;
      return `🚫 Agotado (${actor}): ${listUpTo(n, 6)}${str(d.nota) ? `\nNota: ${str(d.nota)}` : ''}`;
    }
    case 'extra': {
      const t = str(d.texto, 300);
      if (!t) return null;
      const urg = str(d.urgencia, 40);
      return urg === 'Urgente'
        ? `🆘 Pedido urgente (${actor}): ${t}`
        : `🛍️ Pedido extra (${actor})${urg ? ` · ${urg.toLowerCase()}` : ''}: ${t}`;
    }
    case 'aviso': {
      if (d.k || d.g !== 'Urgente') return null;
      const t = str(d.t, 400);
      return t ? `📣 Aviso urgente (${who(d, actor)}): ${t}` : null;
    }
    case 'cierre':
      return closeAlert(d, actor);
    case 'conteo':
      return countAlert(d, actor, ctx.catalog);
    case 'horario':
      return scheduleAlert(d, actor, ctx.findEntry);
    default:
      return null;
  }
}

// ---------- Resumen de la mañana y recordatorio de la tarde

export interface TeamDigestInput {
  now: Date;
  settings: Settings;
  catalog: TeamCatalogData;
  stock: StockItem[];
  /** Entradas recientes del buzón (conteos, cierres y horario de las últimas semanas). */
  entries: AlertEntry[];
  /** Desde cuándo cuentan las tareas que no son diarias (CSV.inicioRepeticiones de la app). */
  tasksSince?: string;
}

/** Último conteo semanal completo por área: fecha local y quién. */
export function lastWeeklyCounts(entries: AlertEntry[], timeZone: string) {
  const out: Partial<Record<(typeof TEAM_AREAS)[number], { date: string; ts: string; by: string }>> = {};
  for (const e of entries) {
    const d = e.datos;
    if (e.tipo !== 'conteo' || d.p || d.k === 'prep' || typeof d.ts !== 'string') continue;
    const a = TEAM_AREAS.find((x) => x === d.a);
    const t = Date.parse(d.ts);
    if (!a || Number.isNaN(t)) continue;
    const prev = out[a];
    if (!prev || d.ts > prev.ts)
      out[a] = { date: localDate(new Date(t), timeZone), ts: d.ts, by: str(d.u, 60) };
  }
  return out;
}

function pendingCountAreas(input: Pick<TeamDigestInput, 'entries' | 'now' | 'settings'>) {
  const today = localDate(input.now, input.settings.timezone);
  const last = lastWeeklyCounts(input.entries, input.settings.timezone);
  const monday = weekStart(today);
  return { today, last, pending: TEAM_AREAS.filter((a) => !last[a] || (last[a]?.date ?? '') < monday) };
}

interface OpenRequest {
  datos: Record<string, unknown>;
  estado: 'abierta' | 'registrada' | 'aceptada' | 'cancelada' | 'declinada';
  acepta: string;
}

/** Estado de las peticiones de horario (versión corta de `Logic.eventosHorario`). */
export function scheduleRequests(entries: AlertEntry[]): OpenRequest[] {
  const ev = entries
    .filter((e) => e.tipo === 'horario' && e.datos.k)
    .map((e, i) => ({ e, i }))
    .sort((a, b) => String(a.e.datos.ts ?? '').localeCompare(String(b.e.datos.ts ?? '')) || a.i - b.i);
  const sols = new Map<string, OpenRequest>();
  for (const { e } of ev)
    if (e.datos.k === 'sol')
      sols.set(e.id, {
        datos: e.datos,
        estado: e.datos.t === 'ausencia' ? 'registrada' : 'abierta',
        acepta: '',
      });
  for (const { e } of ev) {
    const d = e.datos;
    const s = typeof d.ref === 'string' ? sols.get(d.ref) : undefined;
    if (d.k === 'sol' || !s) continue;
    if (d.k === 'cancela' && s.estado !== 'cancelada' && s.estado !== 'declinada') s.estado = 'cancelada';
    else if (d.k === 'acepta' && s.estado === 'abierta' && d.u !== s.datos.u) {
      s.estado = 'aceptada';
      s.acepta = str(d.u, 60);
    } else if (
      d.k === 'declina' &&
      s.estado === 'abierta' &&
      str(s.datos.para) &&
      fold(s.datos.para) === fold(d.u)
    )
      s.estado = 'declinada';
  }
  return [...sols.values()];
}

/** Sección del equipo para el resumen de las 7:30. `null` si no hay nada que contar. */
export function teamMorningDigest(input: TeamDigestInput): string | null {
  const { catalog, stock, entries, settings } = input;
  const { today, last, pending } = pendingCountAreas(input);
  const out: string[] = [];
  const isMonday = dow(today) === 1;

  // Conteo semanal
  const status = TEAM_AREAS.map((a) => {
    const l = last[a];
    return pending.includes(a)
      ? `${a} pendiente`
      : `${a} ✓ (${l?.by ? `${l.by}, ` : ''}${shortDay(l?.date ?? '')})`;
  });
  const late = pending.length && dow(today) !== 1 && dow(today) !== 2;
  out.push(
    `${late ? '⚠️' : '📋'} Conteo semanal${isMonday && pending.length === TEAM_AREAS.length ? ': toca esta semana' : `: ${status.join(' · ')}`}`,
  );

  // Por comprar, con el último conteo de cada área
  const buy = catalog.insumos.flatMap((i) => {
    if (i.minimo === null) return [];
    const area = areaEval(i.area);
    const s = stock.find((x) => x.tipo === 'insumo' && x.id === i.id && x.area === area);
    return s && s.valor <= i.minimo ? [{ i, s }] : [];
  });
  if (buy.length) {
    const byProv = new Map<string, string[]>();
    for (const { i, s } of buy) {
      const k = i.proveedor || 'Sin proveedor';
      byProv.set(k, [...(byProv.get(k) ?? []), insumoLine(i, s.valor)]);
    }
    out.push('', `🛒 Por comprar según el último conteo (${buy.length}):`);
    const lines = [...byProv.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'es'))
      .flatMap(([prov, items]) => [`${prov}:`, ...items.map((x) => `  • ${x}`)]);
    out.push(...lines.slice(0, 25), ...(lines.length > 25 ? ['  …(ver Compras en la app)'] : []));
  }

  // Preparaciones: lo más reciente de cualquier área
  const nowMs = input.now.getTime();
  const lowPrep: string[] = [];
  const stale: string[] = [];
  for (const p of catalog.prep) {
    const s = stock
      .filter((x) => x.tipo === 'prep' && x.id === p.id)
      .reduce<StockItem | null>((m, x) => (!m || x.ts > m.ts ? x : m), null);
    if (s && p.minimo !== null && s.ml !== null && s.ml <= p.minimo) lowPrep.push(prepLine(p, s.ml));
    else if (!s || nowMs - Date.parse(s.ts) > 7 * 86_400_000) stale.push(p.id);
  }
  if (lowPrep.length)
    out.push('', `🧪 Preparaciones por hacer (${lowPrep.length}):`, ...bullets(lowPrep, 12));
  if (stale.length) out.push('', `🕒 Sin anotar en más de 7 días: ${listUpTo(stale, 8)}`);

  // Tareas especiales (no diarias) que tocan hoy
  const special = catalog.tareas.filter(
    (t) => fold(t.frecuencia) && fold(t.frecuencia) !== 'diaria' && taskDueOn(t, today, input.tasksSince),
  );
  if (special.length)
    out.push(
      '',
      '🧹 Tareas especiales de hoy:',
      ...bullets(
        special.map((t) => {
          const extra = [t.turno && fold(t.turno) !== 'ambos' ? t.turno.toLowerCase() : '', t.quien].filter(
            Boolean,
          );
          return `${t.tarea}${extra.length ? ` (${extra.join(' · ')})` : ''}`;
        }),
        10,
      ),
    );

  // Cierres de ayer (si no se cerró por feriado)
  const yesterday = addDays(today, -1);
  if (!closedHoliday(yesterday, settings)) {
    const closes = entries.filter((e) => e.tipo === 'cierre' && e.datos.f === yesterday);
    const parts = ['Matutino', 'Vespertino'].map((t) => {
      const c = closes.find((e) => fold(e.datos.t).includes(fold(t)));
      return c ? `${t.toLowerCase()} ✓ (${str(c.datos.u, 60)})` : `${t.toLowerCase()} ✗ no llegó`;
    });
    out.push('', `🌙 Cierres de ayer: ${parts.join(' · ')}`);
  }

  // Horario: ausencias de hoy y peticiones sin cubrir de los próximos 3 días
  const reqs = scheduleRequests(entries);
  const absent = reqs.filter((r) => r.estado === 'registrada' && r.datos.f === today);
  const until = addDays(today, 3);
  const open = reqs.filter((r) => {
    const f = str(r.datos.f, 10);
    return r.estado === 'abierta' && f >= today && f <= until;
  });
  if (absent.length)
    out.push(
      '',
      `🤒 Hoy faltan: ${absent.map((r) => `${str(r.datos.a, 60) || str(r.datos.u, 60)} (${TURNO(r.datos.s)})`).join(', ')}`,
    );
  if (open.length)
    out.push(
      '',
      '📅 Sin cubrir:',
      ...bullets(
        open.map(
          (r) =>
            `${solWhen(r.datos)} · ${str(r.datos.a, 60) || str(r.datos.u, 60)} (${str(r.datos.t, 20) || 'cobertura'})`,
        ),
        8,
      ),
    );

  return out.length ? ['👥 Equipo', '', ...out].join('\n') : null;
}

/** Recordatorio de la tarde: el conteo semanal, de miércoles a domingo, si falta. `null` si ya está. */
export function teamEveningReminder(
  input: Pick<TeamDigestInput, 'entries' | 'now' | 'settings'>,
): string | null {
  const { today, pending } = pendingCountAreas(input);
  const d = dow(today);
  if (!pending.length || d === 1 || d === 2) return null;
  const areas = pending.join(' y ');
  return d === 0
    ? `⏰ Hoy es el último día para el conteo semanal de ${areas}. Si no se hace hoy, la lista de compras se queda con datos viejos.`
    : `⏰ Falta el conteo semanal de ${areas}. Recuerden hacerlo antes del domingo.`;
}

// ---------- Ejemplos (botón del admin para ver cómo se ve cada aviso)

const SAMPLE_CATALOG: TeamCatalogData = {
  insumos: [
    { id: 'Leche Entera 1.5 L', proveedor: 'Alpura', unidad: 'Cartones', minimo: 12, area: 'Ambos' },
    { id: 'Vasos 12 oz', proveedor: 'Costco', unidad: 'Paquetes', minimo: 2, area: 'Cafetería' },
  ],
  prep: [
    { id: 'Jarabe de vainilla', minimo: 1000, area: 'Cafetería' },
    { id: 'Espuma de manchego', minimo: 500, area: 'Cocina' },
  ],
  tareas: [
    {
      momento: 'limpieza',
      tarea: 'Limpieza profunda del molino',
      frecuencia: 'Semanal',
      dia: '',
      semanas: '',
      meses: '',
      turno: 'Vespertino',
      quien: 'Barista',
    },
  ],
};

/**
 * Un ejemplo de cada aviso del equipo, con datos inventados y marcado como ejemplo, para revisar en el chat
 * cómo se ven. `now` fija las fechas (mañana, pasado mañana…).
 */
export function teamAlertSamples(now: Date, settings: Settings): string[] {
  const today = localDate(now, settings.timezone);
  const tomorrow = addDays(today, 1);
  const sol: AlertEntry = {
    id: 'ejemplo-sol',
    tipo: 'horario',
    datos: { k: 'sol', t: 'cobertura', f: tomorrow, s: 'Matutino', a: 'Ana', u: 'Ana' },
  };
  const ctx: EntryAlertContext = {
    catalog: SAMPLE_CATALOG,
    findEntry: (id) => (id === sol.id ? sol : undefined),
  };
  const ts = now.toISOString();
  const entries: [AlertEntry, string][] = [
    [{ id: 'e1', tipo: 'agotado', datos: { n: ['Leche de avena'], nota: 'Pedir hoy' } }, 'Ana'],
    [{ id: 'e2', tipo: 'extra', datos: { texto: 'Bolsas de hielo', urgencia: 'Urgente' } }, 'Ana'],
    [{ id: 'e3', tipo: 'extra', datos: { texto: 'Servilletas', urgencia: 'Esta semana' } }, 'Ana'],
    [
      { id: 'e4', tipo: 'aviso', datos: { t: 'Se fue la luz en la cocina', g: 'Urgente', u: 'Santi' } },
      'Santi',
    ],
    [
      {
        id: 'e5',
        tipo: 'cierre',
        datos: {
          f: today,
          t: 'Matutino',
          u: 'Santi',
          k: [
            { g: 'apertura', n: 'Encender la máquina', o: 1 },
            { g: 'limpieza', n: 'Lavar jarras', o: 1 },
            { g: 'cierre', n: 'Limpiar el molino', o: 0, m: 'No hubo tiempo, mucha gente' },
          ],
          r: {
            'Fallas o desperfectos de equipo': 'El molino hace ruido al arrancar',
            'Insumos que se acabaron o están por acabarse': 'Quedan 2 cartones de deslactosada',
            'Pendientes para el siguiente turno': 'Sin novedad',
          },
        },
      },
      'Santi',
    ],
    [
      {
        id: 'e6',
        tipo: 'conteo',
        datos: {
          ts,
          u: 'Ana',
          a: 'Cocina',
          p: 0,
          it: [
            ['i', 'Leche Entera 1.5 L', 8, null],
            ['i', 'Vasos 12 oz', 5, null],
          ],
        },
      },
      'Ana',
    ],
    [
      {
        id: 'e7',
        tipo: 'conteo',
        datos: { ts, u: 'Santi', a: 'Cafetería', k: 'prep', it: [['p', 'Jarabe de vainilla', 0, 700]] },
      },
      'Santi',
    ],
    [sol, 'Ana'],
    [
      {
        id: 'e9',
        tipo: 'horario',
        datos: { k: 'sol', t: 'cambio', f: tomorrow, s: 'Vespertino', a: 'Luis', u: 'Luis', para: 'Ana' },
      },
      'Luis',
    ],
    [
      {
        id: 'e10',
        tipo: 'horario',
        datos: { k: 'sol', t: 'ausencia', f: today, s: 'Vespertino', a: 'Pedro', n: 'Enfermo' },
      },
      'Rudy',
    ],
    [{ id: 'e11', tipo: 'horario', datos: { k: 'acepta', u: 'Luis', ref: sol.id } }, 'Luis'],
    [{ id: 'e12', tipo: 'horario', datos: { k: 'cancela', u: 'Ana', ref: sol.id } }, 'Ana'],
  ];
  const texts = entries.flatMap(([e, actor]) => teamEntryAlert(e, actor, ctx) ?? []);
  // Un miércoles cualquiera sin conteo, para que el recordatorio salga.
  const wednesday = addDays(today, (3 - dow(today) + 7) % 7);
  const reminder = teamEveningReminder({
    now: new Date(`${wednesday}T23:31:00Z`),
    settings,
    entries: [],
  });
  if (reminder) texts.push(reminder);
  return texts.map((t) => `🧪 EJEMPLO\n${t}`);
}
