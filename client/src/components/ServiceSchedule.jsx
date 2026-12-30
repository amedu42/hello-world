// When a done-for-you service's reports and valuations are due on this project, and (for admins) a form to change it.
import { useState } from 'react';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordinal = (n) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
const zones = (() => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['UTC', 'Africa/Lagos', 'Europe/London', 'America/New_York'];
  }
})();
const zoneName = (tz) => tz.replace(/_/g, ' ');

/** "Every Monday at 08:00" and so on, for each deliverable. */
const rule = (kind, sc) =>
  kind === 'weekly' || kind === 'monitoring' ? `Every ${WEEKDAYS[sc.weekly_day]} at ${sc.due_time}, for the week before` : kind === 'monthly' ? `The ${ordinal(sc.monthly_day)} of each month at ${sc.due_time}, for the month before` : `The ${ordinal(sc.valuation_day)} of each month at ${sc.due_time}`;

export default function ServiceSchedule({ schedule: sc, editable, onSave, title = 'When reports are due' }) {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const has = (k) => sc.items.some((i) => i.kind === k);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave({ ...form, weekly_day: Number(form.weekly_day), monthly_day: Number(form.monthly_day), valuation_day: Number(form.valuation_day) });
      setForm(null);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="svc-schedule">
      <div className="svc-schedule-head">
        <h2 className="no-margin">{title}</h2>
        {editable && !form && <button className="btn sm ghost" onClick={() => setForm({ weekly_day: sc.weekly_day, monthly_day: sc.monthly_day, valuation_day: sc.valuation_day, due_time: sc.due_time, timezone: sc.timezone })}>Change the schedule</button>}
      </div>
      {!form ? (
        <>
          <ul className="svc-schedule-list">
            {sc.items.map((i) => (
              <li key={i.kind}>
                <b>{i.name}</b>
                <span>{rule(i.kind, sc)}</span>
                {i.next && <span className="muted small">Next due {i.next}</span>}
              </li>
            ))}
          </ul>
          <p className="muted small no-margin">Times are {zoneName(sc.timezone)} time.</p>
        </>
      ) : (
        <form onSubmit={save} className="svc-schedule-form">
          <label className="field">
            <span className="field-label">{has('monitoring') ? 'Verified report due on' : 'Weekly report due on'}</span>
            <select value={form.weekly_day} onChange={set('weekly_day')}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
          </label>
          {has('monthly') && (
          <label className="field">
            <span className="field-label">Monthly report due on the</span>
            <select value={form.monthly_day} onChange={set('monthly_day')}>{Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{ordinal(i + 1)}</option>)}</select>
          </label>
          )}
          {has('valuation') && (
            <label className="field">
              <span className="field-label">Valuation due on the</span>
              <select value={form.valuation_day} onChange={set('valuation_day')}>{Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{ordinal(i + 1)}</option>)}</select>
            </label>
          )}
          <label className="field">
            <span className="field-label">Due time</span>
            <input type="time" value={form.due_time} onChange={set('due_time')} required />
          </label>
          <label className="field">
            <span className="field-label">Time zone</span>
            <select value={form.timezone} onChange={set('timezone')}>{(zones.includes(form.timezone) ? zones : [form.timezone, ...zones]).map((z) => <option key={z} value={z}>{zoneName(z)}</option>)}</select>
          </label>
          <p className="muted small svc-schedule-note">Reports and valuations already drafted keep their date. The rest move to the new schedule.</p>
          {error && <p className="queue-warn small no-margin" role="alert">{error}</p>}
          <div className="queue-actions svc-schedule-actions">
            <button className="btn sm primary" disabled={busy}>Save schedule</button>
            <button type="button" className="btn sm ghost" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
