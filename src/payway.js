import * as cheerio from 'cheerio';
import { ParseError } from './errors.js';

// Parses the HTML of a Payway (Visa) notice. The declared charset of these emails is wrong, so
// accented letters arrive broken; every accented letter in the patterns below is a "." instead.
//
// Titles ("Aviso de ..."): authorized purchase, authorized direct debit, denied purchase, reversal.
const TITLE = /Aviso\s+de\s+(consumo\s+autorizado|d.bito\s+autom.tico\s+autorizado|consumo\s+denegado|Reverso)/i;

// The sentence under the title, e.g.
//   "Queremos informarte que registramos una autorización de consumo de $ 17.499,00 en el establecimiento X , el día 16/12/2026 a las 13:42hs con la tarjeta de JUAN P PEREZ finalizada en 1234"
//   "... una autorización de consumo de $ 315.500,00 en 12 cuotas en el establecimiento X , el día ..."
//   "... un reverso por la autorización del consumo de $11.640,00 en el establecimiento X , el día  04/12/2026 a las 20:35hs , con la tarjeta de ..."
// The text between "de"/"por" and the amount is the currency marker: "$" is pesos, "U$S" is dollars;
// any other marker fails.
const SENTENCE = new RegExp(
  String.raw`\b(?:de|por)\s+([^\d\s]+)\s*(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})` +
    String.raw`(?:\s+en\s+(\d+)\s+cuotas)?` +
    String.raw`\s+en\s+el\s+establecimiento\s+(.+?)\s*,\s*el\s+d.a\s+(\d{2})/(\d{2})/(\d{4})` +
    String.raw`\s+a\s+las\s+(\d{1,2}):(\d{2})\s*hs\s*,?\s*con\s+la\s+tarjeta\s+de\s+(.+?)\s+finalizada\s+en\s+(\d{4})`,
  'i',
);

const CURRENCIES = { $: 'ARS', 'U$S': 'USD' };

// Returns Movement: currency is 'ARS' | 'USD'.
export function parsePayway(html) {
  const $ = cheerio.load(html);
  $('style, script, head').remove();
  const text = $.root().text().replace(/\s+/g, ' ').trim();

  const title = TITLE.exec(text)?.[1];
  if (!title) throw new ParseError('Payway notice title not recognised');

  const m = SENTENCE.exec(text);
  if (!m) throw new ParseError('Payway notice sentence not found');
  const [, currency, whole, cents, installments, merchant, day, month, year, hour, minute, holder, cardLast4] = m;
  const currencyCode = Object.hasOwn(CURRENCIES, currency) ? CURRENCIES[currency] : undefined;
  if (!currencyCode) throw new ParseError(`Unsupported currency "${currency}"`);

  const name = holder.trim().split(/\s+/)[0];
  const isReversal = /^reverso$/i.test(title);

  return {
    kind: isReversal ? 'reversal' : 'purchase',
    purchaseDate: `${year}-${month}-${day}`,
    purchaseTime: `${hour.padStart(2, '0')}:${minute}`,
    merchant: merchant.trim(),
    amount: Number(`${whole.replaceAll('.', '')}.${cents}`),
    currency: currencyCode,
    installments: isReversal || !installments ? 1 : Number(installments),
    cardLast4,
    cardType: 'credit',
    cardHolder: name,
    status: /denegado/i.test(title) ? 'rejected' : 'approved',
  };
}
