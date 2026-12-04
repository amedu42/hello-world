// Inspection record and snag list PDFs, in the company's branding.
import fs from 'node:fs';
import { drawBrandHeader, drawFooters, fmtDate, reportPalette } from './pdf.js';
import { makeDoc, sectionTitle, signOff, summaryBoxes, table } from './attendancePdf.js';

const RESULT = { pass: 'Pass', fail: 'FAIL', na: 'N/A' };
const STATUS = { open: 'Open', awaiting_approval: 'Awaiting approval', passed: 'Passed', failed: 'Failed' };

function photoGrid(doc, C, paths, { size = 120, max = 12 } = {}) {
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
  doc.moveDown(1);
  signOff(doc, C, `Inspected by: ${i.inspected_by || ''}`, i.has_hold ? `Hold point approved by: ${i.hold_decision === 'approved' ? [i.hold_by, i.hold_org].filter(Boolean).join(', ') : ''}` : 'Checked by (site manager)');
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
