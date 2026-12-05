// Site instruction PDF (one instruction, with its acknowledgement and compliance) and the site instruction register.
import { drawBrandHeader, drawFooters, fmtDate, reportPalette } from './pdf.js';
import { makeDoc, sectionTitle, summaryBoxes, table } from './attendancePdf.js';
import { photoGrid } from './qualityPdf.js';
import { signatureBlock } from './signatures.js';

const d10 = (s) => (s ? fmtDate(String(s).slice(0, 10)) : '');
const who = (...a) => a.filter(Boolean).join(', ');

export function renderInstructionPdf({ project, s, photos = {}, signatures = {}, branding = {} }, stream) {
  const C = reportPalette(branding.color);
  const verbal = s.kind === 'verbal';
  const doc = makeDoc({ title: `${project.name} – ${s.code}`, branding });
  doc.pipe(stream);
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const heading = verbal ? 'CONFIRMATION OF VERBAL INSTRUCTION' : 'SITE INSTRUCTION';
  const band = drawBrandHeader(doc, {
    C,
    branding,
    title: `${heading}  ${s.code}`,
    lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), s.title],
    right: (s.urgent ? 'URGENT · ' : '') + String(s.status_label).toUpperCase(),
  });
  doc.y = band + 16;
  table(doc, C, [{ label: 'Instruction', w: 0.24, bold: () => true }, { label: 'Details', w: 0.76 }], [
    verbal || s.kind === 'written'
      ? ['Given by', `${who(s.given_by, s.given_org)}${s.given_on ? `, ${d10(s.given_on)}` : ''}${verbal ? ' (verbally, on site)' : ' (in writing)'}`]
      : ['Issued by', `${who(s.issued_by, s.issued_org)}${s.issued_role ? ` (${s.issued_role})` : ''}, ${d10(s.issued_at)}`],
    verbal || s.kind === 'written' ? ['Recorded by', `${who(s.issued_by, s.issued_org)}, ${d10(s.issued_at)}`] : null,
    ['Category', s.category_label],
    s.location ? ['Location', s.location] : null,
    s.activity ? ['Programme task', s.activity.name] : null,
    s.required_by ? ['Required by', d10(s.required_by) + (s.overdue ? '  (overdue)' : '')] : null,
  ].filter(Boolean));

  sectionTitle(doc, C, 'Instruction');
  doc.font('Helvetica').fontSize(10).fillColor(C.ink).text(s.description || s.title, L, doc.y, { width: W });
  const attach = s.files.filter((f) => f.kind === 'instruction');
  if (attach.length) {
    doc.moveDown(0.4);
    doc.font('Helvetica').fontSize(8.5).fillColor(C.muted).text(`Attached: ${attach.map((f) => f.original_name || 'file').join(', ')}`, L, doc.y, { width: W });
  }
  if (photos.instruction?.length) {
    doc.moveDown(0.6);
    photoGrid(doc, C, photos.instruction, { size: 110, max: 8 });
  }

  sectionTitle(doc, C, 'Contractor’s response');
  const rows = [];
  if (verbal) rows.push(['Client confirmation', s.confirmed_at ? `Confirmed by ${who(s.confirmed_by, s.confirmed_org)}, ${d10(s.confirmed_at)}` : s.status === 'disputed' ? `Disputed: ${s.dispute_note || ''}` : 'Awaiting the client’s written confirmation']);
  else if (s.kind === 'instruction') rows.push(['Acknowledged', s.ack_at ? `${s.ack_by}, ${d10(s.ack_at)}: ${s.response === 'variation' ? 'proceeding; may be a variation' : s.response === 'rfi' ? 'clarification needed before proceeding' : 'proceeding'}${s.ack_note ? `. ${s.ack_note}` : ''}` : 'Not yet acknowledged']);
  if (s.variation) rows.push(['Variation', `${s.variation.code} (${s.variation.status})`]);
  if (s.rfi) rows.push(['RFI', `${s.rfi.code} (${s.rfi.status})`]);
  rows.push(['Complied with', s.complied_at ? `${s.complied_by}, ${d10(s.complied_at)}${s.complied_note ? `: ${s.complied_note}` : ''}` : s.status === 'withdrawn' ? '–' : 'Not yet']);
  if (s.status === 'withdrawn') rows.push(['Withdrawn', `${s.withdrawn_by}, ${d10(s.withdrawn_at)}${s.withdrawn_note ? `: ${s.withdrawn_note}` : ''}`]);
  table(doc, C, [{ label: 'Step', w: 0.24, bold: () => true }, { label: 'Details', w: 0.76 }], rows);
  if (photos.complied?.length) {
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.muted).text('Photos of the completed work', doc.page.margins.left, doc.y);
    doc.moveDown(0.3);
    photoGrid(doc, C, photos.complied, { size: 110, max: 8 });
  }

  if (s.status === 'withdrawn') {
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(C.bad).text('This instruction was withdrawn and is not in force.', L, doc.y, { width: W });
  }
  signatureBlock(doc, C, verbal
    ? [{ label: 'Recorded by (contractor)', sig: signatures.recorded }, { label: 'Confirmed by (client)', sig: signatures.confirmed, fallback: s.confirmed_at ? `${s.confirmed_by}: confirmed ${d10(s.confirmed_at)}` : undefined }]
    : s.kind === 'written'
      ? [{ label: 'Recorded by (contractor)', sig: signatures.recorded }, { label: 'Complied with', sig: signatures.complied }]
      : [{ label: `Issued by (${(s.issued_role || 'client').toLowerCase()})`, sig: signatures.issued, fallback: `${s.issued_by}: issued in Proj4D ${d10(s.issued_at)}` }, { label: 'Acknowledged by (contractor)', sig: signatures.acknowledged, fallback: s.ack_at ? `${s.ack_by}: acknowledged ${d10(s.ack_at)}` : undefined }]);
  if (s.kind === 'instruction' && signatures.complied) signatureBlock(doc, C, [{ label: 'Complied with (contractor)', sig: signatures.complied }]);
  drawFooters(doc, C, [branding.name, project.name, s.code], branding);
  doc.end();
}

export function renderInstructionRegisterPdf({ project, list, summary, branding = {} }, stream) {
  const C = reportPalette(branding.color);
  const doc = makeDoc({ layout: 'landscape', title: `${project.name} – Site instruction register`, branding });
  doc.pipe(stream);
  const band = drawBrandHeader(doc, {
    C,
    branding,
    title: 'SITE INSTRUCTION REGISTER',
    lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), `As at ${fmtDate(new Date().toISOString().slice(0, 10))}`],
    right: `${list.length} INSTRUCTION${list.length === 1 ? '' : 'S'}`,
  });
  doc.y = summaryBoxes(doc, C, band + 18, [
    { label: 'To acknowledge', value: summary.to_acknowledge, color: summary.to_acknowledge ? C.warn : undefined },
    { label: 'Verbal, unconfirmed', value: summary.unconfirmed, color: summary.unconfirmed ? C.warn : undefined },
    { label: 'In hand', value: summary.in_hand },
    { label: 'Overdue', value: summary.overdue, color: summary.overdue ? C.bad : undefined },
    { label: 'Complied', value: summary.complied, color: C.good },
  ]);
  doc.moveDown(1);
  if (!list.length) {
    doc.font('Helvetica').fontSize(10).fillColor(C.muted).text('No site instructions on this project.');
  } else {
    const tone = (s) => (s.status === 'complied' ? C.good : s.status === 'withdrawn' ? C.muted : s.overdue || s.status === 'disputed' ? C.bad : C.warn);
    table(
      doc,
      C,
      [
        { label: 'SI', w: 0.06, bold: () => true },
        { label: 'Instruction', w: 0.25 },
        { label: 'Type', w: 0.09 },
        { label: 'From', w: 0.15 },
        { label: 'Date', w: 0.08 },
        { label: 'Required by', w: 0.08 },
        { label: 'Status', w: 0.11, color: tone, bold: () => true },
        { label: 'Complied', w: 0.08 },
        { label: 'Variation / RFI', w: 0.1 },
      ],
      list.map((s) => [
        s.code,
        `${s.urgent ? 'URGENT: ' : ''}${s.title}`,
        s.kind === 'verbal' ? 'Verbal (CVI)' : s.kind === 'written' ? 'Written' : 'Portal',
        s.kind === 'instruction' ? who(s.issued_by, s.issued_role) : who(s.given_by, s.given_org),
        d10(s.kind === 'instruction' ? s.issued_at : s.given_on),
        s.required_by ? d10(s.required_by) : '–',
        s.status_label,
        s.complied_at ? d10(s.complied_at) : '–',
        [s.variation?.code, s.rfi?.code].filter(Boolean).join(', ') || '–',
      ]).map((row, i) => Object.assign(row, { status: list[i].status, overdue: list[i].overdue }))
    );
  }
  drawFooters(doc, C, [branding.name, project.name, 'Site instruction register'], branding);
  doc.end();
}
