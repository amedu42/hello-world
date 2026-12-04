// Risk register PDF: the 5×5 heat map and every open risk with its score, owner, response and actions.
import { drawBrandHeader, drawFooters, fmtDate, reportPalette } from './pdf.js';
import { makeDoc, sectionTitle, signOff, summaryBoxes, table } from './attendancePdf.js';

const RATING_FILL = { low: '#d7efdf', medium: '#fbeec2', high: '#f9d3b4', critical: '#f4c1bb' };
const RATING_INK = { low: '#1f6b3e', medium: '#8a5a00', high: '#a2440f', critical: '#9b1c12' };
const ratingOf = (score) => (score >= 15 ? 'critical' : score >= 10 ? 'high' : score >= 5 ? 'medium' : 'low');

export function renderRiskRegisterPdf({ project, list, admin, currency = 'NGN', branding = {}, labels }, stream) {
  const C = reportPalette(branding.color);
  const doc = makeDoc({ layout: 'landscape', title: `${project.name} – Risk register`, branding });
  doc.pipe(stream);
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const open = list.filter((r) => r.status !== 'closed');
  const band = drawBrandHeader(doc, { C, branding, title: 'RISK REGISTER', lines: [project.name + (project.code ? `  ·  ${project.code}` : ''), `As of ${fmtDate(new Date().toISOString().slice(0, 10))}`], right: `${open.length} open risk${open.length === 1 ? '' : 's'}` });
  const count = (k) => open.filter((r) => r.rating === k).length;
  doc.y = summaryBoxes(doc, C, band + 18, [
    { label: 'Critical', value: count('critical'), color: count('critical') ? RATING_INK.critical : undefined },
    { label: 'High', value: count('high'), color: count('high') ? RATING_INK.high : undefined },
    { label: 'Medium', value: count('medium') },
    { label: 'Low', value: count('low') },
    { label: 'Overdue actions', value: open.reduce((s, r) => s + r.actions_overdue, 0) },
    { label: 'Reviews overdue', value: open.filter((r) => r.review_overdue).length },
  ]);

  // Heat map: likelihood rows (5 at the top) × impact columns.
  doc.moveDown(1);
  const top = doc.y + 4, cell = 26, gx = L + 70;
  doc.font('Helvetica-Bold').fontSize(8).fillColor(C.muted).text('LIKELIHOOD', L, top + cell * 2.2, { width: 60 });
  for (let l = 5; l >= 1; l--) {
    const y = top + (5 - l) * cell;
    doc.font('Helvetica').fontSize(8).fillColor(C.muted).text(String(l), gx - 14, y + 9, { width: 10, align: 'right' });
    for (let i = 1; i <= 5; i++) {
      const x = gx + (i - 1) * cell;
      const n = open.filter((r) => r.likelihood === l && r.impact === i).length;
      doc.rect(x, y, cell - 2, cell - 2).fill(RATING_FILL[ratingOf(l * i)]);
      if (n) doc.font('Helvetica-Bold').fontSize(11).fillColor(RATING_INK[ratingOf(l * i)]).text(String(n), x, y + 7, { width: cell - 2, align: 'center' });
    }
  }
  for (let i = 1; i <= 5; i++) doc.font('Helvetica').fontSize(8).fillColor(C.muted).text(String(i), gx + (i - 1) * cell, top + 5 * cell + 2, { width: cell - 2, align: 'center' });
  doc.font('Helvetica-Bold').fontSize(8).fillColor(C.muted).text('IMPACT', gx, top + 5 * cell + 14, { width: cell * 5, align: 'center' });
  // Top risks beside the map
  const tx = gx + cell * 5 + 30, tw = L + W - tx;
  doc.font('Helvetica-Bold').fontSize(10).fillColor(C.heading).text('Top risks', tx, top);
  let ty = top + 16;
  for (const r of open.filter((x) => x.status === 'open').slice(0, 6)) {
    doc.roundedRect(tx, ty, 26, 14, 3).fill(RATING_FILL[r.rating]);
    doc.font('Helvetica-Bold').fontSize(8).fillColor(RATING_INK[r.rating]).text(String(r.score), tx, ty + 3.5, { width: 26, align: 'center' });
    doc.font('Helvetica').fontSize(9).fillColor(C.ink).text(`${r.code}  ${r.title}`, tx + 34, ty + 2, { width: tw - 34, lineBreak: false, ellipsis: true });
    ty += 19;
  }
  doc.y = Math.max(top + 5 * cell + 30, ty) + 6;

  sectionTitle(doc, C, 'Risks');
  const amt = (n) => (n == null ? '' : `${currency} ${Math.round(n).toLocaleString('en-GB')}`);
  table(
    doc,
    C,
    [
      { label: 'No.', w: 0.06, bold: () => true },
      { label: 'Risk (cause > event > effect)', w: 0.3 },
      { label: 'Category', w: 0.09 },
      { label: 'L × I', w: 0.07, align: 'center', bold: () => true, color: (r) => RATING_INK[r.raw.rating], fill: (r) => RATING_FILL[r.raw.rating] },
      { label: 'Owner / response', w: 0.12 },
      { label: 'Actions', w: 0.24 },
      { label: 'Exposure', w: 0.07 },
      { label: 'Review', w: 0.05 },
    ],
    list.map((r) =>
      Object.assign(
        [
          r.code,
          [r.title + (r.status === 'occurred' ? ' (OCCURRED)' : r.status === 'closed' ? ' (closed)' : ''), [r.cause, r.event, r.effect].filter(Boolean).join('  >  ')].filter(Boolean).join('\n'),
          labels.CATEGORIES[r.category] || r.category,
          `${r.likelihood}×${r.impact} = ${r.score}\n${labels.RATINGS[r.rating]}${r.residual_score ? `\nafter: ${r.residual_score}` : ''}`,
          [r.owner_name || 'No owner', labels.RESPONSES[r.response]].join('\n'),
          r.actions.map((a) => `${a.done_at ? '[done]' : '-'} ${a.text}${a.owner_name ? ` (${a.owner_name}` : ''}${a.due_date ? `${a.owner_name ? ', ' : ' ('}due ${a.due_date}` : ''}${a.owner_name || a.due_date ? ')' : ''}`).join('\n') || '–',
          [admin && r.cost_exposure ? amt(r.cost_exposure) : null, r.time_exposure ? `${r.time_exposure} days` : null].filter(Boolean).join('\n') || '–',
          r.review_date ? `${r.review_date}${r.review_overdue ? '\noverdue' : ''}` : '–',
        ],
        { raw: r }
      )
    ),
    { fontSize: 7.5 }
  );
  doc.moveDown(1);
  signOff(doc, C, 'Prepared by', 'Reviewed by (project manager)');
  drawFooters(doc, C, [branding.name, project.name, 'Risk register'], branding);
  doc.end();
}
