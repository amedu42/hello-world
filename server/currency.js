// Currencies for cost control: each country's own currency, with names and symbols from Intl.
// The same file is in client/src/currency.js; keep them identical.

// ISO 3166 country -> ISO 4217 currency in everyday use.
const BY_COUNTRY = {
  AF: 'AFN', AX: 'EUR', AL: 'ALL', DZ: 'DZD', AS: 'USD', AD: 'EUR', AO: 'AOA', AI: 'XCD', AQ: 'USD', AG: 'XCD', AR: 'ARS', AM: 'AMD', AW: 'AWG', AU: 'AUD',
  AT: 'EUR', AZ: 'AZN', BS: 'BSD', BH: 'BHD', BD: 'BDT', BB: 'BBD', BY: 'BYN', BE: 'EUR', BZ: 'BZD', BJ: 'XOF', BM: 'BMD', BT: 'BTN', BO: 'BOB', BQ: 'USD',
  BA: 'BAM', BW: 'BWP', BR: 'BRL', IO: 'USD', VG: 'USD', BN: 'BND', BG: 'BGN', BF: 'XOF', BI: 'BIF', CV: 'CVE', KH: 'KHR', CM: 'XAF', CA: 'CAD', KY: 'KYD',
  CF: 'XAF', TD: 'XAF', CL: 'CLP', CN: 'CNY', CX: 'AUD', CC: 'AUD', CO: 'COP', KM: 'KMF', CG: 'XAF', CD: 'CDF', CK: 'NZD', CR: 'CRC', CI: 'XOF', HR: 'EUR',
  CU: 'CUP', CW: 'ANG', CY: 'EUR', CZ: 'CZK', DK: 'DKK', DJ: 'DJF', DM: 'XCD', DO: 'DOP', EC: 'USD', EG: 'EGP', SV: 'USD', GQ: 'XAF', ER: 'ERN', EE: 'EUR',
  SZ: 'SZL', ET: 'ETB', FK: 'FKP', FO: 'DKK', FJ: 'FJD', FI: 'EUR', FR: 'EUR', GF: 'EUR', PF: 'XPF', GA: 'XAF', GM: 'GMD', GE: 'GEL', DE: 'EUR', GH: 'GHS',
  GI: 'GIP', GR: 'EUR', GL: 'DKK', GD: 'XCD', GP: 'EUR', GU: 'USD', GT: 'GTQ', GG: 'GBP', GN: 'GNF', GW: 'XOF', GY: 'GYD', HT: 'HTG', HN: 'HNL', HK: 'HKD',
  HU: 'HUF', IS: 'ISK', IN: 'INR', ID: 'IDR', IR: 'IRR', IQ: 'IQD', IE: 'EUR', IM: 'GBP', IL: 'ILS', IT: 'EUR', JM: 'JMD', JP: 'JPY', JE: 'GBP', JO: 'JOD',
  KZ: 'KZT', KE: 'KES', KI: 'AUD', XK: 'EUR', KW: 'KWD', KG: 'KGS', LA: 'LAK', LV: 'EUR', LB: 'LBP', LS: 'LSL', LR: 'LRD', LY: 'LYD', LI: 'CHF', LT: 'EUR',
  LU: 'EUR', MO: 'MOP', MG: 'MGA', MW: 'MWK', MY: 'MYR', MV: 'MVR', ML: 'XOF', MT: 'EUR', MH: 'USD', MQ: 'EUR', MR: 'MRU', MU: 'MUR', YT: 'EUR', MX: 'MXN',
  FM: 'USD', MD: 'MDL', MC: 'EUR', MN: 'MNT', ME: 'EUR', MS: 'XCD', MA: 'MAD', MZ: 'MZN', MM: 'MMK', NA: 'NAD', NR: 'AUD', NP: 'NPR', NL: 'EUR', NC: 'XPF',
  NZ: 'NZD', NI: 'NIO', NE: 'XOF', NG: 'NGN', NU: 'NZD', NF: 'AUD', KP: 'KPW', MK: 'MKD', MP: 'USD', NO: 'NOK', OM: 'OMR', PK: 'PKR', PW: 'USD', PS: 'ILS',
  PA: 'PAB', PG: 'PGK', PY: 'PYG', PE: 'PEN', PH: 'PHP', PN: 'NZD', PL: 'PLN', PT: 'EUR', PR: 'USD', QA: 'QAR', RE: 'EUR', RO: 'RON', RU: 'RUB', RW: 'RWF',
  WS: 'WST', SM: 'EUR', ST: 'STN', SA: 'SAR', SN: 'XOF', RS: 'RSD', SC: 'SCR', SL: 'SLE', SG: 'SGD', SX: 'ANG', SK: 'EUR', SI: 'EUR', SB: 'SBD', SO: 'SOS',
  ZA: 'ZAR', KR: 'KRW', SS: 'SSP', ES: 'EUR', LK: 'LKR', BL: 'EUR', SH: 'SHP', KN: 'XCD', LC: 'XCD', MF: 'EUR', PM: 'EUR', VC: 'XCD', SD: 'SDG', SR: 'SRD',
  SJ: 'NOK', SE: 'SEK', CH: 'CHF', SY: 'SYP', TW: 'TWD', TJ: 'TJS', TZ: 'TZS', TH: 'THB', TL: 'USD', TG: 'XOF', TK: 'NZD', TO: 'TOP', TT: 'TTD', TN: 'TND',
  TR: 'TRY', TM: 'TMT', TC: 'USD', TV: 'AUD', UG: 'UGX', UA: 'UAH', AE: 'AED', GB: 'GBP', US: 'USD', UM: 'USD', VI: 'USD', UY: 'UYU', UZ: 'UZS', VU: 'VUV',
  VA: 'EUR', VE: 'VES', VN: 'VND', WF: 'XPF', EH: 'MAD', YE: 'YER', ZM: 'ZMW', ZW: 'USD',
};

/** The currency used in a country, or null. */
export const currencyOfCountry = (country) => BY_COUNTRY[country] || null;
/** Every currency in use somewhere, plus the common contract currencies. */
export const CURRENCY_CODES = [...new Set([...Object.values(BY_COUNTRY), 'USD', 'EUR', 'GBP'])].sort();
export const isCurrency = (code) => CURRENCY_CODES.includes(code);

let names;
/** "Kenyan Shilling" */
export function currencyName(code) {
  try {
    names ||= new Intl.DisplayNames(['en'], { type: 'currency' });
    return names.of(code);
  } catch {
    return code;
  }
}

const symbols = {};
/** "$", "£", "€", "₦"; "KES " for currencies without a short symbol. */
export function currencySymbol(code) {
  if (!code) return '';
  if (symbols[code] == null) {
    let s = code;
    try {
      s = new Intl.NumberFormat('en-GB', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(1).find((p) => p.type === 'currency')?.value || code;
    } catch {}
    symbols[code] = /[A-Za-z]$/.test(s) ? `${s} ` : s;
  }
  return symbols[code];
}

/** Whole amounts with the currency symbol: "£12,500", "−$400", "KES 1,200,000". */
export const formatMoney = (n, code) =>
  n == null ? '–' : `${n < 0 ? '−' : ''}${currencySymbol(code)}${Math.abs(Number(n)).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`;

/** Currencies for a select: the suggested ones first, then the rest by name. */
export function currencyOptions(codes, suggested = []) {
  const top = suggested.filter((c) => codes.includes(c));
  const rest = codes.filter((c) => !top.includes(c)).map((code) => ({ code, name: currencyName(code) })).sort((a, b) => a.name.localeCompare(b.name));
  return { top: top.map((code) => ({ code, name: currencyName(code) })), rest };
}
