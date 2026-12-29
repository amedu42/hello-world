// Payment application (the contractor's claim) and interim payment certificate (the certifier's) PDFs.
// The standard PDF fonts have no naira sign, so amounts are written "NGN 1,234,567" (or "USD").
import { drawBrandHeader, drawFooters, fmtDate, reportPalette } from './pdf.js';
import { makeDoc, sectionTitle, summaryBoxes, table } from './attendancePdf.js';
import { signatureBlock, signaturesFor } from './signatures.js';
import { preparedByService } from './serviceDocs.js';

const amt = (n, cur) => (n == null ? '–' : `${n < 0 ? '-' : ''}${cur} ${Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const short = (n) => {
  const a = Math.abs(n || 0);
  const v = a >= 1e9 ? `${+(a / 1e9).toFixed(2)}bn` : a >= 1e6 ? `${+(a / 1e6).toFixed(2)}m` : a >= 1e3 ? `${+(a / 1e3).toFixed(1)}k` : a.toFixed(0);
  return `${n < 0 ? '-' : ''}${v}`;
};
const pct = (n) => `${Math.round((n || 0) * 100) / 100}%`;

function parties(doc, C, L, W, rows) {
  const party = (label, value, x, w) => {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.muted).text(label.toUpperCase(), x, y, { width: w });
    doc.font('Helvetica').fontSize(10).fillColor(C.ink).text(value || '–', x, y + 11, { width: w });
  };
  doc.moveDown(1);
  for (let i = 0; i < rows.length; i += 2) {
    const y = doc.y;
    party(rows[i][0], rows[i][1], L, W * 0.48);
    if (rows[i + 1]) {
      doc.y = y;
      party(rows[i + 1][0], rows[i + 1][1], L + W * 0.52, W * 0.48);
    }
    doc.y = y + 36;
  }
}

/** Summary lines: gross, retention, deductions, net, previous, due. cols: [{label, f}] for one or more columns. */
function moneyTable(doc, C, cur, cols, extra = []) {
  const line = (label, get, opts = {}) => Object.assign([label, ...cols.map((c) => amt(get(c.f), cur))], opts);
  const any = (k) => cols.some((c) => c.f[k]);
  const rows = [
    line('Value of work done to date', (f) => f.work),
    any('mos') && line('Materials on site', (f) => f.mos),
    line('Gross value to date', (f) => f.gross, { bold: true }),
    line(`Less retention`, (f) => -f.retention),
    any('advance') && line('Less advance payment recovered to date', (f) => -f.advance),
    any('other') && line('Less other deductions to date', (f) => -f.other),
    line('Net value to date', (f) => f.net, { bold: true }),
    line('Less previously certified', (f) => -f.previous),
    line(cols.length > 1 ? 'AMOUNT DUE' : cols[0].dueLabel || 'AMOUNT DUE', (f) => f.due, { total: true }),
    ...extra,
  ].filter(Boolean);
  const lw = cols.length > 1 ? 0.46 : 0.66;
  table(
    doc,
    C,
    [
      { label: 'Description', w: lw, bold: (r) => r.total || r.bold },
      ...cols.map((c) => ({ label: c.label, w: (1 - lw) / cols.length, align: 'right', bold: (r) => r.total || r.bold, color: (r) => (r.paid ? C.good : C.ink), fill: (r) => (r.total ? C.soft : null) })),
    ],
    rows,
    { fontSize: 9.5, pad: 5 }
  );
}

/** The contractor's payment application (draft or submitted). */
export function renderApplicationPdf({ project, application: a, currency = 'NGN', branding = {} }, stream) {
  const C = reportPalette(branding.color);
  const cur = currency;
  const f = a.applied;
  const doc = makeDoc({ title: `${project.name} – Payment Application No. ${a.number}`, branding });
  doc.pipe(stream);
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const draft = a.status === 'draft';
  const band = drawBrandHeader(doc, {
    C,
    branding,
    title: `PAYMENT APPLICATION No. ${a.number}`,
    lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), `Work valued to ${fmtDate(a.date)}`],
    right: draft ? 'DRAFT' : a.status === 'submitted' ? 'SUBMITTED' : 'CERTIFIED',
  });
  doc.y = summaryBoxes(doc, C, band + 18, [
    { label: `Gross to date (${cur})`, value: short(f.gross) },
    { label: `Retention ${pct(f.retention_pct)} (${cur})`, value: short(f.retention) },
    { label: `Certified before (${cur})`, value: short(f.previous) },
    { label: `Applied for (${cur})`, value: short(f.due), color: C.good },
  ]);
  parties(doc, C, L, W, [
    ['Project', project.name + (project.location ? `, ${project.location}` : '')],
    ['Client / employer', project.client],
    ['Contractor (applicant)', project.contractor || branding.name],
    ['Prepared by', [a.prepared_by, a.submitted_at && `submitted ${fmtDate(a.submitted_at.slice(0, 10))}`].filter(Boolean).join(', ')],
  ]);
  sectionTitle(doc, C, 'Valuation of work done');
  const total = a.items.reduce((s, i) => s + i.budget, 0);
  table(
    doc,
    C,
    [{ label: 'Item', w: 0.42 }, { label: 'Contract value', w: 0.2, align: 'right' }, { label: '% complete', w: 0.14, align: 'right' }, { label: 'Value to date', w: 0.24, align: 'right', bold: (r) => r.total }],
    [...a.items.map((i) => [i.name, amt(i.budget, cur), pct(i.pct), amt(i.value, cur)]), Object.assign(['Total', amt(total, cur), total ? pct((f.work / total) * 100) : '–', amt(f.work, cur)], { total: true })]
  );
  sectionTitle(doc, C, 'Amount applied for');
  moneyTable(doc, C, cur, [{ label: 'Amount', f, dueLabel: 'AMOUNT APPLIED FOR' }]);
  if (a.other_note && f.other) doc.font('Helvetica').fontSize(8.5).fillColor(C.muted).text(`Other deductions: ${a.other_note}`, L, doc.y, { width: W });
  if (a.notes) {
    doc.moveDown(0.4);
    doc.font('Helvetica-Bold').fontSize(9).fillColor(C.heading).text('Notes', L, doc.y);
    doc.font('Helvetica').fontSize(9).fillColor(C.ink).text(a.notes, L, doc.y + 2, { width: W });
  }
  doc.moveDown(0.6);
  doc.font('Helvetica-Oblique').fontSize(9).fillColor(C.muted).text(
    draft
      ? 'Draft: not yet submitted. Figures may change.'
      : 'This is the contractor’s application for payment. The amount payable is the amount certified by the certifier under the contract.',
    L, doc.y, { width: W }
  );
  const sigs = signaturesFor('application', a.id);
  const cert = signaturesFor('certificate', a.id).certified;
  signatureBlock(doc, C, [
    { label: preparedByService('application', a.id) ? 'Prepared by Proj4D, reviewed and signed by (for the contractor)' : 'Submitted by (for the contractor)', sig: draft ? null : sigs.submitted },
    { label: cert ? 'Certified by' : 'Received by (certifier)', sig: draft ? null : cert },
  ]);
  drawFooters(doc, C, [branding.name, project.name, `Payment Application No. ${a.number}`], branding);
  doc.end();
}

/** The interim payment certificate: the certifier's figures next to what was applied for. */
export function renderCertificatePdf({ project, application: a, currency = 'NGN', branding = {} }, stream) {
  const C = reportPalette(branding.color);
  const cur = currency;
  const f = a.certified;
  const recorded = a.cert_method === 'recorded';
  const doc = makeDoc({ title: `${project.name} – Interim Payment Certificate No. ${a.number}`, branding });
  doc.pipe(stream);
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const band = drawBrandHeader(doc, {
    C,
    branding,
    title: recorded ? `CERTIFIED AMOUNTS – No. ${a.number}` : `INTERIM PAYMENT CERTIFICATE No. ${a.number}`,
    lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), `Work valued to ${fmtDate(a.date)}  ·  Certified ${fmtDate(a.cert_date)}`],
    right: a.status === 'paid' ? 'PAID' : 'CERTIFIED',
  });
  doc.y = summaryBoxes(doc, C, band + 18, [
    { label: `Applied for (${cur})`, value: short(a.applied.due) },
    { label: `Gross certified (${cur})`, value: short(f.gross) },
    { label: `Retention ${pct(f.retention_pct)} (${cur})`, value: short(f.retention) },
    { label: `Amount certified (${cur})`, value: short(f.due), color: C.good },
  ]);
  parties(doc, C, L, W, [
    ['Project', project.name + (project.location ? `, ${project.location}` : '')],
    ['Client / employer', project.client],
    ['Contractor', project.contractor || ''],
    ['Certified by', [a.cert_by, a.cert_org].filter(Boolean).join(', ')],
  ]);
  sectionTitle(doc, C, 'Valuation: applied and certified');
  const total = a.items.reduce((s, i) => s + i.budget, 0);
  table(
    doc,
    C,
    [
      { label: 'Item', w: 0.32 },
      { label: 'Contract value', w: 0.18, align: 'right' },
      { label: 'Applied', w: 0.1, align: 'right' },
      { label: 'Certified', w: 0.12, align: 'right', color: (r) => (r.diff ? C.warn : C.ink), bold: (r) => r.diff },
      { label: 'Certified value', w: 0.28, align: 'right', bold: (r) => r.total },
    ],
    [
      ...a.items.map((i) => Object.assign([i.name, amt(i.budget, cur), pct(i.pct), pct(i.cert_pct ?? i.pct), amt(i.cert_value ?? i.value, cur)], { diff: (i.cert_pct ?? i.pct) !== i.pct })),
      Object.assign(['Total', amt(total, cur), total ? pct((a.applied.work / total) * 100) : '–', total ? pct((f.work / total) * 100) : '–', amt(f.work, cur)], { total: true }),
    ]
  );
  sectionTitle(doc, C, 'Certificate');
  const paid = a.status === 'paid' ? [Object.assign([`Paid ${fmtDate(a.paid_date)}${a.payment_ref ? ` (ref ${a.payment_ref})` : ''}`, '', amt(a.paid_amount, cur)], { paid: true })] : [];
  moneyTable(doc, C, cur, [{ label: 'Applied', f: a.applied }, { label: 'Certified', f }], paid);
  if (a.cert_other_note && f.other) doc.font('Helvetica').fontSize(8.5).fillColor(C.muted).text(`Other deductions: ${a.cert_other_note}`, L, doc.y, { width: W });
  if (a.cert_notes) {
    doc.moveDown(0.4);
    doc.font('Helvetica-Bold').fontSize(9).fillColor(C.heading).text("Certifier's notes", L, doc.y);
    doc.font('Helvetica').fontSize(9).fillColor(C.ink).text(a.cert_notes, L, doc.y + 2, { width: W });
  }
  doc.moveDown(0.6);
  const who = [a.cert_by, a.cert_org].filter(Boolean).join(', ');
  const basis = {
    portal: `Certified in Proj4D by ${who} on ${fmtDate(a.cert_date)}.`,
    self: `Certified by ${who} on ${fmtDate(a.cert_date)}, as certifier on this project.`,
    recorded: `Amounts as certified by ${who} on ${fmtDate(a.cert_date)}, recorded by the contractor from the certifier's certificate. The certifier's signed certificate is the governing document.`,
  }[a.cert_method];
  doc.font('Helvetica-Oblique').fontSize(9).fillColor(C.muted).text(basis || '', L, doc.y, { width: W });
  signatureBlock(doc, C, [{ label: 'Certified by', sig: signaturesFor('certificate', a.id).certified, fallback: a.cert_method === 'recorded' ? `${who}: signed on the certifier's own certificate` : `${who}: signature and date` }]);
  drawFooters(doc, C, [branding.name, project.name, `Interim Payment Certificate No. ${a.number}`], branding);
  doc.end();
}
