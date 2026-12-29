import { useState } from 'react';
import { api } from '../api.js';
import { countryOptions } from '../countries.js';

/** A best guess at the visitor's country, for the default in a country select. */
export function guessCountry() {
  try {
    if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'Africa/Lagos') return 'NG';
    const region = new Intl.Locale(navigator.language || 'en').maximize().region;
    return region && region !== 'NG' && region !== '001' ? region : '';
  } catch {
    return '';
  }
}

export function CountrySelect({ value, onChange, id, disabled, required }) {
  return (
    <select id={id} value={value || ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} required={required}>
      <option value="" disabled>Choose a country</option>
      {countryOptions().map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
    </select>
  );
}

/** For companies from before signup asked: where the company is based, which sets the currency it pays in. */
export function CompanyCountry({ canEdit, onChange, onError }) {
  const [country, setCountry] = useState(guessCountry());
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.put('/api/billing/country', { country });
      onChange(r.currency, r.country);
    } catch (e) {
      onError?.(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!canEdit) return <div className="note info company-country">Ask a company admin to choose the country where your company is based.</div>;
  return (
    <div className="company-country">
      <label className="muted small" htmlFor="cc-country">Where is your company based?</label>
      <CountrySelect id="cc-country" value={country} onChange={setCountry} disabled={busy} />
      <button type="button" className="btn ghost sm" disabled={!country || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
    </div>
  );
}

export const countryPrompt = 'Choose the country where your company is based first.';
