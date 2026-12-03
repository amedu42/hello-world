// Payment application figures, shared by the contractor (Cost control) and the certifier (client portal).
// mode: 'draft' edits what is applied for; 'certify' edits the certified figures next to what was applied for;
// 'view' shows both read-only.
import { Field } from './ui.jsx';

const SYM = { NGN: '₦', USD: '$' };
export const money = (n, cur = 'NGN') => (n == null ? '–' : `${n < 0 ? '−' : ''}${SYM[cur] || ''}${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 0 })}`);
const num = (v) => Number(String(v ?? '').replace(/[,\s]/g, '')) || 0;
export const APP_STATUS = { draft: ['Draft', 'risk'], submitted: ['Awaiting certification', 'risk'], certified: ['Certified', 'ahead'], paid: ['Paid', 'ahead'] };

/** Live figures while editing. `side` is 'applied' or 'cert'. */
export function liveFigures(a, side) {
  const c = side === 'cert';
  const pct = (i) => num(c ? i.cert_pct ?? i.pct : i.pct);
  const work = a.items.reduce((s, i) => s + (i.budget * pct(i)) / 100, 0);
  const v = (k) => num(c ? a[`cert_${k}`] ?? a[k] : a[k]);
  const mos = v('mos');
  const gross = work + mos;
  const retention_pct = v('retention_pct');
  const retention = (gross * retention_pct) / 100;
  const advance = v('advance');
  const other = v('other_ded');
  const net = gross - retention - advance - other;
  const previous = (c ? a.certified?.previous : a.applied?.previous) ?? a.applied?.previous ?? 0;
  return { work, mos, gross, retention_pct, retention, advance, other, net, previous, due: net - previous };
}

/** Starting point for certifying: the applied figures, which the certifier then adjusts. */
export function forCertifying(a) {
  return {
    ...a,
    cert_retention_pct: a.cert_retention_pct ?? a.retention_pct,
    cert_mos: a.cert_mos ?? a.mos,
    cert_advance: a.cert_advance ?? a.advance,
    cert_other_ded: a.cert_other_ded ?? a.other_ded,
    cert_other_note: a.cert_other_note ?? a.other_note ?? '',
    items: a.items.map((i) => ({ ...i, cert_pct: i.cert_pct ?? i.pct })),
  };
}

export function ApplicationFigures({ a, cur, mode, onChange }) {
  const draft = mode === 'draft';
  const certify = mode === 'certify';
  const showCert = certify || Boolean(a.certified);
  const applied = draft ? liveFigures(a, 'applied') : a.applied;
  const cert = certify ? liveFigures(a, 'cert') : a.certified;
  const setItem = (k, key, val) => onChange({ ...a, items: a.items.map((x, j) => (j === k ? { ...x, [key]: val } : x)) });
  const field = (key) => (certify ? `cert_${key}` : key);
  const editAdj = draft || certify;
  const total = a.items.reduce((s, i) => s + i.budget, 0);
  const row = (label, ap, ce, opts = {}) => (
    <tr className={opts.total ? 'total' : ''} key={label}>
      <td>{label}</td>
      <td className="num">{money(ap, cur)}</td>
      {showCert && <td className={`num ${ce != null && ap != null && Math.round(ce) !== Math.round(ap) ? 'warn-text' : ''}`}>{money(ce, cur)}</td>}
    </tr>
  );
  return (
    <>
      <div className="table-scroll">
        <table className="table compact val-table">
          <thead>
            <tr>
              <th>Item</th><th className="num">Contract value</th><th className="num">Recorded progress</th>
              <th className="num">{showCert ? 'Applied' : '% complete'}</th>
              {showCert && <th className="num">Certified</th>}
              <th className="num">{showCert ? 'Certified value' : 'Value to date'}</th>
            </tr>
          </thead>
          <tbody>
            {a.items.map((i, k) => {
              const cp = i.cert_pct ?? i.pct;
              return (
                <tr key={i.id}>
                  <td>{i.name}</td>
                  <td className="num">{money(i.budget, cur)}</td>
                  <td className="num muted">{i.progress == null ? '–' : `${i.progress}%`}</td>
                  <td className="num">
                    {draft ? <input className="cell-input num pct-input" inputMode="decimal" value={i.pct} aria-label={`% applied for ${i.name}`} onChange={(e) => setItem(k, 'pct', e.target.value)} /> : `${i.pct}%`}
                  </td>
                  {showCert && (
                    <td className={`num ${num(cp) !== num(i.pct) ? 'warn-text' : ''}`}>
                      {certify ? <input className="cell-input num pct-input" inputMode="decimal" value={cp} aria-label={`% certified for ${i.name}`} onChange={(e) => setItem(k, 'cert_pct', e.target.value)} /> : `${cp}%`}
                    </td>
                  )}
                  <td className="num">{money((i.budget * num(showCert ? cp : i.pct)) / 100, cur)}</td>
                </tr>
              );
            })}
            <tr className="total">
              <td>Total</td><td className="num">{money(total, cur)}</td><td />
              <td className="num">{total ? `${Math.round((applied.work / total) * 1000) / 10}%` : '–'}</td>
              {showCert && <td className="num">{total && cert ? `${Math.round((cert.work / total) * 1000) / 10}%` : '–'}</td>}
              <td className="num">{money(showCert ? cert?.work : applied.work, cur)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {editAdj && (
        <div className="adj-grid">
          <Field label="Retention (%)"><input inputMode="decimal" value={a[field('retention_pct')] ?? ''} onChange={(e) => onChange({ ...a, [field('retention_pct')]: e.target.value })} /></Field>
          <Field label={`Materials on site (${SYM[cur]})`} hint="Value to date, if the contract pays for them"><input inputMode="decimal" value={a[field('mos')] ?? ''} onChange={(e) => onChange({ ...a, [field('mos')]: e.target.value })} placeholder="0" /></Field>
          <Field label={`Advance recovered to date (${SYM[cur]})`}><input inputMode="decimal" value={a[field('advance')] ?? ''} onChange={(e) => onChange({ ...a, [field('advance')]: e.target.value })} placeholder="0" /></Field>
          <Field label={`Other deductions to date (${SYM[cur]})`} hint="Penalties, withholdings, contra charges"><input inputMode="decimal" value={a[field('other_ded')] ?? ''} onChange={(e) => onChange({ ...a, [field('other_ded')]: e.target.value })} placeholder="0" /></Field>
          {num(a[field('other_ded')]) > 0 && <Field label="Reason for other deductions" className="span2"><input value={a[field('other_note')] || ''} maxLength={200} onChange={(e) => onChange({ ...a, [field('other_note')]: e.target.value })} /></Field>}
        </div>
      )}
      <table className="table cert-sum">
        <thead><tr><th /><th className="num">{showCert ? 'Applied' : 'Amount'}</th>{showCert && <th className="num">Certified</th>}</tr></thead>
        <tbody>
          {row('Value of work done to date', applied.work, cert?.work)}
          {(applied.mos > 0 || cert?.mos > 0) && row('Materials on site', applied.mos, cert?.mos)}
          {row('Gross value to date', applied.gross, cert?.gross)}
          {row(`Less retention (${showCert && cert ? cert.retention_pct : applied.retention_pct}%)`, -applied.retention, cert ? -cert.retention : null)}
          {(applied.advance > 0 || cert?.advance > 0) && row('Less advance recovered', -applied.advance, cert ? -cert.advance : null)}
          {(applied.other > 0 || cert?.other > 0) && row('Less other deductions', -applied.other, cert ? -cert.other : null)}
          {row('Less previously certified', -applied.previous, cert ? -cert.previous : null)}
          {row(showCert ? 'Amount due' : 'Amount applied for', applied.due, cert?.due, { total: true })}
        </tbody>
      </table>
    </>
  );
}
