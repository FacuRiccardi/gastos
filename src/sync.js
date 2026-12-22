import { extractMessage, extractHeaders } from './message.js';
import { merchantKey } from './merchant.js';
import { parsePayway } from './payway.js';
import { ParseError } from './errors.js';
import { movementId, todayInBuenosAires } from './installments.js';

// Sender and subject of the Payway (Visa) notices (external data, in Spanish:
// "Novedades de tus transacciones" = "News about your transactions")
const SENDER = 'alertas@infomistarjetas.com';
const SUBJECT = 'Novedades de tus transacciones';

export class HistoryExpiredError extends Error {
  constructor(message = 'The historyId has expired') {
    super(message);
    this.name = 'HistoryExpiredError';
  }
}

function isPaywayNotice(headers) {
  return headers.sender.toLowerCase() === SENDER && headers.subject.trim() === SUBJECT;
}

// Returns true if a new purchase or installment plan was saved (a reversal never counts). Emails that
// cannot be parsed are logged as ERROR (which triggers the alert) and skipped; transient failures
// propagate so Pub/Sub retries.
async function processMessage({ gmail, store, config, logger }, id) {
  try {
    const raw = await gmail.getMessage(id);
    if (!isPaywayNotice(extractHeaders(raw))) {
      logger.info({ message: 'Message ignored: not a Payway notice', id });
      return false;
    }
    const message = extractMessage(raw);
    const movement = parsePayway(message.html);
    const movementKey = movementId(movement);

    if (config.ingestFrom && movement.purchaseDate < config.ingestFrom) {
      logger.info({
        message: `Notice ignored: purchase date ${movement.purchaseDate} is before INGEST_FROM ${config.ingestFrom}`,
        id,
        movementId: movementKey,
      });
      return false;
    }

    if (movement.kind === 'reversal') {
      const outcome = await store.applyReversal(movementKey, movement);
      if (outcome === 'not-found') {
        logger.warn({
          severity: 'WARNING',
          message: `Reversal without a matching purchase (${movement.merchant}, ${movement.amount} ${movement.currency}, ${movement.purchaseDate})`,
          id: movementKey,
        });
      } else {
        logger.info({ message: `Reversal ${outcome}`, id: movementKey });
      }
      return false;
    }

    // A merchant the household already categorized gets that category; a new one stays uncategorized.
    const categoryId = (await store.getMerchantCategory(merchantKey(movement.merchant))) ?? null;
    // A rejected movement never creates a plan, whatever the installments it mentions.
    if (movement.status === 'approved' && movement.installments > 1) {
      return await store.savePlan(movementKey, movement, message.receivedAt, categoryId);
    }
    const { kind, installments, ...purchase } = movement;
    return await store.savePurchase(movementKey, { ...purchase, receivedAt: message.receivedAt }, categoryId);
  } catch (e) {
    if (e.code === 404 || e.status === 404) {
      logger.info({ message: 'Message no longer exists (deleted), skipping', id });
      return false;
    }
    if (e instanceof ParseError) {
      logger.error({ severity: 'ERROR', message: `Could not parse email ${id}: ${e.message}`, id });
      return false;
    }
    throw e;
  }
}

async function processIds(deps, ids) {
  let saved = 0;
  for (const id of ids) {
    if (await processMessage(deps, id)) saved++;
  }
  return { saved };
}

// Saves the labelled emails from the last `days` days that are missing (3 by default; a larger
// window is used by scripts/reprocess.js to load older purchases).
export async function reconcile(deps, { days = 3 } = {}) {
  // In Gmail search syntax, spaces in a label name are written as hyphens
  const label = deps.config.labelName.replaceAll(' ', '-');
  const ids = await deps.gmail.listMessages(`label:${label} newer_than:${days}d`);
  return processIds(deps, ids);
}

export async function processNotification(deps, { emailAddress, historyId }) {
  const { gmail, store, config, logger } = deps;
  if (emailAddress !== config.user) {
    logger.info({ message: 'Notification for another mailbox ignored', emailAddress });
    return { saved: 0 };
  }

  const stored = await store.getHistoryId();
  if (stored !== null && BigInt(historyId) <= BigInt(stored)) return { saved: 0 };

  if (stored === null) {
    const result = await reconcile(deps);
    await store.setHistoryId(historyId);
    return result;
  }

  let history;
  try {
    history = await gmail.listHistory(stored);
  } catch (e) {
    if (!(e instanceof HistoryExpiredError)) throw e;
    logger.info({ message: 'historyId expired: reconciling and resetting', stored });
    const result = await reconcile(deps);
    await store.setHistoryId(historyId);
    return result;
  }

  const result = await processIds(deps, history.messageIds);
  await store.setHistoryId(history.historyId);
  return result;
}

export async function renewWatch(deps) {
  const { historyId } = await deps.gmail.startWatch();
  if ((await deps.store.getHistoryId()) === null) await deps.store.setHistoryId(historyId);
  await reconcile(deps);
  // Installments whose date has come since the last run (the daily scheduler calls this).
  await deps.store.createDueInstallments(todayInBuenosAires(), deps.logger);
}
