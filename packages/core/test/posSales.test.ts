import { describe, expect, it } from 'vitest';
import { describePosPayments, isFinalPosStatus, posSaleHead, posSaleList } from '../src';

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
