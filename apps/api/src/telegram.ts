import type { Env } from './env';
import { timeout } from './http';

/** Manda un aviso al chat del equipo. Si falta configuración o Telegram falla, no rompe nada. */
export const notifyTeam = (env: Env, text: string) => sendTelegram(env, env.TELEGRAM_CHAT_ID, text);

/**
 * Al chat de dueños y gerentes (números: ventas y margen). No cae al chat del equipo: sin
 * `TELEGRAM_OWNERS_CHAT_ID` no se manda.
 */
export const notifyOwners = (env: Env, text: string) => sendTelegram(env, env.TELEGRAM_OWNERS_CHAT_ID, text);

async function sendTelegram(env: Env, chatId: string | undefined, text: string): Promise<boolean> {
  if (!env.TELEGRAM_BOT_TOKEN || !chatId) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        // Telegram acepta hasta 4096 caracteres por mensaje.
        text: text.length > 4000 ? `${text.slice(0, 3990)}\n…` : text,
        disable_web_page_preview: true,
      }),
      signal: timeout(),
    });
    if (!res.ok) console.error('telegram', res.status, await res.text());
    return res.ok;
  } catch (err) {
    console.error('telegram', err);
    return false;
  }
}
