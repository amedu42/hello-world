// Electronic signatures: the drawing pad, the "Your signature" card, the sign-and-confirm dialog used when finalising
// a document, and the "Signed by …" lines shown on documents.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { ErrorNote, Field, Modal, Spinner } from './ui.jsx';

const APP_BASE = '/api/me/signature';
export const PORTAL_SIG = '/api/portal/me/signature';

/** Crop a canvas to what was drawn (plus a margin); returns a PNG data URL, or null if nothing was drawn. */
function cropped(canvas) {
  const ctx = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  const px = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0 || x1 - x0 < 12) return null;
  const m = 8;
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

/** A photo of a signature on paper: scale it down and make the paper transparent so it sits cleanly on documents. */
function fromPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 900 / img.width, 400 / img.height);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const d = ctx.getImageData(0, 0, c.width, c.height);
      for (let i = 0; i < d.data.length; i += 4) {
        const lum = 0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2];
        if (lum > 170) d.data[i + 3] = 0;
        else { d.data[i] = d.data[i] * 0.4; d.data[i + 1] = d.data[i + 1] * 0.4; d.data[i + 2] = d.data[i + 2] * 0.5 + 20; }
      }
      ctx.putImageData(d, 0, 0);
      URL.revokeObjectURL(url);
      const out = cropped(c);
      out ? resolve(out) : reject(new Error('No signature found in that picture. Use a clear photo of your signature on white paper.'));
    };
    img.onerror = () => reject(new Error('That file isn’t a picture we can read. Use a JPEG or PNG.'));
    img.src = url;
  });
}

/** Draw with a finger, pen or mouse. Calls onChange(dataUrl | null). */
export function SignaturePad({ onChange }) {
  const ref = useRef(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);
  useEffect(() => {
    const c = ref.current;
    const r = c.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    c.width = Math.round(r.width * dpr);
    c.height = Math.round(r.height * dpr);
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#14213d';
    ctx.lineWidth = 2.4;
  }, []);
  const pos = (e) => {
    const r = ref.current.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const down = (e) => {
    e.preventDefault();
    ref.current.setPointerCapture?.(e.pointerId);
    drawing.current = true;
    const ctx = ref.current.getContext('2d');
    const [x, y] = pos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.1, y + 0.1);
    ctx.stroke();
  };
  const move = (e) => {
    if (!drawing.current) return;
    const ctx = ref.current.getContext('2d');
    const [x, y] = pos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const url = cropped(ref.current);
    setEmpty(!url);
    onChange(url);
  };
  const clear = () => {
    const c = ref.current;
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
    setEmpty(true);
    onChange(null);
  };
  return (
    <div className="sig-pad-wrap">
      <canvas ref={ref} className="sig-pad" aria-label="Signature pad: draw your signature" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} />
      <div className="sig-pad-foot">
        <span className="muted small">{empty ? 'Sign above with your finger or mouse' : ' '}</span>
        <button type="button" className="btn ghost sm" onClick={clear} disabled={empty}>Clear</button>
      </div>
    </div>
  );
}

export function useMySignature(base = APP_BASE) {
  const [sig, setSig] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.get(base).then(setSig).catch((e) => setError(e.message)), [base]);
  useEffect(() => {
    load();
  }, [load]);
  return { sig, setSig, error, load };
}

/** Draw or upload a signature and save it (with the person's position). */
export function SignatureEditor({ base = APP_BASE, current, onSaved, onCancel }) {
  const [mode, setMode] = useState('draw');
  const [image, setImage] = useState(null);
  const [title, setTitle] = useState(current?.title || '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const pick = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setError(null);
    try {
      setImage(await fromPhoto(f));
    } catch (err) {
      setError(err.message);
    }
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.put(base, { image: image || undefined, title }));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const canSave = image || (current?.has && title !== (current.title || ''));
  return (
    <div className="stack sig-editor">
      <ErrorNote error={error} />
      <div className="segmented sm">
        <label className={mode === 'draw' ? 'on' : ''}><input type="radio" checked={mode === 'draw'} onChange={() => { setMode('draw'); setImage(null); }} /> Draw</label>
        <label className={mode === 'photo' ? 'on' : ''}><input type="radio" checked={mode === 'photo'} onChange={() => { setMode('photo'); setImage(null); }} /> Upload a photo</label>
      </div>
      {mode === 'draw' ? (
        <SignaturePad onChange={setImage} />
      ) : (
        <div className="sig-photo">
          {image ? <img src={image} alt="Your signature" className="sig-img" /> : <p className="muted small">Sign on plain white paper, take a clear photo, and choose it here. We remove the paper so only the ink shows.</p>}
          <label className="btn ghost sm">{image ? 'Choose another' : 'Choose photo'}<input type="file" accept="image/jpeg,image/png" hidden onChange={pick} /></label>
        </div>
      )}
      <Field label="Your position" hint="Optional. Printed under your name, e.g. Site Manager or Resident Engineer.">
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="e.g. Site Manager" />
      </Field>
      <div className="row gap">
        <button type="button" className="btn primary" disabled={busy || !canSave} onClick={save}>Save signature</button>
        {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  );
}

/** The "Your signature" card for the account page and the client portal. */
export function SignatureCard({ base = APP_BASE }) {
  const { sig, setSig, error } = useMySignature(base);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState(null);
  return (
    <section className="card" id="signature">
      <h2>Your signature</h2>
      <p className="muted small">Used when you sign reports, certificates, variations, inspections and minutes in Proj4D. Each signed document keeps a copy with the date, time and device, so changing your signature later doesn’t change documents you’ve already signed.</p>
      <ErrorNote error={error} />
      {notice && <div className="note success"><span>{notice}</span></div>}
      {!sig ? <Spinner label="Loading…" /> : editing || !sig.has ? (
        <SignatureEditor base={base} current={sig} onCancel={sig.has ? () => setEditing(false) : null} onSaved={(s) => { setSig(s); setEditing(false); setNotice('Signature saved.'); }} />
      ) : (
        <div className="stack">
          <div className="sig-current"><img src={sig.url} alt="Your saved signature" className="sig-img" />{sig.title && <span className="muted small">{sig.title}</span>}</div>
          <div className="row gap">
            <button className="btn ghost sm" onClick={() => { setNotice(null); setEditing(true); }}>Change</button>
            <button className="btn ghost sm" onClick={async () => { if (!confirm('Remove your saved signature? Documents you’ve already signed keep their signature.')) return; setSig(await api.del(base)); setNotice('Signature removed.'); }}>Remove</button>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Inside a finalising dialog: "Sign with my signature" (ticked by default once a signature is saved). Without a saved
 * signature it offers to add one on the spot.
 */
export function SignHere({ base = APP_BASE, sign, setSign, name, as }) {
  const { sig, setSig } = useMySignature(base);
  const [adding, setAdding] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (sig) setSign(Boolean(sig.has));
  }, [sig?.has]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (adding) box.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [adding]);
  if (!sig) return null;
  if (adding) {
    return (
      <div className="sig-here" ref={box}>
        <b>Add your signature</b>
        <SignatureEditor base={base} current={sig} onCancel={() => setAdding(false)} onSaved={(s) => { setSig(s); setAdding(false); setSign(true); }} />
      </div>
    );
  }
  if (!sig.has) {
    return (
      <div className="sig-here">
        <span className="muted small">Sign it electronically: add your signature once and it goes on the PDF with your name and the date.</span>
        <button type="button" className="btn ghost sm" onClick={() => setAdding(true)}>Add your signature</button>
      </div>
    );
  }
  return (
    <label className="sig-here checkbox-line">
      <input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} />
      <span>
        Sign with my signature
        <img src={sig.url} alt="" className="sig-img sm" />
        <span className="muted small block">{[name, sig.title].filter(Boolean).join(', ')}{name || sig.title ? ' · ' : ''}{as ? `goes on the PDF under “${as}”, ` : ''}with the date and time</span>
      </span>
    </label>
  );
}

// ------------------------------------------------------------------ confirm-and-sign dialog (replaces window.confirm)
const Ctx = createContext(null);

export function SignConfirmProvider({ children, base = APP_BASE }) {
  const [ask, setAsk] = useState(null);
  const open = useCallback((opts) => new Promise((resolve) => setAsk({ ...opts, resolve })), []);
  return (
    <Ctx.Provider value={open}>
      {children}
      {ask && <SignConfirmModal base={base} {...ask} done={(v) => { ask.resolve(v); setAsk(null); }} />}
    </Ctx.Provider>
  );
}

/** `const confirmSign = useSignConfirm(); const r = await confirmSign({ title, text, action, as }); if (!r) return; post({ sign: r.sign })` */
export const useSignConfirm = () => useContext(Ctx);

function SignConfirmModal({ base, title, text, action = 'Confirm', as, name, done }) {
  const [sign, setSign] = useState(false);
  return (
    <Modal title={title} onClose={() => done(null)} footer={<><button className="btn ghost" onClick={() => done(null)}>Cancel</button><button className="btn primary" disabled={action === 'Sign' && !sign} onClick={() => done({ sign })}>{action === 'Sign' ? 'Sign' : sign ? `Sign and ${action.toLowerCase()}` : action}</button></>}>
      {text && <p>{text}</p>}
      <SignHere base={base} sign={sign} setSign={setSign} as={as} name={name} />
    </Modal>
  );
}

const when = (iso) => {
  const d = new Date(String(iso).replace(' ', 'T') + 'Z');
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

/** "Signed by J. Okafor, Site Manager · 5 Dec 2026 10:19" lines for a document's signatures. */
export function SignedBy({ signatures, labels = {} }) {
  const list = Object.entries(signatures || {}).filter(([k]) => labels[k] !== false);
  if (!list.length) return null;
  return (
    <div className="signed-by">
      {list.map(([k, s]) => (
        <div key={k} className="small">
          <span className="sig-tick" aria-hidden>✍</span> <b>{labels[k] || 'Signed'}:</b> {[s.name, s.capacity].filter(Boolean).join(', ')}{s.org ? ` (${s.org})` : ''} · <span className="muted">{when(s.signed_at)} · {s.ref}</span>
        </div>
      ))}
    </div>
  );
}
