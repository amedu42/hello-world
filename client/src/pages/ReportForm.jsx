import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { Sparkle, useStatus } from '../App.jsx';
import { ErrorNote, Field, Modal, Spinner } from '../components/ui.jsx';
import { Icon } from '../components/AppShell.jsx';
import { prepareImage, SITE_PHOTO } from '../images.js';
import { deviceLocation, nowLocal, readPhotoMeta } from '../photoMeta.js';
import { SignHere } from '../components/Signature.jsx';

const WEATHER = ['Sunny', 'Partly cloudy', 'Overcast', 'Light rain', 'Heavy rain', 'Storm', 'Windy', 'Hot', 'Cold', 'Fog'];
const WEATHER_QUICK = [['Sunny', 'Sunny'], ['Cloudy', 'Overcast'], ['Rain', 'Light rain'], ['Storm', 'Storm']];
const ISSUE_CATS = ['Safety', 'Quality', 'Design/RFI', 'Delay', 'Resources', 'Access', 'Utilities', 'Environmental', 'Other'];
const SEVERITY = ['Low', 'Medium', 'High'];
const OTHER = '__other__';
let keySeq = 0;
const newItem = (o = {}) => ({ key: ++keySeq, activity_id: '', activity_name: '', progress: '', remarks: '', ...o });
const round1 = (n) => Math.round(n * 10) / 10;
const addDays = (iso, n) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const longDate = (iso) => fmtDate(iso, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

const LISTS = {
  equipment: {
    title: 'Plant & equipment',
    add: 'Add equipment',
    cols: [{ k: 'name', label: 'Equipment', ph: 'e.g. Excavator 20t', w: 3 }, { k: 'count', label: 'No.', type: 'number', w: 1 }, { k: 'status', label: 'Status', options: ['Working', 'Idle', 'Broken down', 'Standby'], w: 2 }],
  },
  materials: {
    title: 'Material deliveries',
    add: 'Add delivery',
    cols: [{ k: 'material', label: 'Material', ph: 'e.g. Cement 42.5R', w: 3 }, { k: 'quantity', label: 'Quantity', ph: '200 bags', w: 2 }, { k: 'supplier', label: 'Supplier', w: 2 }, { k: 'notes', label: 'Notes / condition', w: 3 }],
  },
  visitors: {
    title: 'Visitors',
    add: 'Add visitor',
    cols: [{ k: 'name', label: 'Name', w: 2 }, { k: 'organisation', label: 'Organisation', w: 2 }, { k: 'purpose', label: 'Purpose', w: 3 }, { k: 'time', label: 'Time', type: 'time', w: 1 }],
  },
};

/** Tasks to offer on a new report: those in progress, then those due to be worked on this week. */
function autoItems(activities, date) {
  const weekEnd = addDays(date, 6);
  const open = activities.filter((a) => a.progress < 100);
  const started = open.filter((a) => a.progress > 0);
  const due = open.filter((a) => !(a.progress > 0) && a.start_date && a.start_date <= weekEnd && (!a.end_date || a.end_date >= date));
  return [...started, ...due].slice(0, 12).map((a) => newItem({ activity_id: String(a.id), auto: true }));
}

const blankForm = (supervisor, activities = []) => ({
  report_date: todayISO(),
  supervisor: supervisor || '',
  weather: { condition: '', temp_high: '', temp_low: '', rainfall: '', wind: '', impact: '', hours_lost: '' },
  items: activities.length ? autoItems(activities, todayISO()) : [newItem({ activity_id: OTHER })],
  labour: [],
  equipment: [],
  materials: [],
  visitors: [],
  issues: [],
  notes: '',
});

const draftKey = (pid) => `sitepulse:draft:${pid}`;
const loadDraft = (pid) => {
  try {
    return JSON.parse(localStorage.getItem(draftKey(pid)) || 'null');
  } catch {
    return null;
  }
};
const saveDraft = (pid, f) => {
  try {
    localStorage.setItem(draftKey(pid), JSON.stringify(f));
  } catch {
    /* storage unavailable */
  }
};
const clearDraft = (pid) => {
  try {
    localStorage.removeItem(draftKey(pid));
  } catch {
    /* storage unavailable */
  }
};

/** An item counts towards the report once it has a progress figure (and a name, for tasks not on the programme). */
const isFilled = (i) => i.progress !== '' && (i.activity_id !== OTHER || i.activity_name.trim());
const isBlank = (i) => i.progress === '' && !i.remarks?.trim() && !(i.activity_id === OTHER && i.activity_name.trim());

export default function ReportForm() {
  const { id: projectIdParam, rid } = useParams();
  const editing = Boolean(rid);
  const navigate = useNavigate();
  const { features = {} } = useStatus();
  const ai = features.summaries;

  const [project, setProject] = useState(null);
  const [form, setForm] = useState(null);
  const [beforeMap, setBeforeMap] = useState({});
  const [existingPhotos, setExistingPhotos] = useState([]);
  const [removePhotoIds, setRemovePhotoIds] = useState([]);
  const [newPhotos, setNewPhotos] = useState([]);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(0);
  const [sign, setSign] = useState(false);
  const [signedBefore, setSignedBefore] = useState(0);
  const [labourFrom, setLabourFrom] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [step, setStep] = useState('edit');
  const [showDetails, setShowDetails] = useState(false);
  const [quickFill, setQuickFill] = useState(false);
  const [aiFilled, setAiFilled] = useState(false);
  const [copyBusy, setCopyBusy] = useState(false);

  // ---------- load
  useEffect(() => {
    (async () => {
      try {
        if (editing) {
          const r = await api.get(`/api/reports/${rid}`);
          setSignedBefore(Object.keys(r.signatures || {}).length);
          const p = await api.get(`/api/projects/${r.report.project_id}`);
          setProject(p);
          const rep = r.report;
          setForm({
            report_date: rep.report_date,
            supervisor: rep.supervisor || '',
            weather: { ...blankForm().weather, ...rep.weather },
            items: r.items.map((i) => newItem({ activity_id: i.activity_id ? String(i.activity_id) : OTHER, activity_name: i.activity_name, progress: String(i.progress), remarks: i.remarks || '' })),
            labour: rep.labour,
            equipment: rep.equipment,
            materials: rep.materials,
            visitors: rep.visitors,
            issues: rep.issues,
            notes: rep.notes || '',
          });
          setBeforeMap(Object.fromEntries(r.items.filter((i) => i.activity_id).map((i) => [i.activity_id, i.progress_before ?? 0])));
          setExistingPhotos(r.photos);
        } else {
          const p = await api.get(`/api/projects/${projectIdParam}`);
          setProject(p);
          const draft = loadDraft(p.id);
          const supervisor = p.supervisor || p.reports[0]?.supervisor;
          if (draft?.items) {
            let items = draft.items.filter((i) => !isBlank(i) || i.auto).map((i) => newItem(i));
            if (!items.length) items = blankForm(supervisor, p.activities).items;
            setForm({ ...blankForm(supervisor), ...draft, items });
            setDraftRestored(true);
          } else {
            setForm(blankForm(supervisor, p.activities));
          }
        }
      } catch (e) {
        setError(e.message);
      }
    })();
  }, [editing, rid, projectIdParam]);

  // ---------- pre-fill labour from that morning's attendance register (new reports, empty labour only)
  const reportDate = form?.report_date;
  const labourEmpty = !form?.labour?.length;
  useEffect(() => {
    if (editing || !project || !reportDate || !labourEmpty) return;
    let cancelled = false;
    api
      .get(`/api/projects/${project.id}/attendance/${reportDate}/summary`)
      .then(({ summary }) => {
        if (cancelled || !summary || !summary.trade_counts.length) return;
        setForm((f) => (f.labour.length ? f : { ...f, labour: summary.trade_counts.map((t) => ({ trade: t.trade, count: t.count })) }));
        setLabourFrom(summary);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [editing, project, reportDate, labourEmpty]);

  // ---------- autosave draft for new reports
  useEffect(() => {
    if (!editing && project && form) {
      const t = setTimeout(() => saveDraft(project.id, form), 400);
      return () => clearTimeout(t);
    }
  }, [form, editing, project]);

  const activities = project?.activities || [];
  const actById = useMemo(() => new Map(activities.map((a) => [String(a.id), a])), [activities]);
  const sections = useMemo(() => {
    const g = new Map();
    for (const a of activities) {
      const k = a.section || 'General';
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(a);
    }
    return [...g.entries()];
  }, [activities]);

  if (error && !form) return <ErrorNote error={error} />;
  if (!form || !project) return <Spinner label="Loading…" />;

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setW = (k, v) => setForm((f) => ({ ...f, weather: { ...f.weather, [k]: v } }));
  const setItem = (key, patch) => setForm((f) => ({ ...f, items: f.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) }));
  const removeItem = (key) => setForm((f) => ({ ...f, items: f.items.filter((i) => i.key !== key) }));
  const prevProgress = (aid) => {
    if (!aid || aid === OTHER) return 0;
    if (editing && beforeMap[aid] != null) return beforeMap[aid];
    return actById.get(String(aid))?.progress ?? 0;
  };
  const usedIds = new Set(form.items.map((i) => i.activity_id).filter((x) => x && x !== OTHER));
  const filledItems = form.items.filter(isFilled);

  // ---------- progress preview: the weighted average with today's figures in place
  const overallWith = (vals) => {
    let w = 0, wp = 0;
    for (const a of activities) {
      const p = vals.has(String(a.id)) ? vals.get(String(a.id)) : a.progress;
      w += a.weight || 0;
      wp += (a.weight || 0) * (Number(p) || 0);
    }
    return w ? round1(wp / w) : null;
  };
  const beforeVals = new Map(form.items.filter((i) => i.activity_id && i.activity_id !== OTHER).map((i) => [i.activity_id, prevProgress(i.activity_id)]));
  const afterVals = new Map(filledItems.filter((i) => i.activity_id !== OTHER).map((i) => [i.activity_id, Math.min(100, Math.max(0, Number(i.progress)))]));
  const overallBefore = editing ? overallWith(beforeVals) : overallWith(new Map());
  const overallAfter = overallWith(new Map([...(editing ? beforeVals : []), ...afterVals]));

  // ---------- AI quick fill
  const applyAI = (out) => {
    setForm((f) => {
      const items = f.items.filter((i) => !isBlank(i) || i.auto).map((i) => ({ ...i }));
      const byId = new Map(items.filter((i) => i.activity_id && i.activity_id !== OTHER).map((i) => [i.activity_id, i]));
      const add = [];
      for (const a of out.activities) {
        const aid = a.activity_id ? String(a.activity_id) : OTHER;
        const progress = a.progress != null ? String(Math.min(100, Math.max(0, a.progress))) : '';
        const existing = aid !== OTHER ? byId.get(aid) : null;
        if (existing) {
          if (existing.progress === '') Object.assign(existing, { progress, remarks: existing.remarks || a.remarks || '', ai: true });
          continue;
        }
        const it = newItem({ activity_id: aid, activity_name: aid === OTHER ? a.activity_name : '', progress, remarks: a.remarks || '', ai: true });
        if (aid !== OTHER) byId.set(aid, it);
        add.push(it);
      }
      const w = { ...f.weather };
      for (const [k, v] of Object.entries(out.weather || {})) if (v != null && v !== '' && !w[k]) w[k] = String(v);
      return {
        ...f,
        items: [...items, ...add],
        weather: w,
        labour: [...f.labour, ...out.labour],
        equipment: [...f.equipment, ...out.equipment],
        materials: [...f.materials, ...out.materials],
        visitors: [...f.visitors, ...out.visitors],
        issues: [...f.issues, ...out.issues],
        notes: [f.notes, out.notes].filter((s) => s && s.trim()).join('\n'),
      };
    });
    setAiFilled(true);
  };

  // ---------- labour: copy from the last report before this date
  const prevReport = project.reports.find((r) => r.report_date < form.report_date && String(r.id) !== String(rid || ''));
  const copyLabour = async () => {
    setCopyBusy(true);
    try {
      const r = await api.get(`/api/reports/${prevReport.id}`);
      const rows = (r.report.labour || []).map((l) => ({ trade: l.trade, count: l.count }));
      if (!rows.length) setError(`No labour was recorded on ${longDate(prevReport.report_date)}.`);
      else {
        set('labour', rows);
        setLabourFrom(null);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setCopyBusy(false);
    }
  };

  // ---------- photos
  const addPhotos = async (fileList, fromCamera = false) => {
    const files = [...fileList];
    if (!files.length) return;
    setPhotoBusy((n) => n + files.length);
    const problems = [];
    // Owner monitoring: note where the phone is, and the time and place stored in each photo (before resizing drops them).
    const here = project?.monitored ? deviceLocation() : null;
    for (const f of files) {
      try {
        const meta = project?.monitored ? { ...(await readPhotoMeta(f)), ...((await here) || {}) } : null;
        if (meta && !meta.taken_at && fromCamera) meta.taken_at = nowLocal();
        const file = await prepareImage(f, SITE_PHOTO);
        setNewPhotos((ps) => [...ps, { file, url: URL.createObjectURL(file), caption: '', meta }]);
      } catch (e) {
        problems.push(e.message);
      } finally {
        setPhotoBusy((n) => n - 1);
      }
    }
    if (problems.length) setError(problems.join(' '));
  };

  // ---------- submit
  const taskName = (i) => (i.activity_id === OTHER ? i.activity_name : actById.get(i.activity_id)?.name);
  const validate = () => {
    if (!form.report_date) return 'Choose the report date.';
    for (const i of form.items) {
      if (i.activity_id === OTHER && i.progress !== '' && !i.activity_name.trim()) return 'Type a name for each task that is not on the programme.';
      if (i.progress === '') continue;
      const n = Number(i.progress);
      if (isNaN(n)) return `Enter a number for "${taskName(i)}".`;
      if (n < 0 || n > 100) return `Progress for "${taskName(i)}" must be between 0 and 100%.`;
    }
    if (!filledItems.length) return 'Update the progress of at least one task worked on today.';
    return null;
  };

  const goReview = () => {
    const v = validate();
    setError(v);
    if (v) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setStep('review');
    window.scrollTo({ top: 0 });
  };

  const submit = async () => {
    const v = validate();
    if (v) {
      setError(v);
      return;
    }
    setSaving(true);
    setError(null);
    const payload = {
      ...form,
      items: filledItems.map((i) => ({
        activity_id: i.activity_id && i.activity_id !== OTHER ? Number(i.activity_id) : null,
        activity_name: i.activity_id === OTHER ? i.activity_name.trim() : actById.get(i.activity_id)?.name,
        progress: Number(i.progress),
        remarks: i.remarks,
      })),
      weather: Object.fromEntries(Object.entries(form.weather).map(([k, v]) => [k, ['temp_high', 'temp_low', 'hours_lost'].includes(k) ? (v === '' ? null : Number(v)) : v])),
      remove_photo_ids: removePhotoIds,
      sign,
    };
    const fd = new FormData();
    fd.append('data', JSON.stringify(payload));
    newPhotos.forEach((p) => fd.append('photos', p.file));
    fd.append('captions', JSON.stringify(newPhotos.map((p) => p.caption)));
    if (project.monitored) fd.append('photo_meta', JSON.stringify(newPhotos.map((p) => p.meta || {})));
    try {
      const res = editing ? await api.put(`/api/reports/${rid}`, fd) : await api.post(`/api/projects/${project.id}/reports`, fd);
      if (!editing) clearDraft(project.id);
      navigate(`/reports/${res.report.id}`, { state: { justSaved: true, aiError: res.ai_error } });
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  const keepDraft = () => {
    saveDraft(project.id, form);
    navigate(`/projects/${project.id}`);
  };

  const discardDraft = () => {
    clearDraft(project.id);
    setForm(blankForm(project.supervisor || project.reports[0]?.supervisor, activities));
    setNewPhotos([]);
    setDraftRestored(false);
  };

  const closeTo = editing ? `/reports/${rid}` : `/projects/${project.id}`;
  const labourTotal = form.labour.reduce((s, r) => s + (Number(r.count) || 0), 0);
  const photoCount = existingPhotos.filter((p) => !removePhotoIds.includes(p.id)).length + newPhotos.length;
  const weatherExtra = ['hours_lost', 'rainfall', 'wind', 'impact'].some((k) => form.weather[k]);
  const extraCount = form.equipment.length + form.materials.length + form.visitors.length + (form.notes.trim() ? 1 : 0);
  const highIssue = form.issues.some((i) => i.severity === 'High');

  return (
    <div className={`rf ${step === 'review' ? 'is-review' : ''}`}>
      {/* ---------------- header */}
      <header className="rf-head">
        <Link to={closeTo} className="rf-close" aria-label="Close without submitting"><Icon name="close" size={20} /></Link>
        <div className="rf-title">
          <h1>{editing ? 'Edit daily report' : 'Daily report'}</h1>
          <div className="rf-sub">
            <span>{longDate(form.report_date)}<span className="desk-only-inline"> · {project.name}</span></span>
            <button type="button" className="linkish" onClick={() => setShowDetails((s) => !s)}>{showDetails ? 'done' : 'change date'}</button>
            {!editing && <span className="rf-saved">✓ Saved on this device</span>}
          </div>
        </div>
        {features.notes && (
          <button type="button" className="btn ghost desk-only-flex" onClick={() => setQuickFill(true)}><Sparkle size={14} /> Fill from my notes</button>
        )}
      </header>

      <div className="rf-grid">
        <div className="rf-main">
          {showDetails && (
            <section className="card rf-card rf-details">
              <Field label="Report date"><input type="date" value={form.report_date} max={todayISO()} onChange={(e) => set('report_date', e.target.value)} required /></Field>
              <Field label="Prepared by / supervisor"><input value={form.supervisor} onChange={(e) => set('supervisor', e.target.value)} placeholder="Your name" /></Field>
            </section>
          )}
          {draftRestored && (
            <div className="note info row between wrap gap">
              <span>We restored the report you started earlier.</span>
              <button type="button" className="btn ghost sm" onClick={discardDraft}>Start fresh</button>
            </div>
          )}
          <div className="phone-only"><ErrorNote error={error} onClose={() => setError(null)} /></div>
          {aiFilled && <div className="note success small"><span>Filled from your notes. Check each entry before you submit.</span></div>}

          {features.notes && (
            <button type="button" className="rf-ai phone-only-flex" onClick={() => setQuickFill(true)}>
              <span className="rf-ai-ico"><Sparkle size={18} /></span>
              <span className="rf-ai-txt"><b>Talk through your day</b><span>AI fills in the form for you to check</span></span>
            </button>
          )}

          {/* ---------------- weather */}
          <section className="card rf-card">
            <h2>Weather</h2>
            <div className="rf-pills" role="group" aria-label="Weather">
              {WEATHER_QUICK.map(([label, val]) => (
                <button type="button" key={val} className={`rf-pill ${form.weather.condition === val ? 'on' : ''}`} aria-pressed={form.weather.condition === val} onClick={() => setW('condition', form.weather.condition === val ? '' : val)}>{label}</button>
              ))}
              <select className={`rf-pill ${form.weather.condition && !WEATHER_QUICK.some(([, v]) => v === form.weather.condition) ? 'on' : ''}`} value={WEATHER_QUICK.some(([, v]) => v === form.weather.condition) ? '' : form.weather.condition} onChange={(e) => setW('condition', e.target.value)} aria-label="Other weather">
                <option value="">Other…</option>
                {WEATHER.map((w) => <option key={w}>{w}</option>)}
                {form.weather.condition && !WEATHER.includes(form.weather.condition) && <option>{form.weather.condition}</option>}
              </select>
            </div>
            <div className="rf-temps">
              <Field label="High °C"><input type="number" inputMode="decimal" value={form.weather.temp_high} onChange={(e) => setW('temp_high', e.target.value)} /></Field>
              <Field label="Low °C"><input type="number" inputMode="decimal" value={form.weather.temp_low} onChange={(e) => setW('temp_low', e.target.value)} /></Field>
            </div>
            <details className="rf-more" open={weatherExtra || undefined}>
              <summary>Hours lost, rainfall, wind, impact</summary>
              <div className="rf-more-grid">
                <Field label="Hours lost"><input type="number" min="0" step="0.5" inputMode="decimal" value={form.weather.hours_lost} onChange={(e) => setW('hours_lost', e.target.value)} /></Field>
                <Field label="Rainfall"><input value={form.weather.rainfall} onChange={(e) => setW('rainfall', e.target.value)} placeholder="e.g. 12 mm, AM showers" /></Field>
                <Field label="Wind"><input value={form.weather.wind} onChange={(e) => setW('wind', e.target.value)} placeholder="e.g. Light breeze" /></Field>
                <Field label="Impact on works"><input value={form.weather.impact} onChange={(e) => setW('impact', e.target.value)} placeholder="e.g. Pour moved to 2pm" /></Field>
              </div>
            </details>
          </section>

          {/* ---------------- progress */}
          <section className="card rf-card">
            <div className="rf-sec-head">
              <h2>Progress today</h2>
              <span className="muted small">{filledItems.length ? `${filledItems.length} updated` : 'Total % complete per task'}</span>
            </div>
            {activities.length === 0 && (
              <div className="note info small"><span>This project has no programme yet, so type each task in. Upload the programme from the project overview to get a list here.</span></div>
            )}
            {!editing && activities.length > 0 && <p className="muted small rf-hint">Tasks in progress or due this week. Only the ones you change go on the report.</p>}
            <div className="rf-tasks">
              {form.items.length > 0 && (
                <div className="rf-task rf-task-head" aria-hidden="true">
                  <span>Task</span><span>Now</span><span>Today</span><span>Note</span><span />
                </div>
              )}
              {form.items.map((it) => (
                <TaskRow key={it.key} it={it} act={it.activity_id && it.activity_id !== OTHER ? actById.get(it.activity_id) : null} before={prevProgress(it.activity_id)} onChange={(p) => setItem(it.key, p)} onRemove={() => removeItem(it.key)} />
              ))}
            </div>
            <AddTask sections={sections} usedIds={usedIds} hasProgramme={activities.length > 0} onAdd={(aid) => set('items', [...form.items, newItem({ activity_id: aid })])} />
          </section>

          <div className="rf-two">
            {/* ---------------- labour */}
            <section className="card rf-card">
              <div className="rf-sec-head">
                <h2>Labour on site</h2>
                <span className="rf-total">{labourTotal} total</span>
              </div>
              {labourFrom && labourFrom.date === form.report_date && (
                <div className="note info small"><span>From the attendance register: {labourFrom.on_site} on site, {labourFrom.absent} absent. Adjust if anyone left early.</span></div>
              )}
              {form.labour.length > 0 && (
                <div className="rf-labour">
                  {form.labour.map((l, i) => (
                    <div key={i} className="rf-lab">
                      <input value={l.trade} placeholder="Trade, e.g. Masons" aria-label="Trade" onChange={(e) => set('labour', form.labour.map((x, j) => (j === i ? { ...x, trade: e.target.value } : x)))} />
                      <Stepper value={Number(l.count) || 0} step={1} label={`${l.trade || 'trade'} count`} onChange={(n) => set('labour', form.labour.map((x, j) => (j === i ? { ...x, count: n } : x)))} />
                      <button type="button" className="icon-btn" aria-label="Remove trade" onClick={() => set('labour', form.labour.filter((_, j) => j !== i))}><Icon name="close" size={14} /></button>
                    </div>
                  ))}
                </div>
              )}
              <div className="rf-row-btns">
                <button type="button" className="btn ghost sm" onClick={() => set('labour', [...form.labour, { trade: '', count: 1 }])}>+ Add trade</button>
                {prevReport && (
                  <button type="button" className="btn ghost sm" onClick={copyLabour} disabled={copyBusy}>{copyBusy ? <Spinner label="Copying…" /> : `Same as ${fmtDate(prevReport.report_date, { weekday: 'short', day: 'numeric', month: 'short' })}`}</button>
                )}
              </div>
            </section>

            {/* ---------------- photos */}
            <section
              className={`card rf-card ${dragOver ? 'rf-drop' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => { e.preventDefault(); setDragOver(false); addPhotos(e.dataTransfer.files); }}
            >
              <div className="rf-sec-head">
                <h2>Photos</h2>
                {photoCount > 0 && <span className="muted small">{photoCount}</span>}
              </div>
              <div className="rf-photos">
                <label className="rf-ptile camera-btn">
                  <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { addPhotos(e.target.files, true); e.target.value = ''; }} />
                  <CameraIcon />
                  <span>Take photo</span>
                </label>
                <label className="rf-ptile">
                  <input type="file" accept="image/*" multiple hidden onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
                  <Icon name="plus" size={20} />
                  <span>Add photos</span>
                </label>
                {existingPhotos.filter((p) => !removePhotoIds.includes(p.id)).map((p) => (
                  <figure key={p.id} className="rf-thumb">
                    <img src={p.url} alt={p.caption || ''} />
                    <button type="button" className="photo-x" onClick={() => setRemovePhotoIds((ids) => [...ids, p.id])} aria-label="Remove photo">✕</button>
                  </figure>
                ))}
                {newPhotos.map((p, i) => (
                  <figure key={p.url} className="rf-thumb">
                    <img src={p.url} alt="" />
                    <input value={p.caption} placeholder="Caption" aria-label="Caption" onChange={(e) => setNewPhotos((ps) => ps.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)))} />
                    <button type="button" className="photo-x" onClick={() => setNewPhotos((ps) => ps.filter((_, j) => j !== i))} aria-label="Remove photo">✕</button>
                  </figure>
                ))}
              </div>
              {photoBusy > 0 && <Spinner label={`Preparing ${photoBusy} photo${photoBusy > 1 ? 's' : ''}…`} />}
              <p className="muted small rf-hint">
                {!editing && newPhotos.length > 0 ? 'Photos are kept until you submit; they are not in the saved draft.' : <><span className="desktop-only">You can also drag photos here. </span>Most image formats are converted automatically.</>}
              </p>
              {project.monitored && (
                <p className="small rf-hint monitor-note">
                  Owner monitoring is on for this project: the time and place of each photo are recorded, so take photos on site and allow location when your phone asks.
                </p>
              )}
            </section>
          </div>

          {/* ---------------- issues */}
          <Issues issues={form.issues} onChange={(v) => set('issues', v)} />

          {/* ---------------- optional */}
          <section className="card rf-card rf-optional">
            <h2>More details <span className="muted small">optional</span></h2>
            <Fold title="Plant & equipment" count={form.equipment.length}>
              <RowsEditor spec={LISTS.equipment} rows={form.equipment} onChange={(v) => set('equipment', v)} />
            </Fold>
            <Fold title="Material deliveries" count={form.materials.length}>
              <div className="note info small">
                <span>Deliveries and usage in the <Link to={`/projects/${project.id}/materials?date=${form.report_date}`}>materials register</Link> appear on this report automatically. Add here only what isn’t in the register.</span>
              </div>
              <RowsEditor spec={LISTS.materials} rows={form.materials} onChange={(v) => set('materials', v)} />
            </Fold>
            <Fold title="Visitors" count={form.visitors.length}>
              <RowsEditor spec={LISTS.visitors} rows={form.visitors} onChange={(v) => set('visitors', v)} />
            </Fold>
            <Fold title="Notes" count={form.notes.trim() ? 1 : 0}>
              <textarea rows={4} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Instructions received, inspections, delays, anything else to record…" />
            </Fold>
          </section>
        </div>

        {/* ---------------- review & submit: a step of its own on phones, a sticky panel on desktop */}
        <aside className="rf-aside">
          <div className="rf-review-head">
            <button type="button" className="rf-close" onClick={() => setStep('edit')} aria-label="Back to the form"><Icon name="close" size={20} /></button>
            <div>
              <h1>Check and submit</h1>
              <div className="rf-sub">{longDate(form.report_date)}</div>
            </div>
          </div>
          <section className="card rf-card rf-summary">
            <div className="rf-prev">
              <span className="muted small">Project progress</span>
              {overallBefore == null ? (
                <b>No programme weighting yet</b>
              ) : (
                <>
                  <div className="rf-prev-figs">
                    <b>{overallBefore}%</b>
                    <span aria-hidden="true">→</span>
                    <b className={overallAfter > overallBefore ? 'up' : ''}>{overallAfter}%</b>
                  </div>
                  <div className="rf-prev-bar" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, overallBefore)}%` }} />
                    <span className="gain" style={{ left: `${Math.min(100, overallBefore)}%`, width: `${Math.max(0, Math.min(100, overallAfter) - Math.min(100, overallBefore))}%` }} />
                  </div>
                </>
              )}
            </div>
            <ul className="rf-check">
              <Check ok={filledItems.length > 0} label="Progress" value={filledItems.length ? `${filledItems.length} task${filledItems.length > 1 ? 's' : ''} updated` : 'None updated'} />
              <Check ok={Boolean(form.weather.condition)} label="Weather" value={[form.weather.condition, form.weather.temp_high !== '' && form.weather.temp_high != null && `${form.weather.temp_high}°C`].filter(Boolean).join(', ') || 'Not recorded'} />
              <Check ok={labourTotal > 0} label="Labour" value={labourTotal ? `${labourTotal} on site` : 'Not recorded'} />
              <Check ok={photoCount > 0} label="Photos" value={photoCount ? String(photoCount) : 'None'} />
              <Check ok warn={highIssue} label="Issues" value={form.issues.length ? `${form.issues.length}${highIssue ? ', high severity' : ''}` : 'None'} />
              {extraCount > 0 && (
                <Check ok label="More details" value={[form.equipment.length && `${form.equipment.length} plant`, form.materials.length && `${form.materials.length} deliveries`, form.visitors.length && `${form.visitors.length} visitors`, form.notes.trim() && 'notes'].filter(Boolean).join(', ')} />
              )}
            </ul>
            {filledItems.some((i) => i.activity_id !== OTHER && Number(i.progress) < prevProgress(i.activity_id)) && (
              <div className="note warn small"><span>Some tasks are lower than before. Check that’s right.</span></div>
            )}
            {signedBefore > 0 && <div className="note warn small"><span>This report is signed. Saving changes removes the existing signature{signedBefore > 1 ? 's' : ''}; sign it again here.</span></div>}
            <div className="rf-sign">
              <SignHere sign={sign} setSign={setSign} as="Prepared by" />
            </div>
            <ErrorNote error={error} onClose={() => setError(null)} />
            <button type="button" className="btn primary lg rf-submit" onClick={submit} disabled={saving || photoBusy > 0}>
              {saving ? <Spinner label={ai ? 'Saving & writing summary…' : 'Saving…'} /> : editing ? (sign ? 'Sign and save' : 'Save report') : sign ? 'Sign and submit' : 'Submit report'}
            </button>
            <button type="button" className="btn ghost rf-back" onClick={() => setStep('edit')} disabled={saving}>Back to the form</button>
            {!editing && <button type="button" className="linkish rf-keep" onClick={keepDraft}>Save draft and finish later</button>}
          </section>
        </aside>
      </div>

      {/* ---------------- phone action bar */}
      <div className="rf-bar">
        {editing ? <Link to={closeTo} className="btn ghost">Cancel</Link> : <button type="button" className="btn ghost" onClick={keepDraft}>Save draft</button>}
        <button type="button" className="btn primary" onClick={goReview} disabled={photoBusy > 0}>Review &amp; submit</button>
      </div>

      {quickFill && <QuickFill projectId={project.id} date={form.report_date} onResult={applyAI} onClose={() => setQuickFill(false)} />}
    </div>
  );
}

// ------------------------------------------------------------------ pieces

function Stepper({ value, onChange, step = 1, min = 0, label }) {
  return (
    <div className="rf-stepper">
      <button type="button" aria-label={`Fewer: ${label}`} onClick={() => onChange(Math.max(min, value - step))} disabled={value <= min}>−</button>
      <input type="number" inputMode="numeric" min={min} value={value} aria-label={label} onChange={(e) => onChange(e.target.value === '' ? 0 : Math.max(min, Number(e.target.value) || 0))} />
      <button type="button" aria-label={`More: ${label}`} onClick={() => onChange(value + step)}>+</button>
    </div>
  );
}

function TaskRow({ it, act, before, onChange, onRemove }) {
  const other = it.activity_id === OTHER;
  const changed = it.progress !== '';
  const cur = changed ? Number(it.progress) || 0 : before;
  const delta = changed ? round1(cur - before) : null;
  const bump = (n) => onChange({ progress: String(Math.max(0, Math.min(100, round1(n)))), ai: false });
  const planned = act?.planned != null ? Math.round(act.planned) : null;
  const name = act?.name || it.activity_name || 'task';
  return (
    <div className={`rf-task ${changed ? 'changed' : ''} ${it.ai ? 'from-ai' : ''}`}>
      <div className="rf-t-name">
        {other ? (
          <input value={it.activity_name} onChange={(e) => onChange({ activity_name: e.target.value })} placeholder="Task name, e.g. Temporary drainage" aria-label="Task name" />
        ) : (
          <b>{act?.code ? <span className="muted">{act.code} · </span> : null}{act?.name || it.activity_name || 'Task'}</b>
        )}
        <span className="muted small">
          {other ? 'Not on the programme – it will be added' : <>Was {before}%{planned != null && <> · planned {planned}%</>}</>}
          {it.ai && <span className="ai-tag"> <Sparkle size={11} /> from notes</span>}
        </span>
      </div>
      <div className="rf-t-step">
        <button type="button" className="rf-round" aria-label={`Decrease ${name} by 5%`} onClick={() => bump(cur - 5)} disabled={cur <= 0}>−</button>
        <label className="rf-pct">
          <input type="number" min="0" max="100" step="any" inputMode="decimal" value={it.progress} placeholder={String(before)} aria-label={`Progress % for ${name}`} onChange={(e) => onChange({ progress: e.target.value, ai: false })} />
          <span>%</span>
        </label>
        <button type="button" className="rf-round" aria-label={`Increase ${name} by 5%`} onClick={() => bump(cur + 5)} disabled={cur >= 100}>+</button>
        <button type="button" className={`rf-done ${cur >= 100 && changed ? 'on' : ''}`} onClick={() => bump(100)}>Done</button>
      </div>
      <div className="rf-t-delta">
        {!changed ? (
          <span className="chip">Not updated</span>
        ) : delta > 0 ? (
          <span className="chip good">+{delta}% today</span>
        ) : delta < 0 ? (
          <span className="chip warn">{delta}% · lower</span>
        ) : (
          <span className="chip">No change</span>
        )}
        {changed && it.auto && <button type="button" className="linkish small" onClick={() => onChange({ progress: '', ai: false })}>undo</button>}
      </div>
      <input className="rf-t-note" value={it.remarks} onChange={(e) => onChange({ remarks: e.target.value })} placeholder="Note (optional)" aria-label={`Note for ${name}`} />
      <button type="button" className="icon-btn rf-t-x" aria-label={`Remove ${name} from this report`} onClick={onRemove}><Icon name="close" size={14} /></button>
    </div>
  );
}

function AddTask({ sections, usedIds, hasProgramme, onAdd }) {
  if (!hasProgramme) return <button type="button" className="btn ghost sm" onClick={() => onAdd(OTHER)}>+ Add a task</button>;
  return (
    <label className="rf-add">
      <span className="btn ghost sm" aria-hidden="true">+ Add another task</span>
      <select value="" onChange={(e) => e.target.value && onAdd(e.target.value)} aria-label="Add another task">
        <option value="">Choose a task…</option>
        {sections.map(([sec, list]) => (
          <optgroup key={sec} label={sec}>
            {list.filter((a) => !usedIds.has(String(a.id))).map((a) => (
              <option key={a.id} value={String(a.id)}>{a.code ? `${a.code} · ` : ''}{a.name} ({a.progress}%)</option>
            ))}
          </optgroup>
        ))}
        <option value={OTHER}>✎ Other – not on the programme</option>
      </select>
    </label>
  );
}

function Issues({ issues, onChange }) {
  const [yes, setYes] = useState(issues.length > 0);
  const on = yes || issues.length > 0;
  const blank = () => ({ category: 'Other', description: '', severity: 'Low', action: '' });
  const upd = (i, k, v) => onChange(issues.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <section className="card rf-card">
      <div className="rf-sec-head">
        <h2>Any issues today?</h2>
        <div className="segctl" role="group" aria-label="Any issues today?">
          <button type="button" className={!on ? 'on' : ''} aria-pressed={!on} onClick={() => { setYes(false); onChange([]); }}>No issues</button>
          <button type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => { setYes(true); if (!issues.length) onChange([blank()]); }}>Yes</button>
        </div>
      </div>
      {on && (
        <>
          {issues.map((iss, i) => (
            <div key={i} className="rf-issue">
              <div className="rf-issue-top">
                <b>{issues.length > 1 ? `Issue ${i + 1}` : 'Issue'}</b>
                <button type="button" className="icon-btn" aria-label="Remove issue" onClick={() => onChange(issues.filter((_, j) => j !== i))}><Icon name="close" size={14} /></button>
              </div>
              <div className="rf-tags" role="group" aria-label="Category">
                {[...ISSUE_CATS, ...(iss.category && !ISSUE_CATS.includes(iss.category) ? [iss.category] : [])].map((c) => (
                  <button type="button" key={c} className={`rf-tag ${iss.category === c ? 'on' : ''}`} aria-pressed={iss.category === c} onClick={() => upd(i, 'category', c)}>{c}</button>
                ))}
              </div>
              <textarea rows={2} value={iss.description || ''} onChange={(e) => upd(i, 'description', e.target.value)} placeholder="What happened?" aria-label="What happened?" />
              <div className="rf-issue-row">
                <div className="rf-tags" role="group" aria-label="Severity">
                  {SEVERITY.map((s) => (
                    <button type="button" key={s} className={`rf-tag sev-${s.toLowerCase()} ${iss.severity === s ? 'on' : ''}`} aria-pressed={iss.severity === s} onClick={() => upd(i, 'severity', s)}>{s}</button>
                  ))}
                </div>
                <input value={iss.action || ''} onChange={(e) => upd(i, 'action', e.target.value)} placeholder="Action taken or needed" aria-label="Action taken or needed" />
              </div>
            </div>
          ))}
          <button type="button" className="btn ghost sm" onClick={() => onChange([...issues, blank()])}>+ Add another issue</button>
        </>
      )}
    </section>
  );
}

function Fold({ title, count, children }) {
  const [open, setOpen] = useState(count > 0);
  return (
    <div className={`rf-fold ${open ? 'open' : ''}`}>
      <button type="button" className="rf-fold-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>{title}</span>
        {count > 0 && <span className="chip">{count}</span>}
        <Icon name="down" size={16} />
      </button>
      {open && <div className="rf-fold-body">{children}</div>}
    </div>
  );
}

function Check({ ok, label, value, warn }) {
  return (
    <li className={warn ? 'warn' : ok ? 'ok' : 'miss'}>
      <span className="rf-ck" aria-hidden="true">{warn ? '!' : ok ? '✓' : '–'}</span>
      <span>{label}</span>
      <span className="muted">{value}</span>
    </li>
  );
}

function CameraIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

function QuickFill({ projectId, date, onResult, onClose }) {
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.post(`/api/projects/${projectId}/ai/parse-notes`, { notes, date });
      onResult(out);
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Fill from your notes"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={run} disabled={busy || !notes.trim()}>{busy ? <Spinner label="Reading notes…" /> : 'Fill the form'}</button>
        </>
      }
    >
      <p className="muted small">Type the day in your own words, or use your keyboard’s microphone to dictate. AI matches the work to programme tasks and fills in the form for you to check.</p>
      <textarea
        ref={ref}
        rows={7}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="e.g. Hot and sunny, 34°C. 14 labourers, 4 steel fixers. Finished blinding to pad footings, rebar now about 60% done. 30t of Y16 rebar delivered by SteelCo. Client's QS visited at 11am. Near miss – unsecured ladder at grid C, toolbox talk held."
      />
      <ErrorNote error={error} />
    </Modal>
  );
}

function RowsEditor({ spec, rows, onChange, defaults = {} }) {
  const blank = () => Object.fromEntries(spec.cols.map((c) => [c.k, defaults[c.k] ?? (c.options ? c.options[0] : '')]));
  const update = (i, k, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const tpl = spec.cols.map((c) => `${c.w}fr`).join(' ') + ' 32px';
  return (
    <div className="rf-rows">
      {rows.length > 0 && (
        <div className="rows">
          <div className="rows-head" style={{ gridTemplateColumns: tpl }}>
            {spec.cols.map((c) => <span key={c.k}>{c.label}</span>)}
            <span />
          </div>
          {rows.map((r, i) => (
            <div key={i} className="rows-row" style={{ gridTemplateColumns: tpl }}>
              {spec.cols.map((c) =>
                c.options ? (
                  <select key={c.k} value={r[c.k] ?? ''} onChange={(e) => update(i, c.k, e.target.value)} aria-label={c.label}>
                    {!c.options.includes(r[c.k]) && r[c.k] && <option>{r[c.k]}</option>}
                    {c.options.map((o) => <option key={o}>{o}</option>)}
                  </select>
                ) : (
                  <input key={c.k} type={c.type || 'text'} min={c.type === 'number' ? 0 : undefined} value={r[c.k] ?? ''} placeholder={c.ph || c.label} aria-label={c.label} onChange={(e) => update(i, c.k, e.target.value)} />
                )
              )}
              <button type="button" className="icon-btn danger" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Remove row">✕</button>
            </div>
          ))}
        </div>
      )}
      <button type="button" className="btn ghost sm" onClick={() => onChange([...rows, blank()])}>+ {spec.add}</button>
    </div>
  );
}
