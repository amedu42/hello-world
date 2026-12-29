// The currency a project's costs, variations, payments and risks are kept in.
// Any currency can be used; the company's own (from its country) is the default and is suggested first.
// Every currency is offered to everyone (naira too, e.g. for diaspora clients); naira is only suggested first in Nigeria.
import { db } from './db.js';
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

const usable = (code) => isCurrency(code);

/** The project's cost currency (a stored value that isn't a known currency falls back to the company's own). */
export function costCurrency(p) {
  p = full(p);
  return usable(p.cost_currency) ? p.cost_currency : defaultCostCurrency(p.company_id);
}

/** Currencies the project can switch to, and the few to list first. */
export function costCurrencyChoices(p) {
  p = full(p);
  const suggested = [...new Set([costCurrency(p), defaultCostCurrency(p.company_id), 'USD', 'EUR', 'GBP'])];
  return { currencies: CURRENCY_CODES, suggested };
}
export const isCostCurrency = (_p, code) => usable(code);
