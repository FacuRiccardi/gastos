// One-off: converts the installment purchases BBVA loaded at their full amount into installment plans
// (design section 5). Reads the Payway notices of the label dated before INGEST_FROM that say
// "en N cuotas" and pairs each with the BBVA purchase of the same card, day and amount. Dry run by
// default (prints what it would do); --apply writes, one transaction per conversion, and then creates
// the installments already due. Re-runnable: a plan that exists is never converted again.
// --manual <YYYY-MM>/<purchaseId>:<N> converts a BBVA purchase with no Payway notice (older plans).
// Usage: GCP_PROJECT_ID=<id> GMAIL_USER=<gmail> INGEST_FROM=<YYYY-MM-DD> node scripts/convert-installments.js
//          [--days 120] [--manual <month>/<purchaseId>:<N> ...] [--apply]
import { spawnSync } from 'node:child_process';
import { Firestore } from '@google-cloud/firestore';
import { createGmailClient } from '../src/gmailClient.js';
import { createStore } from '../src/store.js';
import { extractHeaders, extractMessage } from '../src/message.js';
import { parsePayway } from '../src/payway.js';
import { ParseError } from '../src/errors.js';
import { movementId, todayInBuenosAires } from '../src/installments.js';
import { monthOfDay } from '../src/months.js';
import { applyConversion, findConversions, formatReport, manualMovement, parseManual } from './lib/convertInstallments.js';

const LABEL = 'Gastos Visa';
const SENDER = 'alertas@infomistarjetas.com';
const SUBJECT = 'Novedades de tus transacciones';
const USAGE =
  'Usage: GCP_PROJECT_ID=<id> GMAIL_USER=<gmail> INGEST_FROM=<YYYY-MM-DD> node scripts/convert-installments.js ' +
  '[--days 120] [--manual <YYYY-MM>/<purchaseId>:<N> ...] [--apply]';

function usage(problem) {
  console.error(`${problem}\n${USAGE}`);
  process.exit(1);
}

const { GCP_PROJECT_ID, GMAIL_USER, INGEST_FROM } = process.env;
const args = process.argv.slice(2);
let days = 120;
let apply = false;
const manual = [];
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--apply') apply = true;
  else if (arg === '--days') {
    days = Number(args[++i]);
    if (!Number.isInteger(days) || days < 1) usage('--days needs a positive integer');
  } else if (arg === '--manual') {
    const parsed = parseManual(args[++i]);
    if (!parsed) usage(`Invalid --manual value: ${args[i]}`);
    manual.push(parsed);
  } else usage(`Unknown argument: ${arg}`);
}
if (!GCP_PROJECT_ID || !GMAIL_USER || !/^\d{4}-\d{2}-\d{2}$/.test(INGEST_FROM ?? '')) usage('Missing GCP_PROJECT_ID, GMAIL_USER or INGEST_FROM');

const r = spawnSync('gcloud', ['secrets', 'versions', 'access', 'latest', '--secret=gmail-oauth', `--project=${GCP_PROJECT_ID}`], {
  shell: process.platform === 'win32',
  encoding: 'utf8',
});
if (r.status !== 0) {
  console.error('Could not read the gmail-oauth secret:\n' + (r.stderr || r.error));
  process.exit(1);
}

const db = new Firestore({ projectId: GCP_PROJECT_ID });
const store = createStore(db);
const gmail = createGmailClient({ ...JSON.parse(r.stdout), labelId: '', topicName: '' });
console.log(`Project ${GCP_PROJECT_ID}, label "${LABEL}", last ${days} days, INGEST_FROM ${INGEST_FROM}, ${apply ? 'APPLY' : 'dry run'}\n`);

// Payway notices of the label
const movements = [];
const ids = await gmail.listMessages(`label:${LABEL.replaceAll(' ', '-')} newer_than:${days}d`);
for (const id of ids) {
  const raw = await gmail.getMessage(id);
  const headers = extractHeaders(raw);
  if (headers.sender.toLowerCase() !== SENDER || headers.subject.trim() !== SUBJECT) continue;
  try {
    movements.push(parsePayway(extractMessage(raw).html));
  } catch (e) {
    if (!(e instanceof ParseError)) throw e;
    console.warn(`Skipping message ${id}: ${e.message}`);
  }
}

const plansSnap = await db.doc('config/installments').get();
const plans = plansSnap.exists ? (plansSnap.data().plans ?? {}) : {};
const readMonths = async (months) => {
  const out = {};
  for (const m of new Set(months)) {
    const snap = await db.doc(`months/${m}`).get();
    if (snap.exists) out[m] = snap.data();
  }
  return out;
};

const candidates = movements.filter((m) => m.installments > 1 && m.purchaseDate < INGEST_FROM);
const monthDocs = await readMonths([...candidates.map((m) => monthOfDay(m.purchaseDate)), ...manual.map((x) => x.month)]);
const purchasesByMonth = Object.fromEntries(
  Object.entries(monthDocs).filter(([m]) => candidates.some((c) => monthOfDay(c.purchaseDate) === m)).map(([m, d]) => [m, d.purchases ?? {}]),
);
const { convert, review } = findConversions(movements, purchasesByMonth, INGEST_FROM, plans);

// Manual conversions
for (const { month, purchaseId, count } of manual) {
  const p = monthDocs[month]?.purchases?.[purchaseId];
  if (!p) usage(`--manual ${month}/${purchaseId}: no such purchase`);
  if (p.installment || p.status !== 'approved') usage(`--manual ${month}/${purchaseId}: not an approved single purchase`);
  if (convert.some((c) => c.month === month && c.purchaseId === purchaseId)) usage(`--manual ${month}/${purchaseId}: already matched by a notice`);
  const movement = manualMovement(p, count);
  const planId = movementId(movement);
  if (plans[planId]) console.log(`--manual ${month}/${purchaseId}: plan ${planId} already exists, skipped`);
  else convert.push({ planId, movement, purchaseId, month });
}

if (!apply) {
  process.stdout.write(formatReport({ convert, review }));
  process.exit(0);
}

const outcomes = new Map();
for (const conversion of convert) {
  try {
    outcomes.set(conversion.planId, await applyConversion(db, store, conversion));
  } catch (e) {
    outcomes.set(conversion.planId, `error: ${e.message}`);
  }
}
const dueWritten = await store.createDueInstallments(todayInBuenosAires());
process.stdout.write(formatReport({ convert, review, apply: true, outcomes, dueWritten }));
