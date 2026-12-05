// Contractor side of the client portal: invite clients to a project, choose what they see, preview it.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { ErrorNote, Field, Spinner } from '../components/ui.jsx';
import PortalProjectView from '../components/PortalProjectView.jsx';

const ago = (s) => (s ? fmtDate(s.slice(0, 10)) : '–');

export default function ClientPortalPage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [form, setForm] = useState({ name: '', email: '', role: 'client' });
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [showPreview, setShowPreview] = useState(false);

  useEffect(() => {
    api.get(`/api/projects/${id}/clients`).then(setData).catch((e) => setError(e.message));
  }, [id]);

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const loadPreview = () => api.get(`/api/projects/${id}/portal-preview`).then(setPreview).catch((e) => setError(e.message));
  useEffect(() => {
    if (showPreview) loadPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPreview, data?.settings]);

  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading…" />;

  const crumbs = (
    <nav className="crumbs">
      <Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>{data.project.name}</Link> / <span>Client portal</span>
    </nav>
  );

  if (!data.access) {
    return (
      <>
        {crumbs}
        <div className="page-head"><div><h1>Client portal <span className="premium-tag">Starter</span></h1><p className="muted">Give your clients their own login to follow this project.</p></div></div>
        <section className="card premium-pitch">
          <ul className="ticks">
            <li>Clients see progress against the programme, milestones, published progress reports and site photos for <b>this project only</b>.</li>
            <li>You choose whether to also share daily reports, site issues, attendance or materials.</li>
            <li>Clients get an email whenever you publish a weekly, monthly, status or milestone report.</li>
            <li>Branded with your logo and colours.</li>
          </ul>
          <p>Included in Starter (view only, 1 client per project), Professional (clients can comment, approve and certify) and Business (unlimited clients).</p>
          <Link className="btn primary" to="/billing">See plans</Link>
        </section>
      </>
    );
  }

  const used = data.clients.length;
  const full = data.seats != null && used >= data.seats;
  const resultNote = (res, who) => {
    setData(res);
    setNotice(res.emailed ? `Invitation emailed to ${who}.` : res.invite_link ? `Email isn't set up on the server, so send ${who} this link yourself: ${res.invite_link}` : null);
  };

  return (
    <div className="client-portal-admin">
      {crumbs}
      <div className="page-head">
        <div>
          <h1>Client portal</h1>
          <p className="muted">Clients you invite can follow <b>{data.project.name}</b> only. They never see your other projects or anything you don't share.</p>
        </div>
        <div className="row gap wrap head-actions">
          <button className="btn ghost" onClick={() => setShowPreview((s) => !s)}>{showPreview ? 'Hide preview' : 'Preview as client'}</button>
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success stack-note"><span className="break">{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}
      {data.view_only && (
        <div className="note info">
          <span>
            Your plan's portal is <b>view only</b>: your client can follow progress and download published reports, but can't comment, approve or certify.{' '}
            <Link to="/billing">Upgrade to {data.full_portal_plan || 'Professional'}</Link> to add certifiers and consultants and let clients comment and approve.
          </span>
        </div>
      )}

      <div className="portal-admin-grid">
        <section className="card">
          <div className="row between wrap gap">
            <h2 className="no-margin">Clients</h2>
            <span className="muted small">{data.seats == null ? `${used} invited · unlimited on your plan` : `${used} of ${data.seats} on your plan`}</span>
          </div>
          {data.clients.length === 0 ? (
            <p className="muted">No clients yet. Invite the client, their project manager or other stakeholders below.</p>
          ) : (
            <ul className="client-list">
              {data.clients.map((c) => (
                <li key={c.id}>
                  <div className="avatar sm" aria-hidden="true">{c.name.slice(0, 1).toUpperCase()}</div>
                  <div className="grow">
                    <b>{c.name}</b>{!data.view_only && c.role === 'certifier' && <span className="badge sm">Certifier</span>}{!data.view_only && c.role === 'consultant' && <span className="badge sm">Consultant</span>}
                    <div className="muted small break">{c.email}</div>
                    <div className="small">
                      {c.paused ? <span className="badge sm warn-badge">paused: over plan limit</span> : c.active ? <span className="status-tag ahead">Active</span> : <span className="status-tag risk">Invited</span>}
                      <span className="muted"> · {c.last_viewed_at ? `Last viewed ${ago(c.last_viewed_at)}` : `Added ${ago(c.added_at)}`}</span>
                    </div>
                  </div>
                  <div className="row gap">
                    {!data.view_only && <select
                      className="inline-select"
                      aria-label={`Role for ${c.name}`}
                      value={c.role || 'client'}
                      disabled={busy}
                      onChange={(e) => {
                        const role = e.target.value;
                        run(async () => { setData(await api.put(`/api/projects/${id}/clients/${c.id}`, { role })); setNotice(role === 'certifier' ? `${c.name} can now certify payment applications.` : role === 'consultant' ? `${c.name} can now answer RFIs, approve hold points, verify snags and raise NCRs.` : `${c.name} is now a regular client.`); });
                      }}
                    >
                      <option value="client">Client</option>
                      <option value="certifier">Certifier (client's QS)</option>
                      <option value="consultant">Consultant (architect / engineer)</option>
                    </select>}
                    {!c.active && (
                      <button className="btn ghost sm" disabled={busy} onClick={() => run(async () => resultNote(await api.post(`/api/projects/${id}/clients/${c.id}/resend`), c.email))}>Resend</button>
                    )}
                    <button
                      className="btn ghost sm danger-text"
                      disabled={busy}
                      onClick={() => confirm(`Remove ${c.name}'s access to ${data.project.name}?`) && run(async () => { setData(await api.del(`/api/projects/${id}/clients/${c.id}`)); setNotice(`${c.name} no longer has access.`); })}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {full ? (
            <div className="note info">
              <span>
                You've used {data.seats === 1 ? 'the 1 client place' : `all ${data.seats} client places`} for this project.{' '}
                {data.view_only ? <><Link to="/billing">Upgrade to {data.full_portal_plan || 'Professional'}</Link> for more clients.</> : <><Link to="/billing">Upgrade to Business</Link> for unlimited clients.</>}
              </span>
            </div>
          ) : (
            <form
              className="invite-form"
              onSubmit={(e) => {
                e.preventDefault();
                run(async () => {
                  resultNote(await api.post(`/api/projects/${id}/clients`, form), form.email);
                  setForm({ name: '', email: '', role: 'client' });
                });
              }}
            >
              <Field label="Name"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="e.g. Mr. Pius" /></Field>
              <Field label="Email"><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required placeholder="client@example.com" /></Field>
              {!data.view_only && (
                <Field label="Role">
                  <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                    <option value="client">Client or stakeholder</option>
                    <option value="certifier">Certifier (client's QS, certifies payments)</option>
                    <option value="consultant">Consultant (architect / engineer: RFIs and quality)</option>
                  </select>
                </Field>
              )}
              <button className="btn primary" disabled={busy}>{busy ? 'Inviting…' : 'Invite'}</button>
            </form>
          )}
          <p className="muted small">They get an email to set a password, then log in at <span className="break">{data.portal_url}</span>.{data.view_only ? '' : <> A <b>certifier</b> also reviews and certifies your payment applications there. A <b>consultant</b> answers your RFIs, approves hold points, verifies fixed snags and raises NCRs (certifiers can answer RFIs too).</>}</p>
        </section>

        <section className="card">
          <h2 className="no-margin">What clients can see</h2>
          <p className="muted small">Published progress reports and their photos are always shared. Drafts never are.</p>
          <div className="share-list">
            {data.options.map((o) => (
              <label key={o.key} className="share-row">
                <input
                  type="checkbox"
                  checked={data.settings[o.key]}
                  disabled={busy}
                  onChange={(e) => run(async () => setData(await api.put(`/api/projects/${id}/portal-settings`, { [o.key]: e.target.checked })))}
                />
                <span><b>{o.label}</b><span className="muted small">{o.hint}</span></span>
              </label>
            ))}
          </div>
        </section>
      </div>

      {showPreview && (
        <section className="portal-preview">
          <div className="preview-banner">Preview: this is exactly what your clients see for this project.</div>
          {preview ? <PortalProjectView v={preview} /> : <Spinner label="Loading preview…" />}
        </section>
      )}
    </div>
  );
}
