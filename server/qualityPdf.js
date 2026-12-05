// Inspection record and snag list PDFs, in the company's branding.
import fs from 'node:fs';
import { drawBrandHeader, drawFooters, fmtDate, reportPalette } from './pdf.js';
import { makeDoc, sectionTitle, signOff, summaryBoxes, table } from './attendancePdf.js';
import { signatureBlock, signaturesFor } from './signatures.js';

const RESULT = { pass: 'Pass', fail: 'FAIL', na: 'N/A' };
const STATUS = { open: 'Open', awaiting_approval: 'Awaiting approval', passed: 'Passed', failed: 'Failed' };

export function photoGrid(doc, C, paths, { size = 120, max = 12 } = {}) {
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const per = Math.max(1, Math.floor((W + 10) / (size + 10)));
  let x = L, y = doc.y, n = 0;
  for (const p of paths.slice(0, max)) {
    if (!fs.existsSync(p)) continue;
    if (y + size > doc.page.height - doc.page.margins.bottom - 20) {
      doc.addPage();
      y = doc.page.margins.top;
      x = L;
    }
    try {
      doc.image(p, x, y, { fit: [size, size], align: 'center', valign: 'center' });
      doc.rect(x, y, size, size).lineWidth(0.5).strokeColor(C.line).stroke();
    } catch {}
    n++;
    x += size + 10;
    if (n % per === 0) {
      x = L;
      y += size + 10;
    }
  }
  doc.y = (n % per === 0 ? y : y + size + 10);
}

export function renderInspectionPdf({ project, i, branding = {} }, stream) {
  const C = reportPalette(branding.color);
  const doc = makeDoc({ title: `${project.name} – ${i.code} ${i.template_name}`, branding });
  doc.pipe(stream);
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const band = drawBrandHeader(doc, {
    C,
    branding,
    title: `INSPECTION ${i.code}`,
    lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), `${i.template_name}${i.location ? `  ·  ${i.location}` : ''}`],
    right: STATUS[i.status].toUpperCase(),
  });
  doc.y = summaryBoxes(doc, C, band + 18, [
    { label: 'Passed', value: i.counts.pass, color: C.good },
    { label: 'Failed', value: i.counts.fail, color: i.counts.fail ? C.bad : undefined },
    { label: 'N/A', value: i.counts.na },
    { label: 'Result', value: STATUS[i.status], color: i.status === 'passed' ? C.good : i.status === 'failed' ? C.bad : C.warn },
  ]);
  doc.moveDown(1);
  table(doc, C, [{ label: 'Item', w: 0.28, bold: () => true }, { label: 'Details', w: 0.72 }], [
    ['Programme task', i.activity ? `${i.activity.name}${i.activity.section ? ` (${i.activity.section})` : ''}` : '–'],
    ['Location', i.location || '–'],
    ['Inspected by', i.inspected_by ? `${i.inspected_by}, ${fmtDate(i.inspected_at.slice(0, 10))}` : 'Not signed off yet'],
    i.has_hold ? ['Hold point', i.hold_decision ? `${i.hold_decision === 'approved' ? 'Approved' : 'Not approved'} by ${[i.hold_by, i.hold_org].filter(Boolean).join(', ')} on ${fmtDate(i.hold_at.slice(0, 10))}${i.hold_note ? `: ${i.hold_note}` : ''}` : i.status === 'awaiting_approval' ? 'Awaiting approval' : 'Not reached'] : null,
    i.reinspect_of ? ['Re-inspection', 'This is a re-inspection after a failed inspection.'] : null,
  ].filter(Boolean));
  sectionTitle(doc, C, 'Checklist');
  table(
    doc,
    C,
    [
      { label: '#', w: 0.05 },
      { label: 'Check', w: 0.5, bold: (r) => r.raw.hold },
      { label: 'Result', w: 0.1, bold: () => true, color: (r) => (r.raw.result === 'fail' ? C.bad : r.raw.result === 'pass' ? C.good : C.muted) },
      { label: 'Comment', w: 0.35 },
    ],
    i.items.map((it, k) => Object.assign([String(k + 1), it.text + (it.hold ? '  [HOLD POINT]' : ''), RESULT[it.result] || '–', it.comment || ''], { raw: it }))
  );
  if (i.notes) {
    doc.font('Helvetica-Bold').fontSize(9).fillColor(C.heading).text('Notes', L, doc.y);
    doc.font('Helvetica').fontSize(9).fillColor(C.ink).text(i.notes, L, doc.y + 2, { width: W });
  }
  if (i.photos.length) {
    sectionTitle(doc, C, 'Photos');
    photoGrid(doc, C, i.photos.map((p) => p.path));
  }
  const sigs = signaturesFor('inspection', i.id);
  const holdWho = [i.hold_by, i.hold_org].filter(Boolean).join(', ');
  signatureBlock(doc, C, [
    { label: 'Inspected by', sig: sigs.inspected, fallback: i.inspected_by ? `${i.inspected_by}: signature and date` : undefined },
    i.has_hold
      ? { label: i.hold_decision === 'rejected' ? 'Hold point not approved by' : 'Hold point approved by', sig: sigs.hold, fallback: i.hold_decision ? `${holdWho}: recorded by the site team` : 'Consultant: name, signature and date' }
      : { label: 'Checked by (site manager)' },
  ]);
  drawFooters(doc, C, [branding.name, project.name, `Inspection ${i.code}`], branding);
  doc.end();
}

export function renderSnagListPdf({ project, list, forWho, branding = {} }, stream) {
  const C = reportPalette(branding.color);
  const doc = makeDoc({ title: `${project.name} – Snag list`, branding });
  doc.pipe(stream);
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const band = drawBrandHeader(doc, { C, branding, title: 'SNAG LIST', lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), forWho ? `For: ${forWho}` : `As of ${fmtDate(new Date().toISOString().slice(0, 10))}`], right: `${list.length} snag${list.length === 1 ? '' : 's'}` });
  doc.y = summaryBoxes(doc, C, band + 18, [
    { label: 'Open', value: list.filter((s) => s.status === 'open').length, color: C.bad },
    { label: 'Fixed, to verify', value: list.filter((s) => s.status === 'fixed').length, color: C.warn },
    { label: 'High priority', value: list.filter((s) => s.priority === 'high' && s.status !== 'closed').length },
    { label: 'Overdue', value: list.filter((s) => s.overdue).length, color: list.some((s) => s.overdue) ? C.bad : undefined },
  ]);
  doc.moveDown(1);
  let lastLoc = null;
  for (const s of list) {
    const loc = s.location || 'No location';
    if (loc !== lastLoc) {
      sectionTitle(doc, C, loc);
      lastLoc = loc;
    }
    const photo = s.photo_paths?.[0] && fs.existsSync(s.photo_paths[0]) ? s.photo_paths[0] : null;
    const h = photo ? 74 : 46;
    if (doc.y + h > doc.page.height - doc.page.margins.bottom - 20) {
      doc.addPage();
      doc.y = doc.page.margins.top;
    }
    const y = doc.y;
    const tx = photo ? L + 84 : L;
    if (photo) {
      try {
        doc.image(photo, L, y, { fit: [74, 64] });
      } catch {}
    }
    doc.rect(tx, y, 12, 12).lineWidth(0.8).strokeColor(C.ink).stroke();
    doc.font('Helvetica-Bold').fontSize(10).fillColor(C.ink).text(`${s.code}  ${s.title}`, tx + 18, y, { width: W - (tx - L) - 18 });
    doc.font('Helvetica').fontSize(8.5).fillColor(C.muted).text(
      [s.trade, s.subcontractor, `${s.priority} priority`, s.due_date && `due ${s.due_date}${s.overdue ? ' (OVERDUE)' : ''}`, s.status === 'fixed' ? 'fixed, awaiting verification' : s.status === 'closed' ? 'closed' : null].filter(Boolean).join('  ·  '),
      tx + 18, doc.y + 1, { width: W - (tx - L) - 18 }
    );
    if (s.description) doc.font('Helvetica').fontSize(9).fillColor(C.ink).text(s.description, tx + 18, doc.y + 2, { width: W - (tx - L) - 18 });
    doc.y = Math.max(doc.y, y + h - 6);
    doc.moveTo(L, doc.y + 2).lineTo(L + W, doc.y + 2).lineWidth(0.4).strokeColor(C.line).stroke();
    doc.y += 8;
  }
  if (!list.length) doc.font('Helvetica-Oblique').fontSize(10).fillColor(C.muted).text('No snags.', L, doc.y);
  doc.moveDown(1);
  signOff(doc, C, forWho ? `Received by (${forWho})` : 'Issued by', 'Date');
  drawFooters(doc, C, [branding.name, project.name, forWho ? `Snag list – ${forWho}` : 'Snag list'], branding);
  doc.end();
}

export function renderNcrPdf({ project, n, photos = [], admin, branding = {}, labels }, stream) {
  const C = reportPalette(branding.color);
  const doc = makeDoc({ title: `${project.name} – ${n.code}`, branding });
  doc.pipe(stream);
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const band = drawBrandHeader(doc, {
    C,
    branding,
    title: `NON-CONFORMANCE REPORT ${n.code}`,
    lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), n.title],
    right: { open: 'OPEN', awaiting_closeout: 'AWAITING CLOSE-OUT', closed: 'CLOSED' }[n.status],
  });
  doc.y = band + 18;
  table(doc, C, [{ label: 'Item', w: 0.28, bold: () => true }, { label: 'Details', w: 0.72 }], [
    ['Severity', labels.SEVERITY[n.severity]],
    ['Category', labels.NCR_CATEGORIES[n.category]],
    ['Location', n.location || '–'],
    n.activity ? ['Programme task', n.activity.name] : null,
    ['Raised by', `${[n.raised_by, n.raised_org].filter(Boolean).join(', ')}${n.raised_via === 'portal' ? ' (client’s consultant)' : n.raised_via === 'test' ? ` (from failed test ${n.test?.code || ''})` : ''} on ${fmtDate(n.created_at.slice(0, 10))}`],
  ].filter(Boolean));
  const block = (title, body) => {
    if (!body) return;
    sectionTitle(doc, C, title);
    doc.font('Helvetica').fontSize(9.5).fillColor(C.ink).text(body, L, doc.y, { width: W });
  };
  block('Requirement (specification / drawing)', n.requirement);
  block('What was found', n.found);
  sectionTitle(doc, C, 'Decision and actions');
  table(doc, C, [{ label: 'Item', w: 0.28, bold: () => true }, { label: 'Details', w: 0.72 }], [
    ['Decision', n.disposition ? labels.DISPOSITIONS[n.disposition] : 'Not decided yet'],
    ['Root cause', n.root_cause || '–'],
    ['Corrective action', n.corrective_action || '–'],
    ['Preventive action', n.preventive_action || '–'],
    admin && n.cost_to_fix ? ['Cost to fix (internal)', Math.round(n.cost_to_fix).toLocaleString('en-GB')] : null,
    ['Close-out', n.status === 'closed' ? `Closed by ${[n.closed_by, n.closed_org].filter(Boolean).join(', ')} on ${fmtDate(n.closed_at.slice(0, 10))}${n.closeout_note ? `: ${n.closeout_note}` : ''}` : n.status === 'awaiting_closeout' ? 'Awaiting the consultant’s close-out' : 'Open'],
  ].filter(Boolean));
  if (photos.length) {
    sectionTitle(doc, C, 'Photos');
    photoGrid(doc, C, photos);
  }
  const sigs = signaturesFor('ncr', n.id);
  signatureBlock(doc, C, n.raised_via === 'portal'
    ? [{ label: 'Contractor (corrective action complete)', sig: sigs.closed }, { label: 'Consultant (close-out accepted)', sig: sigs.accepted, fallback: n.status === 'closed' && n.closed_by ? `${[n.closed_by, n.closed_org].filter(Boolean).join(', ')}: accepted ${fmtDate(n.closed_at.slice(0, 10))}` : undefined }]
    : [{ label: 'Closed out by (site manager)', sig: sigs.closed, fallback: n.status === 'closed' && n.closed_by ? `${n.closed_by}: signature and date` : undefined }]);
  drawFooters(doc, C, [branding.name, project.name, n.code], branding);
  doc.end();
}
