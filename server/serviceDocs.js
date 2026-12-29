// Deliverables of the done-for-you services: the reports and valuations Proj4D prepares, reviews and signs for a
// customer's project. Kept apart from serviceQueue.js so PDFs can ask "did Proj4D prepare this?" without loading it.
import { db } from './db.js';

db.exec(`
CREATE TABLE IF NOT EXISTS service_deliverables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id INTEGER NOT NULL REFERENCES pm_services(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- weekly | monthly | valuation
  period_from TEXT,
  period_to TEXT NOT NULL,
  due_date TEXT NOT NULL,
  doc_type TEXT,                      -- progress_report | application
  doc_id INTEGER,
  draft_error TEXT,                   -- why the draft couldn't be made (e.g. no budget yet)
  status TEXT NOT NULL DEFAULT 'due', -- due | done
  minutes INTEGER NOT NULL DEFAULT 0, -- reviewer time recorded on it
  done_at TEXT,
  done_by TEXT,
  reminded_at TEXT,                   -- missing site data reminder sent
  overdue_alerted_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(service_id, kind, period_to)
);
CREATE INDEX IF NOT EXISTS idx_sd_due ON service_deliverables(status, due_date);
CREATE INDEX IF NOT EXISTS idx_sd_doc ON service_deliverables(doc_type, doc_id);
`);

/** True when a document is a done-for-you deliverable (its PDF then says "Prepared by Proj4D, reviewed and signed by"). */
export function preparedByService(docType, docId) {
  return Boolean(db.prepare('SELECT 1 FROM service_deliverables WHERE doc_type = ? AND doc_id = ?').get(docType, docId));
}
