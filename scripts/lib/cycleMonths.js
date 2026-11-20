// Statement month ('YYYY-MM') of the card closings that do not have one yet.
//
// Rule: a closing takes the month of its date, except when its account has two closings in that
// same month: the earlier one is the statement of the previous month (a bank that closes on the
// 1st or 2nd). Stored months are kept as they are. Afterwards, per account and ordered by date, the
// months must be strictly increasing (the same rule the web app validates); every break is a conflict.

export const cycleKey = ({ accountId, closingDate }) => `${accountId}_${closingDate}`;

const dateMonth = (closingDate) => closingDate.slice(0, 7);
const byClosingDate = (a, b) => (a.closingDate < b.closingDate ? -1 : a.closingDate > b.closingDate ? 1 : 0);

function previousMonth(month) {
  const [year, number] = month.split('-').map(Number);
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, '0')}`;
}

export function assignCycleMonths(cycles) {
  const months = {};
  const conflicts = [];
  const accountIds = [...new Set(cycles.map((c) => c.accountId))].sort();

  for (const accountId of accountIds) {
    const own = cycles.filter((c) => c.accountId === accountId).sort(byClosingDate);
    const resolved = own.map((cycle, index) => {
      if (typeof cycle.month === 'string') return cycle;
      const sameMonth = own.filter((o) => dateMonth(o.closingDate) === dateMonth(cycle.closingDate));
      const isEarly = sameMonth.length > 1 && sameMonth[0] === own[index];
      const month = isEarly ? previousMonth(dateMonth(cycle.closingDate)) : dateMonth(cycle.closingDate);
      months[cycleKey(cycle)] = month;
      return { ...cycle, month };
    });
    resolved.forEach((cycle, index) => {
      const before = resolved[index - 1];
      if (before && before.month >= cycle.month) {
        conflicts.push(
          `${accountId}: closing ${cycle.closingDate} (${cycle.month}) is not after closing ${before.closingDate} (${before.month}); fix it by hand`,
        );
      }
    });
  }
  return { months, conflicts };
}
