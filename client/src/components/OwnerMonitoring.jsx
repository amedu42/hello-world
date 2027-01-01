// Owner monitoring on a project: the site's location (photos are checked against it), how this week's photos checked
// out, the owner's verified reports and (on the owner's own project) inviting the contractor's site team free.
import { useEffect, useState } from 'react';
import { api, fmtDate } from '../api.js';
import { ErrorNote, Field } from './ui.jsx';

const d = (iso) => (iso ? fmtDate(iso.slice(0, 10)) : '–');

export function PhotoChecks({ week }) {
  if (!week) return null;
  return (
    <>
      <div className="mon-stats">
        <div className={week.report_days < week.work_days * 0.6 ? 'bad' : ''}><b>{week.report_days} of {week.work_days}</b><span>days reported</span></div>
        <div className={week.photos && week.verified === week.photos ? 'good' : ''}><b>{week.verified} of {week.photos}</b><span>photos verified</span></div>
        <div><b>{week.check}</b><span>to check</span></div>
        <div className={week.mismatch ? 'bad' : ''}><b>{week.mismatch}</b><span>do not match</span></div>
      </div>
      <p className="muted small">
        The last 7 days. A photo is verified when it was taken at the site, on the day it was reported. Photos without a time or place stored
        with them are checked by our engineer.
      </p>
    </>
  );
}

export function MonitoringReports({ reports }) {
  if (!reports?.length) return <p className="muted small">Your first verified report arrives on the next due day.</p>;
  return (
    <ul className="mon-reports">
      {reports.map((r) => (
        <li key={r.id}>
          <a href={`${r.pdf}?inline=1`} target="_blank" rel="noreferrer">{r.title || `Verified progress report, ${d(r.period_to)}`}</a>
          <span className="muted small"> {d(r.period_from)} to {d(r.period_to)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function OwnerMonitoring({ base, data, setData, onError, onNotice, ownProject }) {
  const m = data.monitoring;
  const [loc, setLoc] = useState('');
  const [editLoc, setEditLoc] = useState(!m?.site);
  const [invite, setInvite] = useState({ name: '', email: '' });
  const [busy, setBusy] = useState(false);
  const run = async (fn) => {
    setBusy(true);
    onError(null);
    try {
      await fn();
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const here = () =>
    navigator.geolocation?.getCurrentPosition(
      (p) => setLoc(`${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`),
      () => onError('Your browser did not share its location. Paste the coordinates or a map link instead.'),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  if (!m) return null;
  return (
    <section className="card mon-card">
      <h2 className="no-margin">Owner monitoring</h2>

      <h3>Site location</h3>
      {m.site && !editLoc ? (
        <p>
          <a href={`https://www.openstreetmap.org/?mlat=${m.site.lat}&mlon=${m.site.lng}#map=17/${m.site.lat}/${m.site.lng}`} target="_blank" rel="noreferrer">
            {m.site.lat.toFixed(5)}, {m.site.lng.toFixed(5)}
          </a>
          {data.is_admin && <button className="btn sm ghost mon-change" onClick={() => setEditLoc(true)}>Change</button>}
        </p>
      ) : data.is_admin ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              setData(await api.put(`${base}/site`, { location: loc }));
              setEditLoc(false);
              setLoc('');
              onNotice('Site location saved. Photos are checked against it.');
            });
          }}
        >
          <p className="muted small no-margin">Photos are checked against this point. Paste the coordinates or a Google Maps link, or use this device's location while you're on site.</p>
          <Field label="Site coordinates or map link">
            <input value={loc} onChange={(e) => setLoc(e.target.value)} placeholder="e.g. 6.4281, 3.4219" required />
          </Field>
          <div className="row gap">
            <button className="btn primary sm" disabled={busy}>Save location</button>
            <button type="button" className="btn ghost sm" onClick={here}>Use my location</button>
            {m.site && <button type="button" className="btn ghost sm" onClick={() => setEditLoc(false)}>Cancel</button>}
          </div>
        </form>
      ) : (
        <div className="note warn">The site location isn't set yet, so photos can't be checked against it. Ask a company admin to set it.</div>
      )}

      <h3>This week's photos</h3>
      <PhotoChecks week={m.week} />

      {ownProject && data.is_admin && (
        <>
          <h3>Invite your contractor</h3>
          <p className="muted small no-margin">
            Your contractor's site supervisor files daily reports and photos in Proj4D, free. They see this project only and don't count against your plan's members.
            The invitation tells them that the time and place of their photos, and their phone's location if they allow it, are recorded and shown to you, and
            asks them to tell anyone else who takes photos for this project.
          </p>
          <form
            className="mon-invite"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const r = await api.post('/api/auth/team', { ...invite, role: 'member', contractor_project_id: data.project.id });
                setInvite({ name: '', email: '' });
                onNotice(r.emailed === false && r.invite_link ? `Invitation ready. Email isn't set up, so send them this link: ${r.invite_link}` : `Invitation sent to ${invite.email}.`);
              });
            }}
          >
            <Field label="Name"><input value={invite.name} onChange={(e) => setInvite({ ...invite, name: e.target.value })} required /></Field>
            <Field label="Email"><input type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} required /></Field>
            <button className="btn ghost" disabled={busy}>Send invitation</button>
          </form>
        </>
      )}

      <h3>Verified reports</h3>
      <MonitoringReports reports={m.reports} />
    </section>
  );
}

/** In the client portal: the owner asks for owner monitoring, pays once the price is agreed, and gets the reports. */
export function PortalMonitoring({ projectId, company }) {
  const base = `/api/portal/projects/${projectId}/monitoring`;
  const [v, setV] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [asking, setAsking] = useState(false);
  const [form, setForm] = useState({ notes: '', phone: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const reference = q.get('reference') || q.get('trxref');
    (async () => {
      try {
        if (reference && q.get('monitoring')) {
          window.history.replaceState(null, '', window.location.pathname);
          const r = await api.post(`${base}/verify`, { reference });
          setV(r);
          if (r.ok) setNotice('Payment received. Owner monitoring has started; your first verified report arrives on the next due day.');
          else setError(`The payment was not completed${r.message ? ` (${r.message})` : ''}. You have not been charged.`);
        } else setV(await api.get(base));
      } catch (e) {
        if (e.status !== 403) setError(e.message);
      }
    })();
  }, [base]);
  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!v) return error ? <ErrorNote error={error} /> : null;
  const s = v.service;
  const st = s?.status;
  const open = !s || ['declined', 'ended'].includes(st);
  if (open && !v.available) return null;
  return (
    <section className="card mon-card portal-mon">
      <h2 className="no-margin">Owner monitoring</h2>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}
      {open ? (
        <>
          {st === 'declined' && <div className="note info">{company} did not agree to owner monitoring on this project.</div>}
          <p>{v.offer.blurb}</p>
          <ul className="ticks">{v.offer.scope.map((t) => <li key={t}>{t}</li>)}</ul>
          <p className="muted small">Priced per project: we agree the price with you after a short call. {company} must agree first, as our engineer reads their project.</p>
          {!asking ? (
            <button className="btn primary" onClick={() => setAsking(true)}>Ask for owner monitoring</button>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                run(async () => {
                  setV(await api.post(`${base}/request`, form));
                  setAsking(false);
                  setNotice(`Request sent. We've asked ${company} for permission and we'll call you to agree the price.`);
                });
              }}
            >
              <Field label="Anything we should know" hint="Optional. What worries you about the project, and how you'd like to hear from us.">
                <textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </Field>
              <Field label="Phone / WhatsApp for our call"><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="Phone number with country code" required /></Field>
              <div className="row gap">
                <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button>
                <button type="button" className="btn ghost" onClick={() => setAsking(false)}>Cancel</button>
              </div>
            </form>
          )}
        </>
      ) : st === 'consent' ? (
        <>
          <span className="status-tag risk">Waiting for {company}</span>
          <p>We've asked {company} for permission. We'll call you to agree the price once they agree.</p>
          <button className="btn ghost sm" disabled={busy} onClick={() => confirm('Withdraw your request?') && run(async () => setV(await api.post(`${base}/stop`)))}>Withdraw request</button>
        </>
      ) : st === 'requested' ? (
        <>
          <span className="status-tag risk">Agreed by {company}</span>
          <p>{company} agreed. We'll call you to agree the price; nothing is charged until you accept it.</p>
          <button className="btn ghost sm" disabled={busy} onClick={() => confirm('Withdraw your request?') && run(async () => setV(await api.post(`${base}/stop`)))}>Withdraw request</button>
        </>
      ) : st === 'approved' ? (
        <>
          <span className="status-tag ahead">Ready to start</span>
          {s.admin_message && <blockquote className="pm-notes">{s.admin_message}</blockquote>}
          <p className="pm-price"><b>{s.price}</b><span> a month, billed monthly. Cancel any time.</span></p>
          {!v.payments_enabled && <div className="note info">Online payment isn't switched on yet. We'll send you payment details.</div>}
          <div className="row gap">
            <button className="btn primary" disabled={busy || !v.payments_enabled} onClick={() => run(async () => { const { url } = await api.post(`${base}/checkout`); window.location.assign(url); })}>
              {busy ? 'Opening Paystack…' : 'Start owner monitoring'}
            </button>
            <button className="btn ghost sm" disabled={busy} onClick={() => confirm('Withdraw your request?') && run(async () => setV(await api.post(`${base}/stop`)))}>Not now</button>
          </div>
        </>
      ) : (
        <>
          <span className={`status-tag ${st === 'active' ? 'ahead' : 'risk'}`}>{st === 'active' ? 'Active' : 'Ending'}</span>
          <p className="muted">
            {st === 'active' ? `Renews monthly${s.current_period_end ? `, next on ${d(s.current_period_end)}` : ''}.` : `Your reports continue until ${d(s.current_period_end)}.`}
          </p>
          {s.subscription_status === 'attention' && <div className="note warn">The last renewal payment failed. Paystack will retry your card.</div>}
          {v.monitoring && (
            <>
              <h3>This week's photos</h3>
              <PhotoChecks week={v.monitoring.week} />
              <h3>Your verified reports</h3>
              <MonitoringReports reports={v.monitoring.reports} />
            </>
          )}
          {st === 'active' && (
            <button className="btn ghost sm danger-text" disabled={busy} onClick={() => confirm(`Cancel owner monitoring? Your reports continue until ${d(s.current_period_end)} and you won't be charged again.`) && run(async () => setV(await api.post(`${base}/stop`)))}>
              Cancel owner monitoring
            </button>
          )}
        </>
      )}
    </section>
  );
}
