// The currency a project's costs, variations, payments and risks are kept in.
// Any currency can be used; the company's own (from its country) is the default and is suggested first.
// Naira is offered to companies in Nigeria or billed in naira, or to a project that already holds naira figures.
import { db } from './db.js';
import { companyCurrency } from './plans.js';
import { CURRENCY_CODES, currencyOfCountry, isCurrency } from './currency.js';

const company = (id) => db.prepare('SELECT country, in_nigeria FROM companies WHERE id = ?').get(id) || {};
// Callers sometimes pass a partial project row; fill in what the rule needs.
const full = (p) => (p.company_id != null && p.cost_currency !== undefined ? p : { ...p, ...db.prepare('SELECT company_id, cost_currency FROM projects WHERE id = ?').get(p.id) });

/** Currency for a new project's costs: the company's own. */
export function defaultCostCurrency(companyId) {
  const c = company(companyId);
  if (c.country) return currencyOfCountry(c.country) || 'USD';
  return c.in_nigeria ? 'NGN' : 'USD';
}

function hasFigures(projectId) {
  return Boolean(db.prepare('SELECT 1 FROM cost_lines WHERE project_id = ? UNION ALL SELECT 1 FROM costs WHERE project_id = ? LIMIT 1').get(projectId, projectId));
}
function nairaAllowed(p) {
  return company(p.company_id).country === 'NG' || companyCurrency(p.company_id) !== 'USD' || (p.cost_currency === 'NGN' && hasFigures(p.id));
}
const usable = (p, code) => isCurrency(code) && (code !== 'NGN' || nairaAllowed(p));

/** The project's cost currency. A stored value that isn't usable (e.g. the old naira default) falls back to the company's own. */
export function costCurrency(p) {
  p = full(p);
  return usable(p, p.cost_currency) ? p.cost_currency : defaultCostCurrency(p.company_id);
}

/** Currencies the project can switch to, and the few to list first. */
export function costCurrencyChoices(p) {
  p = full(p);
  const naira = nairaAllowed(p);
  const currencies = CURRENCY_CODES.filter((c) => c !== 'NGN' || naira);
  const suggested = [...new Set([costCurrency(p), defaultCostCurrency(p.company_id), 'USD', 'EUR', 'GBP'])].filter((c) => currencies.includes(c));
  return { currencies, suggested };
}
export const isCostCurrency = (p, code) => usable(full(p), code);
