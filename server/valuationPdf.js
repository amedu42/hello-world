// Interim valuation / payment certificate PDF, in the company's branding.
// The standard PDF fonts have no naira sign, so amounts are written "NGN 1,234,567" (or "USD").
import { drawBrandHeader, drawFooters, fmtDate, reportPalette } from './pdf.js';
import { makeDoc, sectionTitle, signOff, summaryBoxes, table } from './attendancePdf.js';

const amt = (n, cur) => (n == null ? '–' : `${n < 0 ? '-' : ''}${cur} ${Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const short = (n, cur) => {
  const a = Math.abs(n || 0);
  const v = a >= 1e9 ? `${+(a / 1e9).toFixed(2)}bn` : a >= 1e6 ? `${+(a / 1e6).toFixed(2)}m` : a >= 1e3 ? `${+(a / 1e3).toFixed(1)}k` : a.toFixed(0);
  return `${n < 0 ? '-' : ''}${cur} ${v}`;
};
const pct = (n) => `${Math.round(n * 100) / 100}%`;

export function renderCertificatePdf({ project, valuation: v, currency = 'NGN', branding = {} }, stream) {
  const C = reportPalette(branding.color);
  const cur = currency;
  const doc = makeDoc({ title: `${project.name} – Valuation No. ${v.number}`, branding });
  doc.pipe(stream);
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const draft = v.status === 'draft';

  const band = drawBrandHeader(doc, {
    C,
    branding,
    title: draft ? 'VALUATION (DRAFT)' : 'INTERIM PAYMENT CERTIFICATE',
    lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), `Valuation No. ${v.number}  ·  Work valued to ${fmtDate(v.date)}`],
    right: draft ? 'DRAFT' : v.status === 'paid' ? 'PAID' : 'CERTIFIED',
  });

  // Currency in the labels keeps the figures on one line in the boxes.
  doc.y = summaryBoxes(doc, C, band + 18, [
    { label: `Gross to date (${cur})`, value: short(v.gross, '').trim() },
    { label: `Retention ${pct(v.retention_pct)} (${cur})`, value: short(v.retention, '').trim() },
    { label: `Certified before (${cur})`, value: short(v.previous, '').trim() },
    { label: `Amount due (${cur})`, value: short(v.amount_due, '').trim(), color: C.good },
  ]);

  // Parties
  doc.moveDown(1);
  const party = (label, value, x, w) => {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.muted).text(label.toUpperCase(), x, y, { width: w });
    doc.font('Helvetica').fontSize(10).fillColor(C.ink).text(value || '–', x, y + 11, { width: w });
  };
  const y0 = doc.y;
  party('Project', project.name + (project.location ? `, ${project.location}` : ''), L, W * 0.48);
  doc.y = y0;
  party('Client / employer', project.client, L + W * 0.52, W * 0.48);
  doc.y = y0 + 36;
  const y1 = doc.y;
  party('Contractor', project.contractor || branding.name, L, W * 0.48);
  doc.y = y1;
  party('Prepared by', [v.prepared_by, v.certified_at && `certified ${fmtDate(v.certified_at.slice(0, 10))}`].filter(Boolean).join(', '), L + W * 0.52, W * 0.48);
  doc.y = y1 + 36;

  sectionTitle(doc, C, 'Valuation of work done');
  const totalBudget = v.items.reduce((s, i) => s + i.budget, 0);
  table(
    doc,
    C,
    [
      { label: 'Item', w: 0.42 },
      { label: 'Contract value', w: 0.2, align: 'right' },
      { label: '% complete', w: 0.14, align: 'right' },
      { label: 'Value to date', w: 0.24, align: 'right', bold: (r) => r.total },
    ],
    [
      ...v.items.map((i) => [i.name, amt(i.budget, cur), pct(i.pct), amt(i.value, cur)]),
      Object.assign(['Total', amt(totalBudget, cur), totalBudget ? pct((v.gross / totalBudget) * 100) : '–', amt(v.gross, cur)], { total: true }),
    ]
  );

  sectionTitle(doc, C, 'Certificate');
  const rows = [
    ['Gross value of work done to date', amt(v.gross, cur)],
    [`Less retention at ${pct(v.retention_pct)}`, amt(-v.retention, cur)],
    ['Net value to date', amt(v.gross - v.retention, cur)],
    ['Less amount previously certified', amt(-v.previous, cur)],
    Object.assign(['AMOUNT DUE FOR PAYMENT', amt(v.amount_due, cur)], { total: true }),
  ];
  if (v.status === 'paid') rows.push(Object.assign([`Paid ${fmtDate(v.paid_date)}${v.payment_ref ? ` (ref ${v.payment_ref})` : ''}`, amt(v.paid_amount, cur)], { paid: true }));
  table(
    doc,
    C,
    [
      { label: 'Description', w: 0.7, bold: (r) => r.total },
      { label: 'Amount', w: 0.3, align: 'right', bold: (r) => r.total, color: (r) => (r.paid ? C.good : C.ink), fill: (r) => (r.total ? C.soft : null) },
    ],
    rows,
    { fontSize: 10, pad: 5 }
  );
  if (v.notes) {
    doc.moveDown(0.4);
    doc.font('Helvetica-Bold').fontSize(9).fillColor(C.heading).text('Notes', L, doc.y);
    doc.font('Helvetica').fontSize(9).fillColor(C.ink).text(v.notes, L, doc.y + 2, { width: W });
  }
  if (draft) {
    doc.moveDown(0.6);
    doc.font('Helvetica-Oblique').fontSize(9).fillColor(C.warn).text('Draft: these figures are not yet certified and may change.', L, doc.y, { width: W });
  }
  doc.moveDown(1);
  signOff(doc, C, 'Prepared by (Quantity surveyor / contractor)', 'Certified by (Client / consultant)');
  drawFooters(doc, C, [branding.name, project.name, `Valuation No. ${v.number}`], branding);
  doc.end();
}
