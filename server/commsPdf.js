// RFI register PDF, in the company's branding.
import { drawBrandHeader, drawFooters, fmtDate, reportPalette } from './pdf.js';
import { makeDoc, sectionTitle, summaryBoxes, table } from './attendancePdf.js';

const yn = { yes: 'Yes', no: 'No', unknown: '?' };

export function renderRfiRegisterPdf({ project, list, summary, branding = {}, labels }, stream) {
  const C = reportPalette(branding.color);
  const doc = makeDoc({ layout: 'landscape', title: `${project.name} – RFI register`, branding });
  doc.pipe(stream);
  const band = drawBrandHeader(doc, {
    C,
    branding,
    title: 'RFI REGISTER',
    lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), `As at ${fmtDate(new Date().toISOString().slice(0, 10))}`],
    right: `${list.length} RFI${list.length === 1 ? '' : 'S'}`,
  });
  doc.y = summaryBoxes(doc, C, band + 18, [
    { label: 'Awaiting answer', value: summary.rfis_open, color: summary.rfis_open ? C.warn : undefined },
    { label: 'Overdue', value: summary.rfis_overdue, color: summary.rfis_overdue ? C.bad : undefined },
    { label: 'Answered', value: list.filter((r) => r.answered_at).length },
    { label: 'Average response', value: summary.avg_response_days == null ? '–' : `${summary.avg_response_days} days` },
  ]);
  doc.moveDown(1);
  if (!list.length) {
    doc.font('Helvetica').fontSize(10).fillColor(C.muted).text('No RFIs have been raised on this project.');
  } else {
    table(
      doc,
      C,
      [
        { label: 'RFI', w: 0.07, bold: () => true },
        { label: 'Subject', w: 0.23 },
        { label: 'Discipline', w: 0.1 },
        { label: 'Sent', w: 0.08 },
        { label: 'Needed by', w: 0.08 },
        { label: 'Status', w: 0.1 },
        { label: 'Answered by', w: 0.14 },
        { label: 'Days', w: 0.05 },
        { label: 'Cost / time', w: 0.07 },
        { label: 'Variation', w: 0.08 },
      ],
      list.map((r) => [
        r.code,
        r.subject + (r.location ? ` (${r.location})` : ''),
        labels.DISCIPLINES[r.discipline] || r.discipline,
        r.sent_at ? fmtDate(r.sent_at.slice(0, 10)) : '–',
        r.needed_by ? fmtDate(r.needed_by) : '–',
        (labels.RFI_STATUS[r.status] || r.status) + (r.overdue ? ' (OVERDUE)' : ''),
        r.answered_by ? `${r.answered_by}${r.answered_org ? `, ${r.answered_org}` : ''}` : '–',
        r.response_days ?? r.days_open ?? '–',
        `${yn[r.cost_impact]} / ${yn[r.time_impact]}`,
        r.variation?.code || '–',
      ])
    );
    const answered = list.filter((r) => r.answer);
    if (answered.length) {
      doc.moveDown(1);
      sectionTitle(doc, C, 'Questions and answers');
      for (const r of answered) {
        if (doc.y > doc.page.height - doc.page.margins.bottom - 90) doc.addPage();
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C.heading).text(`${r.code}  ${r.subject}`);
        doc.font('Helvetica').fontSize(9).fillColor(C.ink).text(`Q: ${r.question}`, { paragraphGap: 2 });
        doc.font('Helvetica').fontSize(9).fillColor(C.ink).text(`A (${r.answered_by}${r.answered_org ? `, ${r.answered_org}` : ''}, ${fmtDate(r.answered_at.slice(0, 10))}): ${r.answer}`);
        doc.moveDown(0.6);
      }
    }
  }
  drawFooters(doc, C, [branding.name, project.name, 'RFI register'], branding);
  doc.end();
}
