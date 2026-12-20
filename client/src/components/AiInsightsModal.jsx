import { useState } from 'react';
import { api } from '../api.js';
import { ErrorNote, Modal, Spinner } from './ui.jsx';

/** "Ask AI": reviews the programme and recent daily reports for slippage, recurring issues and resourcing trends. */
export default function AiInsightsModal({ projectId, onClose }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setData(await api.post(`/api/projects/${projectId}/ai/insights`));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="AI project insights"
      wide={!!data}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Close</button>
          <button className="btn primary" onClick={run} disabled={busy}>
            {busy ? <Spinner label="Analysing reports…" /> : data ? 'Run again' : 'Analyse progress & risks'}
          </button>
        </>
      }
    >
      <ErrorNote error={error} />
      {!data && !busy && <p className="muted">Reviews the programme and the last 14 daily reports for slippage, recurring issues and resourcing trends, then suggests actions.</p>}
      {data && (
        <div className="insight-body">
          <p className="insight-headline">
            <span className={`status-tag ${data.status.toLowerCase().includes('behind') ? 'behind' : data.status.toLowerCase().includes('risk') ? 'risk' : 'ahead'}`}>{data.status}</span>
            {data.headline}
          </p>
          <div className="grid-2">
            <div>
              <h4>Risks</h4>
              <ul>{data.risks.map((r, i) => <li key={i}><b>{r.title}.</b> {r.detail}</li>)}</ul>
            </div>
            <div>
              <h4>Recommended actions</h4>
              <ul>{data.recommendations.map((r, i) => <li key={i}>{r}</li>)}</ul>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
