import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parsePayway } from '../src/payway.js';
import { ParseError } from '../src/errors.js';

// The fixtures are real Payway (Visa) notices with the names (greeting and card holder) replaced by
// JUAN P PEREZ and the card digits by 1234. The bytes are kept as they come: the declared charset
// is wrong, so accented letters decode broken and the parser must not depend on them.
const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('parsePayway', () => {
  it('parses a plain authorized purchase', () => {
    expect(parsePayway(fixture('payway-purchase.html'))).toEqual({
      kind: 'purchase',
      purchaseDate: '2026-12-16',
      purchaseTime: '13:42',
      merchant: 'MERPAGO*ALMACENDEARMA',
      amount: 17499,
      currency: 'ARS',
      installments: 1,
      cardLast4: '1234',
      cardType: 'credit',
      cardHolder: 'JUAN',
      status: 'approved',
    });
  });

  it('parses a purchase in installments', () => {
    expect(parsePayway(fixture('payway-installments.html'))).toEqual({
      kind: 'purchase',
      purchaseDate: '2026-12-08',
      purchaseTime: '16:22',
      merchant: 'DECATHLON',
      amount: 315500,
      currency: 'ARS',
      installments: 12,
      cardLast4: '1234',
      cardType: 'credit',
      cardHolder: 'JUAN',
      status: 'approved',
    });
  });

  it('parses an authorized direct debit as an approved purchase', () => {
    expect(parsePayway(fixture('payway-direct-debit.html'))).toMatchObject({
      kind: 'purchase',
      merchant: 'NETFLIX.COM',
      amount: 30797,
      installments: 1,
      status: 'approved',
    });
  });

  it('parses a denied purchase as rejected', () => {
    expect(parsePayway(fixture('payway-denied.html'))).toMatchObject({
      kind: 'purchase',
      merchant: 'MundoTicket',
      amount: 55000,
      installments: 1,
      status: 'rejected',
    });
  });

  it('parses a reversal (no space after the $ sign, comma before "con")', () => {
    expect(parsePayway(fixture('payway-reversal.html'))).toEqual({
      kind: 'reversal',
      purchaseDate: '2026-12-04',
      purchaseTime: '20:35',
      merchant: 'UBR PENDINGUB',
      amount: 11640,
      currency: 'ARS',
      installments: 1,
      cardLast4: '1234',
      cardType: 'credit',
      cardHolder: 'JUAN',
      status: 'approved',
    });
  });

  it('uses the card holder, not the addressee of the greeting', () => {
    const html = fixture('payway-purchase.html').replace(
      /(<span>)JUAN P PEREZ(<\/span><\/p>)/,
      '$1MARIA L GOMEZ$2',
    );
    expect(html).toContain('MARIA L GOMEZ');
    expect(parsePayway(html).cardHolder).toBe('JUAN');
  });

  it('throws ParseError for an unknown notice title', () => {
    const html = fixture('payway-purchase.html').replace('Aviso de consumo autorizado', 'Aviso de saldo pendiente');
    expect(() => parsePayway(html)).toThrow(ParseError);
  });

  it('parses a dollar purchase (U$S) as USD', () => {
    expect(parsePayway(fixture('payway-usd.html'))).toMatchObject({
      kind: 'purchase',
      merchant: 'DESPEGAR ESP',
      amount: 829.92,
      currency: 'USD',
      installments: 1,
      status: 'approved',
    });
  });

  it('throws ParseError for an unknown currency marker', () => {
    const html = fixture('payway-purchase.html').replace('<span>$</span>', '<span>EUR</span>');
    expect(html).toContain('EUR');
    expect(() => parsePayway(html)).toThrow(ParseError);
  });

  it('throws ParseError when the sentence is missing', () => {
    expect(() => parsePayway('<html><body><p>Aviso de consumo autorizado</p></body></html>')).toThrow(ParseError);
  });
});
