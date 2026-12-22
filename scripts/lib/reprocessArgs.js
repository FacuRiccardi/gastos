// Arguments of scripts/reprocess.js, parsed without side effects so they can be tested.

export const REPROCESS_USAGE =
  'Usage: GCP_PROJECT_ID=<id> GMAIL_USER=<gmail> INGEST_FROM=<YYYY-MM-DD> node scripts/reprocess.js --days <N> ["Label name"]\n' +
  '       (or --no-ingest-from instead of INGEST_FROM to load every notice of the window, whatever its date)';

/**
 * `{ days, labelName, ingestFrom }`, or `{ error }`. INGEST_FROM is required unless `--no-ingest-from` is passed: a
 * backfill without it would load again, from Payway, purchases that BBVA already loaded before the cutover.
 */
export function parseReprocessArgs(args, env) {
  const daysIndex = args.indexOf('--days');
  const days = Number(args[daysIndex + 1]);
  const noIngestFrom = args.includes('--no-ingest-from');
  const labelName = args.find((a, i) => !a.startsWith('--') && i !== daysIndex + 1) ?? 'Gastos Visa';
  const ingestFrom = env.INGEST_FROM || null;

  if (!env.GCP_PROJECT_ID || !env.GMAIL_USER) return { error: 'Missing GCP_PROJECT_ID or GMAIL_USER' };
  if (daysIndex === -1 || !Number.isInteger(days) || days < 1) return { error: 'Missing or invalid --days <N>' };
  if (noIngestFrom && ingestFrom) return { error: 'Pass either INGEST_FROM or --no-ingest-from, not both' };
  if (!noIngestFrom && !/^\d{4}-\d{2}-\d{2}$/.test(ingestFrom ?? '')) {
    return { error: 'INGEST_FROM (YYYY-MM-DD) is required; pass --no-ingest-from to load notices of any date' };
  }
  return { days, labelName, ingestFrom: noIngestFrom ? null : ingestFrom };
}
