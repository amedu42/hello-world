import { useState } from 'react';
import { api } from '../api.js';

/** Where the company is based, which sets the currency it pays in: naira in Nigeria, US dollars outside. */
export function CompanyCountry({ currency, canEdit, onChange, onError }) {
  const [busy, setBusy] = useState(false);
  const pick = async (inNigeria) => {
    if (!canEdit || busy || currency === (inNigeria ? 'NGN' : 'USD')) return;
    setBusy(true);
    try {
      const r = await api.put('/api/billing/country', { in_nigeria: inNigeria });
      onChange(r.currency);
    } catch (e) {
      onError?.(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="company-country">
      <span className="muted small">Company based</span>
      <div className="segmented" role="group" aria-label="Where your company is based">
        {[[true, 'NGN', 'In Nigeria · ₦'], [false, 'USD', 'Outside Nigeria · $']].map(([v, c, label]) => (
          <label key={c} className={currency === c ? 'on' : ''}>
            <input type="radio" name="company-country" checked={currency === c} disabled={!canEdit || busy} onChange={() => pick(v)} /> {label}
          </label>
        ))}
      </div>
    </div>
  );
}

export const countryPrompt = 'Choose where your company is based first: companies in Nigeria pay in naira, companies outside Nigeria in US dollars.';
