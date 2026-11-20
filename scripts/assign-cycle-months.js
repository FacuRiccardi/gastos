// Assigns the statement month to the card closings in config/cards that do not have one; re-runnable
// (it never touches a stored month). By default it only prints; --write saves the missing months.
// Usage: FIRESTORE_EMULATOR_HOST=localhost:8080 npm run cycles:months [-- --write]
//        GCP_PROJECT_ID=<project-id> npm run cycles:months [-- --write]
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { assignCycleMonths, cycleKey } from './lib/cycleMonths.js';

const { GCP_PROJECT_ID, FIRESTORE_EMULATOR_HOST } = process.env;
if (FIRESTORE_EMULATOR_HOST && GCP_PROJECT_ID) {
  console.error('Both FIRESTORE_EMULATOR_HOST and GCP_PROJECT_ID are set: unset one to choose emulator or production.');
  process.exit(1);
}
if (FIRESTORE_EMULATOR_HOST) {
  initializeApp({ projectId: 'demo-gastos' });
  console.log(`Target: EMULATOR ${FIRESTORE_EMULATOR_HOST} (project demo-gastos)`);
} else if (GCP_PROJECT_ID) {
  initializeApp({ credential: applicationDefault(), projectId: GCP_PROJECT_ID });
  console.log(`Target: PRODUCTION project ${GCP_PROJECT_ID}`);
} else {
  console.error('GCP_PROJECT_ID is missing from the environment (or set FIRESTORE_EMULATOR_HOST).');
  process.exit(1);
}
const write = process.argv.includes('--write');
const db = getFirestore();
const ref = db.collection('config').doc('cards');

const cards = (await ref.get()).data() ?? {};
const stored = cards.cycles ?? {};
const oddKeys = Object.entries(stored).filter(([key, c]) => key !== cycleKey(c)).map(([key]) => key);
if (oddKeys.length) {
  console.error(`Closings stored under an unexpected key (not <account>_<date>): ${oddKeys.join(', ')}. Nothing written.`);
  process.exit(1);
}
const cycles = Object.values(stored).map((c) => ({ accountId: c.accountId, closingDate: c.closingDate, month: c.month }));
const { months, conflicts } = assignCycleMonths(cycles);

const accountIds = [...new Set(cycles.map((c) => c.accountId))].sort();
for (const accountId of accountIds) {
  console.log(`\n${cards.accounts?.[accountId]?.name ?? accountId} (${accountId})`);
  const own = cycles.filter((c) => c.accountId === accountId).sort((a, b) => a.closingDate.localeCompare(b.closingDate));
  for (const c of own) {
    const isStored = typeof c.month === 'string';
    const month = isStored ? c.month : months[cycleKey(c)];
    const differs = month !== c.closingDate.slice(0, 7) ? '*' : ' ';
    console.log(`  ${differs} ${c.closingDate} -> ${month}${isStored ? '  (already set)' : ''}`);
  }
}
console.log('\n* = the month differs from the month of the closing date.');

if (conflicts.length) {
  console.error(`\n${conflicts.length} conflict(s), nothing written:`);
  for (const conflict of conflicts) console.error(`  - ${conflict}`);
  process.exit(1);
}

const keys = Object.keys(months);
if (!write) {
  console.log(`\nDry run: ${keys.length} closing(s) would get a month. Use --write to save them.`);
} else if (keys.length === 0) {
  console.log('\nWrote 0 closings (all of them already have a month).');
} else {
  await ref.set({ cycles: Object.fromEntries(keys.map((key) => [key, { month: months[key] }])) }, { merge: true });
  console.log(`\nWrote ${keys.length} closing(s).`);
}
