import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { extractMessage, extractHeaders } from '../src/message.js';
import { ParseError } from '../src/errors.js';

const load = () => JSON.parse(readFileSync(new URL('./fixtures/gmail-message.json', import.meta.url), 'utf8'));

describe('extractMessage', () => {
  it('extracts sender, subject and received date', () => {
    const m = extractMessage(load());
    expect(m.id).toBe('19a193c138ef0001');
    expect(m.sender).toBe('alertas@infomistarjetas.com');
    expect(m.subject).toBe('Novedades de tus transacciones');
    expect(m.receivedAt.toISOString()).toBe('2026-12-16T16:43:00.000Z');
  });

  it('finds the HTML in nested multipart parts and decodes base64url', () => {
    const m = extractMessage(load());
    expect(m.html).toContain('MERPAGO*ALMACENDEARMA');
  });

  it('extracts the address when From includes a display name', () => {
    const msg = load();
    msg.payload.headers.find((h) => h.name === 'From').value = 'Alertas Visa <alertas@infomistarjetas.com>';
    expect(extractMessage(msg).sender).toBe('alertas@infomistarjetas.com');
  });

  it('throws ParseError when there is no text/html part', () => {
    const msg = load();
    msg.payload.parts = [{ mimeType: 'text/plain', body: { data: Buffer.from('hello').toString('base64url') } }];
    expect(() => extractMessage(msg)).toThrow(ParseError);
  });

  it('uses internalDate when the Date header is invalid', () => {
    const msg = load();
    msg.payload.headers.find((h) => h.name === 'Date').value = 'garbage';
    msg.internalDate = '1797439380000';
    expect(extractMessage(msg).receivedAt.toISOString()).toBe('2026-12-16T16:43:00.000Z');
  });

  it('throws ParseError when there is no valid date anywhere', () => {
    const msg = load();
    msg.payload.headers = msg.payload.headers.filter((h) => h.name !== 'Date');
    expect(() => extractMessage(msg)).toThrow(ParseError);
  });

  it('extractHeaders does not require a text/html part', () => {
    const msg = load();
    msg.payload.parts = [];
    expect(extractHeaders(msg)).toEqual({ id: '19a193c138ef0001', sender: 'alertas@infomistarjetas.com', subject: 'Novedades de tus transacciones' });
  });
});
