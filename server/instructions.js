// Site instructions (Communication: Professional and Business). The client, their consultant or certifier issues an
// instruction in the client portal; the contractor acknowledges it (proceed, or raise a variation or an RFI) and records
// when it has been complied with. The contractor also records verbal instructions given on site, which the client is
// asked to confirm in writing, and written instructions received outside Proj4D (letter, email).
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, tx, UPLOAD_DIR } from './db.js';
import { brandingForProject, projectScope } from './auth.js';
import { planOf } from './plans.js';
import { notifyComms } from './notifications.js';
import { appUrl, instructionEmail, sendMail } from './mail.js';
import { CommsError as HttpError, commsProject, dropFiles, isAdmin, isDate, line1, nextNumber, nice, rfiUpload, sendFile, text, today, wrap } from './comms.js';
import { clientSigner, maybeSign, requireSaved, signaturesFor, signaturesPublic, userSigner, voidSignatures, wantsSign } from './signatures.js';
import { renderInstructionPdf, renderInstructionRegisterPdf } from './instructionsPdf.js';

db.exec(`
CREATE TABLE IF NOT EXISTS site_instructions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'instruction',   -- instruction (issued in the portal) | verbal (given on site, recorded by the contractor) | written (letter / email, recorded by the contractor)
  title TEXT NOT NULL,
  description TEXT,
  location TEXT,
  category TEXT NOT NULL DEFAULT 'other',
  urgent INTEGER NOT NULL DEFAULT 0,
  required_by TEXT,
  activity_id INTEGER,
  issued_kind TEXT NOT NULL,                  -- client | user
  issued_client_id INTEGER,
  issued_user_id INTEGER,
  issued_by TEXT NOT NULL,
  issued_org TEXT,
  issued_role TEXT,
  issued_at TEXT DEFAULT (datetime('now')),
  given_by TEXT, given_org TEXT, given_on TEXT, given_client_id INTEGER,   -- verbal / written: who gave it and when
  status TEXT NOT NULL,                       -- issued | unconfirmed | disputed | acknowledged | complied | withdrawn
  response TEXT,                              -- proceed | variation | rfi
  ack_by TEXT, ack_at TEXT, ack_note TEXT,
  confirmed_by TEXT, confirmed_org TEXT, confirmed_at TEXT, dispute_note TEXT,
  complied_by TEXT, complied_at TEXT, complied_note TEXT,
  withdrawn_by TEXT, withdrawn_at TEXT, withdrawn_note TEXT,
  variation_id INTEGER, rfi_id INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_si_project ON site_instructions(project_id, number);
CREATE TABLE IF NOT EXISTS site_instruction_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  instruction_id INTEGER NOT NULL REFERENCES site_instructions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'instruction',   -- instruction | complied
  filename TEXT NOT NULL,
  original_name TEXT,
  mime TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
`);

export const CATEGORIES = { design: 'Design change', additional: 'Additional work', omission: 'Omission', remedial: 'Remedial work', sequence: 'Programme or sequence', safety: 'Health and safety', other: 'Other' };
export const SI_STATUS = { issued: 'Awaiting acknowledgement', unconfirmed: 'Awaiting confirmation', disputed: 'Disputed', acknowledged: 'In hand', complied: 'Complied', withdrawn: 'Withdrawn' };
export const KINDS = { instruction: 'Site instruction', verbal: 'Confirmation of verbal instruction', written: 'Instruction received in writing' };
export const RESPONSES = { proceed: 'Proceeding', variation: 'Proceeding; may be a variation', rfi: 'Clarification needed (RFI)' };
const ROLE_NAMES = { client: 'Client', consultant: 'Consultant', certifier: 'Certifier' };
export const sicode = (s) => `SI-${String(s.number).padStart(3, '0')}`;
const OPEN = ['issued', 'unconfirmed', 'disputed', 'acknowledged'];

export function loadInstruction(id) {
  const s = db.prepare('SELECT * FROM site_instructions WHERE id = ?').get(id);
  if (!s) return null;
  const files = db.prepare('SELECT id, kind, original_name, mime FROM site_instruction_files WHERE instruction_id = ? ORDER BY id').all(s.id).map((f) => ({ ...f }));
  const act = s.activity_id ? db.prepare('SELECT id, name FROM activities WHERE id = ?').get(s.activity_id) : null;
  let variation = null;
  if (s.variation_id) {
    try {
      const v = db.prepare('SELECT id, number, status FROM variations WHERE id = ?').get(s.variation_id);
      if (v) variation = { id: v.id, code: `V-${String(v.number).padStart(3, '0')}`, status: v.status };
    } catch {}
  }
  const rfi = s.rfi_id ? db.prepare('SELECT id, number, status FROM rfis WHERE id = ?').get(s.rfi_id) : null;
  return {
    ...s,
    code: sicode(s),
    urgent: Boolean(s.urgent),
    kind_label: KINDS[s.kind],
    category_label: CATEGORIES[s.category] || 'Other',
    status_label: SI_STATUS[s.status],
    open: OPEN.includes(s.status),
    overdue: OPEN.includes(s.status) && Boolean(s.required_by) && s.required_by < today(),
    files,
    activity: act ? { ...act } : null,
    variation,
    rfi: rfi ? { id: rfi.id, code: `RFI-${String(rfi.number).padStart(3, '0')}`, status: rfi.status } : null,
    signatures: signaturesPublic('instruction', s.id),
  };
}

export function instructionSummary(projectId) {
  const list = db.prepare('SELECT status, required_by FROM site_instructions WHERE project_id = ?').all(projectId);
  const t = today();
  return {
    total: list.length,
    to_acknowledge: list.filter((s) => s.status === 'issued').length,
    unconfirmed: list.filter((s) => s.status === 'unconfirmed' || s.status === 'disputed').length,
    in_hand: list.filter((s) => s.status === 'acknowledged').length,
    overdue: list.filter((s) => OPEN.includes(s.status) && s.required_by && s.required_by < t).length,
    complied: list.filter((s) => s.status === 'complied').length,
  };
}

function readFields(b, p) {
  const title = line1(b.title, 160);
  if (!title) throw new HttpError(400, 'Give the instruction a short title.');
  const act = b.activity_id ? db.prepare('SELECT id FROM activities WHERE id = ? AND project_id = ?').get(b.activity_id, p.id) : null;
  return {
    title,
    description: text(b.description, 6000),
    location: line1(b.location, 160),
    category: CATEGORIES[b.category] ? b.category : 'other',
    urgent: b.urgent === true || b.urgent === 'true' || b.urgent === '1' ? 1 : 0,
    required_by: isDate(b.required_by) ? b.required_by : null,
    activity_id: act?.id || null,
  };
}
const addFiles = (id, files, kind) => {
  for (const f of files || []) db.prepare('INSERT INTO site_instruction_files (instruction_id, kind, filename, original_name, mime) VALUES (?,?,?,?,?)').run(id, kind, f.filename, line1(f.originalname, 200), f.mimetype);
};
const base = (req) => appUrl(req) || `${req.protocol}://${req.get('host')}`;
const companyName = (p) => db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name || '';
const admins = (p) => db.prepare("SELECT u.id, u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.role = 'admin' AND m.status = 'active'").all(p.company_id).map((u) => ({ ...u }));
async function mail(to, body) {
  try {
    return await sendMail({ to, ...body });
  } catch (e) {
    console.error('Instruction email failed:', e.message);
    return false;
  }
}
/** Tell the portal person who issued (or gave) the instruction. */
async function tellIssuer(req, p, s, intro, note) {
  const id = s.issued_kind === 'client' ? s.issued_client_id : s.given_client_id;
  const c = id && db.prepare('SELECT name, email FROM client_users WHERE id = ?').get(id);
  if (!c?.email) return false;
  return mail(c.email, instructionEmail({ name: c.name, from: companyName(p), project: p.name, code: s.code, title: s.title, intro, note, link: `${base(req)}/portal/projects/${p.id}`, cta: 'Open the client portal' }));
}

// ------------------------------------------------------------------ app (contractor)
export const instructionsRouter = express.Router();

function instructionFor(req, sid) {
  const row = db.prepare(`SELECT s.id, s.project_id FROM site_instructions s JOIN projects p ON p.id = s.project_id WHERE s.id = ? AND ${projectScope(req).sql}`).get(sid, ...projectScope(req).params);
  if (!row) throw new HttpError(404, 'Instruction not found');
  return { s: loadInstruction(row.id), p: commsProject(req, row.project_id) };
}

instructionsRouter.get('/projects/:id/instructions', (req, res) => {
  const p = commsProject(req, req.params.id);
  res.json({
    role: isAdmin(req) ? 'admin' : 'member',
    me: req.user.id,
    labels: { categories: CATEGORIES, status: SI_STATUS, kinds: KINDS, responses: RESPONSES },
    summary: instructionSummary(p.id),
    instructions: db.prepare("SELECT id FROM site_instructions WHERE project_id = ? ORDER BY CASE status WHEN 'issued' THEN 0 WHEN 'disputed' THEN 1 WHEN 'unconfirmed' THEN 2 WHEN 'acknowledged' THEN 3 ELSE 4 END, number DESC").all(p.id).map((x) => loadInstruction(x.id)),
    portal_people: db.prepare('SELECT cu.id, cu.name, pc.role FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? ORDER BY lower(cu.name)').all(p.id).map((c) => ({ ...c, role: ROLE_NAMES[c.role] || 'Client' })),
    activities: db.prepare('SELECT id, name FROM activities WHERE project_id = ? ORDER BY sort_order, id').all(p.id).map((a) => ({ ...a })),
    costs: Boolean(planOf(p.company_id).features.costs),
  });
});

// Record a verbal instruction (the client is asked to confirm it) or one received in writing outside Proj4D.
instructionsRouter.post('/projects/:id/instructions', rfiUpload.array('files', 10), wrap(async (req, res) => {
  try {
    const p = commsProject(req, req.params.id);
    const b = req.body || {};
    const kind = b.kind === 'written' ? 'written' : 'verbal';
    const f = readFields(b, p);
    const giver = b.given_client_id ? db.prepare('SELECT cu.id, cu.name, pc.role FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? AND cu.id = ?').get(p.id, b.given_client_id) : null;
    const givenBy = giver?.name || line1(b.given_by, 120);
    if (!givenBy) throw new HttpError(400, 'Who gave the instruction?');
    const givenOn = isDate(b.given_on) && b.given_on <= today() ? b.given_on : today();
    const signer = userSigner(req, null);
    if (wantsSign(req)) requireSaved(signer);
    const id = tx(() => {
      const sid = Number(
        db.prepare(`INSERT INTO site_instructions (project_id, number, kind, title, description, location, category, urgent, required_by, activity_id, issued_kind, issued_user_id, issued_by, issued_org, given_by, given_org, given_on, given_client_id, status, ack_by, ack_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?, 'user', ?,?,?,?,?,?,?,?,?, ${kind === 'written' ? "datetime('now')" : 'NULL'})`)
          .run(p.id, nextNumber('site_instructions', p.id), kind, f.title, f.description, f.location, f.category, f.urgent, f.required_by, f.activity_id, req.user.id, req.user.name, companyName(p), givenBy, line1(b.given_org, 160) || (giver ? ROLE_NAMES[giver.role] : null), givenOn, giver?.id || null, kind === 'written' ? 'acknowledged' : 'unconfirmed', kind === 'written' ? req.user.name : null)
          .lastInsertRowid
      );
      addFiles(sid, req.files, 'instruction');
      return sid;
    });
    maybeSign(req, { type: 'instruction', id, slot: 'recorded', signer });
    const s = loadInstruction(id);
    let emailed = 0;
    if (kind === 'verbal' && giver) {
      if (await tellIssuer(req, p, s, `${companyName(p)} has recorded the instruction you gave on site on ${nice(givenOn)} for ${p.name}. Please confirm it, or say what is wrong, in the client portal.`, s.description)) emailed++;
    }
    res.status(201).json({ ...s, emailed });
  } catch (e) {
    dropFiles(req.files);
    throw e;
  }
}));

instructionsRouter.get('/instructions/:sid', (req, res) => res.json(instructionFor(req, req.params.sid).s));

// Fix the wording of a verbal / written record (before anyone has confirmed or acted on it).
instructionsRouter.put('/instructions/:sid', (req, res) => {
  const { s, p } = instructionFor(req, req.params.sid);
  if (s.kind === 'instruction') throw new HttpError(403, 'Instructions issued in the client portal can only be changed by whoever issued them.');
  if (!['unconfirmed', 'disputed', 'acknowledged'].includes(s.status) || s.confirmed_at) throw new HttpError(400, 'This instruction can no longer be changed.');
  if (!isAdmin(req) && s.issued_user_id !== req.user.id) throw new HttpError(403, 'Only whoever recorded it or an admin can change it.');
  const f = readFields({ ...s, ...req.body }, p);
  db.prepare("UPDATE site_instructions SET title=?, description=?, location=?, category=?, urgent=?, required_by=?, activity_id=?, status = CASE WHEN status = 'disputed' THEN 'unconfirmed' ELSE status END WHERE id=?").run(f.title, f.description, f.location, f.category, f.urgent, f.required_by, f.activity_id, s.id);
  voidSignatures('instruction', s.id, 'Instruction changed after it was signed');
  res.json(loadInstruction(s.id));
});

instructionsRouter.post('/instructions/:sid/files', rfiUpload.array('files', 10), (req, res) => {
  try {
    const { s } = instructionFor(req, req.params.sid);
    if (!s.open) throw new HttpError(400, 'This instruction is closed.');
    addFiles(s.id, req.files, req.body?.kind === 'complied' ? 'complied' : 'instruction');
    res.json(loadInstruction(s.id));
  } catch (e) {
    dropFiles(req.files);
    throw e;
  }
});
export function sendInstructionFile(sid, fid, res) {
  const f = db.prepare('SELECT * FROM site_instruction_files WHERE id = ? AND instruction_id = ?').get(fid, sid);
  if (!f) throw new HttpError(404, 'File not found');
  sendFile(res, f);
}
instructionsRouter.get('/instructions/:sid/files/:fid', (req, res) => {
  const { s } = instructionFor(req, req.params.sid);
  sendInstructionFile(s.id, req.params.fid, res);
});

// Acknowledge: we have it and will proceed (possibly as a variation), or we need clarification first (RFI).
instructionsRouter.post('/instructions/:sid/acknowledge', wrap(async (req, res) => {
  const { s, p } = instructionFor(req, req.params.sid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can acknowledge instructions.');
  if (s.status !== 'issued') throw new HttpError(400, 'This instruction is not waiting for acknowledgement.');
  const response = RESPONSES[req.body?.response] ? req.body.response : 'proceed';
  const signer = userSigner(req, null);
  if (wantsSign(req)) requireSaved(signer);
  db.prepare("UPDATE site_instructions SET status = 'acknowledged', response = ?, ack_by = ?, ack_at = datetime('now'), ack_note = ? WHERE id = ?").run(response, req.user.name, text(req.body?.note, 2000), s.id);
  maybeSign(req, { type: 'instruction', id: s.id, slot: 'acknowledged', signer });
  const out = loadInstruction(s.id);
  const intro = `${companyName(p)} has acknowledged your instruction on ${p.name}: ${RESPONSES[response].toLowerCase()}.`;
  const emailed = (await tellIssuer(req, p, out, intro, out.ack_note)) ? 1 : 0;
  res.json({ ...out, emailed });
}));

instructionsRouter.post('/instructions/:sid/complete', rfiUpload.array('files', 10), wrap(async (req, res) => {
  try {
    const { s, p } = instructionFor(req, req.params.sid);
    if (!['acknowledged', 'unconfirmed'].includes(s.status)) throw new HttpError(400, s.status === 'issued' ? 'Acknowledge the instruction first.' : 'This instruction is not open.');
    const signer = userSigner(req, null);
    if (wantsSign(req)) requireSaved(signer);
    tx(() => {
      db.prepare("UPDATE site_instructions SET status = 'complied', complied_by = ?, complied_at = datetime('now'), complied_note = ? WHERE id = ?").run(req.user.name, text(req.body?.note, 2000), s.id);
      addFiles(s.id, req.files, 'complied');
    });
    maybeSign(req, { type: 'instruction', id: s.id, slot: 'complied', signer });
    const out = loadInstruction(s.id);
    const emailed = (await tellIssuer(req, p, out, `${companyName(p)} has complied with the instruction on ${p.name}.`, out.complied_note)) ? 1 : 0;
    res.json({ ...out, emailed });
  } catch (e) {
    dropFiles(req.files);
    throw e;
  }
}));

instructionsRouter.post('/instructions/:sid/reopen', (req, res) => {
  const { s } = instructionFor(req, req.params.sid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can reopen instructions.');
  if (s.status !== 'complied') throw new HttpError(400, 'Only complied instructions can be reopened.');
  db.prepare("UPDATE site_instructions SET status = 'acknowledged', complied_by = NULL, complied_at = NULL, complied_note = NULL WHERE id = ?").run(s.id);
  voidSignatures('instruction', s.id, 'Reopened', ['complied']);
  res.json(loadInstruction(s.id));
});

// The contractor withdraws its own record of a verbal / written instruction (e.g. the client disputed it).
instructionsRouter.post('/instructions/:sid/withdraw', (req, res) => {
  const { s } = instructionFor(req, req.params.sid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can withdraw instructions.');
  if (s.kind === 'instruction') throw new HttpError(403, 'Only whoever issued an instruction can withdraw it.');
  if (!s.open) throw new HttpError(400, 'This instruction is not open.');
  db.prepare("UPDATE site_instructions SET status = 'withdrawn', withdrawn_by = ?, withdrawn_at = datetime('now'), withdrawn_note = ? WHERE id = ?").run(req.user.name, text(req.body?.note, 2000), s.id);
  voidSignatures('instruction', s.id, 'Withdrawn');
  res.json(loadInstruction(s.id));
});

// Start a draft variation from the instruction (Cost control).
instructionsRouter.post('/instructions/:sid/variation', (req, res) => {
  const { s, p } = instructionFor(req, req.params.sid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can raise variations.');
  if (!planOf(p.company_id).features.costs) throw new HttpError(402, 'Variations are part of Cost control, which is not on your plan.');
  if (['withdrawn', 'disputed'].includes(s.status)) throw new HttpError(400, 'This instruction is not in force.');
  if (s.variation_id && db.prepare('SELECT 1 FROM variations WHERE id = ?').get(s.variation_id)) throw new HttpError(409, 'A variation has already been raised from this instruction.');
  const who = s.kind === 'instruction' ? s.issued_by : s.given_by;
  const role = s.kind === 'instruction' ? s.issued_role : null;
  const vid = tx(() => {
    const n = (db.prepare('SELECT MAX(number) m FROM variations WHERE project_id = ?').get(p.id).m || 0) + 1;
    const reason = s.category === 'design' ? 'design' : 'client';
    const initiated = role === 'Client' || !role ? 'client' : 'consultant';
    const change = s.category === 'omission' ? 'omission' : 'addition';
    const id = Number(
      db.prepare('INSERT INTO variations (project_id, number, title, description, reason, initiated_by, instruction_ref, instruction_by, instruction_date, change_type, created_by, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(p.id, n, s.title, `From site instruction ${s.code}${s.kind === 'verbal' ? ' (verbal, confirmed in writing)' : ''}.\n\n${s.description || ''}`.trim().slice(0, 4000), reason, initiated, s.code, who, (s.kind === 'instruction' ? s.issued_at : s.given_on || '').slice(0, 10) || null, change, req.user.name, req.user.id).lastInsertRowid
    );
    db.prepare('UPDATE site_instructions SET variation_id = ? WHERE id = ?').run(id, s.id);
    return id;
  });
  res.status(201).json({ ...loadInstruction(s.id), variation_id: vid });
});

// Ask for clarification: a draft RFI that quotes the instruction.
instructionsRouter.post('/instructions/:sid/rfi', (req, res) => {
  const { s, p } = instructionFor(req, req.params.sid);
  if (s.rfi_id && db.prepare('SELECT 1 FROM rfis WHERE id = ?').get(s.rfi_id)) throw new HttpError(409, 'An RFI has already been raised from this instruction.');
  const rid = tx(() => {
    const id = Number(
      db.prepare("INSERT INTO rfis (project_id, number, subject, question, discipline, location, activity_id, needed_by, cost_impact, time_impact, raised_by, user_id) VALUES (?,?,?,?, 'other', ?,?,?, 'unknown', 'unknown', ?,?)")
        .run(p.id, nextNumber('rfis', p.id), `Clarification of ${s.code}: ${s.title}`.slice(0, 200), `Please clarify site instruction ${s.code} (${s.kind === 'instruction' ? `issued by ${s.issued_by}` : `given by ${s.given_by}`}).\n\n${s.description || s.title}\n\nOur question: `, s.location, s.activity_id, s.required_by, req.user.name, req.user.id).lastInsertRowid
    );
    db.prepare('UPDATE site_instructions SET rfi_id = ? WHERE id = ?').run(id, s.id);
    return id;
  });
  res.status(201).json({ ...loadInstruction(s.id), rfi_id: rid });
});

export function sendInstructionPdf(s, p, res, inline) {
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${s.code}_${String(s.title).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 40)}.pdf"`);
  const rows = db.prepare("SELECT kind, filename FROM site_instruction_files WHERE instruction_id = ? AND mime LIKE 'image/%' ORDER BY id").all(s.id).map((f) => ({ kind: f.kind, path: path.join(UPLOAD_DIR, f.filename) })).filter((f) => !/\.webp$/i.test(f.path) && fs.existsSync(f.path));
  const photos = { instruction: rows.filter((f) => f.kind === 'instruction').map((f) => f.path), complied: rows.filter((f) => f.kind === 'complied').map((f) => f.path) };
  renderInstructionPdf({ project: p, s, photos, signatures: signaturesFor('instruction', s.id), branding: brandingForProject(p) }, res);
}
instructionsRouter.get('/instructions/:sid/pdf', (req, res) => {
  const { s, p } = instructionFor(req, req.params.sid);
  sendInstructionPdf(s, p, res, Boolean(req.query.inline));
});
export function sendInstructionRegister(p, res, inline) {
  const list = db.prepare('SELECT id FROM site_instructions WHERE project_id = ? ORDER BY number').all(p.id).map((x) => loadInstruction(x.id));
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${(p.code || p.name).replace(/[^\w-]+/g, '_').slice(0, 40)}_Site_instruction_register.pdf"`);
  renderInstructionRegisterPdf({ project: p, list, summary: instructionSummary(p.id), branding: brandingForProject(p) }, res);
}
instructionsRouter.get('/projects/:id/instructions/register.pdf', (req, res) => {
  sendInstructionRegister(commsProject(req, req.params.id), res, Boolean(req.query.inline));
});

// ------------------------------------------------------------------ client portal (anyone on the project)
export function portalInstructionsView(p, clientUserId) {
  if (!planOf(p.company_id).features.comms) return {};
  const list = db.prepare('SELECT id FROM site_instructions WHERE project_id = ? ORDER BY number DESC LIMIT 200').all(p.id).map((x) => loadInstruction(x.id));
  return {
    instructions: {
      labels: { categories: CATEGORIES },
      summary: instructionSummary(p.id),
      list: list.map((s) => portalShape(s, clientUserId)),
    },
  };
}
function portalShape(s, me) {
  return {
    id: s.id, code: s.code, kind: s.kind, kind_label: s.kind_label, title: s.title, description: s.description, location: s.location,
    category: s.category_label, urgent: s.urgent, required_by: s.required_by, overdue: s.overdue, status: s.status, status_label: s.status_label,
    issued_by: s.issued_by, issued_org: s.issued_org, issued_role: s.issued_role, issued_at: s.issued_at,
    given_by: s.given_by, given_org: s.given_org, given_on: s.given_on,
    response: s.response ? RESPONSES[s.response] : null, ack_by: s.ack_by, ack_at: s.ack_at, ack_note: s.ack_note,
    confirmed_by: s.confirmed_by, confirmed_at: s.confirmed_at, dispute_note: s.dispute_note,
    complied_by: s.complied_by, complied_at: s.complied_at, complied_note: s.complied_note,
    withdrawn_by: s.withdrawn_by, withdrawn_at: s.withdrawn_at, withdrawn_note: s.withdrawn_note,
    mine: s.kind === 'instruction' && s.issued_client_id === me,
    to_confirm: s.kind === 'verbal' && ['unconfirmed', 'disputed'].includes(s.status),
    files: s.files.map((f) => ({ kind: f.kind, name: f.original_name, url: `/api/portal/instructions/${s.id}/files/${f.id}` })),
    pdf: `/api/portal/instructions/${s.id}/pdf`,
    signatures: s.signatures,
  };
}
export function portalInstruction(p, sid) {
  const s = loadInstruction(Number(sid));
  if (!s || s.project_id !== p.id || !planOf(p.company_id).features.comms) throw new HttpError(404, 'Not found');
  return s;
}

/** Issue an instruction from the portal. `p` comes from clientProject (with pc_role). */
export async function portalIssue(req, p) {
  try {
    if (!planOf(p.company_id).features.comms) throw new HttpError(404, 'Not found');
    const b = req.body || {};
    const f = readFields(b, p);
    if (!f.description) throw new HttpError(400, 'Describe what the contractor should do.');
    const by = line1(b.by, 120) || req.portalClient.name;
    const org = line1(b.org, 160);
    const role = ROLE_NAMES[p.pc_role] || 'Client';
    const signer = clientSigner(req, role, { name: by, org });
    if (wantsSign(req)) requireSaved(signer);
    const id = tx(() => {
      const sid = Number(
        db.prepare("INSERT INTO site_instructions (project_id, number, kind, title, description, location, category, urgent, required_by, activity_id, issued_kind, issued_client_id, issued_by, issued_org, issued_role, status) VALUES (?,?, 'instruction', ?,?,?,?,?,?,?, 'client', ?,?,?,?, 'issued')")
          .run(p.id, nextNumber('site_instructions', p.id), f.title, f.description, f.location, f.category, f.urgent, f.required_by, f.activity_id, req.portalClient.id, by, org, role)
          .lastInsertRowid
      );
      addFiles(sid, req.files, 'instruction');
      return sid;
    });
    maybeSign(req, { type: 'instruction', id, slot: 'issued', signer });
    const s = loadInstruction(id);
    notifyComms({ project: p, key: `si:${s.id}`, title: `${s.urgent ? 'URGENT ' : ''}${s.code} from ${by}`, body: `${p.name}: ${s.title}`, url: `/projects/${p.id}/communication?tab=instructions&si=${s.id}` });
    let emailed = 0;
    for (const a of admins(p)) {
      if (await mail(a.email, instructionEmail({ name: a.name, from: 'Proj4D', project: p.name, code: s.code, title: s.title, urgent: s.urgent, due: s.required_by ? nice(s.required_by) : null, intro: `${by}${org ? ` (${org})` : ''}, ${role.toLowerCase()} on ${p.name}, has issued a site instruction.`, note: s.description, link: `${base(req)}/projects/${p.id}/communication?tab=instructions&si=${s.id}`, cta: 'Acknowledge the instruction' }))) emailed++;
    }
    return { ...portalShape(s, req.portalClient.id), emailed };
  } catch (e) {
    dropFiles(req.files);
    throw e;
  }
}

/** The issuer withdraws their instruction (before it has been complied with). */
export function portalWithdraw(req, p, sid) {
  const s = portalInstruction(p, sid);
  if (s.kind !== 'instruction' || s.issued_client_id !== req.portalClient.id) throw new HttpError(403, 'Only whoever issued an instruction can withdraw it.');
  if (!['issued', 'acknowledged'].includes(s.status)) throw new HttpError(400, 'This instruction can no longer be withdrawn.');
  db.prepare("UPDATE site_instructions SET status = 'withdrawn', withdrawn_by = ?, withdrawn_at = datetime('now'), withdrawn_note = ? WHERE id = ?").run(req.portalClient.name, text(req.body?.note, 2000), s.id);
  voidSignatures('instruction', s.id, 'Withdrawn');
  notifyComms({ project: p, key: `si-withdrawn:${s.id}`, title: `${s.code} withdrawn`, body: `${req.portalClient.name} withdrew ${s.code} ${s.title}.`, url: `/projects/${p.id}/communication?tab=instructions&si=${s.id}` });
  return portalShape(loadInstruction(s.id), req.portalClient.id);
}

/** Confirm (or dispute) the contractor's record of a verbal instruction. */
export function portalConfirm(req, p, sid) {
  const s = portalInstruction(p, sid);
  if (s.kind !== 'verbal' || !['unconfirmed', 'disputed'].includes(s.status)) throw new HttpError(400, 'Nothing to confirm.');
  const b = req.body || {};
  const by = line1(b.by, 120) || req.portalClient.name;
  if (b.decision === 'dispute') {
    const note = text(b.note, 2000);
    if (!note) throw new HttpError(400, 'Say what is wrong with the record.');
    db.prepare("UPDATE site_instructions SET status = 'disputed', dispute_note = ? WHERE id = ?").run(`${by}: ${note}`, s.id);
    notifyComms({ project: p, key: `si-dispute:${s.id}:${Date.now()}`, title: `${s.code} disputed`, body: `${by}: ${note}`.slice(0, 200), url: `/projects/${p.id}/communication?tab=instructions&si=${s.id}` });
  } else {
    const signer = clientSigner(req, ROLE_NAMES[p.pc_role] || 'Client', { name: by, org: line1(b.org, 160) });
    if (wantsSign(req)) requireSaved(signer);
    db.prepare("UPDATE site_instructions SET status = CASE WHEN status IN ('unconfirmed','disputed') THEN 'acknowledged' ELSE status END, confirmed_by = ?, confirmed_org = ?, confirmed_at = datetime('now'), dispute_note = NULL, ack_by = COALESCE(ack_by, issued_by), ack_at = COALESCE(ack_at, issued_at) WHERE id = ?").run(by, line1(b.org, 160), s.id);
    maybeSign(req, { type: 'instruction', id: s.id, slot: 'confirmed', signer });
    notifyComms({ project: p, key: `si-confirmed:${s.id}`, title: `${s.code} confirmed`, body: `${by} confirmed the verbal instruction: ${s.title}`, url: `/projects/${p.id}/communication?tab=instructions&si=${s.id}` });
  }
  return portalShape(loadInstruction(s.id), req.portalClient.id);
}

/** For the meeting agenda: open instructions. */
export function openInstructionLines(projectId, asOf) {
  return db.prepare(`SELECT * FROM site_instructions WHERE project_id = ? AND status IN (${OPEN.map(() => '?').join(',')}) ORDER BY number`).all(projectId, ...OPEN).map((s) => {
    const overdue = s.required_by && s.required_by < asOf;
    return { text: `${sicode(s)} ${s.title}${s.required_by ? `, required by ${nice(s.required_by)}` : ''}`, tag: overdue ? 'Overdue' : SI_STATUS[s.status], tone: overdue || s.status === 'disputed' ? 'bad' : s.status === 'acknowledged' ? null : 'warn' };
  });
}
