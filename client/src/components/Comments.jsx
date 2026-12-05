// Comment threads on a report, shared by the app (the contractor's team) and the client portal. Everyone on the project
// sees the same threads; the contractor marks a thread Accepted or Noted.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { ErrorNote, Spinner } from './ui.jsx';

const when = (iso) => {
  const d = new Date(String(iso).replace(' ', 'T') + 'Z');
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const TONE = { open: 'risk', accepted: 'ahead', noted: 'neutral' };

/** `base` is '/api' (app) or '/api/portal'. `team` shows the Accepted / Noted controls. */
export default function Comments({ base = '/api', type, id, team = false, onCount, intro }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const [reply, setReply] = useState('');
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState(null);
  const take = useCallback((d) => {
    setData(d);
    onCount?.(d.threads.reduce((n, t) => n + (t.deleted ? 0 : 1) + t.replies.filter((r) => !r.deleted).length, 0), d.threads.filter((t) => t.author_kind === 'client' && t.status === 'open').length);
  }, [onCount]);
  useEffect(() => {
    api.get(`${base}/comments?type=${type}&id=${id}`).then(take).catch((e) => setError(e.message));
  }, [base, type, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (fn, msg) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      take(await fn());
      if (msg) setNotice(msg);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading comments…" />;
  const post = async () => {
    if (await run(() => api.post(`${base}/comments`, { type, id, body: draft }), 'Comment posted.')) setDraft('');
  };
  const sendReply = async (t) => {
    if (await run(() => api.post(`${base}/comments`, { type, id, parent_id: t.id, body: reply }), 'Reply posted.')) {
      setReply('');
      setReplyTo(null);
    }
  };
  const ro = Boolean(data.read_only); // view-only client portal: read the threads, no posting
  const message = (c, root) => (
    <div className={`comment ${c.author_kind === 'user' ? 'from-team' : 'from-client'}`} key={c.id}>
      <div className="comment-head">
        <b>{c.author_name}</b>
        {c.author_role && <span className={`badge sm ${c.author_kind === 'user' ? '' : 'client'}`}>{c.author_role}</span>}
        <span className="muted small">{when(c.created_at)}{c.edited_at && !c.deleted ? ' · edited' : ''}</span>
        {root && c.status !== 'open' && <span className={`status-tag ${TONE[c.status]}`} title={c.status_by ? `${c.status_label} by ${c.status_by}` : ''}>{c.status_label}{c.status_by ? ` by ${c.status_by}` : ''}</span>}
      </div>
      {c.deleted ? (
        <p className="muted small">Comment deleted.</p>
      ) : editing?.id === c.id ? (
        <div className="stack">
          <textarea rows={3} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} maxLength={4000} />
          <div className="row gap">
            <button className="btn primary sm" disabled={busy || !editing.body.trim()} onClick={async () => { if (await run(() => api.put(`${base}/comments/${c.id}`, { body: editing.body }))) setEditing(null); }}>Save</button>
            <button className="btn ghost sm" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <p className="comment-body prewrap">{c.body}</p>
      )}
      {!c.deleted && editing?.id !== c.id && !ro && (
        <div className="comment-actions">
          {root && <button className="link-btn small" onClick={() => { setReplyTo(c.id); setReply(''); }}>Reply</button>}
          {c.mine && <button className="link-btn small" onClick={() => setEditing({ id: c.id, body: c.body })}>Edit</button>}
          {c.mine && <button className="link-btn small" onClick={() => confirm('Delete this comment?') && run(() => api.del(`${base}/comments/${c.id}`))}>Delete</button>}
          {team && root && c.status === 'open' && (
            <>
              <button className="btn ghost sm" disabled={busy} onClick={() => run(() => api.post(`${base}/comments/${c.id}/status`, { status: 'accepted' }), c.author_kind === 'client' ? `Marked accepted. ${c.author_name} has been told.` : 'Marked accepted.')}>✓ Accept</button>
              <button className="btn ghost sm" disabled={busy} onClick={() => run(() => api.post(`${base}/comments/${c.id}/status`, { status: 'noted' }), c.author_kind === 'client' ? `Marked noted. ${c.author_name} has been told.` : 'Marked noted.')}>Noted</button>
            </>
          )}
          {team && root && c.status !== 'open' && <button className="link-btn small" onClick={() => run(() => api.post(`${base}/comments/${c.id}/status`, { status: 'open' }))}>Reopen</button>}
        </div>
      )}
    </div>
  );
  return (
    <div className="comments">
      {intro && <p className="muted small">{intro}</p>}
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span></div>}
      {data.threads.length === 0 && <p className="muted small">No comments yet.</p>}
      {data.threads.map((t) => (
        <div key={t.id} className={`comment-thread ${t.status}`}>
          {message(t, true)}
          {t.replies.length > 0 && <div className="comment-replies">{t.replies.map((r) => message(r, false))}</div>}
          {replyTo === t.id && (
            <div className="comment-replies stack">
              <textarea rows={2} autoFocus value={reply} onChange={(e) => setReply(e.target.value)} maxLength={4000} placeholder={`Reply to ${t.author_name}`} />
              <div className="row gap">
                <button className="btn primary sm" disabled={busy || !reply.trim()} onClick={() => sendReply(t)}>Reply</button>
                <button className="btn ghost sm" onClick={() => setReplyTo(null)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      ))}
      {ro ? (
        <p className="muted small">Comments are read only on this portal.</p>
      ) : (
      <div className="comment-new stack">
        <textarea rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={4000} placeholder={team ? 'Add a comment for the client and the team…' : 'Ask a question or comment on this report…'} />
        <div className="row between wrap gap">
          <span className="muted small">{team ? 'Everyone on the project sees comments, including the client portal users who can see this report.' : 'Everyone on the project sees comments: the contractor’s team and the other client portal users.'}</span>
          <button className="btn primary sm" disabled={busy || !draft.trim()} onClick={post}>Post comment</button>
        </div>
      </div>
      )}
    </div>
  );
}

/** The comments card at the foot of a report in the app; #comments in the URL scrolls to it. */
export function CommentsCard({ type, id, intro }) {
  const [n, setN] = useState(null);
  const onCount = useCallback((total, open) => setN({ total, open }), []);
  useEffect(() => {
    if (window.location.hash === '#comments') setTimeout(() => document.getElementById('comments')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
  }, []);
  return (
    <section className="card comments-card" id="comments">
      <div className="row between wrap gap">
        <h2 className="no-margin">Comments{n?.total ? ` (${n.total})` : ''}</h2>
        {n?.open > 0 && <span className="status-tag risk">{n.open} open from the client</span>}
      </div>
      <Comments base="/api" type={type} id={id} team onCount={onCount} intro={intro} />
    </section>
  );
}
