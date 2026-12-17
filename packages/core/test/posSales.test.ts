import { describe, expect, it } from 'vitest';
import {
  describePosPayments,
  isFinalPosStatus,
  posSaleHead,
  posSaleLines,
  posSaleList,
  posSalePayMethod,
} from '../src';

const ID = '11111111-1111-4111-8111-111111111111';
const at = '2026-12-18T15:00:00.000Z';

describe('ventas del POS', () => {
  it('lee lo básico de un pedido y de la lista', () => {
    expect(
      posSaleHead({ id: ID, status: 'completed', totalAmount: 82.5, createdAt: '2026-12-17T10:00:00Z' }, at),
    ).toEqual({
      id: ID,
      createdAt: '2026-12-17T10:00:00.000Z',
      status: 'completed',
      totalCents: 8250,
    });
    expect(posSaleHead({ id: 'x', status: 'completed' }, at)).toBeNull();
    expect(posSaleList({ data: [{ id: ID, status: 'draft' }, { nada: 1 }] }, at)).toEqual([
      { id: ID, createdAt: at, status: 'draft', totalCents: null },
    ]);
    expect(posSaleList('mal', at)).toEqual([]);
    expect(isFinalPosStatus('completed')).toBe(true);
    expect(isFinalPosStatus('in_progress')).toBe(false);
  });

  it('describe cómo quedó el pago', () => {
    expect(
      describePosPayments({
        payments: [
          {
            id: 'p',
            paymentMethod: 'card',
            status: 'completed',
            totalAmount: 1,
            terminalId: 't-1',
            tipAmount: null,
          },
        ],
      }),
    ).toBe('pago 1: paymentMethod=card · status=completed · totalAmount=1 · terminalId=t-1');
    expect(describePosPayments({})).toBe('sin pagos');
  });
});

describe('líneas y forma de pago', () => {
  it('lee productos con cantidad, importe y opciones; omite lo anulado', () => {
    expect(
      posSaleLines({
        orderItems: [
          {
            itemId: 'a',
            name: 'Latte',
            quantity: 2,
            subtotalAmount: 130,
            orderItemModifiers: [
              { modifierItem: { id: 'm', name: 'Avena' } },
              { deletedAt: 'x', itemId: 'z' },
            ],
          },
          { item: { id: 'b', name: 'Mocha' } },
          { itemId: 'c', status: 'cancelled' },
          { itemId: 'd', deletedAt: '2026-01-01' },
          { name: 'sin id' },
        ],
      }),
    ).toEqual([
      { itemId: 'a', name: 'Latte', qty: 2, cents: 13000, mods: [{ itemId: 'm', name: 'Avena', qty: 1 }] },
      { itemId: 'b', name: 'Mocha', qty: 1, cents: null, mods: [] },
    ]);
    expect(posSaleLines(null)).toEqual([]);
  });

  it('forma de pago: la única, «mixto» o vacía', () => {
    expect(posSalePayMethod({ payments: [{ paymentMethod: 'card' }, { paymentMethod: 'card' }] })).toBe(
      'card',
    );
    expect(posSalePayMethod({ payments: [{ paymentMethod: 'card' }, { paymentMethod: 'cash' }] })).toBe(
      'mixto',
    );
    expect(posSalePayMethod({ payments: [{ paymentMethod: 'cash', deletedAt: 'x' }] })).toBe('');
    expect(posSalePayMethod({})).toBe('');
  });
});
