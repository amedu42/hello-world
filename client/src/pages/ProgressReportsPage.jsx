// Weekly / monthly / status / milestone reports for a project (Professional plan): list and "New report".
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { Sparkle } from '../App.jsx';
import { prepareImage } from '../images.js';
import { ErrorNote, Field, Modal, Spinner } from '../components/ui.jsx';
import { Icon } from '../components/AppShell.jsx';
import { PageHead, Seg } from '../components/SectionPage.jsx';

const DESCRIPTIONS = {
  weekly: 'Work completed, planned vs actual, two-week look-ahead and challenges for the week.',
  monthly: 'The same for a month: progress, programme position, look-ahead and site resources.',
  status: 'Work-in-progress status: completion by phase, schedule variance, remaining work and forecast finish.',
  milestone: 'Target vs actual completion dates for key phases and practical completion.',
};

const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
/** Monday–Sunday week containing the date. */
function weekOf(dateIso) {
  const d = new Date(dateIso + 'T12:00:00');
  const monday = new Date(d);
  monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return { from: iso(monday), to: iso(sunday) };
}
function monthOf(ym) {
  const [y, m] = ym.split('-').map(Number);
  return { from: `${ym}-01`, to: iso(new Date(y, m, 0, 12)) };
}

export default function ProgressReportsPage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    api.get(`/api/projects/${id}/progress-reports`).then(setData).catch((e) => setError(e.message));
  }, [id]);

  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading…" />;
  const allowed = (type) => !data.allowed_types || data.allowed_types.includes(type);

  const reports = data.reports;
  const draft = reports.find((r) => r.status === 'draft');
  const thisWeek = weekOf(todayISO());
  const weekDone = reports.some((r) => r.type === 'weekly' && r.period_from === thisWeek.from);
  const count = (f) => reports.filter(f).length;
  const filters = [
    ['all', 'All', reports.length],
    ...data.types.filter((t) => reports.some((r) => r.type === t.key)).map((t) => [t.key, t.name.replace(/ (progress )?report$/i, ''), count((r) => r.type === t.key)]),
    ...(draft ? [['draft', 'Drafts', count((r) => r.status !== 'published')]] : []),
  ];
  const shown = reports.filter((r) => filter === 'all' || (filter === 'draft' ? r.status !== 'published' : r.type === filter));
  const period = (r) => (r.period_from ? `${fmtDate(r.period_from, { day: 'numeric', month: 'short' })} – ${fmtDate(r.period_to)}` : `As of ${fmtDate(r.period_to)}`);
  const sub = data.access
    ? reports.length ? `${reports.length} report${reports.length === 1 ? '' : 's'}${draft ? ` · ${count((r) => r.status === 'draft')} in draft` : ''}` : 'Built from your programme and daily reports. AI writes the first draft; you edit and publish.'
    : 'Weekly, monthly, status and milestone reports built from your programme and daily reports.';

  return (
    <div className="prog-reports">
      <PageHead title={<>Progress reports {!data.access && <span className="premium-tag">Starter</span>}</>} sub={sub}>
        {data.access && (
          <button className="btn primary sp-soft" onClick={() => setCreating(true)}>
            <Sparkle /> New<span className="desk-only-inline"> report</span>
          </button>
        )}
      </PageHead>
      <ErrorNote error={error} onClose={() => setError(null)} />

      {!data.access ? (
        <section className="sp-empty pr-pitch">
          <h2>Progress reports start on the Starter plan</h2>
          <ul className="ticks">
            {Object.entries(DESCRIPTIONS).map(([k, v]) => (
              <li key={k}><b>{data.types.find((t) => t.key === k)?.name}:</b> {v}</li>
            ))}
            <li>Numbers come straight from your programme and daily reports; AI writes the narrative. Edit everything, then publish and download the PDF.</li>
          </ul>
          <p className="muted">Weekly reports are included in the Starter plan; monthly, status and milestone reports in {data.upgrade_plan || 'Professional'} and above. Daily progress reports stay available on every plan.</p>
          <Link className="btn primary" to="/billing">See plans</Link>
        </section>
      ) : (
        <>
          {draft ? (
            <Link className="card pr-next" to={`/progress-reports/${draft.id}`}>
              <span className="pr-next-ico"><Sparkle /></span>
              <span className="t"><b>{draft.type_name} {draft.code} is in draft</b><span className="muted">{period(draft)} · last edited {fmtDate(draft.updated_at.slice(0, 10), { weekday: 'short', day: 'numeric', month: 'short' })}</span></span>
              <span className="pr-next-go">Continue editing</span>
            </Link>
          ) : allowed('weekly') && !weekDone && reports.length > 0 ? (
            <button className="card pr-next" onClick={() => setCreating('weekly')}>
              <span className="pr-next-ico"><Sparkle /></span>
              <span className="t"><b>This week's report isn't written yet</b><span className="muted">{fmtDate(thisWeek.from, { day: 'numeric', month: 'short' })} – {fmtDate(thisWeek.to)}</span></span>
              <span className="pr-next-go">Write it</span>
            </button>
          ) : null}

          <div className="sp-grid">
            {reports.length === 0 ? (
              <section className="sp-empty">
                <h2>No progress reports yet</h2>
                <p className="muted">Pick a type and a period; Proj4D fills in the numbers from your programme and daily reports and AI writes a first draft for you to edit.</p>
                <button className="btn primary" onClick={() => setCreating(true)}><Sparkle /> Write the first report</button>
              </section>
            ) : (
              <section className="card sp-flush">
                {filters.length > 2 && <div className="sp-tools"><Seg options={filters} value={filter} onChange={setFilter} label="Show" /></div>}
                <div className="pr-row sp-th desk-only" aria-hidden="true"><span>Report</span><span>Type</span><span>Status</span><span>Updated</span><span /></div>
                {shown.map((r) => (
                  <div key={r.id} className="pr-row">
                    <div className="pr-main">
                      <span className="pr-code">{r.code}<span className="phone-only-inline"> · {r.type_name}</span></span>
                      <Link to={`/progress-reports/${r.id}`} className="pr-link">{period(r)}</Link>
                    </div>
                    <span className="pr-kind desk-only-inline">{r.type_name}</span>
                    <span className="pr-status"><StatusTag status={r.status} /></span>
                    <span className="muted pr-upd"><span className="phone-only-inline">Updated </span>{fmtDate(r.updated_at.slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                    {r.status !== 'generating' ? (
                      <a className="icon-btn pr-dl" href={`/api/progress-reports/${r.id}/pdf`} aria-label={`Download ${r.code} PDF`} title="Download PDF"><Icon name="download" size={16} /></a>
                    ) : <span />}
                  </div>
                ))}
                {!shown.length && <p className="muted sp-foot">No reports match.</p>}
              </section>
            )}

            <aside className="sp-aside pr-aside">
              <section className="card">
                <h2>Report types</h2>
                {data.types.map((t) => (
                  <div key={t.key} className="sp-li pr-type-li">
                    <div className="t"><div>{t.name}</div><div className="muted">{DESCRIPTIONS[t.key]}</div></div>
                    {allowed(t.key) ? (
                      <button className="linkish small" onClick={() => setCreating(t.key)}>New</button>
                    ) : (
                      <Link to="/billing" className="sp-chip" title={`Included in ${data.upgrade_plan || 'Professional'} and above`}>{data.upgrade_plan || 'Professional'}</Link>
                    )}
                  </div>
                ))}
              </section>
              <section className="card sp-links">
                <div className="sp-li"><span className="muted">Looking for the daily reports?</span><Link to={`/projects/${id}/reports`}>Daily reports</Link></div>
              </section>
            </aside>
          </div>
        </>
      )}

      {creating && <NewReportModal data={{ ...data, types: data.types.filter((t) => allowed(t.key)) }} initialType={typeof creating === 'string' ? creating : 'weekly'} onClose={() => setCreating(false)} />}
    </div>
  );
}

export function StatusTag({ status }) {
  const map = { published: ['ahead', 'Published'], draft: ['risk', 'Draft'], generating: ['active', 'Writing…'] };
  const [cls, label] = map[status] || ['', status];
  return <span className={`status-tag ${cls}`}>{label}</span>;
}

function NewReportModal({ data, initialType, onClose }) {
  const navigate = useNavigate();
  const today = todayISO();
  const [type, setType] = useState(initialType);
  const [weekDate, setWeekDate] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [asOf, setAsOf] = useState(today);
  const [preparedFor, setPreparedFor] = useState(data.project.client || '');
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const period = type === 'weekly' ? weekOf(weekDate) : type === 'monthly' ? monthOf(month) : { from: null, to: asOf };

  const addPhotos = async (files) => {
    setError(null);
    try {
      const ready = [];
      for (const f of files) ready.push(await prepareImage(f, { maxDim: 1800, maxBytes: 1.5 * 1024 * 1024, quality: 0.82 }));
      setPhotos((p) => [...p, ...ready.map((file) => ({ file, caption: '', url: URL.createObjectURL(file) }))].slice(0, 12));
    } catch (e) {
      setError(e.message);
    }
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('type', type);
      if (period.from) fd.append('from', period.from);
      fd.append('to', period.to);
      fd.append('prepared_for', preparedFor);
      fd.append('notes', notes);
      photos.forEach((p) => fd.append('photos', p.file));
      fd.append('captions', JSON.stringify(photos.map((p) => p.caption)));
      const r = await api.post(`/api/projects/${data.project.id}/progress-reports`, fd);
      navigate(`/progress-reports/${r.id}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New progress report"
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={create} disabled={busy}>
            {busy ? <Spinner label="Creating…" /> : <><Sparkle /> Create report</>}
          </button>
        </>
      }
    >
      <ErrorNote error={error} onClose={() => setError(null)} />
      <div className="type-choice" role="radiogroup" aria-label="Report type">
        {data.types.map((t) => (
          <label key={t.key} className={`type-option ${type === t.key ? 'on' : ''}`}>
            <input type="radio" name="type" checked={type === t.key} onChange={() => setType(t.key)} />
            <b>{t.name}</b>
            <span className="muted small">{DESCRIPTIONS[t.key]}</span>
          </label>
        ))}
      </div>
      <div className="form-grid-2">
        {type === 'weekly' && (
          <Field label="Week" hint={`${fmtDate(period.from)} – ${fmtDate(period.to)} (Monday to Sunday)`}>
            <input type="date" value={weekDate} onChange={(e) => e.target.value && setWeekDate(e.target.value)} />
          </Field>
        )}
        {type === 'monthly' && (
          <Field label="Month" hint={`${fmtDate(period.from)} – ${fmtDate(period.to)}`}>
            <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </Field>
        )}
        {(type === 'status' || type === 'milestone') && (
          <Field label="Status as of">
            <input type="date" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} />
          </Field>
        )}
        <Field label="Prepared for">
          <input value={preparedFor} onChange={(e) => setPreparedFor(e.target.value)} placeholder="Client or stakeholder" />
        </Field>
      </div>
      <Field label="Anything to add? (optional)" hint="Key events, reasons for delays, instructions received, decisions needed, client requests. The AI uses this together with your daily reports.">
        <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Slab pour moved to Friday after the concrete supplier's plant broke down. Client approved the revised window schedule on Tuesday." />
      </Field>
      <div className="field">
        <span className="field-label">Extra photos (optional)</span>
        <span className="field-hint">Site photos from the period's daily reports are added automatically; add any others here.</span>
        <div className="photo-picks">
          {photos.map((p, i) => (
            <div key={p.url} className="photo-pick">
              <img src={p.url} alt="" />
              <input value={p.caption} placeholder="Caption" aria-label={`Caption for photo ${i + 1}`} onChange={(e) => setPhotos((ps) => ps.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)))} />
              <button className="icon-btn" aria-label="Remove photo" onClick={() => setPhotos((ps) => ps.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          {photos.length < 12 && (
            <label className="photo-add">
              + Add photos
              <input type="file" accept="image/*" multiple hidden onChange={(e) => addPhotos([...e.target.files])} />
            </label>
          )}
        </div>
      </div>
      {!data.ai && <p className="muted small">AI isn't switched on for this server, so the narrative will be a plain summary of the figures that you can edit.</p>}
    </Modal>
  );
}
