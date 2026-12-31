import { formatMXN, type Settings } from '@cuadrochico/core';
import { plural } from '../lib';
import { type CartQuote, cartProgress } from '../order/cart';

interface Props {
  settings: Settings;
  drinks: number;
  cartQuote: CartQuote;
  subtotalCents: number;
  onOpen: () => void;
}

/** Barra fija abajo: cuántas bebidas, total y avance al mínimo o al siguiente descuento. */
export function CartBar({ settings, drinks, cartQuote, subtotalCents, onOpen }: Props) {
  if (drinks === 0) return null;
  const progress = cartProgress(drinks, settings);
  const total = cartQuote.ok ? cartQuote.quote.totalCents : subtotalCents;
  return (
    <div class="cart-bar">
      <div class="cart-bar-progress" aria-hidden="true">
        <span style={{ width: `${Math.round(progress.ratio * 100)}%` }} />
      </div>
      <div class="cart-bar-row">
        <p class="cart-bar-text">
          <strong class="cart-bar-sum">
            {plural(drinks, 'bebida', 'bebidas')} · {formatMXN(total)}
          </strong>
          <span class="cart-bar-hint" aria-live="polite">
            {progress.label}
          </span>
        </p>
        <button type="button" class="cart-bar-btn" onClick={onOpen}>
          Ver pedido
        </button>
      </div>
    </div>
  );
}
