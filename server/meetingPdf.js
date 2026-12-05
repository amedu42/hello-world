// Meeting agenda (before the minutes are issued) and minutes PDFs, in the company's branding.
import { drawBrandHeader, drawFooters, fmtDate, reportPalette } from './pdf.js';
import { makeDoc, sectionTitle, table } from './attendancePdf.js';
import { signatureBlock } from './signatures.js';

const short = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const time = (m) => (m.start_time ? `${m.start_time}${m.end_time ? `-${m.end_time}` : ''}` : '');

export function renderMeetingPdf({ project, m, branding = {}, attendance, signatures = {} }, stream) {
  const C = reportPalette(branding.color);
  const minutes = m.status === 'issued';
  const doc = makeDoc({ title: `${project.name} – ${m.code} ${minutes ? 'minutes' : 'agenda'}`, branding });
  doc.pipe(stream);
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const band = drawBrandHeader(doc, {
    C,
    branding,
    title: `${minutes ? 'MINUTES' : 'AGENDA'}  ${m.code}`,
    lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), `${m.title}  ·  ${fmtDate(m.date)}${time(m) ? `  ${time(m)}` : ''}`],
    right: m.status === 'cancelled' ? 'CANCELLED' : m.type_label.toUpperCase(),
  });
  doc.y = band + 16;
  const people = (k) => m.attendees.filter((a) => a.attendance === k).map((a) => a.name + (a.company ? ` (${a.company})` : '')).join(', ');
  table(doc, C, [{ label: 'Meeting', w: 0.22, bold: () => true }, { label: 'Details', w: 0.78 }], [
    ['Date and time', `${fmtDate(m.date)}${time(m) ? `, ${time(m)}` : ''}`],
    m.location ? ['Location', m.location] : null,
    m.join_link ? ['Online', m.join_link] : null,
    m.chair || m.minute_taker ? ['Chair / minutes', [m.chair, m.minute_taker].filter(Boolean).join(' / ')] : null,
    ...(minutes
      ? [['Present', people('present') || '–'], people('apologies') ? ['Apologies', people('apologies')] : null, people('absent') ? ['Absent', people('absent')] : null, people('copy') ? ['Copy to', people('copy')] : null]
      : [['Invited', m.attendees.filter((a) => a.attendance !== 'copy').map((a) => a.name + (a.company ? ` (${a.company})` : '')).join(', ') || '–']]),
  ].filter(Boolean));

  m.items.forEach((it, i) => {
    sectionTitle(doc, C, `${i + 1}. ${it.title}`);
    for (const l of it.lines || []) {
      const tone = l.tone === 'bad' ? C.bad : l.tone === 'warn' ? C.warn : l.tone === 'good' ? C.good : C.muted;
      doc.font('Helvetica').fontSize(9).fillColor(C.ink).text(`•  ${l.text}`, L + 4, doc.y, { width: W - 4, continued: Boolean(l.tag) });
      if (l.tag) doc.font('Helvetica-Bold').fillColor(tone).text(`   ${l.tag}`);
    }
    if (minutes && it.notes) {
      doc.moveDown(0.3);
      doc.font('Helvetica').fontSize(9.5).fillColor(C.ink).text(it.notes, L, doc.y, { width: W });
    }
    if (minutes && it.decisions) {
      doc.moveDown(0.3);
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C.heading).text('Decided: ', L, doc.y, { width: W, continued: true }).font('Helvetica').fillColor(C.ink).text(it.decisions);
    }
    const acts = m.actions.filter((a) => a.item_id === it.id);
    if (minutes && acts.length) {
      doc.moveDown(0.4);
      actionTable(doc, C, acts);
    }
    if (!minutes && !(it.lines || []).length) doc.font('Helvetica').fontSize(9).fillColor(C.muted).text(' ', L, doc.y);
  });
  if (minutes) {
    const loose = m.actions.filter((a) => !a.item_id || !m.items.some((it) => it.id === a.item_id));
    if (loose.length) {
      sectionTitle(doc, C, 'Other actions');
      actionTable(doc, C, loose);
    }
    if (m.actions.length) {
      sectionTitle(doc, C, 'Action summary');
      actionTable(doc, C, m.actions);
    }
    doc.moveDown(1);
    doc.font('Helvetica').fontSize(8.5).fillColor(C.muted).text(`Minutes issued by ${m.issued_by} on ${fmtDate(String(m.issued_at).slice(0, 10))}. Please report any corrections before the next meeting.`, L, doc.y, { width: W });
    signatureBlock(doc, C, [{ label: 'Minutes issued by', sig: signatures.issued, fallback: `${m.issued_by}: signature and date` }]);
  }
  drawFooters(doc, C, [branding.name, project.name, `${m.code} ${minutes ? 'minutes' : 'agenda'}`], branding);
  doc.end();
}

function actionTable(doc, C, acts) {
  table(
    doc,
    C,
    [{ label: 'No.', w: 0.09, bold: () => true }, { label: 'Action', w: 0.53 }, { label: 'Owner', w: 0.22 }, { label: 'Due', w: 0.16 }],
    acts.map((a) => [a.code, a.description + (a.status === 'done' ? `  (done ${short(a.done_at)})` : ''), a.owner_name || '–', a.due_date ? short(a.due_date) : '–'])
  );
}
