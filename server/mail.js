// Outgoing email over SMTP. Works with any provider (Resend, Postmark, SendGrid, Mailgun, Gmail, Outlook…).
// Without SMTP settings, messages are written to the server log instead so nothing is lost.
import nodemailer from 'nodemailer';

const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM } = process.env;

export const mailEnabled = () => Boolean(SMTP_HOST && MAIL_FROM);

let transport;
function getTransport() {
  if (!transport) {
    const port = Number(SMTP_PORT) || 587;
    transport = nodemailer.createTransport({
      host: SMTP_HOST,
      port,
      secure: port === 465,
      auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
    });
  }
  return transport;
}

/** Returns true if the message was handed to the mail server, false if it was only logged. */
export async function sendMail({ to, subject, text, html, icalEvent, attachments }) {
  if (!mailEnabled()) {
    console.log(`[mail not configured] To: ${to}\nSubject: ${subject}\n${text}\n`);
    return false;
  }
  await getTransport().sendMail({ from: MAIL_FROM, to, subject, text, html, ...(icalEvent ? { icalEvent } : {}), ...(attachments ? { attachments } : {}) });
  return true;
}

/** Public base URL used in links inside emails (never taken from the request in production). */
export function appUrl(req) {
  const configured = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL;
  if (configured) return configured.replace(/\/+$/, '');
  if (req && process.env.NODE_ENV !== 'production') return `${req.protocol}://${req.get('host')}`;
  return null;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function resetEmail({ name, link, minutes }) {
  const text = `Hi ${name},

Someone (hopefully you) asked to reset your Proj4D password.
Open this link within ${minutes} minutes to choose a new password:

${link}

If you didn't ask for this, you can ignore this email; your password won't change.

– Proj4D`;
  const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;font-size:15px;color:#1c2430;max-width:520px">
  <p>Hi ${esc(name)},</p>
  <p>Someone (hopefully you) asked to reset your Proj4D password. Use the button below within ${minutes} minutes to choose a new password.</p>
  <p><a href="${esc(link)}" style="display:inline-block;background:#f2a900;color:#1c1600;padding:10px 18px;border-radius:8px;font-weight:700;text-decoration:none">Choose a new password</a></p>
  <p style="color:#687384;font-size:13px">Or copy this link: ${esc(link)}</p>
  <p style="color:#687384;font-size:13px">If you didn't ask for this, ignore this email; your password won't change.</p>
</div>`;
  return { subject: 'Reset your Proj4D password', text, html };
}

// ------------------------------------------------------------------ account emails

const button = (href, label) =>
  `<a href="${esc(href)}" style="display:inline-block;background:#f2a900;color:#1c1600;padding:11px 20px;border-radius:8px;font-weight:700;text-decoration:none">${esc(label)}</a>`;

/** Branded wrapper: navy band with the Proj4D name, white body, small footer. */
function layout(inner, footer = '') {
  return `<div style="background:#f4f6f9;padding:24px 12px;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e1e5eb">
    <div style="background:#16324f;border-bottom:3px solid #f2a900;padding:16px 24px;color:#ffffff;font-size:20px;font-weight:800">Proj4D</div>
    <div style="padding:24px;font-size:15px;line-height:1.6;color:#1c2430">${inner}</div>
  </div>
  <p style="max-width:560px;margin:14px auto 0;font-size:12px;color:#687384;text-align:center">${footer || 'Proj4D · Construction project management'}</p>
</div>`;
}

export function verifyEmail({ name, link, hours }) {
  const text = `Hi ${name},

Welcome to Proj4D! Please confirm your email address to finish setting up your account:

${link}

The link works for ${hours} hours. If you didn't sign up for Proj4D, you can ignore this email.

– Proj4D`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>Welcome to Proj4D! Please confirm your email address to finish setting up your account.</p>
  <p style="margin:24px 0">${button(link, 'Confirm my email')}</p>
  <p style="color:#687384;font-size:13px">The link works for ${hours} hours. Or copy it into your browser:<br><span style="word-break:break-all">${esc(link)}</span></p>
  <p style="color:#687384;font-size:13px">If you didn't sign up for Proj4D, you can ignore this email.</p>`);
  return { subject: 'Confirm your email for Proj4D', text, html };
}

export function welcomeEmail({ name, company, appLink, pricingLink, trialEnds, contactEmail, whatsapp }) {
  const steps = [
    ['Create your first project', 'Add the project name, client, location and dates.'],
    ['Set up the programme', 'Upload your work programme (Excel, CSV, MS Project XML or PDF), or let AI draft one from your drawings and BOQ.'],
    ['File the first daily report', 'Record progress, weather, labour, issues and photos from your phone.'],
    ['Invite your team', 'Add site supervisors and colleagues on the Team page.'],
    ['Install the app', 'On your phone, open Proj4D in Chrome or Safari and choose “Install app” or “Add to Home Screen”.'],
  ];
  const help = [contactEmail && `email ${contactEmail}`, whatsapp && `WhatsApp +${whatsapp}`].filter(Boolean).join(' or ');
  const text = `Hi ${name},

Your email is confirmed and ${company} is all set up on Proj4D.

${trialEnds ? `Your free trial of every feature, including AI programmes and client reports, runs until ${trialEnds}. No card needed. Afterwards you can stay on the Free plan or choose a paid plan.\n\n` : ''}Get started:
${steps.map(([t, d], i) => `${i + 1}. ${t}: ${d}`).join('\n')}

Open Proj4D: ${appLink}
Plans and pricing: ${pricingLink}
${help ? `\nQuestions? Just reply to this email${help ? `, or ${help}` : ''}.\n` : '\nQuestions? Just reply to this email.\n'}
– The Proj4D team`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>Your email is confirmed and <b>${esc(company)}</b> is all set up on Proj4D. Welcome aboard!</p>
  ${trialEnds ? `<div style="background:#fff8e6;border:1px solid #f6d27a;border-radius:10px;padding:12px 14px;margin:16px 0"><b>Your free trial runs until ${esc(trialEnds)}.</b> Use every feature, including AI work programmes and weekly, monthly and milestone reports. No card needed. Afterwards, stay on the Free plan or <a href="${esc(pricingLink)}" style="color:#224b74">choose a plan</a>.</div>` : ''}
  <p style="font-weight:700;margin-bottom:6px">Get started in five steps</p>
  <ol style="padding-left:20px;margin-top:0">${steps.map(([t, d]) => `<li style="margin-bottom:8px"><b>${esc(t)}</b><br><span style="color:#44505f">${esc(d)}</span></li>`).join('')}</ol>
  <p style="margin:22px 0">${button(appLink, 'Open Proj4D')}</p>
  <p style="color:#44505f">Questions? Just reply to this email${help ? `, or ${esc(help)}` : ''}. We're happy to help you set up your first project.</p>
  <p style="margin-bottom:0">– The Proj4D team</p>`);
  return { subject: `Welcome to Proj4D, ${name.split(' ')[0]}!`, text, html };
}

export function signupAlertEmail({ company, name, email, when, total, adminLink, verificationSent, partner, trialDays, repeats = [] }) {
  const rep = repeats.map((m) => `${m.name} (${m.reasons.join(', ')})`).join('; ');
  const text = `New Proj4D signup

Company: ${company}
Name: ${name}
Email: ${email}
When: ${when}
${partner ? `Partner link: ${partner}\n` : ''}Free trial: ${trialDays} days
Email verification: ${verificationSent ? 'sent' : 'not needed (email sending is off)'}
${rep ? `Possible repeat trial of: ${rep}. The trial wasn't blocked; you can end it in Platform admin.\n` : ''}
That makes ${total} compan${total === 1 ? 'y' : 'ies'} in total.
${adminLink ? `Platform admin: ${adminLink}` : ''}`;
  const row = (k, v) => `<tr><td style="padding:4px 12px 4px 0;color:#687384">${k}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`;
  const html = layout(`<p style="margin-top:0;font-size:18px;font-weight:800">New signup 🎉</p>
  <table style="border-collapse:collapse;font-size:15px">${row('Company', company)}${row('Name', name)}${row('Email', email)}${row('When', when)}${partner ? row('Partner link', partner) : ''}${row('Free trial', `${trialDays} days`)}${row('Verification', verificationSent ? 'Email sent' : 'Not needed')}${rep ? row('Possible repeat of', rep) : ''}</table>
  ${rep ? '<p style="color:#b42318">This may be a repeat free trial. It wasn’t blocked; you can end the trial in Platform admin.</p>' : ''}
  <p>That makes <b>${total}</b> compan${total === 1 ? 'y' : 'ies'} in total.</p>
  ${adminLink ? `<p style="margin-bottom:0">${button(adminLink, 'Open platform admin')}</p>` : ''}`, 'You get this because you are the Proj4D platform admin.');
  return { subject: `New Proj4D signup: ${company}${rep ? ' (possible repeat trial)' : ''}`, text, html };
}

// ------------------------------------------------------------------ client portal emails

export function clientInviteEmail({ clientName, company, project, link, days, existing }) {
  const subject = `${company} invited you to follow ${project} on Proj4D`;
  const intro = `${company} has given you access to the client portal for ${project}, where you can follow progress against the programme, milestones and published progress reports.`;
  const action = existing ? 'Open the portal' : 'Set up your access';
  const text = `Hi ${clientName},

${intro}

${existing ? 'Log in with your existing Proj4D client account:' : `Choose a password to get started (this link works for ${days} days):`}
${link}

If you weren't expecting this, you can ignore this email.

– Proj4D, on behalf of ${company}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(clientName)},</p>
  <p>${esc(intro)}</p>
  <p style="margin:24px 0">${button(link, action)}</p>
  ${existing ? '' : `<p style="color:#687384;font-size:13px">The link works for ${days} days. Or copy it into your browser:<br><span style="word-break:break-all">${esc(link)}</span></p>`}
  <p style="color:#687384;font-size:13px">If you weren't expecting this, you can ignore this email.</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject, text, html };
}

export function clientResetEmail({ clientName, link, minutes }) {
  const text = `Hi ${clientName},

Use this link within ${minutes} minutes to choose a new password for your Proj4D client portal:

${link}

If you didn't ask for this, you can ignore this email.`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(clientName)},</p>
  <p>Use the button below within ${minutes} minutes to choose a new password for your Proj4D client portal.</p>
  <p style="margin:24px 0">${button(link, 'Choose a new password')}</p>
  <p style="color:#687384;font-size:13px">If you didn't ask for this, you can ignore this email.</p>`);
  return { subject: 'Reset your Proj4D client portal password', text, html };
}

export function clientReportEmail({ clientName, company, project, typeName, title, period, link }) {
  const text = `Hi ${clientName},

${company} has published a new ${typeName} for ${project}: ${title} (${period}).

Read it in the client portal: ${link}

– Proj4D, on behalf of ${company}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(clientName)},</p>
  <p><b>${esc(company)}</b> has published a new <b>${esc(typeName)}</b> for <b>${esc(project)}</b>.</p>
  <div style="background:#f4f6f9;border-radius:10px;padding:12px 14px;margin:16px 0"><b>${esc(title)}</b><br><span style="color:#687384">${esc(period)}</span></div>
  <p style="margin:22px 0">${button(link, 'Read the report')}</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject: `New ${typeName} for ${project}`, text, html };
}

/** To a company's admins: a deleted project was restored and is back for everyone. */
export function projectRestoredEmail({ name, company, project, code, restoredBy, deletedOn, deletedBy, portalEmailed, link }) {
  const label = code ? `${project} (${code})` : project;
  const portal = portalEmailed ? `Its ${portalEmailed === 1 ? 'client portal user was' : `${portalEmailed} client portal users were`} told it's back in their portal.` : '';
  const text = `Hi ${name},

${restoredBy || 'An admin'} restored ${label} in ${company}'s Proj4D account. It had been deleted on ${deletedOn}${deletedBy ? ` by ${deletedBy}` : ''}. Everything in it is back as it was, for your team${portalEmailed ? ' and client portal users' : ''}. ${portal}

It will no longer be removed.${link ? `

Open it: ${link}` : ''}

– Proj4D`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(restoredBy || 'An admin')}</b> restored <b>${esc(label)}</b> in ${esc(company)}'s Proj4D account. It had been deleted on ${esc(deletedOn)}${deletedBy ? ` by ${esc(deletedBy)}` : ''}.</p>
  <p>Everything in it is back as it was, for your team${portalEmailed ? ' and client portal users' : ''}.${portal ? ` ${esc(portal)}` : ''} It will no longer be removed.</p>
  ${link ? `<p style="margin:22px 0">${button(link, 'Open the project')}</p>` : ''}`, `Sent to the admins of ${esc(company)}`);
  return { subject: `${project} was restored`, text, html };
}

/** To a company's admins: a project was just deleted and can be restored until `removeOn`. */
export function projectDeletedEmail({ name, company, project, code, deletedBy, removeOn, days, portalEmailed, link }) {
  const label = code ? `${project} (${code})` : project;
  const portal = portalEmailed ? `Its ${portalEmailed === 1 ? 'client portal user was' : `${portalEmailed} client portal users were`} told it's no longer in their portal.` : '';
  const text = `Hi ${name},

${deletedBy || 'An admin'} deleted ${label} from ${company}'s Proj4D account. It's now hidden from your team${portalEmailed ? ' and client portal users' : ''}. ${portal}

Any admin can restore it until ${removeOn} from Recently deleted on the Projects page. After that, it and everything in it are permanently removed. We'll email you again ${days} days before.${link ? `

${link}` : ''}

If this was intended, you don't need to do anything.

– Proj4D`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(deletedBy || 'An admin')}</b> deleted <b>${esc(label)}</b> from ${esc(company)}'s Proj4D account. It's now hidden from your team${portalEmailed ? ' and client portal users' : ''}.${portal ? ` ${esc(portal)}` : ''}</p>
  <p>Any admin can <b>restore it until ${esc(removeOn)}</b> from Recently deleted on the Projects page. After that, it and everything in it are permanently removed. We'll email you again ${days} days before.</p>
  ${link ? `<p style="margin:22px 0">${button(link, 'Review deleted projects')}</p>` : ''}
  <p style="color:#687384;font-size:13px">If this was intended, you don't need to do anything.</p>`, `Sent to the admins of ${esc(company)}`);
  return { subject: `${project} was deleted`, text, html };
}

/** To a company's admins: a deleted project will be removed for good in a week unless it is restored. */
export function projectRemovalWarningEmail({ name, company, project, code, deletedOn, deletedBy, removeOn, link }) {
  const label = code ? `${project} (${code})` : project;
  const text = `Hi ${name},

${label} was deleted from ${company}'s Proj4D account on ${deletedOn}${deletedBy ? ` by ${deletedBy}` : ''}. It will be permanently removed on ${removeOn}, with everything in it (reports, photos, documents, costs, comments, signatures and other files).

If you still need it, restore it before then: open Projects in Proj4D, then Recently deleted, then Restore.${link ? `

${link}` : ''}

If it can go, you don't need to do anything.

– Proj4D`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(label)}</b> was deleted from ${esc(company)}'s Proj4D account on ${esc(deletedOn)}${deletedBy ? ` by ${esc(deletedBy)}` : ''}.</p>
  <div style="background:#fff4e5;border:1px solid #f5c97a;border-radius:10px;padding:12px 14px;margin:16px 0">It will be <b>permanently removed on ${esc(removeOn)}</b>, with everything in it: reports, photos, documents, costs, comments, signatures and other files.</div>
  <p>If you still need it, restore it before then from <b>Recently deleted</b> on your Projects page.</p>
  ${link ? `<p style="margin:22px 0">${button(link, 'Review deleted projects')}</p>` : ''}
  <p style="color:#687384;font-size:13px">If it can go, you don't need to do anything.</p>`, `Sent to the admins of ${esc(company)}`);
  return { subject: `${project} will be permanently removed on ${removeOn}`, text, html };
}

/** To a company's admins: a project deleted 90 days ago has now been removed for good. */
export function projectRemovedEmail({ name, company, project, code, deletedOn, deletedBy, days, link }) {
  const label = code ? `${project} (${code})` : project;
  const text = `Hi ${name},

${label} has been permanently removed from ${company}'s Proj4D account.

It was deleted on ${deletedOn}${deletedBy ? ` by ${deletedBy}` : ''} and could be restored for ${days} days. That period has now ended, so the project and everything in it (reports, photos, documents, costs, comments, signatures and other files) have been deleted and can't be recovered.

You don't need to do anything. Your other projects are not affected.${link ? `

Your projects: ${link}` : ''}

– Proj4D`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(label)}</b> has been permanently removed from ${esc(company)}'s Proj4D account.</p>
  <p>It was deleted on ${esc(deletedOn)}${deletedBy ? ` by ${esc(deletedBy)}` : ''} and could be restored for ${days} days. That period has now ended, so the project and everything in it (reports, photos, documents, costs, comments, signatures and other files) have been deleted and can't be recovered.</p>
  <p>You don't need to do anything. Your other projects are not affected.</p>
  ${link ? `<p style="margin:22px 0">${button(link, 'Open your projects')}</p>` : ''}`, `Sent to the admins of ${esc(company)}`);
  return { subject: `${project} has been permanently removed`, text, html };
}

/**
 * To a company's admins: someone was added to a project's client portal, removed from it, or given a different role.
 * `change` is 'added' | 'removed' | 'role'; `can` says what the person can now do.
 */
export function portalAccessChangedEmail({ name, company, project, by, person, email, role, oldRole, can, change, count, link }) {
  const what =
    change === 'added'
      ? { subject: `${person} was added to the client portal for ${project}`, line: `${by} gave ${person} (${email}) access to ${project} in the client portal, as ${role}.` }
      : change === 'removed'
        ? { subject: `${person} was removed from the client portal for ${project}`, line: `${by} removed ${person} (${email}) from ${project} in the client portal. They were ${oldRole}, and can no longer see the project.` }
        : { subject: `${person} is now ${role} on ${project}`, line: `${by} changed ${person}'s (${email}) role on ${project} in the client portal from ${oldRole} to ${role}.` };
  const people = `${count} ${count === 1 ? 'person has' : 'people have'} access to this project in the portal now.`;
  const text = `Hi ${name},

${what.line}${can && change !== 'removed' ? ` They can ${can}.` : ''}

${people}${link ? `

See who has access: ${link}` : ''}

If this wasn't expected, check with ${by} or change it on the project's Client portal page.

– Proj4D`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>${esc(what.line)}${can && change !== 'removed' ? ` They can ${esc(can)}.` : ''}</p>
  <p style="color:#687384">${esc(people)}</p>
  ${link ? `<p style="margin:22px 0">${button(link, 'See who has access')}</p>` : ''}
  <p style="color:#687384;font-size:13px">If this wasn't expected, check with ${esc(by)} or change it on the project's Client portal page.</p>`, `Sent to the admins of ${esc(company)}`);
  return { subject: what.subject, text, html };
}

/** A project was deleted (removed from the portal) or restored (back in the portal). */
export function clientProjectStatusEmail({ clientName, company, project, restored, link }) {
  if (restored) {
    const text = `Hi ${clientName},

${company} has restored ${project} in Proj4D, so it is back in your client portal.

Open it: ${link}

– Proj4D, on behalf of ${company}`;
    const html = layout(`<p style="margin-top:0">Hi ${esc(clientName)},</p>
  <p><b>${esc(company)}</b> has restored <b>${esc(project)}</b> in Proj4D, so it is back in your client portal.</p>
  <p style="margin:22px 0">${button(link, 'Open the project')}</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
    return { subject: `${project} is back in your client portal`, text, html };
  }
  const text = `Hi ${clientName},

${company} has removed ${project} from Proj4D, so it is no longer in your client portal. Links you were emailed for its meetings and documents no longer work.

If you need copies of its reports, certificates or other documents, please ask ${company}.

– Proj4D, on behalf of ${company}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(clientName)},</p>
  <p><b>${esc(company)}</b> has removed <b>${esc(project)}</b> from Proj4D, so it is no longer in your client portal. Links you were emailed for its meetings and documents no longer work.</p>
  <p>If you need copies of its reports, certificates or other documents, please ask ${esc(company)}.</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject: `${project} is no longer in your client portal`, text, html };
}

// ------------------------------------------------------------------ done-for-you services (remote PM team, reports, valuations)
// `service` is the service's name ("Reports service") and `team` how we refer to the people doing it ("our reports team").
const PM_DEFAULT = { service: 'Remote PM team', team: 'our project management team' };

export function pmRequestAlertEmail({ company, project, requester, email, phone, notes, adminLink, service = PM_DEFAULT.service }) {
  const text = `New request: ${service}

Company: ${company}
Project: ${project}
Requested by: ${requester} (${email})${phone ? `\nPhone: ${phone}` : ''}
${notes ? `\nNotes:\n${notes}\n` : ''}
Review it in Platform admin: ${adminLink}`;
  const row = (k, v) => `<tr><td style="padding:4px 12px 4px 0;color:#687384;vertical-align:top">${k}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`;
  const html = layout(`<p style="margin-top:0;font-size:18px;font-weight:800">New request: ${esc(service)}</p>
  <table style="border-collapse:collapse;font-size:15px">${row('Company', company)}${row('Project', project)}${row('Requested by', `${requester} (${email})`)}${phone ? row('Phone', phone) : ''}</table>
  ${notes ? `<div style="background:#f4f6f9;border-radius:10px;padding:12px 14px;margin:16px 0;white-space:pre-wrap">${esc(notes)}</div>` : ''}
  ${adminLink ? `<p>${button(adminLink, 'Review in Platform admin')}</p>` : ''}`, 'You get this because you are the Proj4D platform admin.');
  return { subject: `${service} request: ${project} (${company})`, text, html };
}

export function pmDecisionEmail({ name, project, approved, message, price, link, service = PM_DEFAULT.service, team = PM_DEFAULT.team }) {
  const subject = approved ? `Your ${service} request for ${project} is approved` : `About your ${service} request for ${project}`;
  const lead = approved
    ? `Good news: ${team} is ready to take on ${project}. Start the service by paying the first month (${price}). The team gets access to this project as soon as payment goes through.`
    : `Thank you for your interest in the ${service} for ${project}. We're not able to take it on at the moment.`;
  const text = `Hi ${name},

${lead}
${message ? `\n${message}\n` : ''}
${link}

– The Proj4D team`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>${esc(lead)}</p>
  ${message ? `<div style="background:#f4f6f9;border-radius:10px;padding:12px 14px;margin:16px 0;white-space:pre-wrap">${esc(message)}</div>` : ''}
  <p style="margin:22px 0">${button(link, approved ? 'Start the service' : 'Open Proj4D')}</p>
  <p style="margin-bottom:0">– The Proj4D team</p>`);
  return { subject, text, html };
}

export function pmActivatedEmail({ name, project, renews, link, service = PM_DEFAULT.service, team = PM_DEFAULT.team }) {
  const Team = team[0].toUpperCase() + team.slice(1);
  const text = `Hi ${name},

Payment received: ${team} is now working on ${project}. The service renews monthly${renews ? ` (next on ${renews})` : ''}; you can cancel any time from the project's Done-for-you services page.

${link}

– The Proj4D team`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>Payment received.</b> ${esc(Team)} is now working on <b>${esc(project)}</b> and will be in touch to agree the first steps.</p>
  <p style="color:#44505f">The service renews monthly${renews ? ` (next on ${esc(renews)})` : ''}. You can cancel any time from the project's Done-for-you services page.</p>
  <p style="margin:22px 0">${button(link, 'Open the project')}</p>
  <p style="margin-bottom:0">– The Proj4D team</p>`);
  return { subject: `${service} has started on ${project}`, text, html };
}

/** To a platform team member assigned to review a customer's service. */
export function serviceReviewerEmail({ name, service, project, company, link }) {
  const text = `Hi ${name},

You've been assigned as the reviewer for the ${service} on ${project} (${company}). You can now open the project in Proj4D; your access ends when the service ends.

${link}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>You've been assigned as the reviewer for the <b>${esc(service)}</b> on <b>${esc(project)}</b> (${esc(company)}). You can now open the project in Proj4D; your access ends when the service ends.</p>
  <p style="margin:22px 0">${button(link, 'Open the project')}</p>`);
  return { subject: `You're reviewing ${project} (${service})`, text, html };
}

/** Done-for-you services: overdue deliverables (to the reviewer) and missing daily reports (to the site team). */
export function serviceAlertEmail({ name, subject, lead, button: label, link }) {
  const text = `Hi ${name},

${lead}

${link}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>${esc(lead)}</p>
  <p style="margin:22px 0">${button(link, label)}</p>`);
  return { subject, text, html };
}

/** A running service's monthly price went down (existing subscribers move to the new price). */
export function servicePriceDropEmail({ name, service, project, oldPrice, newPrice, link }) {
  const text = `Hi ${name},

Good news: we've lowered the price of the ${service}. From your next monthly payment, ${project} is billed ${newPrice} a month instead of ${oldPrice}. You don't need to do anything; the service carries on as before.

${link}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>Good news: we've lowered the price of the <b>${esc(service)}</b>. From your next monthly payment, <b>${esc(project)}</b> is billed <b>${esc(newPrice)} a month</b> instead of ${esc(oldPrice)}.</p>
  <p>You don't need to do anything; the service carries on as before.</p>
  <p style="margin:22px 0">${button(link, 'View the service')}</p>`);
  return { subject: `Lower price for the ${service} on ${project}`, text, html };
}

/** A service's schedule changed (to the reviewer, or the platform admin when no reviewer is assigned). */
export function serviceScheduleEmail({ name, by, service, project, changes, link }) {
  const text = `Hi ${name},

${by} changed when reports are due for the ${service} on ${project}:

${changes.map((c) => `- ${c}`).join('\n')}

Reports and valuations already drafted keep their date; the rest of your review queue has moved to the new schedule.

${link}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>${esc(by)} changed when reports are due for the <b>${esc(service)}</b> on <b>${esc(project)}</b>:</p>
  <ul>${changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
  <p>Reports and valuations already drafted keep their date; the rest of your review queue has moved to the new schedule.</p>
  <p style="margin:22px 0">${button(link, 'Open the review queue')}</p>`);
  return { subject: `Schedule changed: ${project}`, text, html };
}

// ------------------------------------------------------------------ team invitations

/** The site staff notice in a contractor's invitation for owner monitoring: what is recorded about their photos. */
export function monitoringNotice(company, project) {
  return `${company} has owner monitoring on ${project}. On this project, Proj4D records when and where each site photo is taken and, if you allow it, your phone's location when you add a photo. ${company} sees these checks in its verified progress reports. You can say no to sharing your phone's location when your phone asks. Please tell anyone else who takes photos for this project.`;
}
const noticeHtml = (company, project) =>
  `<div style="background:#eef4fb;border:1px solid #c9dcf0;border-radius:10px;padding:12px 14px;margin:16px 0"><b>About photos on this project.</b> ${esc(monitoringNotice(company, project))}</div>`;

export function teamInviteEmail({ name, company, inviter, link, days, monitoring }) {
  const text = `Hi ${name},

${inviter} has added you to ${company} on Proj4D, where the team tracks project progress, daily site reports and registers.
${monitoring ? `\n${monitoringNotice(company, monitoring)}\n` : ''}
Set your password to get started (this link works for ${days} days):
${link}

After that, log in any time with this email address. On your phone you can install Proj4D as an app from the browser.

If you weren't expecting this, you can ignore this email.

– Proj4D`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(inviter)}</b> has added you to <b>${esc(company)}</b> on Proj4D, where the team tracks project progress, daily site reports and registers.</p>
  ${monitoring ? noticeHtml(company, monitoring) : ''}
  <p style="margin:24px 0">${button(link, 'Set your password')}</p>
  <p style="color:#44505f">After that, log in any time with this email address. On your phone you can install Proj4D as an app straight from the browser.</p>
  <p style="color:#687384;font-size:13px">The link works for ${days} days. Or copy it into your browser:<br><span style="word-break:break-all">${esc(link)}</span></p>
  <p style="color:#687384;font-size:13px">If you weren't expecting this, you can ignore this email.</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject: `${inviter} invited you to join ${company} on Proj4D`, text, html };
}

export function companyInviteEmail({ name, company, inviter, link, monitoring }) {
  const text = `Hi ${name},

${inviter} has invited you to join ${company} on Proj4D.
${monitoring ? `\n${monitoringNotice(company, monitoring)}\n` : ''}
Log in with your existing Proj4D account to accept or decline:
${link}

Once you accept, you can switch between your companies from the menu in the top-right corner.

– Proj4D`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(inviter)}</b> has invited you to join <b>${esc(company)}</b> on Proj4D.</p>
  ${monitoring ? noticeHtml(company, monitoring) : ''}
  <p>Log in with your existing Proj4D account to accept or decline the invitation.</p>
  <p style="margin:24px 0">${button(link, 'View invitation')}</p>
  <p style="color:#44505f">Once you accept, you can switch between your companies from the menu in the top-right corner.</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject: `${inviter} invited you to join ${company} on Proj4D`, text, html };
}

export function applicationSubmittedEmail({ name, company, project, number, amount, link }) {
  const text = `Hi ${name},

${company} has submitted Payment Application No. ${number} for ${project}, applying for ${amount}.

Review it and certify the amount in the client portal: ${link}

– Proj4D, on behalf of ${company}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(company)}</b> has submitted <b>Payment Application No. ${esc(number)}</b> for <b>${esc(project)}</b>.</p>
  <div style="background:#f4f6f9;border-radius:10px;padding:12px 14px;margin:16px 0">Amount applied for: <b>${esc(amount)}</b></div>
  <p>Review the valuation, adjust anything you don't agree with, and certify the amount in the client portal.</p>
  <p style="margin:22px 0">${button(link, 'Review and certify')}</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject: `Payment Application No. ${number} for ${project}`, text, html };
}

export function variationSubmittedEmail({ name, company, project, code, title, amount, days, link }) {
  const text = `Hi ${name},

${company} has submitted variation ${code} for ${project}: ${title}.
Quoted: ${amount}${days ? `, ${days} extra days` : ''}.

Review it and approve or reject it in the client portal: ${link}

– Proj4D, on behalf of ${company}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(company)}</b> has submitted variation <b>${esc(code)}</b> for <b>${esc(project)}</b>.</p>
  <div style="background:#f4f6f9;border-radius:10px;padding:12px 14px;margin:16px 0"><b>${esc(title)}</b><br>Quoted: <b>${esc(amount)}</b>${days ? ` · ${esc(days)} extra days` : ''}</div>
  <p>Review the quotation and approve it, with the agreed amount and time, or reject it, in the client portal.</p>
  <p style="margin:22px 0">${button(link, 'Review the variation')}</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject: `Variation ${code} for ${project}: ${title}`, text, html };
}

export function holdPointEmail({ name, company, project, code, checklist, location, link }) {
  const where = location ? ` at ${location}` : '';
  const text = `Hi ${name},

${company} has completed inspection ${code} (${checklist})${where} on ${project}. It includes a hold point that needs your approval before work continues.

Review the checklist and photos and approve or reject it in the client portal: ${link}

– Proj4D, on behalf of ${company}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(company)}</b> has completed inspection <b>${esc(code)}</b> on <b>${esc(project)}</b>.</p>
  <div style="background:#f4f6f9;border-radius:10px;padding:12px 14px;margin:16px 0"><b>${esc(checklist)}</b>${location ? `<br><span style="color:#687384">${esc(location)}</span>` : ''}</div>
  <p>It includes a <b>hold point</b>: work shouldn't continue until you approve it. Review the checklist and photos, then approve or reject it.</p>
  <p style="margin:22px 0">${button(link, 'Review the inspection')}</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject: `Hold point for approval: ${code} ${checklist} – ${project}`, text, html };
}

export function rfiSentEmail({ name, company, project, code, subject, needed, link }) {
  const by = needed ? new Date(needed + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : null;
  const text = `Hi ${name},

${company} has a request for information on ${project}: ${code} ${subject}.${by ? `\nAn answer is needed by ${by}.` : ''}

Read the question and answer it in the client portal: ${link}

– Proj4D, on behalf of ${company}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(company)}</b> has a request for information on <b>${esc(project)}</b>.</p>
  <div style="background:#f4f6f9;border-radius:10px;padding:12px 14px;margin:16px 0"><b>${esc(code)}</b> ${esc(subject)}${by ? `<br><span style="color:#687384">Answer needed by ${esc(by)}</span>` : ''}</div>
  <p>Read the question, the drawings it refers to and any attachments, then answer it (with sketches if you need to) in the client portal.</p>
  <p style="margin:22px 0">${button(link, 'Answer the RFI')}</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject: `${code} ${subject} – ${project}`, text, html };
}

export function transmittalEmail({ name, company, project, code, subject, note, items, link, days, sender }) {
  const list = items.map((i) => `${i.doc_number} rev ${i.rev}: ${i.title}`);
  const text = `Hi ${name},

${sender} at ${company} has issued ${items.length} document${items.length === 1 ? '' : 's'} to you for ${project} (${code}: ${subject}).
${note ? `\n${note}\n` : ''}
${list.map((l) => `- ${l}`).join('\n')}

Open and download them here (no login needed, the link is for you only and works for ${days} days): ${link}

– Proj4D, on behalf of ${company}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(sender)}</b> at <b>${esc(company)}</b> has issued documents to you for <b>${esc(project)}</b>.</p>
  <div style="background:#f4f6f9;border-radius:10px;padding:12px 14px;margin:16px 0"><b>${esc(code)}: ${esc(subject)}</b>${note ? `<p style="margin:8px 0 0;white-space:pre-line">${esc(note)}</p>` : ''}
  <ul style="margin:10px 0 0;padding-left:18px">${list.slice(0, 30).map((l) => `<li>${esc(l)}</li>`).join('')}${list.length > 30 ? `<li>and ${list.length - 30} more</li>` : ''}</ul></div>
  <p style="margin:22px 0">${button(link, 'Open the documents')}</p>
  <p style="color:#687384;font-size:13px">No login needed. The link is for you only and works for ${days} days.</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject: `${code} ${subject} – ${project}`, text, html };
}

export const mailFrom = () => (MAIL_FROM || '').replace(/^.*<([^>]+)>.*$/, '$1');

/** Meeting invitation (with a calendar file), an update when the time or place changes, or a cancellation. */
export function meetingInviteEmail({ name, company, project, code, title, when, where, link, joinLink, agenda, update, cancelled, sender }) {
  const head = cancelled ? 'Cancelled' : update ? 'Updated' : 'Invitation';
  const lines = agenda.map((a, i) => `${i + 1}. ${a}`);
  const text = `Hi ${name},

${cancelled ? `${company} has cancelled this meeting` : update ? `${company} has changed this meeting` : `${sender} at ${company} invites you to a meeting`} on ${project}:

${code} ${title}
When: ${when}
${where ? `Where: ${where}\n` : ''}${joinLink ? `Join online: ${joinLink}\n` : ''}${cancelled ? '' : `\nAgenda:\n${lines.join('\n')}\n\nThe agenda and its latest figures: ${link}\n`}
${cancelled ? '' : 'The calendar invitation is attached: add it to Google Calendar, Outlook or your phone.\n'}
– Proj4D, on behalf of ${company}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>${cancelled ? `<b>${esc(company)}</b> has <b>cancelled</b> this meeting` : update ? `<b>${esc(company)}</b> has <b>changed</b> this meeting` : `<b>${esc(sender)}</b> at <b>${esc(company)}</b> invites you to a meeting`} on <b>${esc(project)}</b>.</p>
  <div style="background:#f4f6f9;border-radius:10px;padding:12px 14px;margin:16px 0"><b>${esc(code)} ${esc(title)}</b><br>${esc(when)}${where ? `<br>${esc(where)}` : ''}${joinLink ? `<br><a href="${esc(joinLink)}">Join online</a>` : ''}
  ${cancelled ? '' : `<ol style="margin:10px 0 0;padding-left:20px">${agenda.map((a) => `<li>${esc(a)}</li>`).join('')}</ol>`}</div>
  ${cancelled ? '' : `<p style="margin:22px 0">${button(link, 'See the agenda')}</p><p style="color:#687384;font-size:13px">The calendar invitation is attached. No login needed for the link.</p>`}`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject: `${head}: ${code} ${title} – ${project}`, text, html };
}

export function minutesEmail({ name, company, project, code, title, date, link, actions }) {
  const text = `Hi ${name},

${company} has issued the minutes of ${code} ${title} (${date}) on ${project}.
${actions.length ? `\nYour actions:\n${actions.map((a) => `- ${a.code} ${a.description}${a.due ? ` (by ${a.due})` : ''}`).join('\n')}\n` : ''}
Read the minutes and download the PDF (no login needed): ${link}

– Proj4D, on behalf of ${company}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p><b>${esc(company)}</b> has issued the minutes of <b>${esc(code)} ${esc(title)}</b> (${esc(date)}) on <b>${esc(project)}</b>.</p>
  ${actions.length ? `<div style="background:#fff4e5;border-radius:10px;padding:12px 14px;margin:16px 0"><b>Your actions</b><ul style="margin:8px 0 0;padding-left:18px">${actions.map((a) => `<li>${esc(a.code)} ${esc(a.description)}${a.due ? ` <span style="color:#687384">(by ${esc(a.due)})</span>` : ''}</li>`).join('')}</ul></div>` : ''}
  <p style="margin:22px 0">${button(link, 'Read the minutes')}</p>
  <p style="color:#687384;font-size:13px">No login needed. The link is for you only.</p>`, `Sent by Proj4D on behalf of ${esc(company)}`);
  return { subject: `Minutes: ${code} ${title} – ${project}`, text, html };
}

/** Site instructions: one template for every step (issued, to confirm, acknowledged, complied, withdrawn). */
export function instructionEmail({ name, from, project, code, title, intro, note, urgent, due, link, cta }) {
  const text = `Hi ${name},

${intro}

${code} ${title}${urgent ? ' (URGENT)' : ''}${due ? `\nRequired by ${due}` : ''}${note ? `\n\n${note}` : ''}

${cta}: ${link}

– Proj4D, on behalf of ${from}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>${esc(intro)}</p>
  <div style="background:${urgent ? '#fdecea' : '#f4f6f9'};border-radius:10px;padding:12px 14px;margin:16px 0"><b>${esc(code)}</b> ${esc(title)}${urgent ? ' <b style="color:#b42318">URGENT</b>' : ''}${due ? `<br><span style="color:#687384">Required by ${esc(due)}</span>` : ''}${note ? `<div style="margin-top:8px;white-space:pre-wrap">${esc(note)}</div>` : ''}</div>
  <p style="margin:22px 0">${button(link, cta)}</p>`, `Sent by Proj4D on behalf of ${esc(from)}`);
  return { subject: `${urgent ? 'URGENT: ' : ''}${code} ${title} – ${project}`, text, html };
}

/** Report comments: a new comment or reply, or the contractor marking a comment accepted / noted. */
export function commentEmail({ name, from, project, doc, intro, author, body, link, cta }) {
  const text = `Hi ${name},

${intro}

${doc}
${author ? `${author}: ` : ''}${body || ''}

${cta}: ${link}

– Proj4D${from ? `, on behalf of ${from}` : ''}`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>${esc(intro)}</p>
  <div style="background:#f4f6f9;border-radius:10px;padding:12px 14px;margin:16px 0"><b>${esc(doc)}</b>${body ? `<div style="margin-top:8px;white-space:pre-wrap">${author ? `<b>${esc(author)}:</b> ` : ''}${esc(body)}</div>` : ''}</div>
  <p style="margin:22px 0">${button(link, cta)}</p>`, from ? `Sent by Proj4D on behalf of ${esc(from)}` : '');
  return { subject: `Comment on ${doc} – ${project}`, text, html };
}

// ------------------------------------------------------------------ founding price

const priceText = (amount, currency) =>
  (currency === 'NGN' ? '₦' : '$') + Number(amount || 0).toLocaleString('en-US', currency === 'NGN' || Number.isInteger(amount) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** To a company's admins, about two weeks before the first renewal at the list price after the founding price ends. */
export function foundingEndingEmail({ name, company, plan, interval, currency, foundingPrice, listPrice, lockedUntil, renewOn, renews = true, link }) {
  const per = interval === 'annually' ? 'a year' : 'a month';
  const now = `${priceText(foundingPrice, currency)} ${per}`;
  const next = `${priceText(listPrice, currency)} ${per}`;
  const text = `Hi ${name},

Thank you for being one of Proj4D's founding customers. ${company}'s founding price for the ${plan} plan was locked until ${lockedUntil}.

${
    renews
      ? `From your next renewal on ${renewOn}, ${plan} will be ${next} (you pay ${now} now). It renews automatically on the same card; you don't need to do anything.

If you'd like to change plan or cancel before then, you can do it from Plan & billing.`
      : `You paid by bank transfer or USSD, so your subscription will not renew automatically. You keep ${plan} until ${renewOn}. To continue after that, choose ${plan} again from Plan & billing and pay ${next} (you pay ${now} now) by card, bank transfer or USSD. If you don't, your company moves to the Free plan; nothing is deleted.`
  }${link ? `

${link}` : ''}

– Proj4D`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>Thank you for being one of Proj4D's founding customers. ${esc(company)}'s founding price for the <b>${esc(plan)}</b> plan was locked until ${esc(lockedUntil)}.</p>
  ${
    renews
      ? `<p>From your next renewal on <b>${esc(renewOn)}</b>, ${esc(plan)} will be <b>${esc(next)}</b> (you pay ${esc(now)} now). It renews automatically on the same card; you don't need to do anything.</p>
  <p>If you'd like to change plan or cancel before then, you can do it from Plan &amp; billing.</p>`
      : `<p>You paid by bank transfer or USSD, so your subscription will not renew automatically. You keep ${esc(plan)} until <b>${esc(renewOn)}</b>.</p>
  <p>To continue after that, choose ${esc(plan)} again from Plan &amp; billing and pay <b>${esc(next)}</b> (you pay ${esc(now)} now) by card, bank transfer or USSD. If you don't, your company moves to the Free plan; nothing is deleted.</p>`
  }
  ${link ? `<p style="margin:22px 0">${button(link, 'Open Plan & billing')}</p>` : ''}`, `Sent to the admins of ${esc(company)}`);
  return { subject: renews ? `Your Proj4D founding price ends on ${renewOn}` : `Your Proj4D founding price ends: renew ${plan} by ${renewOn}`, text, html };
}

/** To the platform admin: a founding subscription could not be moved to the list price (it will be retried). */
export function foundingMoveFailedEmail({ company, plan, renewOn, error }) {
  const text = `${company}'s ${plan} subscription could not be moved from the founding price to the list price (or stopped, if it has no saved card) before its renewal on ${renewOn}.

Reason: ${error}

Proj4D will try again at every run. Until it succeeds, the company keeps renewing at the founding price.`;
  const html = layout(`<p style="margin-top:0"><b>${esc(company)}</b>'s ${esc(plan)} subscription could not be moved from the founding price to the list price (or stopped, if it has no saved card) before its renewal on ${esc(renewOn)}.</p>
  <p>Reason: ${esc(error)}</p>
  <p>Proj4D will try again at every run. Until it succeeds, the company keeps renewing at the founding price.</p>`, 'You get this because you are the Proj4D platform admin.');
  return { subject: `Founding price not moved: ${company}`, text, html };
}

/** To the contractor's admins: the building owner asked for owner monitoring on their project and needs their permission. */
export function ownerMonitoringConsentEmail({ name, owner, project, link }) {
  const subject = `${owner} asked for owner monitoring on ${project}`;
  const lead = `${owner}, who follows ${project} in your client portal, has asked Proj4D for owner monitoring: an independent weekly progress report for them, from your daily reports and site photos. They pay for it; it costs you nothing.`;
  const more = 'If you agree, a Proj4D engineer can read this project (not your other projects) while the service runs, and your site team’s app records where and when each photo is taken. Every visit is logged for you, and you can withdraw permission at any time. Before you agree, we’ll ask you to confirm that you will tell your site staff that the time and place of their photos are recorded on this project.';
  const text = `Hi ${name},

${lead}

${more}

Agree or decline here:
${link}

– The Proj4D team`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>${esc(lead)}</p>
  <p>${esc(more)}</p>
  <p style="margin:22px 0">${button(link, 'Review the request')}</p>
  <p style="margin-bottom:0">– The Proj4D team</p>`);
  return { subject, text, html };
}

/** To the owner (client portal): the contractor's answer, or the contractor withdrew permission. */
export function ownerMonitoringNoticeEmail({ name, subject, body, link }) {
  const text = `Hi ${name},

${body}

${link}

– The Proj4D team`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>${esc(body)}</p>
  <p style="margin:22px 0">${button(link, 'Open the project')}</p>
  <p style="margin-bottom:0">– The Proj4D team</p>`);
  return { subject, text, html };
}

// ------------------------------------------------------------------ privacy policy change notice

/** To company admins: what changed in the Privacy Policy (a one-off notice, sent from Platform admin). */
export function privacyUpdateEmail({ name, link, effective, contact }) {
  const subject = 'We’ve updated the Proj4D Privacy Policy';
  const items = [
    'Signup checks: when a company signs up, we keep a random identifier stored in the browser, a scrambled (hashed) form of the IP address, the email domain and the admin’s email address, only to spot repeated free trials. A person reviews any possible match; nothing is decided automatically.',
    'Owner monitoring: on projects where a project owner has asked us to verify progress, we record when and where each site photo was taken and, if the person allows it, their device’s location when they add the photo. The results are shared with that owner. The contractor agrees first, and nothing is recorded on other projects.',
    'Cookies and browser storage: besides the login cookie, a second cookie remembers which prices and currency to show you, and the policy now lists the small items kept in your browser.',
    'Usage counts: we count activity such as reports filed and published on time, not their content, to understand how Proj4D is used and improve it.',
  ];
  const when = effective && !/^\[/.test(effective) ? ` The changes take effect on ${effective}.` : '';
  const text = `Hi ${name},

We’ve updated the Proj4D Privacy Policy to describe some new features.${when} In short:

${items.map((i) => `- ${i}`).join('\n')}

Nothing changes about who we share your data with, and we still don’t sell personal data or use it for advertising.

Read the full policy:
${link}

Questions? Write to ${contact}.

– The Proj4D team`;
  const html = layout(`<p style="margin-top:0">Hi ${esc(name)},</p>
  <p>We’ve updated the Proj4D Privacy Policy to describe some new features.${esc(when)} In short:</p>
  <ul style="padding-left:20px">${items.map((i) => `<li style="margin-bottom:8px">${esc(i)}</li>`).join('')}</ul>
  <p>Nothing changes about who we share your data with, and we still don’t sell personal data or use it for advertising.</p>
  <p style="margin:22px 0">${button(link, 'Read the Privacy Policy')}</p>
  <p style="color:#44505f">Questions? Write to ${esc(contact)}.</p>
  <p style="margin-bottom:0">– The Proj4D team</p>`, 'You get this because you are an admin of a company on Proj4D.');
  return { subject, text, html };
}

/** To the platform admin: the data disk is filling up. */
export function diskAlertEmail({ pct, total, free, database, uploads, photos, link, blockPct }) {
  const gb = (b) => `${(b / 1e9).toFixed(2)} GB`;
  const subject = `Proj4D storage is ${Math.round(pct)}% full`;
  const lines = [
    `The data disk is ${pct}% full: ${gb(free)} free of ${gb(total)}.`,
    `Uploads (photos, drawings and documents) take ${gb(uploads || 0)}${photos != null ? ` (${photos} site photos)` : ''}, and the database ${gb(database || 0)}.`,
    `At ${blockPct}% Proj4D stops accepting uploads, so the database always has room. Reports without photos keep working.`,
    'To add space: in Render, open the Proj4D service, go to Disks, and increase the size. It takes effect after a short restart, and a disk can grow but never shrink.',
  ];
  const text = `${lines.join('\n\n')}\n\n${link ? `Platform admin: ${link}\n\n` : ''}– Proj4D`;
  const html = layout(`<p style="margin-top:0;font-size:18px;font-weight:800;color:#b42318">${esc(subject)}</p>
  ${lines.map((l) => `<p>${esc(l)}</p>`).join('')}
  ${link ? `<p style="margin:22px 0 0">${button(link, 'Open platform admin')}</p>` : ''}`, 'You get this because you are the Proj4D platform admin.');
  return { subject, text, html };
}
