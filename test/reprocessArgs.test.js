import { describe, it, expect } from 'vitest';
import { parseReprocessArgs } from '../scripts/lib/reprocessArgs.js';

const env = { GCP_PROJECT_ID: 'p', GMAIL_USER: 'u', INGEST_FROM: '2026-12-21' };

describe('parseReprocessArgs', () => {
  it('reads the days, the label and INGEST_FROM', () => {
    expect(parseReprocessArgs(['--days', '35'], env)).toEqual({ days: 35, labelName: 'Gastos Visa', ingestFrom: '2026-12-21' });
    expect(parseReprocessArgs(['--days', '2', 'Otra'], env)).toEqual({ days: 2, labelName: 'Otra', ingestFrom: '2026-12-21' });
  });

  it('requires INGEST_FROM', () => {
    const { INGEST_FROM: _i, ...withoutIt } = env;
    expect(parseReprocessArgs(['--days', '35'], withoutIt).error).toMatch(/INGEST_FROM/);
    expect(parseReprocessArgs(['--days', '35'], { ...env, INGEST_FROM: '21/12/2026' }).error).toMatch(/INGEST_FROM/);
  });

  it('runs without INGEST_FROM only with --no-ingest-from', () => {
    const { INGEST_FROM: _i, ...withoutIt } = env;
    expect(parseReprocessArgs(['--days', '35', '--no-ingest-from'], withoutIt)).toEqual({ days: 35, labelName: 'Gastos Visa', ingestFrom: null });
    expect(parseReprocessArgs(['--days', '35', '--no-ingest-from'], env).error).toMatch(/not both/);
  });

  it('rejects missing days or credentials', () => {
    expect(parseReprocessArgs([], env).error).toMatch(/--days/);
    expect(parseReprocessArgs(['--days', '0'], env).error).toMatch(/--days/);
    expect(parseReprocessArgs(['--days', '3'], { ...env, GMAIL_USER: '' }).error).toMatch(/GMAIL_USER/);
  });
});
