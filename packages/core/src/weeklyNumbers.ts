/**
 * Resumen semanal de números (lunes, por Telegram, solo al chat de dueños y gerentes): ventas contra la semana
 * anterior, ticket promedio, margen bruto, lo más y lo menos vendido, y hasta 3 ideas concretas sacadas de la
 * matriz del menú.
 */
import type { MarginDashboard, SalesDashboard } from './api';
import { formatMXN } from './pricing';

const WD = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** «lun 14 dic» (fijo, sin depender de la versión de Intl). */
const short = (date: string) => {
  const d = new Date(`${date}T12:00:00Z`);
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MO[d.getUTCMonth()]}`;
};

function vs(cur: number, prev: number): string {
  if (!prev) return '';
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return ' (igual que la semana anterior)';
  return ` (${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)} % vs. la semana anterior)`;
}

/** Redondea a decenas de pesos (en centavos), para ideas que son estimados. */
const round10 = (cents: number) => Math.round(cents / 1000) * 1000;

/** Hasta 3 ideas a partir del margen: caballo para subir precio, rompecabezas para promover, perro para quitar. */
export function numbersIdeas(m: MarginDashboard): string[] {
  const ideas: string[] = [];
  const costed = m.rows.filter((r) => r.class && r.qty > 0);
  const perMonth = 30 / m.days;
  const horse = costed.filter((r) => r.class === 'plowhorse').sort((a, b) => b.qty - a.qty)[0];
  if (horse) {
    const extra = round10((500 / (1 + m.iva / 100)) * horse.qty * perMonth);
    ideas.push(
      `«${horse.name}» se vende mucho pero deja poco (${horse.marginPct ?? 0} % de margen). Con $5 más, al mes dejaría ~${formatMXN(extra)} más; o revisa su receta.`,
    );
  }
  const puzzle = costed
    .filter((r) => r.class === 'puzzle')
    .sort((a, b) => (b.marginCents ?? 0) / b.qty - (a.marginCents ?? 0) / a.qty)[0];
  if (puzzle)
    ideas.push(
      `«${puzzle.name}» deja ${formatMXN(Math.round((puzzle.marginCents ?? 0) / puzzle.qty))} por pieza pero se vende poco (${puzzle.qty}): recomiéndalo en barra o ponlo más a la vista.`,
    );
  const dog = costed.filter((r) => r.class === 'dog').sort((a, b) => a.qty - b.qty)[0];
  if (dog)
    ideas.push(
      `«${dog.name}» vendió ${dog.qty} y deja poco: considera quitarlo del menú o cambiar la receta.`,
    );
  const pending = m.rows.filter((r) => !r.recipe && !r.skip && r.qty > 0).length;
  if (ideas.length < 3 && pending)
    ideas.push(
      `${pending} ${pending === 1 ? 'producto vendido no tiene' : 'productos vendidos no tienen'} receta ligada: lígalas en el admin (Margen por producto) para ver su margen.`,
    );
  const used = new Set(m.rows.flatMap((r) => (r.recipe ? [r.recipe.key] : [])));
  const incomplete = m.recipes.filter((r) => r.missing.length && used.has(r.key)).map((r) => r.name);
  if (ideas.length < 3 && incomplete.length)
    ideas.push(
      `Faltan precios de ingredientes en ${incomplete.slice(0, 3).join(', ')}${incomplete.length > 3 ? '…' : ''}: su costo sale más bajo de lo real.`,
    );
  return ideas.slice(0, 3);
}

/** Texto del resumen semanal. `sales` y `margin` son de los mismos 7 días (de lunes a domingo). */
export function weeklyNumbersText(sales: SalesDashboard, margin: MarginDashboard | null): string {
  const avg = sales.totals.tickets ? Math.round(sales.totals.cents / sales.totals.tickets) : 0;
  const prevAvg = sales.prev.tickets ? Math.round(sales.prev.cents / sales.prev.tickets) : 0;
  const lines = [
    `📊 Números de la semana (${short(sales.from)} a ${short(sales.to)})`,
    '',
    `Ventas: ${formatMXN(sales.totals.cents)}${vs(sales.totals.cents, sales.prev.cents)}`,
    `Tickets: ${sales.totals.tickets}${vs(sales.totals.tickets, sales.prev.tickets)}`,
    `Ticket promedio: ${formatMXN(avg)}${vs(avg, prevAvg)}`,
  ];
  if (margin && margin.totals.marginPct !== null)
    lines.push(
      `Margen bruto: ${margin.totals.marginPct} % (${formatMXN(margin.totals.marginCents)} sin IVA; ${margin.totals.coveredPct ?? 0} % de la venta tiene costo)`,
    );
  if (sales.top.length) {
    lines.push('', 'Lo más vendido:');
    sales.top.slice(0, 5).forEach((t, i) => {
      lines.push(`${i + 1}. ${t.name} · ${t.qty}`);
    });
  }
  const bottom = (margin?.rows ?? [])
    .filter((r) => r.qty > 0 && !r.skip)
    .sort((a, b) => a.qty - b.qty || (a.salesCents ?? 0) - (b.salesCents ?? 0))
    .slice(0, 5);
  if (bottom.length >= 5 && (margin?.rows.length ?? 0) > 10) {
    lines.push('', 'Lo que menos se vendió:');
    for (const r of bottom) lines.push(`• ${r.name} · ${r.qty}`);
  }
  const ideas = margin ? numbersIdeas(margin) : [];
  if (ideas.length) {
    lines.push('', 'Ideas:');
    for (const i of ideas) lines.push(`• ${i}`);
  }
  if (!sales.totals.tickets) lines.push('', 'No hubo ventas completadas guardadas en estos días.');
  return lines.join('\n');
}
