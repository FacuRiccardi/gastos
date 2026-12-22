# card-expenses

A small serverless service that records my credit card purchases automatically.

My Visa cards (Argentina) send an email, through Payway, every time I pay with them. This service listens to that mailbox, extracts the date, merchant, amount and number of installments from each notification and stores it in a database, so I can later see how much I have spent in the month, how much is already committed for the coming months and get alerts when I reach a threshold.

> Threshold alerts and expense categories are the next steps. This repository covers the ingestion pipeline, its infrastructure and a first read-only web app.

## How it works

```mermaid
flowchart LR
    Gmail[Gmail mailbox] -- "push notification (users.watch)" --> Topic[Pub/Sub topic]
    Topic -- "push subscription (OIDC)" --> Process["process-notification<br/>Cloud Run function"]
    Process -- "history.list / messages.get" --> Gmail
    Process --> DB[(Firestore)]
    Scheduler[Cloud Scheduler<br/>daily] -- OIDC --> Renew["renew-watch<br/>Cloud Run function"]
    Renew -- "users.watch + reconcile" --> Gmail
    Renew --> DB
```

1. A Gmail filter labels the Payway notices (`alertas@infomistarjetas.com`, subject "Novedades de tus transacciones"). Gmail publishes a notification to Pub/Sub whenever a labelled message changes (`users.watch`).
2. Pub/Sub pushes the notification, authenticated with OIDC, to the `process-notification` function. The notification only carries a `historyId`, so the function asks the Gmail API for what changed, parses each email and saves it in Firestore. A notice is a purchase, a rejected purchase or a reversal of an earlier one (which marks that purchase as reversed). A purchase "en N cuotas" becomes an installment plan: its first installment is saved with the notice and the daily job creates each following one on its day, so no purchase is ever dated in the future.
3. The Gmail watch expires after 7 days, so a daily Cloud Scheduler job calls `renew-watch`, which renews it and **reconciles** the last 3 days of labelled emails. That way a lost notification never means a lost purchase. The same job creates the installments that have fallen due.

## Web app

`web/` is a React app (Vite, TypeScript, Tailwind v4 and [shadcn/ui](https://ui.shadcn.com)) hosted on Firebase Hosting. After signing in with Google it has six tabs:

- **Inicio** (the first one): the **total to pay** of the current statement period and, while the last closed one has not fallen due yet, of that one too (it is hidden once the latest due date among the accounts has passed). Each period says which dates it covers, shows a progress bar against the monthly **spending cap**, "Más datos" (share of the spending per category, as bars and a pie) and the list of purchases. It also shows the alerts for data that is missing: purchases without a category and closed card statements whose taxes are not loaded yet (orange), fixed expenses or incomes of the month not loaded (red) and a new card without an account (yellow), each with a button to the right place.
- **Gastos**: the same card for the month you pick.
- **Tarjetas**: group cards into accounts, assign each card to a person and load each account's statement closing and due dates.
- **Categorías**: the purchases that still need a category, the categories themselves (name and colour) and the merchant → category dictionary.
- **Presupuesto**: the fixed monthly expenses (their kinds and what was paid each month, with a 1-2-3 counter for the rent, which is updated every three months), the incomes and the savings (amount, currency, date), and the monthly spending cap, and the **taxes of the card statements**: for each account, the taxes and tax refunds the bank adds to a statement, loaded by hand once it closed (or marked as having none).
- **Balance**: the balance of a month (income − fixed expenses − the card statements that fall due in it, each account with its statement taxes net of refunds; they count only here, never in Inicio or Gastos) and, below, a collapsible history with one row per month.

Debit cards and cards without an account are left out of the totals; rejected and reversed purchases are listed but never counted. An installment is an ordinary purchase (it counts in the total, the cap, the categories and the balance), labelled "cuota k/N"; categorizing or sharing one applies to every installment of its plan. A "Próximos meses" card in **Gastos** shows what is already committed for the coming months, and a month opens the list of its installments.

The names of the people whose incomes are tracked are configuration, not code: set `VITE_OWNERS` (comma separated) in `web/.env`, next to the Firebase values (see `web/.env.example`).

Security does not rely on the UI: Firestore security rules (`firestore.rules`) only allow reading `expenses` to accounts with a verified email and a custom claim, `household`, that the owner assigns to each authorized person with `scripts/grant-access.js`. `state/sync` cannot be touched from a browser, and the ingestion functions write `expenses` with the Admin SDK, which bypasses the rules; from a browser an expense can only get or lose its `categoryId`. The browser can write the collections of the sections above (`accounts`, `cards`, `cycles`, `categories`, `merchantCategories`, `incomes`, `savings`, `fixedTypes`, `fixedExpenses`, `exchangeRates` and `spendingCaps`) with strict rules: same `household` condition, exact fields and types, and IDs that match their fields. After changing `firestore.rules`, redeploy them with `npm run web:deploy -- --project <project-id>` (see [RUNBOOK.md](RUNBOOK.md)).

## Design decisions

- **Idempotent writes.** A purchase is stored under a content ID, a hash of its notice type, card, amount, currency, merchant, date, time and status, not the Gmail message ID: Payway sends the notices of the main cardholder's card to both holders, so the same purchase arrives in two emails and both give the same ID. A purchase whose ID already exists is ignored, so retries, reprocessing and duplicate emails never duplicate it. Installments are `<planId>_<k>`, and a reversal is applied only once (the reversed purchase stores the reversal's ID in `reversedBy`). Accepted risk: two identical purchases (same card, merchant, amount and status) in the same minute are stored as one.
- **Errors are classified.** An email that cannot be parsed is logged with `ERROR` severity (which triggers an alert) and skipped, and the function answers `2xx` so Pub/Sub does not retry forever. Transient failures (Gmail, Firestore) answer `5xx` so Pub/Sub retries. The history pointer only advances after a whole batch succeeds.
- **The parser depends only on the text.** The Payway notices have a few wordings (authorized purchase, automatic debit, rejected purchase, reversal) and a body that declares the wrong charset, so the parser matches the shape of the sentences and never relies on accents. It is covered by tests with real-world samples with every personal detail replaced. Anything it does not recognise is a `ParseError` (an alert), never a silent loss.
- **Rejected and reversed purchases are kept** with `status: "rejected"` / `"reversed"` and excluded from sums. Every Payway card is stored as `credit`; the holder is the one on the card, not the person the email is addressed to.
- **A cutover date.** `INGEST_FROM` makes the service ignore notices with an earlier purchase date, so the purchases BBVA loaded before the switch are not loaded again (see the RUNBOOK).
- **Private functions.** Both functions only accept calls authenticated as a dedicated service account (Pub/Sub push and Scheduler use OIDC). There are no public endpoints.
- **No credentials in code, Git or Terraform state.** Terraform creates only the Secret Manager container; `scripts/authorize.js` runs the OAuth flow locally and stores the credentials straight into it.
- **Free tier by design.** The functions scale to zero and have low instance caps, there is a monthly budget alert, and the database is Firestore.

## Data model

Purchases live in `months/{YYYY-MM}` (Buenos Aires calendar month of the purchase date), in the `purchases` map keyed by purchase ID (see "Idempotent writes"); written only by the ingestion service. Each one has:

| Field | Type | Notes |
|---|---|---|
| `purchaseDate` | Timestamp | date in the notice, interpreted in Buenos Aires time |
| `purchaseTime` | string | `HH:MM`, optional |
| `receivedAt` | Timestamp | when the email was received |
| `merchant` | string | without the padding spaces Payway adds |
| `amount`, `currency` | number, string | the total of the purchase (an installment carries its own share); `ARS` or `USD` |
| `cardLast4` | string | |
| `cardType` | `credit` \| `debit` | always `credit` for Payway |
| `cardHolder` | string | first name of the cardholder |
| `status` | `approved` \| `rejected` \| `reversed` | only `approved` counts |
| `reversedBy` | string | optional; the ID of the reversal that cancelled it |
| `installment` | `{ plan, number, of }` | optional; present on installments |

The category and the shared part of a purchase are in the `edits` map of the same document (written by the web, or by ingestion when the merchant is in the dictionary).

`config/statementTaxes` (written by the web) has one entry in `items` per statement, keyed like its cycle (`{accountId}_{closingDate}`): `lines` maps a generated ID to `kind` (`tax` \| `refund`), `amount` (pesos, always positive: the sign comes from `kind`) and an optional `note`, and `none: true` marks a statement without taxes. A closed statement (from the day after its closing) with no lines and no `none` is pending. Deleting a cycle keeps its lines, so loading the same closing date again brings them back.

`config/installments` holds the plans: `plans` (written only by ingestion) maps a plan ID, the content ID of its purchase, to `merchant`, `total`, `currency`, `count`, `cardLast4`, `cardType`, `cardHolder`, `firstDate`, `purchaseTime` (`HH:MM` of the purchase, kept by installment 1), `created` (how many installments are already purchases) and `status` (`active` \| `cancelled`); `edits` (written by the web) maps it to its `category` and `share`. Installment `k` is dated the purchase's day of the month, `k-1` months later (clamped to the month's last day), and is worth `total / count` rounded down to cents, with the last one absorbing the difference.

Older collections written from the web app (calendar dates are stored as `YYYY-MM-DD` strings; they are being replaced by the month documents, see [RUNBOOK.md](RUNBOOK.md)):

| Collection | Document ID | Fields |
|---|---|---|
| `accounts` | generated | `name`, `owner` |
| `cards` | `{last4}_{type}` | `last4`, `type` (`credit` \| `debit`), `holder`, `accountId` |
| `cycles` | `{accountId}_{closingDate}` | `accountId`, `closingDate`, `dueDate` (or `null`) |
| `categories` | generated | `name`, `color` (`#rrggbb`) |
| `merchantCategories` | merchant key | `merchant`, `categoryId`. The key is the merchant name in lower case, without accents and without the words that contain digits, joined by `-` (see `src/merchant.js`) |
| `incomes` | generated | `amount`, `currency` (`ARS` \| `USD`), `date`, `owner` |
| `savings` | generated | `amount`, `currency`, `date` |
| `fixedTypes` | generated | `name`, `disabled` (a type is never deleted, only disabled) |
| `fixedExpenses` | `{typeId}_{YYYY-MM}` | `typeId`, `month`, `amount` (one per type and month) |
| `exchangeRates` | `YYYY-MM` | `rate` (pesos per dollar, to turn the dollar incomes into pesos) |
| `spendingCaps` | `YYYY-MM` | `amount` (a month without a cap uses the latest one defined before it) |

## Tech stack

Node.js (ESM) · Gmail API · Cloud Pub/Sub · Cloud Run functions · Cloud Scheduler · Firestore · Secret Manager · Cloud Monitoring · Terraform · Vitest · cheerio

## Repository layout

```
src/            parser, Gmail message decoding, sync logic, Firestore store, Gmail client, function entry points
test/           unit tests and anonymized email fixtures
scripts/        authorize.js (OAuth), get-label-id.js, reprocess.js (backfill), convert-installments.js (one-off BBVA to plans), grant-access.js (web app access)
terraform/      the infrastructure of the ingestion service
web/            the React app: purchases and the Cards section (see its own tests and build)
firestore.rules security rules used by the web app
firebase.json   Firebase Hosting, rules and emulator configuration
design/         design documents and implementation plans (ingestion service and web app)
docs/           GitHub Pages site (home page and privacy policy used by the Google OAuth consent screen)
RUNBOOK.md      step-by-step deployment guide
```

## Local dev environment (emulator)

A copy of production runs on the Firebase emulators (Auth + Firestore), so the app can be used and modified freely with no quota and no risk to the real data.

1. **Copy production** (read-only, needs `gcloud auth application-default login`): `GCP_PROJECT_ID=<project-id> npm run dev:dump`. It writes `emulator-data/` (git-ignored, private).
2. **Start the emulators**: `npm run dev:emulators` (UI at http://127.0.0.1:4000). Their state is kept in `emulator-state/` between runs.
3. **Load the copy** (first time, or to reset to it): `npm run dev:seed`. It only talks to localhost and recreates the household users with the `household` claim. `npm run dev:seed -- --demo-installments` also adds a sample installment plan (two installments created, four pending) and a reversed purchase, with made-up merchants.
4. **Start the web app** against them: `npm run dev:web`. Sign in with Google: the emulator shows a fake account picker; use one of the seeded emails.

The dev setup uses the fake project `demo-gastos` and has no production credentials in the web app. To get fresh production data, repeat steps 1 and 3.

## Running the tests

```
npm install
npm test               # parser, decoding, sync logic and handlers
npm run test:store     # data layer against the Firestore emulator (needs Java)
npm run test:rules     # Firestore security rules against the emulator (needs Java)
npm --prefix web install && npm --prefix web test   # web app tests
```

## Deploying

The infrastructure is defined with Terraform; a few one-time steps (billing account, OAuth consent screen, Gmail filter and label) are manual. Everything is documented in [RUNBOOK.md](RUNBOOK.md), and the reasoning behind the design is in [design/spec.md](design/spec.md).

## Privacy

The web app signs people in with Google (Firebase Authentication) and only authorized accounts can read the data. The service has read-only access (`gmail.readonly`) to the owner's mailbox and only queries emails carrying a specific label. Only the purchase date, merchant, amount, currency, card digits, card type and holder first name are stored, plus what the authorized people enter in the Cards section (account names, the assignment of cards to people and statement closing/due dates). See the [privacy policy](docs/privacy.html).
