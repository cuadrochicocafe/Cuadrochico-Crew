import { alertError } from './alerts';
import { app, expireOverdue, remindMissingProofs, remindUpcomingOrders } from './app';
import { syncCatalog } from './catalog';
import type { Env } from './env';
import { syncExcelPrices } from './excel';
import { importFormEntries } from './inbox';
import { syncPickupOrders } from './pickup';
import { syncPolotabPrices } from './polotab';
import { syncPolotabOrders } from './polotabOrders';
import { syncPolotabPauses } from './polotabPauses';
import { POS_HISTORY_CRON, syncPosHistory, syncPosSales } from './posSales';
import { DAILY_SUMMARY_CRON, sendDailySummary, sendWeeklyNumbers } from './summary';
import { sendTeamReminder, TEAM_REMINDER_CRON } from './teamAlerts';

export default {
  fetch: app.fetch,
  async scheduled(controller, env, ctx) {
    if (controller.cron === DAILY_SUMMARY_CRON) {
      ctx.waitUntil(
        sendDailySummary(env).then(
          () => undefined,
          async (err) => {
            console.error('resumen', err);
            await alertError(env, 'resumen diario', err);
          },
        ),
      );
      // Los lunes, los números de la semana al chat de dueños (aparte: si falla, el resumen diario ya salió).
      ctx.waitUntil(
        sendWeeklyNumbers(env).then(
          () => undefined,
          async (err) => {
            console.error('números de la semana', err);
            await alertError(env, 'resumen semanal de números', err);
          },
        ),
      );
      return;
    }
    // Histórico de ventas del POS, hacia atrás y por partes, hasta terminar (luego no hace nada).
    if (controller.cron === POS_HISTORY_CRON) {
      ctx.waitUntil(
        syncPosHistory(env).then(
          () => undefined,
          (err) => console.error('histórico del POS', err),
        ),
      );
      return;
    }
    if (controller.cron === TEAM_REMINDER_CRON) {
      ctx.waitUntil(
        sendTeamReminder(env).then(
          () => undefined,
          async (err) => {
            console.error('recordatorio', err);
            await alertError(env, 'recordatorio del equipo', err);
          },
        ),
      );
      return;
    }
    ctx.waitUntil(
      expireOverdue(env)
        .then(() => remindMissingProofs(env))
        .then(() => remindUpcomingOrders(env))
        .then(
          () => undefined,
          async (err) => {
            console.error('cron', err);
            await alertError(env, 'cron de pedidos vencidos', err);
          },
        ),
    );
    // Independiente de lo anterior: si el Excel falla, los pedidos vencidos se procesan igual.
    ctx.waitUntil(
      syncExcelPrices(env).then(
        () => undefined,
        async (err) => {
          console.error('excel', err);
          await alertError(env, 'lectura del Excel de precios', err);
        },
      ),
    );
    // Una pestaña que falla no se avisa: conserva su última versión buena y la app muestra el motivo.
    ctx.waitUntil(
      syncCatalog(env).then(
        () => undefined,
        async (err) => {
          console.error('catalogo', err);
          await alertError(env, 'lectura del catálogo del equipo', err);
        },
      ),
    );
    // Si PoloTab no responde, la tienda sigue con la última lectura buena; el aviso sale a las 24 h.
    // Después, los pedidos al POS (los borradores se arman con la lectura más reciente).
    ctx.waitUntil(
      syncPolotabPrices(env)
        .then(
          () => undefined,
          async (err) => {
            console.error('polotab', err);
            await alertError(env, 'lectura de precios de PoloTab', err);
          },
        )
        .then(() => syncPolotabOrders(env))
        .then(
          () => undefined,
          async (err) => {
            console.error('polotab pedidos', err);
            await alertError(env, 'pedidos al POS de PoloTab', err);
          },
        )
        .then(() => syncPickupOrders(env))
        .then(
          () => undefined,
          async (err) => {
            console.error('pick-up', err);
            await alertError(env, 'pedidos pick-up', err);
          },
        ),
    );
    // Ventas del POS para el tablero de números (independiente: si falla, lo demás sigue).
    ctx.waitUntil(
      syncPosSales(env).then(
        () => undefined,
        (err) => console.error('ventas del POS', err),
      ),
    );
    // Lo pausado en el POS (también llega por webhook; esto cubre si el webhook no llega). Si PoloTab falla, el
    // aviso de precios ya lo reporta.
    ctx.waitUntil(
      syncPolotabPauses(env).then(
        () => undefined,
        (err) => console.error('pausas del POS', err),
      ),
    );
    ctx.waitUntil(
      importFormEntries(env).then(
        () => undefined,
        async (err) => {
          console.error('buzon', err);
          await alertError(env, 'lectura del buzón del Google Form', err);
        },
      ),
    );
  },
} satisfies ExportedHandler<Env>;
