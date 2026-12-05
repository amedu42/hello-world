// Deleted projects: hidden at once and restorable for RETENTION_DAYS, then everything about them is removed for good:
// every record (through ON DELETE CASCADE), the signatures on its documents and every uploaded file it referenced.
//
// Files are found by what the database refers to, not by a list of columns: every text value in every table is
// scanned for the names of files in the uploads folder. Files referenced before the project's rows are deleted but
// not after belong only to that project and are removed. The same scan also removes files nothing refers to any more
// (left by earlier deletions), once they are a week old so an upload in progress is never touched.
import fs from 'node:fs';
import path from 'node:path';
import { db, tx, UPLOAD_DIR } from './db.js';
import { projectRemovedEmail, sendMail } from './mail.js';

export const RETENTION_DAYS = 90;
const ORPHAN_MIN_AGE_DAYS = 7;

/** When a project deleted at `deletedAt` (SQLite datetime, UTC) is removed for good, as YYYY-MM-DD. */
export function purgeDate(deletedAt) {
  const d = new Date(String(deletedAt).replace(' ', 'T') + 'Z');
  return new Date(d.getTime() + RETENTION_DAYS * 86400000).toISOString().slice(0, 10);
}

// Signed documents, by the table that holds them (doc_signatures has no foreign key, so it isn't cascaded).
const SIGNED_DOCS = {
  daily_report: 'reports',
  progress_report: 'progress_reports',
  application: 'payment_applications',
  certificate: 'payment_applications',
  variation: 'variations',
  inspection: 'inspections',
  ncr: 'ncrs',
  minutes: 'meetings',
  instruction: 'site_instructions',
};
const tableExists = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

/** Names of files in the uploads folder that some row in the database refers to. */
export function referencedFiles() {
  let onDisk;
  try {
    onDisk = new Set(fs.readdirSync(UPLOAD_DIR));
  } catch {
    return new Set();
  }
  const found = new Set();
  if (!onDisk.size) return found;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name);
  for (const t of tables) {
    for (const c of db.prepare(`PRAGMA table_info("${t}")`).all()) {
      if (c.type && !/TEXT|CHAR|CLOB|^$/i.test(c.type)) continue;
      for (const { v } of db.prepare(`SELECT "${c.name}" AS v FROM "${t}" WHERE typeof("${c.name}") = 'text'`).iterate()) {
        for (const token of v.match(/[\w.-]+\.\w{2,5}/g) || []) if (onDisk.has(token)) found.add(token);
      }
    }
  }
  return found;
}

const removeFiles = (names) => {
  let n = 0;
  for (const f of names) {
    try {
      fs.rmSync(path.join(UPLOAD_DIR, f), { force: true });
      n++;
    } catch (e) {
      console.error('Could not remove', f, e.message);
    }
  }
  return n;
};

/** Remove a project and everything about it for good. Returns how many files were removed. */
export function purgeProject(projectId) {
  const before = referencedFiles();
  tx(() => {
    for (const [type, table] of Object.entries(SIGNED_DOCS)) {
      if (!tableExists(table)) continue;
      db.prepare(`DELETE FROM doc_signatures WHERE doc_type = ? AND doc_id IN (SELECT id FROM "${table}" WHERE project_id = ?)`).run(type, projectId);
    }
    // Usage counts for the AI programme allowance keep counting, without the link to the project.
    if (tableExists('programme_generations')) db.prepare('UPDATE programme_generations SET project_id = NULL WHERE project_id = ?').run(projectId);
    db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
  });
  const after = referencedFiles();
  return removeFiles([...before].filter((f) => !after.has(f)));
}

/** Signatures on documents that no longer exist (deleted reports, meetings…), with their images. */
function dropOrphanSignatures() {
  let n = 0;
  for (const [type, table] of Object.entries(SIGNED_DOCS)) {
    if (!tableExists(table)) continue;
    n += Number(db.prepare(`DELETE FROM doc_signatures WHERE doc_type = ? AND doc_id NOT IN (SELECT id FROM "${table}")`).run(type).changes);
  }
  return n;
}

/** Files in the uploads folder that nothing refers to and that are at least a week old. */
function removeOrphanFiles() {
  const used = referencedFiles();
  const cutoff = Date.now() - ORPHAN_MIN_AGE_DAYS * 86400000;
  let names = [];
  try {
    names = fs.readdirSync(UPLOAD_DIR).filter((f) => !used.has(f));
  } catch {
    return 0;
  }
  return removeFiles(
    names.filter((f) => {
      try {
        const st = fs.statSync(path.join(UPLOAD_DIR, f));
        return st.isFile() && st.mtimeMs < cutoff;
      } catch {
        return false;
      }
    })
  );
}

const niceDate = (sqlDate) =>
  new Date(String(sqlDate).replace(' ', 'T') + 'Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Tell the company's admins that a project has been removed for good. Returns how many were emailed. */
async function emailAdmins(p) {
  const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id);
  if (!company) return 0;
  const admins = db
    .prepare("SELECT u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.role = 'admin' AND m.status = 'active' ORDER BY m.id")
    .all(p.company_id);
  const base = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
  let sent = 0;
  for (const a of admins) {
    try {
      await sendMail({
        to: a.email,
        ...projectRemovedEmail({ name: a.name, company: company.name, project: p.name, code: p.code, deletedOn: niceDate(p.deleted_at), deletedBy: p.deleted_by, days: RETENTION_DAYS, link: base ? `${base}/` : null }),
      });
      sent++;
    } catch (e) {
      console.error('Project removed email failed:', e.message);
    }
  }
  return sent;
}

/** Daily: remove projects deleted more than RETENTION_DAYS ago (and tell their admins), then tidy up signatures and files left behind. */
export async function runRetention() {
  const due = db
    .prepare(`SELECT id, name, code, company_id, deleted_at, deleted_by FROM projects WHERE deleted_at IS NOT NULL AND deleted_at <= datetime('now', '-${RETENTION_DAYS} days')`)
    .all();
  let emailed = 0;
  for (const p of due) {
    let files;
    try {
      files = purgeProject(p.id);
      console.log(`Removed deleted project #${p.id} "${p.name}" for good (${files} file${files === 1 ? '' : 's'}).`);
    } catch (e) {
      console.error(`Could not remove deleted project #${p.id}:`, e);
      continue;
    }
    emailed += await emailAdmins(p);
  }
  const sigs = dropOrphanSignatures();
  const files = removeOrphanFiles();
  if (sigs || files) console.log(`Tidied up ${sigs} signature record${sigs === 1 ? '' : 's'} and ${files} unused file${files === 1 ? '' : 's'}.`);
  return { projects: due.length, emailed, signatures: sigs, files };
}

if (process.env.PROJ4D_RETENTION !== 'off') {
  const run = () => runRetention().catch((e) => console.error('Retention run failed:', e));
  setTimeout(run, 60000).unref();
  setInterval(run, 24 * 3600000).unref();
}
