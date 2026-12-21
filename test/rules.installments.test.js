import { describe, it, beforeAll, afterAll, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, deleteField } from 'firebase/firestore';

let testEnv;

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run with `npm run test:rules` (Firestore emulator)');
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-expenses',
    firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

const seed = (fn) => testEnv.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); });
const household = () => testEnv.authenticatedContext('user1', { email: 'user@example.com', email_verified: true, household: true }).firestore();
const stranger = () => testEnv.authenticatedContext('user2', { email: 'stranger@example.com', email_verified: true }).firestore();

const plan = () => ({
  merchant: 'TIENDA EJEMPLO', total: 12000, count: 3, firstDate: '2026-10-05',
  cardKey: '1234_credit', holder: 'A', created: 1,
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await seed(async (db) => {
    await setDoc(doc(db, 'config/installments'), {
      plans: { p1: plan() },
      edits: { p1: { category: 'c1' } },
    });
  });
});

describe('config/installments', () => {
  it('lets the household read it and denies everyone else', async () => {
    await assertSucceeds(getDoc(doc(household(), 'config/installments')));
    await assertFails(getDoc(doc(stranger(), 'config/installments')));
    await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'config/installments')));
  });

  it('lets the household write edits on a doc that already has plans', async () => {
    const ref = doc(household(), 'config/installments');
    await assertSucceeds(updateDoc(ref, { 'edits.p1.category': 'c2' }));
    await assertSucceeds(updateDoc(ref, { 'edits.p1.note': 'regalo' }));
    await assertSucceeds(updateDoc(ref, { 'edits.p2': { category: 'c1' } }));
    await assertSucceeds(updateDoc(ref, { 'edits.p1.note': deleteField() }));
  });

  it('does not let the household change plans', async () => {
    const ref = doc(household(), 'config/installments');
    await assertFails(updateDoc(ref, { 'plans.p1.created': 2 }));
    await assertFails(updateDoc(ref, { 'plans.p1.total': 1 }));
    await assertFails(updateDoc(ref, { 'plans.p2': plan() }));
    await assertFails(updateDoc(ref, { 'plans.p1': deleteField() }));
    await assertFails(updateDoc(ref, { plans: {} }));
    await assertFails(setDoc(ref, { plans: { x: plan() } }, { merge: true }));
  });

  it('does not let the household add unknown keys', async () => {
    await assertFails(updateDoc(doc(household(), 'config/installments'), { extra: 1 }));
  });

  it('allows creating it without plans, or with plans empty', async () => {
    const db = household();
    await seed((s) => deleteDoc(doc(s, 'config/installments')));
    await assertSucceeds(setDoc(doc(db, 'config/installments'), { edits: { p1: { category: 'c1' } } }));
    await seed((s) => deleteDoc(doc(s, 'config/installments')));
    await assertSucceeds(setDoc(doc(db, 'config/installments'), { plans: {}, edits: {} }));
  });

  it('does not allow creating it with plans filled, or with unknown keys', async () => {
    const db = household();
    await seed((s) => deleteDoc(doc(s, 'config/installments')));
    await assertFails(setDoc(doc(db, 'config/installments'), { plans: { p1: plan() }, edits: {} }));
    await assertFails(setDoc(doc(db, 'config/installments'), { extra: 1 }));
  });

  it('does not let the household delete it', async () => {
    await assertFails(deleteDoc(doc(household(), 'config/installments')));
  });
});
