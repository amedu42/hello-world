// Variation quotation / approved variation PDF, and the variation register.
// The standard PDF fonts have no naira sign, so amounts are written "NGN 1,234,567" (or "USD").
import { drawBrandHeader, drawFooters, fmtDate, reportPalette } from './pdf.js';
import { makeDoc, sectionTitle, signOff, summaryBoxes, table } from './attendancePdf.js';
import { signatureBlock, signaturesFor } from './signatures.js';

const amt = (n, cur) => (n == null ? '–' : `${n < 0 ? '-' : ''}${cur} ${Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const short = (n) => {
  if (n == null) return '–';
  const a = Math.abs(n);
  const v = a >= 1e9 ? `${+(a / 1e9).toFixed(2)}bn` : a >= 1e6 ? `${+(a / 1e6).toFixed(2)}m` : a >= 1e3 ? `${+(a / 1e3).toFixed(1)}k` : a.toFixed(0);
  return `${n < 0 ? '-' : ''}${v}`;
};
const qty = (n) => (n == null ? '' : (Math.round(n * 1000) / 1000).toLocaleString('en-GB'));
const code = (v) => `V-${String(v.number).padStart(3, '0')}`;

export function renderVariationPdf({ project, v, currency = 'NGN', branding = {}, reasons = {}, initiators = {} }, stream) {
  const sigs = signaturesFor('variation', v.id);
  const C = reportPalette(branding.color);
  const cur = currency;
  const approved = v.status === 'approved';
  const rejected = v.status === 'rejected';
  const doc = makeDoc({ title: `${project.name} – Variation ${code(v)}`, branding });
  doc.pipe(stream);
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const band = drawBrandHeader(doc, {
    C,
    branding,
    title: approved ? `APPROVED VARIATION ${code(v)}` : `VARIATION QUOTATION ${code(v)}`,
    lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), v.title],
    right: { draft: 'DRAFT', submitted: 'FOR APPROVAL', approved: 'APPROVED', rejected: 'REJECTED' }[v.status] || '',
  });
  const omission = v.change_type === 'omission';
  doc.y = summaryBoxes(doc, C, band + 18, [
    { label: 'Type', value: omission ? 'Omission' : 'Addition' },
    { label: `Quoted (${cur})`, value: short(v.quote) },
    { label: 'Days claimed', value: String(v.days_claimed || 0) },
    approved ? { label: `Agreed (${cur})`, value: short(v.agreed_amount), color: C.good } : { label: 'Status', value: rejected ? 'Rejected' : v.status === 'draft' ? 'Draft' : 'Pending' },
  ]);
  doc.moveDown(1);
  const kv = [
    ['Reason', reasons[v.reason] || v.reason],
    ['Initiated by', initiators[v.initiated_by] || v.initiated_by],
    v.instruction_ref || v.instruction_by || v.instruction_date ? ['Instruction', [v.instruction_ref, v.instruction_by && `from ${v.instruction_by}`, v.instruction_date && fmtDate(v.instruction_date)].filter(Boolean).join(', ')] : null,
    ['Client / employer', project.client],
    ['Contractor', project.contractor || branding.name],
    v.submitted_at ? ['Submitted', `${fmtDate(v.submitted_at.slice(0, 10))}${v.submitted_by ? ` by ${v.submitted_by}` : ''}`] : null,
  ].filter(Boolean);
  table(doc, C, [{ label: 'Item', w: 0.26, bold: () => true }, { label: 'Details', w: 0.74 }], kv);
  if (v.description) {
    sectionTitle(doc, C, 'Description of the change');
    doc.font('Helvetica').fontSize(9.5).fillColor(C.ink).text(v.description, L, doc.y, { width: W });
  }
  sectionTitle(doc, C, omission ? 'Work omitted' : 'Quotation');
  const total = (v.items || []).reduce((s, i) => s + i.amount, 0);
  table(
    doc,
    C,
    [{ label: 'Description', w: 0.44 }, { label: 'Qty', w: 0.1, align: 'right' }, { label: 'Unit', w: 0.08 }, { label: 'Rate', w: 0.16, align: 'right' }, { label: 'Amount', w: 0.22, align: 'right', bold: (r) => r.total }],
    [
      ...(v.items || []).map((i) => [i.description, qty(i.qty), i.unit || '', i.rate != null ? amt(i.rate, cur) : '', amt(i.amount, cur)]),
      Object.assign([omission ? 'TOTAL OMITTED (reduces the contract sum)' : 'TOTAL QUOTED', '', '', '', amt(omission ? -total : total, cur)], { total: true }),
    ]
  );
  if (v.quote_notes) doc.font('Helvetica').fontSize(8.5).fillColor(C.muted).text(v.quote_notes, L, doc.y, { width: W });
  if (approved || rejected) {
    sectionTitle(doc, C, approved ? 'Approval' : 'Decision');
    const rows = approved
      ? [
          ['Amount quoted', amt(v.quote, cur)],
          Object.assign(['AMOUNT AGREED', amt(v.agreed_amount, cur)], { total: true }),
          ['Days claimed', String(v.days_claimed || 0)],
          Object.assign(['Days agreed', String(v.agreed_days || 0)], { total: true }),
        ]
      : [['Decision', 'Rejected']];
    table(doc, C, [{ label: 'Item', w: 0.6, bold: (r) => r.total }, { label: approved ? 'Value' : '', w: 0.4, align: 'right', bold: (r) => r.total, fill: (r) => (r.total ? C.soft : null) }], rows, { fontSize: 10, pad: 5 });
    if (v.decision_notes) {
      doc.font('Helvetica-Bold').fontSize(9).fillColor(C.heading).text(approved ? 'Notes' : 'Reason', L, doc.y + 2);
      doc.font('Helvetica').fontSize(9).fillColor(C.ink).text(v.decision_notes, L, doc.y + 2, { width: W });
    }
    const who = [v.decided_by, v.decided_org].filter(Boolean).join(', ');
    const basis = {
      portal: `${approved ? 'Approved' : 'Rejected'} in Proj4D by ${who} on ${fmtDate(v.decided_date)}.`,
      self: `${approved ? 'Approved' : 'Rejected'} by ${who} on ${fmtDate(v.decided_date)}, as certifier on this project.`,
      recorded: `As ${approved ? 'approved' : 'rejected'} by ${who} on ${fmtDate(v.decided_date)}, recorded by the contractor from the signed variation order, which is the governing document.`,
    }[v.decision_method];
    doc.moveDown(0.5);
    doc.font('Helvetica-Oblique').fontSize(9).fillColor(C.muted).text(basis || '', L, doc.y, { width: W });
    signatureBlock(doc, C, [
      { label: 'Submitted by (for the contractor)', sig: sigs.submitted },
      { label: `${approved ? 'Approved' : 'Rejected'} by`, sig: sigs.decided, fallback: v.decision_method === 'recorded' ? `${who}: signed on the variation order` : `${who}: signature and date` },
    ]);
  } else {
    signatureBlock(doc, C, [
      { label: 'Submitted by (for the contractor)', sig: sigs.submitted },
      { label: 'Approved by (certifier)', fallback: 'Name, amount, signature and date' },
    ]);
  }
  drawFooters(doc, C, [branding.name, project.name, `Variation ${code(v)}`], branding);
  doc.end();
}

export function renderRegisterPdf({ project, list, totals, original, currency = 'NGN', branding = {}, statusNames = {} }, stream) {
  const C = reportPalette(branding.color);
  const cur = currency;
  const doc = makeDoc({ layout: 'landscape', title: `${project.name} – Variation register`, branding });
  doc.pipe(stream);
  const band = drawBrandHeader(doc, { C, branding, title: 'VARIATION REGISTER', lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), `As of ${fmtDate(new Date().toISOString().slice(0, 10))}`], right: `${list.length} variation${list.length === 1 ? '' : 's'}` });
  doc.y = summaryBoxes(doc, C, band + 18, [
    { label: `Original contract (${cur})`, value: short(original) },
    { label: `Approved variations (${cur})`, value: short(totals.approved) },
    { label: `Revised contract (${cur})`, value: short(original + totals.approved), color: C.good },
    { label: `Awaiting approval (${cur})`, value: short(totals.pending), color: totals.pending_count ? C.warn : undefined },
    { label: 'Days agreed', value: String(totals.days_agreed) },
  ]);
  sectionTitle(doc, C, 'Variations');
  table(
    doc,
    C,
    [
      { label: 'No.', w: 0.07, bold: () => true },
      { label: 'Title', w: 0.27 },
      { label: 'Instruction', w: 0.15 },
      { label: 'Status', w: 0.11, color: (r) => (r.st === 'approved' ? C.good : r.st === 'rejected' ? C.bad : r.st === 'submitted' ? C.warn : C.muted) },
      { label: 'Quoted', w: 0.12, align: 'right' },
      { label: 'Agreed', w: 0.12, align: 'right', bold: () => true },
      { label: 'Days', w: 0.06, align: 'right' },
      { label: 'Done', w: 0.1, align: 'right' },
    ],
    list.map((v) =>
      Object.assign(
        [code(v), `${v.title}${v.change_type === 'omission' ? ' (omission)' : ''}`, [v.instruction_ref, v.instruction_date && fmtDate(v.instruction_date)].filter(Boolean).join(', ') || '–', statusNames[v.status] || v.status, amt(v.quote, cur), v.status === 'approved' ? amt(v.agreed_amount, cur) : '–', v.status === 'approved' ? String(v.agreed_days || 0) : String(v.days_claimed || 0), v.status === 'approved' ? `${v.progress}%` : '–'],
        { st: v.status }
      )
    ),
    { fontSize: 8.5 }
  );
  doc.moveDown(1);
  signOff(doc, C, 'Prepared by (contractor)', 'Agreed by (certifier)');
  drawFooters(doc, C, [branding.name, project.name, 'Variation register'], branding);
  doc.end();
}
