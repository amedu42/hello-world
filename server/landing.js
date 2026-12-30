// Public homepage (marketing site). Plain server-rendered HTML so it loads fast and search engines
// can read it. Links into the app use APP_ORIGIN when the homepage and app are on different domains
// (e.g. proj4d.com and app.proj4d.com); otherwise they are relative.
import { FOUNDING_MONTHS, PLANS, PM_PRICE_KEYS, TRIAL_DAYS, TRIAL_PROGRAMMES, foundingLimit } from './plans.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ICONS = {
  programme: '<path d="M4 5h16M4 10h10M4 15h13M4 20h7"/><circle cx="19" cy="18" r="3"/>',
  gantt: '<path d="M3 4v16h18"/><rect x="6" y="6" width="7" height="3" rx="1"/><rect x="10" y="11" width="8" height="3" rx="1"/><rect x="8" y="16" width="5" height="2.5" rx="1"/>',
  report: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  progress: '<path d="M4 19h16"/><path d="M5 15l4-4 3 3 7-7"/><path d="M15 7h4v4"/>',
  attendance: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 11l2 2 4-4"/>',
  materials: '<path d="M3 8l9-5 9 5-9 5-9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>',
  pdf: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><path d="M9 13h6M9 17h4"/>',
  bell: '<path d="M6 16V11a6 6 0 1112 0v5l2 2H4z"/><path d="M10 21h4"/>',
  team: '<circle cx="8" cy="9" r="3"/><circle cx="17" cy="10" r="2.5"/><path d="M2 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M14.5 15.5c.8-.6 1.7-1 2.5-1 2.8 0 5 2.2 5 5"/>',
  ai: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  drawing: '<path d="M3 20h18"/><path d="M5 20V9l7-5 7 5v11"/><path d="M9 20v-6h6v6"/>',
  sheet: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M4 15h16M10 3v18"/>',
  download: '<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  arrow: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  portal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><circle cx="12" cy="14.5" r="2.5"/>',
  pm: '<circle cx="9" cy="7" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6"/><rect x="13" y="11" width="8" height="10" rx="1.5"/><path d="M15 15h4M15 18h3"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  money: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v5M18 9.5v5"/>',
  quality: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M8.5 12.5l2.3 2.3 4.7-4.8"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12.5h5"/>',
  sign: '<path d="M3 17c2.5-3.5 4.5-9 6.5-9 1.6 0 .2 6.5 2 6.5 1.4 0 2.3-3 3.5-3 1 0 1 2 2.3 2 .8 0 1.5-.6 2.7-1.5"/><path d="M3 21h18"/>',
  rfi: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 114 2c-1 .7-1.6 1.2-1.6 2.4"/><path d="M12 17h.01"/>',
  meeting: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><path d="M7 9h10M7 12.5h6"/>',
  risk: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5h.01"/>',
  variation: '<path d="M4 7h11l-3-3M20 17H9l3 3"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  hat: '<path d="M3 17h18"/><path d="M5 17v-3a7 7 0 0 1 14 0v3"/><path d="M10 7.5V5h4v2.5"/>',
};
const icon = (name, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
const ticks = (items) => `<ul class="ticks">${items.map((t) => `<li>${icon('check')}<span>${t}</span></li>`).join('')}</ul>`;

// The six stages of a project, shown as tabs on the homepage. Each has a screenshot and the plan it needs.
const STAGES = [
  {
    key: 'plan', icon: 'gantt', name: 'Plan', plan: 'Upload on every plan · AI from Starter',
    title: 'Your work programme, ready in minutes',
    text: 'Let AI draft a phased, linked programme from your drawings and bill of quantities, or upload the one you already have. Then track every task against it.',
    points: ['AI programme from drawings, BOQ and your dates', 'Import Excel, CSV, MS Project, or a PDF read with AI', 'Gantt PDF and MS Project XML to share'],
    media: { kind: 'frame', src: '/home/programme-gantt.webp', w: 1489, h: 652, alt: 'A work programme as a Gantt chart with phases, linked tasks and the critical path' },
  },
  {
    key: 'track', icon: 'report', name: 'Track', plan: 'Every plan',
    title: 'Know what happened on site today, every day',
    text: 'Supervisors file the daily report, take the morning register and log deliveries from their phone. You see progress against plan the moment they submit.',
    points: ['Progress, crew, plant, weather and photos in one report', 'Attendance by trade and stock on hand with low-stock alerts', 'Write it from plain notes with AI, or step by step'],
    media: { kind: 'frame', src: '/home/track-attendance.webp', w: 1800, h: 1125, alt: 'The attendance register with present, late and absent for each worker' },
  },
  {
    key: 'control', icon: 'money', name: 'Control', plan: 'Professional and Business',
    title: 'See where the money is going, before it’s gone',
    text: 'Import the budget from your BOQ and record costs as they come in. Proj4D compares them with the value of the work done and warns you when cost runs ahead.',
    points: ['Budget, value of work done, cost to date and forecast', 'Valuations and payment certificates, certified in the portal', 'Priced variations and extensions of time with client approval'],
    media: { kind: 'frame', src: '/home/control-costs.webp', w: 1800, h: 1125, alt: 'Cost control with budget, value of work done, cost to date and forecast final cost' },
  },
  {
    key: 'assure', icon: 'quality', name: 'Assure', plan: 'Business',
    title: 'Inspect the work and close out every snag',
    text: 'Checklists for every trade, hold points the consultant releases before work continues, and defects tracked with photos until they are closed.',
    points: ['Inspections, checklists and hold points', 'Snags, NCRs and test results with before-and-after photos', 'Risk register and safety incidents'],
    media: { kind: 'phone', src: '/home/phone-quality.webp', w: 600, h: 1022, alt: 'A passed inspection with a hold point approved by the architect' },
  },
  {
    key: 'communicate', icon: 'rfi', name: 'Communicate', plan: 'Professional and Business',
    title: 'Every question, instruction and decision on record',
    text: 'Raise RFIs with the date you need an answer, confirm site instructions in writing, keep the drawing register current and minute every meeting.',
    points: ['RFIs answered by consultants in the portal', 'Site instructions, drawings and transmittals', 'Meeting agendas, AI minutes and an action log'],
    media: { kind: 'frame', src: '/home/meeting-minutes.webp', w: 1600, h: 448, alt: 'Meeting minutes with RFIs, site instructions and quality items' },
  },
  {
    key: 'report', icon: 'pdf', name: 'Report', plan: 'Weekly reports and client portal from Starter',
    title: 'Signed reports your client actually reads',
    text: 'Weekly and monthly reports fill themselves from your records, with a summary drafted by AI. Publish them signed to a client portal in your branding.',
    points: ['Weekly, monthly, status and milestone reports', 'Electronic signatures and comments on reports', 'Client portal in your branding; sign-off from Professional'],
    media: { kind: 'paper', src: '/home/progress-report.webp', w: 900, h: 1273, alt: 'A weekly progress report PDF with progress figures and an executive summary' },
  },
];

const AUDIENCES = [
  ['hat', 'Site supervisors', 'Report the day in minutes from the phone, without paperwork at night.', ['Daily report and register', 'Deliveries and usage', 'Photos and issues']],
  ['progress', 'Project managers', 'See every project at a glance and act on what’s slipping.', ['Progress against plan', 'Costs, variations and RFIs', 'Weekly reports drafted by AI']],
  ['portal', 'Directors and clients', 'Signed reports and a client portal instead of chasing updates.', ['Every project in one view', 'Approve and certify online', 'Comments on reports']],
];

const STEPS = [
  ['Set up the project', 'Generate the programme with AI or upload yours, import the budget and invite the team.'],
  ['Report from site', 'The supervisor takes the register and files the daily report from their phone.'],
  ['Run the contract', 'Record costs, price variations, inspect the work, raise RFIs and minute meetings.'],
  ['Publish and sign', 'Signed reports go to the client portal, where your client approves and comments.'],
];

const FAQ = [
  ['How much does Proj4D cost?', `Every new company gets a ${TRIAL_DAYS}-day free trial of every feature, with no card needed. After that you can stay on the Free plan for as long as you like (up to ${PLANS.free.members} team members and ${PLANS.free.projects} project${PLANS.free.projects === 1 ? '' : 's'}, with AI work programmes paid per programme), or choose a paid plan for AI reports, a monthly allowance of AI programmes and larger teams. See the plans and pricing page for details, or book a demo and we’ll help you pick the right one.`],
  ['Can AI really create our work programme?', 'Yes. Upload the working drawings (PDF or photos), the bill of quantities and any other documents, set the start and target completion dates and your working days, and AI drafts the phases, tasks, durations and links. Proj4D calculates the dates and critical path. You review and edit it, then download a Gantt PDF or MS Project XML, or use it as the project’s task list.'],
  ['Can we pay per AI programme instead of a monthly plan?', 'Yes. Buy AI programme credits online, one at a time or in packs of 5 or 10, which cost less per programme. Each credit pays for one AI work programme, on any plan including Free, once your plan’s monthly allowance has run out. Credits never expire, and a generation that fails gives its credit back. See the plans and pricing page for prices.'],
  ['Which reports can Proj4D produce?', 'Daily progress reports; weekly, monthly, project status and milestone reports; payment applications and certificates; variations; inspection, snag and NCR reports; RFI, site instruction and risk registers; meeting minutes; attendance and materials registers; and AI-generated work programmes. All download as PDFs in your company branding.'],
  ['Can we control costs and payments in Proj4D?', 'Yes, on the Professional and Business plans. Import the budget from your BOQ, record costs as they come in and see the value of work done, cost to date and forecast final cost by budget line. Prepare interim payment applications from site progress; your quantity surveyor or client certifies them in the portal, with retention, and you record the payments. Variations are priced, approved by the client and, when they add time, extend the completion date.'],
  ['Does Proj4D cover quality and safety?', 'Yes, on the Business plan. Inspect the work against checklists for each trade, with photos. Hold points wait for the consultant to release them in the portal. Snags, non-conformance reports and test results are tracked to close-out, and the risk register and safety incident log sit alongside them, with reviews and actions.'],
  ['Can consultants answer RFIs and clients issue instructions?', 'Yes, on the Professional and Business plans. Send RFIs to the consultants with the date you need an answer; they reply in the portal and you get an email. Clients can issue site instructions in the portal, and verbal instructions you record on site go to the client to confirm in writing. If an instruction or answer changes the cost or time, raise a variation from it in one click.'],
  ['How do electronic signatures work?', 'Each person draws their signature once, on a phone or computer, and adds their position. When they sign a report, certificate, variation, inspection, instruction or set of minutes, the signature goes on the PDF with their name, company, the date and time, and a reference. If a signed document is reopened or changed, its signatures are cancelled and it is signed again. Check your contract for any formal signing requirements.'],
  ['Can clients comment on reports?', 'Yes, on every plan with the client portal (Starter, Professional and Business). Everyone on the project, your team and the client portal users who can see a report, can comment on daily and progress reports. Your team replies and marks each comment accepted or noted, and both sides are emailed so nothing waits unread.'],
  ['Can we edit what the AI writes?', 'Always. AI drafts are just that: you can change any text, choose which tables to include, adjust milestones and photos, and only then publish. The figures themselves come from your own programme and site records, not from the AI.'],
  ['Do I need to install anything?', 'No. Proj4D runs in any modern browser on phones, tablets and computers. You can also install it as an app on Android, iPhone and desktop so it opens from its own icon and sends notifications.'],
  ['Which programme files can I upload?', 'Excel (.xlsx), CSV and MS Project XML, including exports from Primavera P6 via Excel. PDF programmes and unusual layouts can be read with AI. Programmes made in Proj4D export to MS Project XML.'],
  ['Is our data private?', 'Each company’s projects, reports, photos and registers are visible only to its own users. Passwords are encrypted and all traffic uses HTTPS. When you use an AI feature, only the content needed for that task is sent to the AI service to produce the result.'],
  ['Can our clients follow the project?', 'Yes. On Starter you can invite one client per project to the client portal. On Professional (up to 10 per project) and Business (unlimited) you can also invite certifiers and consultants. They see progress against the programme, milestones, published reports and photos for that project only, branded with your logo, and get an email whenever you publish a report. Depending on their role they also certify payment applications, approve variations, answer RFIs, release hold points, issue site instructions and comment on reports. You choose whether to also share daily reports, site issues, attendance, materials, quality and risks.'],
  ['Do you have a plan for large contractors and government agencies?', 'Yes. Enterprise is for large contractors, developers and ministries, departments and agencies (MDAs): everything in Business, with invoice billing, a contract that fits your procurement, a service level agreement, onboarding and training for your teams, and a named account manager. Pricing depends on the number of projects and users. Book a demo and choose Enterprise, and we’ll prepare a proposal.'],
  ['Can you set up a project for us?', 'Yes, with the set-up package, a one-off service for one project on any plan. We set up the project details, team and working days; import your programme or build it with AI and check it with you; import the budget from your BOQ (Professional and Business); and set up the client portal and invite your client (Starter and above). Then we train your site and office team in an online session. Buy it from the project’s More menu and pay online, and we call you within one working day to agree the details. See the plans and pricing page for the price.'],
  ['Can Proj4D do our reports or run a project for us?', 'Yes, with our done-for-you services, per project per month. The Reports service (Starter and above) prepares your weekly and monthly client reports from your site data; Reports + valuations (Professional and above) adds the monthly valuation and payment application; and the Remote PM team (Professional and above) runs the project with your site team, with a weekly progress call. A named Proj4D reviewer checks and signs everything before it goes to your client. Request a service from the project, and we agree the scope with you before it starts.'],
  ['Can someone work with more than one company?', 'Yes. Quantity surveyors, consultants and subcontractors keep a single Proj4D login. When a company invites someone who already has an account, they get an invitation by email and in the app, and join that company’s team only once they accept. They then switch between companies from the menu, with a separate role in each, and each company only ever sees its own projects. Each company’s plan counts only the people on its own team.'],
  ['Can reports carry our branding?', 'Yes. Add your logo and brand colour once and every report and register uses them. On the Professional and Business plans the “Made with Proj4D” footer is removed, so reports carry your brand only.'],
  ['Does it work without internet?', 'Proj4D needs a connection to save. If the signal drops it tells you, and an unfinished daily report is kept on the phone until you submit it.'],
];


// ------------------------------------------------------------------ shared by the homepage and the pricing page

// ------------------------------------------------------------------ shared by the homepage and the pricing page

// Navy is the brand colour; amber is kept for the one main action on a page; links are blue.
export const CSS = `:root { --navy: #16324f; --navy-2: #224b74; --navy-3: #0f2338; --amber: #f2a900; --amber-2: #ffb81a; --ink: #1c2430; --ink-2: #44505f; --muted: #687384; --line: #e1e5eb; --line-2: #cfd5de; --bg: #f4f6f9; --tint: #eaf1f8; --white: #fff; --good: #1f8a4c; --link: #1d5fa8; }
* { box-sizing: border-box; }
html { scroll-behavior: smooth; scroll-padding-top: 84px; }
body { margin: 0; color: var(--ink); background: var(--white); font: 16px/1.6 system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; -webkit-font-smoothing: antialiased; overflow-x: hidden; }
img { max-width: 100%; height: auto; display: block; }
a { color: var(--link); text-decoration: none; }
a:hover { text-decoration: underline; }
h1, h2, h3 { color: var(--navy); letter-spacing: -.015em; margin: 0; }
.wrap { max-width: 1200px; margin: 0 auto; padding: 0 24px; }
.ico { width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; flex-shrink: 0; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 48px; padding: 0 22px; border-radius: 10px; font-weight: 700; font-size: 16px; text-decoration: none !important; border: 1px solid var(--line-2); background: #fff; color: var(--ink); transition: background .15s, border-color .15s; cursor: pointer; font-family: inherit; text-align: center; white-space: nowrap; }
.btn:hover { border-color: var(--navy); }
.btn .ico { width: 20px; height: 20px; }
.btn-primary { background: var(--amber); border-color: var(--amber); color: #1c1600; }
.btn-primary:hover { background: var(--amber-2); border-color: var(--amber-2); }
.btn-navy { background: var(--navy); border-color: var(--navy); color: #fff; }
.btn-navy:hover { background: var(--navy-2); border-color: var(--navy-2); }
.btn-ghost { background: transparent; color: #fff; border-color: rgba(255,255,255,.45); }
.btn-ghost:hover { border-color: #fff; background: rgba(255,255,255,.06); }
.btn-wa { background: #1f8a4c; border-color: #1f8a4c; color: #fff; }
.btn-sm { min-height: 40px; padding: 0 16px; font-size: 15px; }
.btn-lg { min-height: 52px; padding: 0 26px; }
:focus-visible { outline: 3px solid var(--link); outline-offset: 2px; }
.eyebrow { display: block; font-size: 13px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: var(--navy-2); margin-bottom: 10px; }
.pill { display: inline-flex; align-items: center; gap: 6px; padding: 5px 14px; border-radius: 99px; background: var(--tint); color: var(--navy-2); font-size: 13px; font-weight: 700; }
.pill .ico { width: 16px; height: 16px; }
.chip { display: inline-flex; align-items: center; min-height: 26px; padding: 2px 11px; border-radius: 13px; background: #eef1f4; color: var(--ink-2); font-size: 12.5px; font-weight: 700; }
.muted { color: var(--muted); }
.small { font-size: 13px; color: var(--muted); }
.more-link { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; }
.more-link .ico { width: 18px; height: 18px; }
.ticks { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; }
.ticks li { display: flex; gap: 10px; align-items: flex-start; color: var(--ink-2); }
.ticks .ico { width: 18px; height: 18px; color: var(--good); margin-top: 3px; stroke-width: 2.6; }
section { padding: 96px 0 0; }
.section-head { max-width: 760px; margin: 0 auto 40px; text-align: center; }
.section-head h2, h2.big { font-size: clamp(30px, 3.4vw, 40px); line-height: 1.15; }
.section-head p { color: var(--ink-2); font-size: 18px; margin: 14px 0 0; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

/* header */
.nav { position: sticky; top: 0; z-index: 50; background: rgba(255,255,255,.97); backdrop-filter: blur(8px); border-bottom: 1px solid var(--line); }
.nav .wrap { display: flex; align-items: center; gap: 36px; min-height: 68px; }
.brand { display: flex; align-items: center; gap: 10px; color: var(--navy); text-decoration: none !important; font-weight: 800; font-size: 20px; }
.brand img { width: 34px; height: 34px; border-radius: 9px; }
.nav-links { display: flex; gap: 28px; }
.nav-links a { color: var(--ink-2); font-weight: 600; font-size: 15px; }
.nav-links a:hover, .nav-links a[aria-current] { color: var(--navy); text-decoration: none; }
.nav-links a[aria-current] { font-weight: 700; }
.nav-cta { margin-left: auto; display: flex; gap: 18px; align-items: center; }
.nav-login { color: var(--navy); font-weight: 700; font-size: 15px; }
.menu-btn { display: none; margin-left: 4px; width: 44px; height: 44px; border: 1px solid var(--line-2); border-radius: 10px; background: #fff; color: var(--navy); cursor: pointer; align-items: center; justify-content: center; }
.mobile-menu { display: none; }

/* hero */
.hero { padding: 72px 0 0; background: linear-gradient(180deg, #f4f7fb 0, #fff 100%); overflow: hidden; text-align: center; }
.hero h1 { font-size: clamp(36px, 5vw, 58px); line-height: 1.08; letter-spacing: -.025em; margin: 22px auto 0; max-width: 15em; }
.hero .lead { font-size: 20px; line-height: 1.55; color: var(--ink-2); max-width: 36em; margin: 20px auto 0; }
.cta-row { display: flex; gap: 12px; flex-wrap: wrap; justify-content: center; margin-top: 32px; }
.hero-points { display: flex; gap: 6px 24px; flex-wrap: wrap; justify-content: center; margin: 18px 0 0; padding: 0; list-style: none; font-size: 14px; color: var(--muted); }
.hero-points li { display: flex; align-items: center; gap: 6px; }
.hero-points .ico { width: 16px; height: 16px; color: var(--good); stroke-width: 2.6; }
.hero-shot { position: relative; max-width: 1060px; margin: 56px auto 0; padding-bottom: 40px; }
.frame { border-radius: 12px; overflow: hidden; border: 1px solid #d5dbe3; box-shadow: 0 24px 60px -20px rgba(22,50,79,.35); background: #fff; }
.frame-bar { height: 30px; display: flex; align-items: center; gap: 6px; padding: 0 12px; background: #eef1f4; border-bottom: 1px solid var(--line); }
.frame-bar i { width: 10px; height: 10px; border-radius: 50%; background: var(--line-2); }
.phone { border-radius: 34px; padding: 9px; background: #0f2338; box-shadow: 0 30px 60px -20px rgba(15,35,56,.55); }
.phone img { border-radius: 26px; }
.hero-shot .phone { position: absolute; right: -56px; bottom: 0; width: 230px; }
.hero-phone { display: none; }

/* benefits strip */
.benefits { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 28px; }
.benefit { display: flex; gap: 14px; }
.benefit b { display: block; color: var(--navy); }
.benefit span { display: block; font-size: 14px; line-height: 1.5; color: var(--muted); margin-top: 4px; }
.ic { width: 44px; height: 44px; border-radius: 11px; background: var(--tint); color: var(--navy-2); display: flex; align-items: center; justify-content: center; flex: none; }
.ic .ico { width: 22px; height: 22px; }

/* stage tabs */
.tabs { display: flex; gap: 6px; padding: 5px; border-radius: 12px; background: #eef1f4; }
.tabs button { flex: 1; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 9px; background: transparent; color: var(--ink-2); font: inherit; font-size: 15px; font-weight: 700; cursor: pointer; white-space: nowrap; padding: 0 12px; }
.tabs button .ico { width: 18px; height: 18px; }
.tabs button:hover { color: var(--navy); }
.tabs button[aria-selected="true"] { background: #fff; color: var(--navy); box-shadow: 0 1px 3px rgba(16,24,40,.14); }
.panel { display: grid; grid-template-columns: minmax(0, 400px) minmax(0, 1fr); gap: 56px; align-items: center; margin-top: 44px; }
.panel[hidden] { display: none; }
.panel h3 { font-size: 28px; line-height: 1.25; margin-top: 14px; }
.panel p { color: var(--ink-2); font-size: 16px; margin: 12px 0 20px; }
.media-soft { border-radius: 16px; background: var(--bg); border: 1px solid var(--line); padding: 36px; display: flex; justify-content: center; }
.media-soft .phone { width: 260px; }
.paper { max-width: 420px; box-shadow: 0 24px 50px -20px rgba(8,20,35,.4); border: 1px solid var(--line); background: #fff; }

/* highlights */
.highlights { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 24px; }
.hl-ai { border-radius: 18px; background: var(--navy); color: #fff; padding: 40px; display: flex; flex-direction: column; gap: 18px; }
.hl-ai h3 { color: #fff; font-size: 30px; line-height: 1.2; }
.hl-ai p { color: #c9d6e4; margin: 0; }
.hl-ai .chip { align-self: flex-start; background: rgba(242,169,0,.16); color: #f2c14e; gap: 6px; }
.hl-ai .chip .ico { width: 14px; height: 14px; }
.hl-ai a { color: #fff; }
.flow { display: flex; gap: 10px; align-items: center; margin-top: 6px; }
.flow .in { flex: 1; border: 1px solid rgba(255,255,255,.18); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 6px; font-size: 14px; font-weight: 700; }
.flow .in .ico { width: 20px; height: 20px; color: #f2c14e; }
.flow > .ico { color: #9fb3c8; }
.flow .out { flex: 1.3; background: #fff; border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 6px; }
.flow .out i { display: block; height: 9px; border-radius: 3px; background: var(--navy-2); }
.flow .out i.crit { background: #d64545; }
.flow .out b { font-size: 12px; color: var(--navy); margin-top: 2px; }
.hl-site { border-radius: 18px; background: var(--bg); border: 1px solid var(--line); padding: 40px 40px 0; display: flex; gap: 24px; overflow: hidden; }
.hl-site > div:first-child { flex: 1; display: flex; flex-direction: column; gap: 14px; padding-bottom: 40px; }
.hl-site .chip { align-self: flex-start; gap: 6px; }
.hl-site .chip .ico { width: 14px; height: 14px; }
.hl-site h3 { font-size: 26px; line-height: 1.25; }
.hl-site p { color: var(--ink-2); margin: 0; font-size: 15px; }
.hl-site .phone { width: 200px; align-self: flex-end; border-radius: 30px 30px 0 0; padding-bottom: 0; flex: none; }
.hl-site .phone img { border-radius: 22px 22px 0 0; height: 340px; object-fit: cover; object-position: top; }

/* audiences */
.cards3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; }
.card { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 28px; }
.card h3 { font-size: 20px; margin-top: 18px; }
.card p { color: var(--ink-2); font-size: 15px; margin: 8px 0 16px; }

/* remote PM band */
.pm-band { border-radius: 18px; background: linear-gradient(160deg, var(--navy-2), var(--navy)); color: #fff; padding: 44px 48px; display: flex; align-items: center; gap: 40px; }
.pm-band .ic { width: 64px; height: 64px; background: rgba(255,255,255,.1); color: #fff; }
.pm-band .ic .ico { width: 30px; height: 30px; }
.pm-band .eyebrow { color: #9fc1e6; margin-bottom: 8px; }
.pm-band h2 { color: #fff; font-size: 26px; line-height: 1.25; }
.pm-band p { color: #c9d6e4; margin: 8px 0 0; }
.pm-band > div { flex: 1; }
.svc-band { list-style: none; margin: 18px 0 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.svc-band li { background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.12); border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 4px; }
.svc-band b { color: #fff; }
.svc-band span { color: #c9d6e4; font-size: 14px; line-height: 1.45; }
.svc-band em { font-style: normal; color: #9fc1e6; font-size: 13px; margin-top: auto; padding-top: 6px; }
.pm-band > .svc-band-cta { flex: 0 0 auto; display: flex; flex-direction: column; gap: 10px; }

/* how it works */
.steps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 24px; position: relative; }
.steps::before { content: ''; position: absolute; top: 23px; left: 12%; right: 12%; height: 2px; background: var(--line); }
.steps li { position: relative; text-align: center; padding: 0 8px; }
.steps .n { width: 46px; height: 46px; border-radius: 50%; background: var(--navy); color: #fff; font-weight: 800; font-size: 18px; display: inline-flex; align-items: center; justify-content: center; box-shadow: 0 0 0 8px #fff; }
.steps h3 { font-size: 18px; margin-top: 18px; }
.steps p { color: var(--ink-2); font-size: 15px; margin: 8px 0 0; }

/* FAQ */
.faq-grid { display: grid; grid-template-columns: minmax(0, 360px) minmax(0, 1fr); gap: 64px; }
.faq-grid .intro p { color: var(--ink-2); margin: 12px 0 20px; }
.faq-list { border-top: 1px solid var(--line); }
details { border-bottom: 1px solid var(--line); }
summary { cursor: pointer; list-style: none; font-weight: 700; font-size: 17px; padding: 18px 40px 18px 0; position: relative; color: var(--ink); }
summary::-webkit-details-marker { display: none; }
summary::after { content: ''; position: absolute; right: 8px; top: 24px; width: 9px; height: 9px; border-right: 2px solid var(--muted); border-bottom: 2px solid var(--muted); transform: rotate(45deg); transition: transform .15s; }
details[open] summary::after { transform: rotate(-135deg); top: 28px; }
details p { margin: 0 0 18px; color: var(--ink-2); }
.faq-more[hidden] { display: none; }
.linkish { background: none; border: 0; padding: 0; font: inherit; font-weight: 700; color: var(--link); cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.linkish .ico { width: 18px; height: 18px; }

/* closing block and demo form */
.closing { margin-bottom: 96px; border-radius: 20px; background: var(--bg); border: 1px solid var(--line); padding: 48px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 500px); gap: 56px; align-items: center; }
.closing h2 { font-size: clamp(28px, 3vw, 38px); line-height: 1.15; }
.closing .lead { font-size: 18px; color: var(--ink-2); margin: 14px 0 28px; }
.closing .alt { margin-top: 18px; display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
form.demo-form { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 28px; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; box-shadow: 0 10px 30px -12px rgba(22,50,79,.18); }
form.demo-form h3 { grid-column: 1 / -1; font-size: 20px; }
form.demo-form .sub { grid-column: 1 / -1; margin: -6px 0 6px; font-size: 14px; color: var(--muted); }
.f { display: flex; flex-direction: column; gap: 5px; }
.f.full { grid-column: 1 / -1; }
.f label { font-size: 13px; font-weight: 700; color: var(--ink-2); }
.f input, .f select, .f textarea { font: inherit; font-size: 16px; padding: 10px 12px; border: 1px solid var(--line-2); border-radius: 9px; background: #fff; color: var(--ink); width: 100%; }
.f textarea { resize: vertical; min-height: 72px; }
.f .btn { width: 100%; }
.hp { position: absolute; left: -9999px; width: 1px; height: 1px; overflow: hidden; }
.form-msg { grid-column: 1 / -1; border-radius: 9px; padding: 12px 14px; font-size: 15px; display: none; }
.form-msg.ok { display: block; background: #e7f5ec; color: #1f6b3e; }
.form-msg.err { display: block; background: #fdecea; color: #b42318; }

/* footer */
footer { background: var(--navy-3); color: #9fb3c8; font-size: 14px; }
.foot-grid { display: grid; grid-template-columns: 1.4fr 1fr 1fr 1fr; gap: 32px; padding: 48px 24px; }
footer .brand { color: #fff; font-size: 18px; }
footer .brand img { width: 30px; height: 30px; }
footer p { margin: 14px 0 0; max-width: 300px; }
footer nav { display: flex; flex-direction: column; gap: 10px; }
footer nav b { color: #fff; }
footer a { color: #c9d6e4; }
footer a:hover { color: #fff; }
.foot-bottom { border-top: 1px solid #1f3a57; padding: 18px 24px; font-size: 13px; }

@media (max-width: 1100px) {
  .nav-links { display: none; }
  .menu-btn { display: inline-flex; }
  .mobile-menu.open { display: flex; flex-direction: column; padding: 4px 24px 18px; border-top: 1px solid var(--line); background: #fff; max-height: calc(100vh - 69px); overflow-y: auto; }
  .mobile-menu a { color: var(--ink); font-weight: 600; padding: 12px 0; border-bottom: 1px solid var(--line); text-decoration: none; }
  .mobile-menu .btn { margin-top: 14px; border-bottom: 0; }
  .hero-shot .phone { right: 0; width: 200px; }
  .benefits { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .panel { grid-template-columns: 1fr; gap: 28px; }
  .highlights, .closing, .faq-grid { grid-template-columns: 1fr; }
  .faq-grid { gap: 24px; }
  .cards3 { grid-template-columns: 1fr; }
  .tabs { overflow-x: auto; scrollbar-width: none; }
  .tabs button { flex: none; }
}
@media (min-width: 761px) { .mobile-menu .m-only { display: none; } }
@media (max-width: 760px) {
  .wrap { padding: 0 20px; }
  .nav .wrap { min-height: 60px; gap: 12px; }
  .nav-login { display: none; }
  .nav-cta { gap: 8px; }
  .nav-cta .btn { min-height: 40px; padding: 0 14px; font-size: 14px; }
  .nav-cta .long { display: none; }
  section { padding-top: 56px; }
  .hero { padding-top: 36px; text-align: left; }
  .hero h1 { font-size: 34px; margin-top: 16px; }
  .hero .lead { font-size: 17px; margin-top: 14px; }
  .cta-row { flex-direction: column; margin-top: 24px; }
  .hero-points { justify-content: center; font-size: 13px; gap: 6px 16px; }
  .hero-shot { display: none; }
  .hero-phone { display: flex; justify-content: center; margin-top: 32px; }
  .hero-phone .phone { width: 260px; border-radius: 32px 32px 0 0; padding-bottom: 0; }
  .hero-phone .phone img { border-radius: 24px 24px 0 0; height: 420px; object-fit: cover; object-position: top; }
  .benefits { gap: 20px 14px; }
  .benefit { flex-direction: column; gap: 10px; }
  .benefit .ic { width: 38px; height: 38px; }
  .benefit span { font-size: 13px; margin-top: 2px; }
  .section-head { text-align: left; margin-bottom: 20px; }
  .section-head h2, h2.big { font-size: 28px; }
  .section-head p { font-size: 16px; }
  .tabs { background: none; padding: 0; gap: 8px; margin: 0 -20px; padding: 0 20px; }
  .tabs button { min-height: 40px; border: 1px solid var(--line-2); background: #fff; border-radius: 20px; font-size: 14px; padding: 0 14px; }
  .tabs button[aria-selected="true"] { background: var(--navy); border-color: var(--navy); color: #fff; box-shadow: none; }
  .panel { margin-top: 22px; }
  .panel h3 { font-size: 21px; margin-top: 10px; }
  .panel p { font-size: 15px; margin: 8px 0 14px; }
  .media-soft { padding: 20px; }
  .media-soft .phone { width: 220px; }
  .hl-ai, .hl-site { padding: 26px; }
  .hl-ai h3 { font-size: 22px; }
  .flow { display: none; }
  .hl-site { padding-bottom: 0; flex-direction: column; }
  .hl-site > div:first-child { padding-bottom: 0; }
  .hl-site h3 { font-size: 21px; }
  .hl-site .phone { align-self: center; }
  .hl-site .phone img { height: 280px; }
  .card { padding: 20px; }
  .pm-band { flex-direction: column; align-items: stretch; gap: 16px; padding: 26px; }
  .pm-band .ic { display: none; }
  .svc-band { grid-template-columns: 1fr; }
  .pm-band > .svc-band-cta { flex-direction: row; flex-wrap: wrap; }
  .pm-band h2 { font-size: 21px; }
  .steps { grid-template-columns: 1fr; gap: 18px; }
  .steps::before { display: none; }
  .steps li { text-align: left; display: grid; grid-template-columns: 34px 1fr; column-gap: 14px; padding: 0; }
  .steps .n { width: 34px; height: 34px; font-size: 15px; box-shadow: none; grid-row: span 2; }
  .steps h3 { margin: 4px 0 0; font-size: 16px; }
  .steps p { margin: 2px 0 0; font-size: 14px; }
  summary { font-size: 16px; }
  .closing { padding: 26px 20px; gap: 28px; margin-bottom: 56px; }
  .closing .btn-primary { width: 100%; }
  form.demo-form { grid-template-columns: 1fr; padding: 20px; box-shadow: none; }
  .foot-grid { grid-template-columns: 1fr 1fr; padding: 32px 20px; gap: 24px; }
  .foot-grid > div:first-child { grid-column: 1 / -1; }
  .foot-bottom { padding: 16px 20px; }
}
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
`;

/** Site header. On the homepage the section links are in-page anchors; elsewhere they go to /home. */
const navHtml = (app, page = 'home') => {
  const h = page === 'home' ? '' : '/home';
  const cur = (p) => (p === page ? ' aria-current="page"' : '');
  return `<header class="nav">
  <div class="wrap">
    <a class="brand" href="/home"><img src="/icons/icon-192.png" alt="" width="34" height="34" />Proj4D</a>
    <nav class="nav-links" aria-label="Main">
      <a href="${h}#features">Features</a><a href="${h}#pm-team">Done-for-you services</a><a href="/pricing"${cur('pricing')}>Pricing</a><a href="${h}#faq">FAQ</a>
    </nav>
    <div class="nav-cta">
      <a class="nav-login" href="${app('/login')}">Log in</a>
      <a class="btn btn-primary btn-sm" href="${app('/signup')}"><span>Start <span class="long">free </span>trial</span></a>
      <button class="menu-btn" aria-label="Open menu" aria-expanded="false" aria-controls="mobile-menu">${icon('menu')}</button>
    </div>
  </div>
  <div class="mobile-menu" id="mobile-menu">
    <a href="${h}#features">Features</a><a href="${h}#pm-team">Done-for-you services</a><a href="/pricing">Pricing</a><a href="${h}#faq">FAQ</a><a href="${h}#demo">Book a demo</a><a class="m-only" href="${app('/login')}">Log in</a>
  </div>
</header>`;
};

const footerHtml = (app, businessName) => `<footer>
  <div class="wrap foot-grid">
    <div><a class="brand" href="/home"><img src="/icons/icon-192.png" alt="" width="30" height="30" />Proj4D</a><p>Construction project management for contractors, from drawings to handover.</p></div>
    <nav aria-label="Product"><b>Product</b><a href="/home#features">Features</a><a href="/pricing">Pricing</a><a href="/home#pm-team">Done-for-you services</a><a href="${app('/signup')}">Start free trial</a></nav>
    <nav aria-label="Company"><b>Company</b><a href="/home#demo">Book a demo</a><a href="${app('/login')}">Log in</a><a href="/home#faq">FAQ</a></nav>
    <nav aria-label="Legal"><b>Legal</b><a href="${app('/terms')}">Terms of Service</a><a href="${app('/privacy')}">Privacy Policy</a></nav>
  </div>
  <div class="wrap foot-bottom">© ${new Date().getFullYear()} ${esc(businessName)}</div>
</footer>`;

const MENU_JS = `var btn = document.querySelector('.menu-btn'), menu = document.getElementById('mobile-menu');
  btn.addEventListener('click', function () { var o = menu.classList.toggle('open'); btn.setAttribute('aria-expanded', o); });
  menu.addEventListener('click', function (e) { if (e.target.tagName === 'A') { menu.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); } });
  document.querySelectorAll('[data-show-more]').forEach(function (b) { b.addEventListener('click', function () { var t = document.getElementById(b.getAttribute('data-show-more')); t.hidden = false; b.hidden = true; var f = t.querySelector('summary'); if (f) f.focus(); }); });`;

// Two versions of the public pages: 'ng' for visitors in Nigeria (naira prices) and 'intl' for everyone else (US
// dollar prices only, no Nigeria-specific wording). The p4d_region cookie picks one; a visitor without it gets 'intl',
// and a browser set to Nigerian time sets the cookie to 'ng' and reloads once.
export const pageRegion = (req) => (/(?:^|;\s*)p4d_region=ng(?:;|$)/.test(req.headers.cookie || '') ? 'ng' : 'intl');
const INTL_WORDING = [
  [/ministries, departments and agencies \(MDAs\)/g, 'government agencies'],
  [/government agencies \(MDAs\)/g, 'government agencies'],
];
const localise = (html, region) => (region === 'ng' ? html : INTL_WORDING.reduce((s, [re, to]) => s.replace(re, to), html));
const regionScript = (region) =>
  `<script>(function(){try{if(/(^|;\\s*)p4d_region=/.test(document.cookie))return;var ng=Intl.DateTimeFormat().resolvedOptions().timeZone==='Africa/Lagos';document.cookie='p4d_region='+(ng?'ng':'intl')+';path=/;max-age=31536000;samesite=lax';if(ng${region === 'ng' ? '&&false' : ''})location.reload();}catch(e){}})();</script>`;

const headTags = ({ title, desc, canonical, path = '/', og, region = 'intl' }) => `<meta charset="UTF-8" />
${regionScript(region)}
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}" />
${canonical ? `<link rel="canonical" href="${esc(canonical)}${path}" />` : ''}
<meta name="theme-color" content="#16324f" />
<link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32.png" />
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
<link rel="manifest" href="/manifest.webmanifest" />
<meta property="og:type" content="website" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(desc)}" />
<meta property="og:image" content="${esc(og)}" />
${canonical ? `<meta property="og:url" content="${esc(canonical)}${path}" />` : ''}
<meta name="twitter:card" content="summary_large_image" />`;

/** A list of questions: the first `shown` are visible, the rest open with a "See all" button. */
const faqHtml = (items, shown, id, label) => {
  const item = ([q, a, qid]) => `<details${qid ? ` id="${qid}"` : ''}><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`;
  const rest = items.slice(shown);
  return `<div class="faq-list">
      ${items.slice(0, shown).map(item).join('\n      ')}
      ${rest.length ? `<div class="faq-more" id="${id}" hidden>${rest.map(item).join('')}</div>` : ''}
    </div>
    ${rest.length ? `<p style="margin:18px 0 0"><button type="button" class="linkish" data-show-more="${id}">${esc(label)} ${icon('down')}</button></p>` : ''}`;
};

const media = (m) => {
  const img = `<img src="${m.src}" width="${m.w}" height="${m.h}" alt="${esc(m.alt)}" loading="lazy" />`;
  if (m.kind === 'phone') return `<div class="media-soft"><div class="phone">${img}</div></div>`;
  if (m.kind === 'paper') return `<div class="media-soft"><div class="paper">${img}</div></div>`;
  return `<div class="frame"><div class="frame-bar"><i></i><i></i><i></i></div>${img}</div>`;
};

// The questions shown first on the homepage; the rest open with "See all".
const TOP_FAQ = ['How much does Proj4D cost?', 'Can AI really create our work programme?', 'Which reports can Proj4D produce?', 'Do I need to install anything?', 'Is our data private?', 'Can our clients follow the project?'];

export function renderLanding({ appOrigin = '', whatsapp = '', businessName = 'Proj4D', contactEmail = '', canonical = '', region = 'intl' } = {}) {
  const app = (p) => `${appOrigin}${p}`;
  const wa = String(whatsapp).replace(/[^\d]/g, '');
  const waLink = wa ? `https://wa.me/${wa}?text=${encodeURIComponent("Hi, I'd like to know more about Proj4D.")}` : '';
  const title = 'Proj4D – AI construction project management: programmes, site reports, costs and quality';
  const desc =
    `Proj4D drafts your work programme with AI, records daily site progress from any phone, controls costs, valuations and variations, tracks quality, RFIs, site instructions and meetings, and gives your clients a portal where they certify, approve, sign and comment. Free ${TRIAL_DAYS}-day trial.`;
  const og = canonical ? `${canonical}/home/og-image.png` : '/home/og-image.png';
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Proj4D',
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web, Android, iOS, Windows, macOS',
    description: desc,
    ...(canonical ? { url: canonical } : {}),
  };
  const faqItems = [...TOP_FAQ.map((q) => FAQ.find((f) => f[0] === q)).filter(Boolean), ...FAQ.filter((f) => !TOP_FAQ.includes(f[0]))].map(([q, a]) => [
    q,
    a,
    q === 'Can AI really create our work programme?' ? 'faq-ai' : '',
  ]);

  return localise(`<!doctype html>
<html lang="en">
<head>
${headTags({ title, desc, canonical, path: '/', og, region })}
<link rel="preload" as="image" href="/home/hero-dashboard.webp" fetchpriority="high" />
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<style>
${CSS}
</style>
</head>
<body>
${navHtml(app)}

<main>
<section class="hero">
  <div class="wrap">
    <span class="pill">${icon('ai')} AI-powered construction project management</span>
    <h1>From drawings to handover, every project on track.</h1>
    <p class="lead">Plan the programme with AI, report from site every day, control costs and quality, and give your client a portal to approve and sign. One app, on any phone.</p>
    <div class="cta-row">
      <a class="btn btn-primary btn-lg" href="${app('/signup')}">Start your ${TRIAL_DAYS}-day free trial</a>
      <a class="btn btn-lg" href="#demo">Book a demo</a>
    </div>
    <ul class="hero-points">
      <li>${icon('check')} No card needed</li>
      <li>${icon('check')} Free plan for small teams</li>
      <li>${icon('check')} Works on any phone</li>
    </ul>
    <div class="hero-shot">
      <div class="frame"><div class="frame-bar"><i></i><i></i><i></i></div><img src="/home/hero-dashboard.webp" width="1800" height="1125" alt="A Proj4D project dashboard: progress against plan, workers on site and the latest daily reports" fetchpriority="high" /></div>
      <div class="phone"><img src="/home/phone-daily-report.webp" width="600" height="1299" alt="The daily report form on a phone" loading="lazy" /></div>
    </div>
    <div class="hero-phone"><div class="phone"><img src="/home/phone-dashboard.webp" width="600" height="1299" alt="A Proj4D project dashboard on a phone" loading="lazy" /></div></div>
  </div>
</section>

<section aria-label="Why Proj4D">
  <div class="wrap benefits">
    <div class="benefit"><span class="ic">${icon('ai')}</span><div><b>Programme in minutes</b><span>Drawings and BOQ in, a linked Gantt programme out.</span></div></div>
    <div class="benefit"><span class="ic">${icon('phone')}</span><div><b>Daily report from site</b><span>Filed from a phone in a few minutes, even on a weak signal.</span></div></div>
    <div class="benefit"><span class="ic">${icon('sign')}</span><div><b>Signed PDF reports</b><span>Your logo, your colours, signed by the right people.</span></div></div>
    <div class="benefit"><span class="ic">${icon('portal')}</span><div><b>Client portal</b><span>Clients follow progress, approve and certify online.</span></div></div>
  </div>
</section>

<section id="features">
  <div class="wrap">
    <div class="section-head">
      <span class="eyebrow">Features</span>
      <h2>One app, from the first drawing to handover</h2>
      <p>Six stages of a project in one place, so nothing lives in a spreadsheet or a WhatsApp group.</p>
    </div>
    <div class="tabs" role="tablist" aria-label="Stages of a project">
      ${STAGES.map((s, i) => `<button type="button" role="tab" id="tab-${s.key}" aria-controls="panel-${s.key}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${icon(s.icon)}${esc(s.name)}</button>`).join('\n      ')}
    </div>
    ${STAGES.map(
      (s, i) => `<div class="panel" role="tabpanel" id="panel-${s.key}" aria-labelledby="tab-${s.key}"${i === 0 ? '' : ' hidden'}>
      <div>
        <span class="chip">${esc(s.plan)}</span>
        <h3>${esc(s.title)}</h3>
        <p>${esc(s.text)}</p>
        ${ticks(s.points.map(esc))}
      </div>
      ${media(s.media)}
    </div>`
    ).join('\n    ')}
  </div>
</section>

<section>
  <div class="wrap highlights">
    <div class="hl-ai">
      <span class="chip">${icon('ai')} AI work programme</span>
      <h3>Your programme, drafted by AI in minutes</h3>
      <p>Upload the drawings and bill of quantities, set your dates and working days, and get a phased, linked programme with the critical path. Edit it, download it, track against it.</p>
      <div class="flow" aria-hidden="true">
        <div class="in">${icon('drawing')}Drawings</div><div class="in">${icon('sheet')}BOQ</div><div class="in">${icon('calendar')}Dates</div>
        ${icon('arrow')}
        <div class="out"><i style="width:40%"></i><i style="width:35%;margin-left:25%"></i><i class="crit" style="width:45%;margin-left:40%"></i><i style="width:30%;margin-left:55%"></i><i class="crit" style="width:35%;margin-left:65%"></i><b>Linked tasks · critical path</b></div>
      </div>
      <a class="more-link" href="#faq-ai" data-open="faq-ai">How the AI programme works ${icon('arrow')}</a>
    </div>
    <div class="hl-site">
      <div>
        <span class="chip">${icon('phone')} On site</span>
        <h3>Made for the phone in the supervisor’s pocket</h3>
        <p>Big buttons, one-tap progress, and the draft is kept on the phone if the signal drops. Install it like an app on Android or iPhone.</p>
      </div>
      <div class="phone"><img src="/home/phone-dashboard.webp" width="600" height="1299" alt="A project dashboard on a phone" loading="lazy" /></div>
    </div>
  </div>
</section>

<section>
  <div class="wrap">
    <div class="section-head"><span class="eyebrow">Who it’s for</span><h2>Everyone on the project, on the same page</h2></div>
    <div class="cards3">
      ${AUDIENCES.map(([ic, t, d, pts]) => `<div class="card"><span class="ic">${icon(ic)}</span><h3>${esc(t)}</h3><p>${esc(d)}</p>${ticks(pts.map(esc))}</div>`).join('\n      ')}
    </div>
  </div>
</section>

<section id="pm-team">
  <div class="wrap">
    <div class="pm-band">
      <span class="ic">${icon('pm')}</span>
      <div>
        <span class="eyebrow">Done-for-you services · per project</span>
        <h2>Short on time or staff? We’ll do the paperwork with you.</h2>
        <p>Our team works inside Proj4D from your site data. Every report and valuation is checked and signed by a named Proj4D reviewer before it goes to your client.</p>
        <ul class="svc-band">
          <li><b>Reports service</b><span>Weekly and monthly client reports, prepared, reviewed and published on time.</span><em>Starter and above</em></li>
          <li><b>Reports + valuations</b><span>Everything in the Reports service, plus the monthly valuation and payment application.</span><em>Professional and above</em></li>
          <li><b>Remote PM team</b><span>Experienced project managers run the project with your site team, with a weekly call.</span><em>Professional and above</em></li>
          <li><b>Owner monitoring</b><span>For building owners, near or far: a weekly progress report with the contractor’s site photos checked for time and place, signed by a Proj4D engineer.</span><em>Priced per project</em></li>
        </ul>
      </div>
      <div class="svc-band-cta">
        <a class="btn btn-ghost" href="/pricing#services">See prices</a>
        <a class="btn btn-ghost" href="?interest=pm_team#demo">Talk to us</a>
      </div>
    </div>
  </div>
</section>

<section id="how">
  <div class="wrap">
    <div class="section-head"><span class="eyebrow">How it works</span><h2>Up and running this week</h2></div>
    <ol class="steps">
      ${STEPS.map(([t, d], i) => `<li><span class="n">${i + 1}</span><h3>${esc(t)}</h3><p>${esc(d)}</p></li>`).join('\n      ')}
    </ol>
  </div>
</section>

<section id="faq">
  <div class="wrap faq-grid">
    <div class="intro">
      <span class="eyebrow">FAQ</span>
      <h2 class="big">Questions, answered</h2>
      <p>The ones we hear most. Billing questions are on the <a href="/pricing#faq">pricing page</a>.</p>
    </div>
    <div>
    ${faqHtml(faqItems, TOP_FAQ.length, 'faq-rest', `See all ${faqItems.length} questions`)}
    </div>
  </div>
</section>

<section id="demo">
  <div class="wrap">
    <div class="closing">
      <div>
        <h2>Try it on your next project</h2>
        <p class="lead">${TRIAL_DAYS} days of every feature, AI included. No card needed. Stay on the Free plan afterwards if it’s enough.</p>
        <a class="btn btn-primary btn-lg" href="${app('/signup')}">Start your ${TRIAL_DAYS}-day free trial</a>
        <div class="alt">
          <span class="small">Already have an account? <a href="${app('/login')}">Log in</a></span>
          ${waLink ? `<a class="btn btn-wa btn-sm" href="${esc(waLink)}" target="_blank" rel="noopener"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1.3-3.9A8 8 0 1112 20a8 8 0 01-3.9-1z"/><path d="M9 9.5c0 2.8 2.7 5.5 5.5 5.5l1-1.5-2-1-1 1c-1-.5-2-1.5-2.5-2.5l1-1-1-2z"/></svg>Chat on WhatsApp</a>` : ''}
          ${contactEmail ? `<span class="small">Email: <a href="mailto:${esc(contactEmail)}">${esc(contactEmail)}</a></span>` : ''}
        </div>
      </div>
      <form class="demo-form" id="demo-form" novalidate>
        <h3>Prefer a walkthrough?</h3>
        <p class="sub">Book a short demo on your own project. We reply within one working day.</p>
        <div class="f"><label for="d-name">Your name *</label><input id="d-name" name="name" autocomplete="name" required maxlength="120" /></div>
        <div class="f"><label for="d-company">Company *</label><input id="d-company" name="company" autocomplete="organization" required maxlength="120" /></div>
        <div class="f"><label for="d-email">Work email *</label><input id="d-email" name="email" type="email" autocomplete="email" required maxlength="160" /></div>
        <div class="f"><label for="d-phone">Phone / WhatsApp</label><input id="d-phone" name="phone" type="tel" autocomplete="tel" maxlength="40" /></div>
        <div class="f"><label for="d-size">Team size</label>
          <select id="d-size" name="team_size"><option value="">Choose…</option><option>1–10 people</option><option>11–50 people</option><option>51–200 people</option><option>200+ people</option></select>
        </div>
        <div class="f"><label for="d-interest">Interested in</label>
          <select id="d-interest" name="interest"><option value="">Choose…</option><option value="plan">A Proj4D plan</option><option value="enterprise">Enterprise</option><option value="pm_team">Done-for-you services</option><option value="owner_monitoring">Owner monitoring</option></select>
        </div>
        <div class="f full"><label for="d-msg">What would you like to see?</label><textarea id="d-msg" name="message" maxlength="2000" rows="2" placeholder="e.g. AI programmes, daily reports and monthly client reports for 4 sites."></textarea></div>
        <div class="hp" aria-hidden="true"><label for="d-web">Website</label><input id="d-web" name="website" tabindex="-1" autocomplete="off" /></div>
        <div class="form-msg" id="form-msg" role="status" aria-live="polite"></div>
        <div class="f full"><button class="btn btn-navy" type="submit">Request a demo</button>
          <span class="small">We’ll only use your details to contact you about Proj4D. See our <a href="${app('/privacy')}">Privacy Policy</a>.</span></div>
      </form>
    </div>
  </div>
</section>
</main>

${footerHtml(app, businessName)}

<script>
(function () {
  ${MENU_JS}
  // Stage tabs (arrow keys move between them).
  var tabs = [].slice.call(document.querySelectorAll('[role=tab]'));
  function pick(t, focus) {
    tabs.forEach(function (x) { var on = x === t; x.setAttribute('aria-selected', on); x.tabIndex = on ? 0 : -1; document.getElementById(x.getAttribute('aria-controls')).hidden = !on; });
    if (focus) t.focus();
    if (t.scrollIntoView && t.parentNode.scrollWidth > t.parentNode.clientWidth) t.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { pick(t); });
    t.addEventListener('keydown', function (e) {
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (d) { e.preventDefault(); pick(tabs[(i + d + tabs.length) % tabs.length], true); }
    });
  });
  // Links to a question open it.
  document.querySelectorAll('[data-open]').forEach(function (a) { a.addEventListener('click', function () { var d = document.getElementById(a.getAttribute('data-open')); if (d) d.open = true; }); });
  var form = document.getElementById('demo-form'), msg = document.getElementById('form-msg');
  // Links such as /?interest=enterprise#demo choose the topic.
  var want = new URLSearchParams(location.search).get('interest');
  if (want && form.interest.querySelector('option[value="' + want.replace(/[^a-z_]/g, '') + '"]')) form.interest.value = want;
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var data = {}; new FormData(form).forEach(function (v, k) { data[k] = String(v).trim(); });
    msg.className = 'form-msg';
    if (!data.name || !data.company || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(data.email)) { msg.textContent = 'Please enter your name, company and a valid email address.'; msg.className = 'form-msg err'; return; }
    var b = form.querySelector('button[type=submit]'); b.disabled = true; b.textContent = 'Sending…';
    fetch('/api/public/demo-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'Something went wrong.'); return j; }); })
      .then(function () { form.reset(); msg.textContent = 'Thank you! We’ll be in touch within one working day to arrange your demo.'; msg.className = 'form-msg ok'; })
      .catch(function (err) { msg.textContent = err.message; msg.className = 'form-msg err'; })
      .finally(function () { b.disabled = false; b.textContent = 'Request a demo'; });
  });
})();
</script>
</body>
</html>`, region);
}

// ------------------------------------------------------------------ Plans & pricing page

const money = (amount, cur) =>
  (cur === 'NGN' ? '₦' : '$') + Number(amount).toLocaleString('en-US', Number.isInteger(amount) || cur === 'NGN' ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const perMonthOfYear = (amount, cur) => money(Math.round((amount / 12) * (cur === 'NGN' ? 1 : 100)) / (cur === 'NGN' ? 1 : 100), cur);

// What each plan adds over the one below it, in a few lines; the full list is in the comparison table.
const PLAN_HEADLINES = {
  free: ['Daily site reports with photos', 'Attendance and materials registers', 'Programme upload and progress tracking', 'Signed PDF reports with your logo'],
  starter: ['AI report summaries and PDF programmes read by AI', 'Weekly client progress reports with AI'],
  professional: ['Cost control, valuations and variations', 'RFIs, instructions, drawings and meetings', 'Monthly, status and milestone reports', 'No Proj4D branding on reports'],
  business: ['Inspections, snags, NCRs and tests', 'Risk register and safety incidents', 'Priority support'],
};

const PRICING_FAQ = [
  ['How does the free trial work?', `Every new company gets ${TRIAL_DAYS} days of every feature, AI included, with no card needed. If you came to us through one of our partners, their link gives you a longer trial. When the trial ends you move to the Free plan automatically unless you choose a paid plan. Nothing is deleted.`],
  ['What do we get on the Free plan?', `Up to ${PLANS.free.members} team members and ${PLANS.free.projects} project${PLANS.free.projects === 1 ? '' : 's'}, for as long as you like, with daily site reports and PDFs, attendance and materials registers, programme upload and progress tracking, and electronic signatures. AI features and the client portal aren’t included, but you can buy AI programme credits and generate a work programme whenever you need one.`],
  ['What is the founding offer?', `Our first ${foundingLimit()} paying companies get the founding price on Professional or Business for their first ${FOUNDING_MONTHS} months, monthly or yearly. It starts with your first payment and also applies if you switch between Professional and Business during those months. Founding companies that pay yearly also get their first set-up package free. After that, your subscription renews at the list price on the same card, and we email you two weeks before. If you paid by bank transfer or USSD, it doesn’t renew: you keep the plan until the end of the period you paid for, then choose it again at the list price.`],
  ['How do I pay?', 'Paid plans are billed through Paystack by card, bank transfer or USSD. Companies based in Nigeria pay in naira; companies outside Nigeria pay in US dollars. You tell us where your company is based when you sign up, and can change it on the Plan & billing page before you subscribe. Prices include VAT.'],
  ['Monthly or yearly?', 'Either. Yearly billing costs the same as 10 months, so you get 2 months free.'],
  ['Do prices include VAT, and can they go up?', 'All prices include VAT. Your naira price is held for at least 12 months: while your subscription renews, it renews at the price you subscribed at. After that we may change prices with at least 30 days’ notice by email.'],
  ['Can I change or cancel my plan?', 'Yes, any time from the Plan & billing page in the app. If you cancel, you keep your plan until the end of the period you’ve paid for, then move to the Free plan. A new plan starts straight away and is charged in full; unused time on the previous plan isn’t refunded.'],
  ['What happens if we go over a plan’s limits?', 'Nothing is deleted. You can’t add more members or projects than your plan allows, and if a team is larger than the plan (for example after the trial), the newest members are paused until you upgrade. If you use up your AI programmes for the month, buy credits to keep generating or wait for the allowance to renew on the 1st.'],
  ['What counts as a team member?', 'Anyone on your company’s team who can log in to Proj4D: admins and members. Invitations that are waiting to be accepted also use a place while they are open. Clients don’t need an account to receive your PDF reports, and client portal users are counted separately.'],
  ['Do client portal users pay?', 'No. Clients, consultants and certifiers you invite to the client portal don’t need a plan of their own and don’t take a place on your team. Your plan sets how many you can invite to each project: 1 client on Starter, up to 10 people on Professional, and unlimited on Business.'],
  ['What can client portal users do?', 'Everyone you invite sees only what you share on that project and can comment on reports. On Starter you invite a client. On Professional and Business you can also invite consultants and certifiers: certifiers certify payment applications and approve variations, consultants answer RFIs, and clients can issue site instructions. On Business, consultants also release hold points, verify fixed snags and raise NCRs.'],
  ['Which plan do I need for cost control or quality?', 'Cost control, variations, payment applications and certificates, RFIs, site instructions, the drawing register and meetings come with Professional. Inspections and hold points, snags, NCRs, tests, the risk register and safety incidents come with Business. You can try them all during the free trial.'],
  ['Are electronic signatures included?', 'Yes. There are two kinds of signing. Your own team signs on every plan, Free included: each person saves their signature once and signs reports, certificates, variations, inspections, minutes and instructions in the app. Your clients, consultants and certifiers sign in the client portal from Professional: they certify payments, approve variations and hold points, and sign off reports. Each signature records who signed, as what and when, and is voided automatically if the document is reopened or changed.'],
  ['What if someone works with several companies?', 'They keep one Proj4D login and switch between companies from the menu. Each company invites them, they accept, and each company’s plan counts them once on its own team. They don’t need a plan of their own, and no company sees another’s projects.'],
  [
    'How many AI programmes can we generate?',
    `Each month your company can generate ${PLANS.starter.programmes_per_month} work programmes with AI on Starter and ${PLANS.professional.programmes_per_month} on Professional and ${PLANS.business.programmes_per_month} on Business. The free trial includes ${TRIAL_PROGRAMMES}. The allowance renews on the 1st of each month; editing and downloading a programme, or a generation that fails, doesn’t count.`,
  ],
  ['Can we pay per programme instead of a monthly plan?', 'Yes. Buy AI programme credits on the Plan & billing page: one at a time or in packs of 5 or 10 (cheaper per programme). Each credit pays for one AI work programme, on any plan including Free, once your plan’s monthly allowance has run out. Credits never expire, and a generation that fails gives its credit back.'],
  ['What is the set-up package?', 'A one-off service per project: we set the project up for you in Proj4D (your programme imported or built with AI, the budget from your BOQ on Professional and Business, and the client portal), then train your team in an online session. Buy it from the project’s More menu and pay online; we call you within one working day to agree the details. Founding companies on a yearly Professional or Business plan get their first set-up package free.'],
  ['Can Proj4D check on my building while I’m away?', 'Yes, with owner monitoring. Your contractor’s site team files daily reports and photos in Proj4D (free for them, on your project). Each photo is checked against the time and place it was taken, and a Proj4D engineer sends you a signed, verified progress report every week, with an early warning when work slows or reports stop. If your contractor already uses Proj4D and invited you to their client portal, you can ask for it there. It is priced per project; talk to us.'],
  ['What are the done-for-you services?', 'Optional services, per project per month, where our team works inside Proj4D from your site data. The Reports service (Starter and above) prepares your weekly and monthly client reports; Reports + valuations (Professional and above) adds the monthly valuation and payment application; the Remote PM team (Professional and above) runs the project with your site team, with a weekly progress call. Every report and valuation is checked and signed by a named Proj4D reviewer, and you choose the days they are due. You request a service from the project, we agree the scope with you, then you pay online. Prices are on the pricing page.'],
  ['Do you offer custom plans?', 'Yes. Enterprise is for large contractors, developers, groups of companies and ministries, departments and agencies (MDAs): everything in Business, with invoice billing, a contract that fits your procurement, a service level agreement, onboarding and training, and a named account manager. Pricing depends on the number of projects and users. Book a demo, choose Enterprise, and we’ll prepare a proposal.'],
];

// The pricing FAQ for each version of the page (see pageRegion): outside Nigeria there's no founding offer (its prices
// are in naira) and payment is by card in US dollars.
const PRICING_FAQ_BY_REGION = {
  ng: {
    'How do I pay?': 'Paid plans are billed in naira through Paystack by card, bank transfer or USSD, monthly or yearly. Card subscriptions renew automatically until you cancel.',
  },
  intl: {
    'What is the founding offer?': null,
    'How do I pay?': 'Paid plans are billed in US dollars by card, monthly or yearly, and renew automatically until you cancel. You choose the country where your company is based when you sign up.',
    'Do prices include VAT, and can they go up?': 'Prices include any VAT that applies. Your price is held for at least 12 months: while your subscription renews, it renews at the price you subscribed at. After that we may change prices with at least 30 days’ notice by email.',
    'What is the set-up package?': 'A one-off service per project: we set the project up for you in Proj4D (your programme imported or built with AI, the budget from your BOQ on Professional and Business, and the client portal), then train your team in an online session. Buy it from the project’s More menu and pay online; we call you within one working day to agree the details.',
  },
};
const pricingFaqFor = (region) => {
  const o = PRICING_FAQ_BY_REGION[region] || {};
  return PRICING_FAQ.filter(([q]) => o[q] !== null).map(([q, a]) => [q, o[q] ?? a]);
};

/** Public plans and pricing page, rendered on each request so it always shows the current prices. */
export function renderPricing({ appOrigin = '', businessName = 'Proj4D', canonical = '', plans, prices, trialDays = TRIAL_DAYS, founding = null, region = 'intl' } = {}) {
  const app = (p) => `${appOrigin}${p}`;
  // One currency per version of the page: naira for visitors in Nigeria, US dollars for everyone else.
  const CUR = region === 'ng' ? 'NGN' : 'USD';
  const CURS = [CUR];
  const cur = CUR.toLowerCase();
  const title = 'Plans and pricing – Proj4D';
  const desc = `Proj4D plans for construction teams: a Free plan, and Starter, Professional and Business plans with AI work programmes, cost control, quality and safety, and client reports. ${region === 'ng' ? 'Pay in naira, monthly or yearly.' : 'Monthly or yearly billing.'} ${trialDays}-day free trial, no card needed.`;
  const og = canonical ? `${canonical}/home/og-image.png` : '/home/og-image.png';
  const limit = (n, word) => (n == null ? `Unlimited ${word}` : n === 1 ? `1 ${word.replace(/s$/, '')}` : `Up to ${n} ${word}`);
  const both = (key, interval) =>
    CURS.map((c) => {
      const a = prices[key]?.[c]?.[interval];
      return a == null ? '' : `<span>${esc(money(a, c))}</span>`;
    }).join('');
  const pmPrice = (plan) => {
    const pm = prices[PM_PRICE_KEYS[plan]] || {};
    return pm[CUR]?.monthly ? money(pm[CUR].monthly, CUR) : 'Ask us';
  };
  const svcPrice = (key) => (prices[key]?.[CUR]?.monthly ? money(prices[key][CUR].monthly, CUR) : 'Ask us');
  const priceAttrs = (key) =>
    CURS
      .flatMap((c) =>
        ['monthly', 'annually'].map((i) => {
          const a = prices[key]?.[c]?.[i];
          return a == null ? '' : `data-${c.toLowerCase()}-${i}="${esc(money(a, c))}" data-${c.toLowerCase()}-${i}-pm="${esc(perMonthOfYear(a, c))}"`;
        })
      )
      .join(' ');

  // Founding offer (while places are left): a note on the cards that have a founding price, per currency and period.
  const fp = founding && founding.places?.left > 0 ? founding.prices || {} : {};
  const foundingNote = (key) => {
    const attrs = CURS
      .flatMap((c) =>
        ['monthly', 'annually'].map((i) => {
          const a = fp[key]?.[c]?.[i];
          if (a == null) return '';
          const text = i === 'annually' ? `Founding offer: ${money(a, c)} for your first year` : `Founding offer: ${money(a, c)} a month for your first ${founding.months} months`;
          return `data-${c.toLowerCase()}-${i}="${esc(text)}"`;
        })
      )
      .filter(Boolean);
    return attrs.length ? `<div class="founding" ${attrs.join(' ')}></div>` : '';
  };
  // The banner quotes naira prices, so it only shows while naira is selected.
  const foundingBanner = region === 'ng' && ['professional', 'business'].some((k) => fp[k]?.NGN?.monthly != null)
    ? `<p class="founding-banner">${icon('check')} <span><b>Founding offer:</b> the first ${founding.places.limit} companies to choose Professional or Business pay ${['professional', 'business']
        .filter((k) => fp[k]?.NGN?.monthly != null)
        .map((k) => `${money(fp[k].NGN.monthly, 'NGN')}`)
        .join(' or ')} a month for their first ${founding.months} months instead of ${['professional', 'business']
        .filter((k) => fp[k]?.NGN?.monthly != null)
        .map((k) => money(prices[k]?.NGN?.monthly ?? 0, 'NGN'))
        .join(' or ')}. ${founding.places.left} ${founding.places.left === 1 ? 'place' : 'places'} left.</span></p>`
    : '';

  const team = (p) => (p.members == null ? 'Unlimited members and projects' : `${limit(p.members, 'members')} · ${p.projects === 1 ? '1 project' : `${p.projects} projects`}`);
  const portal = (p) => (!p.features.client_portal ? '' : p.client_seats == null ? 'Unlimited client portal users' : p.client_seats === 1 ? 'Client portal: 1 client per project' : `Client portal: up to ${p.client_seats} per project`);
  const cards = plans
    .map((p, i) => {
      const free = p.key === 'free';
      const featured = p.key === 'professional';
      const lines = [
        team(p),
        p.programmes_per_month ? `${p.programmes_per_month} AI programmes a month` : '',
        ...(PLAN_HEADLINES[p.key] || []),
        portal(p),
      ].filter(Boolean);
      return `<article class="tier${featured ? ' featured' : ''}">
        ${featured ? '<div class="flag">Most popular</div>' : ''}
        <h2>${esc(p.name)}</h2>
        <p class="blurb">${esc(p.blurb)}</p>
        <div class="price" ${free ? '' : priceAttrs(p.key)}>
          <span class="amount">${esc(money(free ? 0 : prices[p.key]?.[CUR]?.monthly ?? 0, CUR))}</span><span class="per">${free ? 'forever' : 'a month'}</span>
        </div>
        <div class="price-note">${free ? 'No card, no time limit' : '<span class="pm"></span>'}</div>
        ${foundingNote(p.key)}
        <a class="btn${featured ? ' btn-primary' : ''}" href="${app('/signup')}">${free ? 'Start free' : 'Start free trial'}</a>
        <div class="incl">${i === 0 ? 'Includes' : `Everything in ${esc(plans[i - 1].name)}, plus`}</div>
        ${ticks(lines.map(esc))}
      </article>`;
    })
    .join('\n');

  // Comparison table
  const yes = `<span class="yes" aria-label="Included">${icon('check')}</span>`;
  const no = '<span class="no-mark" aria-label="Not included">–</span>';
  const has = (p, f) => (p.features[f] ? yes : no);
  const rows = [
    ['Team', [
      ['Team members', (p) => (p.members == null ? 'Unlimited' : p.members)],
      ['Projects', (p) => (p.projects == null ? 'Unlimited' : p.projects)],
      ['Company accounts with admins and members', () => yes],
      ['One login across several companies (invite and accept)', () => yes],
    ]],
    ['Site reporting and tracking', [
      ['Daily progress reports with photos', () => yes],
      ['Attendance register', () => yes],
      ['Materials register and stock', () => yes],
      ['Programme upload (Excel, CSV, MS Project XML)', () => yes],
      ['Live progress vs plan and dashboard', () => yes],
      ['Reminders and push notifications', () => yes],
      ['Install as an app on phone and computer', () => yes],
    ]],
    ['AI', [
      ['AI report summaries', (p) => has(p, 'summaries')],
      ['AI work programme generator', (p) => (p.features.programmes ? `${p.programmes_per_month} a month` : no)],
      ['Read PDF programmes with AI', (p) => has(p, 'programme_pdf')],
      ['Fill reports from site notes with AI', (p) => has(p, 'notes')],
      ['AI project insights', (p) => has(p, 'insights')],
    ]],
    ['Costs, contracts and payments', [
      ['Budget from your BOQ (Excel, CSV, or PDF read with AI) or programme sections', (p) => has(p, 'costs')],
      ['Costs from site with receipt photos; priced material deliveries', (p) => has(p, 'costs')],
      ['Value of work done, cost to date and forecast final cost', (p) => has(p, 'costs')],
      ['Variations and extensions of time, approved in the portal', (p) => has(p, 'costs')],
      ['Payment applications, valuations and certificates', (p) => has(p, 'costs')],
    ]],
    ['Communication', [
      ['RFIs, answered in the client portal', (p) => has(p, 'comms')],
      ['Site instructions (issued in the portal or recorded on site)', (p) => has(p, 'comms')],
      ['Drawing and document register with transmittals', (p) => has(p, 'comms')],
      ['Meetings: agenda, AI minutes and action tracking', (p) => has(p, 'comms')],
    ]],
    ['Quality and safety', [
      ['Inspections, checklists and hold points', (p) => has(p, 'quality')],
      ['Snag lists, NCRs and test records', (p) => has(p, 'quality')],
      ['Risk register with AI suggestions', (p) => has(p, 'risks')],
      ['Safety incidents and days since a lost-time injury', (p) => has(p, 'risks')],
    ]],
    ['Client reports and sign-off', [
      ['PDF reports with your logo and colours', () => yes],
      ['Your team signs reports and certificates electronically', () => yes],
      ['Comments on reports (your team)', () => yes],
      ['Weekly progress reports', (p) => has(p, 'weekly_reports')],
      ['Monthly progress reports', (p) => has(p, 'progress_reports')],
      ['Project status (WIP) reports', (p) => has(p, 'progress_reports')],
      ['Milestone tracking reports', (p) => has(p, 'progress_reports')],
      ['No Proj4D branding on PDFs', (p) => has(p, 'white_label')],
      ['Client portal (clients per project)', (p) => (p.features.client_portal ? (p.client_seats == null ? 'Unlimited' : p.client_seats) : no)],
      ['Client comments in the portal', (p) => (p.features.client_portal ? yes : no)],
      ['Clients, consultants and certifiers sign in the portal: certify payments, approve variations, answer RFIs', (p) => (p.features.client_portal && p.portal_roles !== false ? yes : no)],
    ]],
    ['Support', [
      ['Email and WhatsApp support', () => yes],
      ['Priority support', (p) => (p.key === 'business' ? yes : no)],
      ['Reports service (optional, per project)', (p) => ((PLANS[p.key]?.rank ?? -1) >= PLANS.starter.rank ? `${svcPrice('svc_reports')} / project / month` : no)],
      ['Reports + valuations (optional, per project)', (p) => ((PLANS[p.key]?.rank ?? -1) >= PLANS.professional.rank ? `${svcPrice('svc_reports_valuations')} / project / month` : no)],
      ['Remote project management team (optional, per project)', (p) => (PM_PRICE_KEYS[p.key] ? `${pmPrice(p.key)} / project / month` : no)],
    ]],
  ];
  // The table opens on a few headline rows; "Show all features" swaps them for the full list.
  const keyRows = [
    ['Team members', (p) => (p.members == null ? 'Unlimited' : p.members)],
    ['Projects', (p) => (p.projects == null ? 'Unlimited' : p.projects)],
    ['AI programmes a month', (p) => (p.features.programmes ? p.programmes_per_month : no)],
    ['Daily reports, attendance and materials', () => yes],
    ['Weekly client reports with AI', (p) => has(p, 'weekly_reports')],
    ['Clients and consultants sign in the portal', (p) => (p.features.client_portal && p.portal_roles !== false ? yes : no)],
    ['Cost control and payment certificates', (p) => has(p, 'costs')],
    ['Quality, safety and risks', (p) => has(p, 'quality')],
  ];
  const cells = (f) => plans.map((p, i) => `<td class="c${i}">${f(p)}</td>`).join('');
  const table = `<table class="compare">
    <thead><tr><th scope="col"><span class="sr">Feature</span></th>${plans.map((p, i) => `<th scope="col" class="c${i}">${esc(p.name)}</th>`).join('')}</tr></thead>
    <tbody class="key">${keyRows.map(([label, f]) => `<tr><th scope="row">${esc(label)}</th>${cells(f)}</tr>`).join('')}</tbody>
    ${rows
      .map(
        ([group, items]) =>
          `<tbody class="full"><tr class="group"><th colspan="${plans.length + 1}" scope="colgroup">${esc(group)}</th></tr>${items
            .map(([label, f]) => `<tr><th scope="row">${esc(label)}</th>${cells(f)}</tr>`)
            .join('')}</tbody>`
      )
      .join('')}
  </table>`;
  const featuredIndex = Math.max(0, plans.findIndex((p) => p.key === 'professional'));
  // On a phone the table shows one plan at a time.
  const planColumnCss = plans.map((_, i) => `.compare-wrap[data-plan="${i}"] .compare .c${i}`).join(', ');
  const PRICING_FAQ_SHOWN = ['How does the free trial work?', 'What do we get on the Free plan?', 'What is the founding offer?', 'How do I pay?', 'Do prices include VAT, and can they go up?', 'Can I change or cancel my plan?', 'What happens if we go over a plan’s limits?', 'Do client portal users pay?', 'Do you offer custom plans?'];
  const faqSrc = pricingFaqFor(region);
  const pricingFaq = [...PRICING_FAQ_SHOWN.map((q) => faqSrc.find((f) => f[0] === q)).filter(Boolean), ...faqSrc.filter((f) => !PRICING_FAQ_SHOWN.includes(f[0]))];

  return localise(`<!doctype html>
<html lang="en">
<head>
${headTags({ title, desc, canonical, path: '/pricing', og, region })}
<style>
${CSS}
.p-hero { background: linear-gradient(180deg, #f4f7fb, #fff); padding: 64px 0 40px; text-align: center; }
.p-hero h1 { font-size: clamp(32px, 4.2vw, 48px); line-height: 1.1; margin: 0 auto; max-width: 16em; }
.p-hero .lead { font-size: 18px; color: var(--ink-2); margin: 14px auto 28px; }
.toggles { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
.seg { display: inline-flex; gap: 2px; padding: 4px; border-radius: 10px; background: #eef1f4; }
.seg button { font: inherit; font-weight: 700; font-size: 14px; color: var(--ink-2); background: none; border: 0; min-height: 36px; padding: 0 16px; border-radius: 8px; cursor: pointer; white-space: nowrap; }
.seg button[aria-pressed="true"] { background: #fff; color: var(--navy); box-shadow: 0 1px 2px rgba(16,24,40,.12); }
.seg .save { font-size: 12px; color: var(--good); margin-left: 4px; }
section.p-plans { padding-top: 0; }
.plans { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 20px; align-items: stretch; }
.tier { position: relative; background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 28px 24px; display: flex; flex-direction: column; }
.tier.featured { border: 2px solid var(--navy); box-shadow: 0 16px 40px -16px rgba(22,50,79,.35); }
.tier .flag { position: absolute; top: -13px; left: 24px; background: var(--navy); color: #fff; font-size: 12px; font-weight: 700; padding: 3px 11px; border-radius: 13px; white-space: nowrap; }
.tier h2 { font-size: 20px; }
.tier .blurb { color: var(--muted); font-size: 14px; line-height: 1.45; margin: 6px 0 18px; min-height: 2.9em; }
.tier .price { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; }
.tier .amount { font-size: 38px; font-weight: 800; color: var(--navy); letter-spacing: -.02em; font-variant-numeric: tabular-nums; line-height: 1.1; }
.tier .per { color: var(--muted); font-weight: 600; font-size: 15px; }
.tier .price-note { min-height: 20px; font-size: 13px; color: var(--muted); margin: 4px 0 0; }
.tier .founding { margin: 10px 0 0; padding: 6px 10px; border-radius: 8px; background: #fff7e0; color: #8a5a00; font-size: 13px; font-weight: 600; }
.tier .founding[hidden] { display: none; }
.tier .btn { width: 100%; margin: 20px 0 22px; }
.tier .incl { font-size: 13px; font-weight: 700; color: var(--navy); margin-bottom: 10px; }
.tier .ticks { font-size: 14px; gap: 9px; }
.tier .ticks .ico { width: 16px; height: 16px; }
.founding-banner { display: flex; gap: 10px; align-items: flex-start; max-width: 860px; margin: 24px auto 0; padding: 12px 16px; border-radius: 12px; background: #fff7e0; border: 1px solid #f2d27a; color: var(--ink); font-size: 15px; }
.founding-banner[hidden] { display: none; }
.founding-banner svg { flex: none; width: 20px; height: 20px; margin-top: 2px; color: #b07a00; }
.enterprise { margin-top: 24px; border-radius: 14px; border: 1px solid var(--line); background: var(--bg); padding: 22px 28px; display: flex; align-items: center; gap: 24px; }
.enterprise .ic { background: #fff; }
.enterprise > div { flex: 1; }
.enterprise h2 { font-size: 18px; }
.enterprise p { margin: 2px 0 0; color: var(--ink-2); font-size: 15px; }
.price-terms { max-width: 760px; margin: 14px auto 0; text-align: center; color: var(--muted); font-size: 14px; }
.pay-logos { display: flex; gap: 10px 28px; justify-content: center; flex-wrap: wrap; margin-top: 22px; font-size: 14px; color: var(--muted); }
.pay-logos span { display: inline-flex; align-items: center; gap: 6px; }
.pay-logos .ico { width: 16px; height: 16px; }
.sec-title { font-size: 30px; }
.sec-sub { color: var(--muted); font-size: 16px; margin: 6px 0 24px; }
.addon-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
.addon { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 24px; display: flex; flex-direction: column; }
.addon .head { display: flex; gap: 12px; align-items: center; }
.addon h3 { font-size: 18px; }
.addon p { margin: 14px 0 16px; color: var(--ink-2); font-size: 14px; line-height: 1.55; }
.addon-prices { list-style: none; margin: auto 0 0; padding: 0; }
.addon-prices li { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; border-top: 1px solid #eef1f4; font-size: 14px; color: var(--muted); }
.addon-prices b { white-space: nowrap; color: var(--ink); }
.addon .more-link { margin-top: 14px; }
[data-only-currency][hidden] { display: none; }
.compare-card { margin-top: 24px; border: 1px solid var(--line); border-radius: 14px; background: #fff; }
table.compare { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 14px; table-layout: fixed; }
#compare-toggle[aria-expanded="true"] .ico { transform: rotate(180deg); }
.compare th, .compare td { padding: 12px 16px; border-bottom: 1px solid #eef1f4; text-align: center; }
.compare thead th { position: sticky; top: 69px; z-index: 2; background: var(--bg); font-size: 15px; color: var(--navy); border-bottom: 1px solid var(--line); }
.compare thead th:first-child { border-top-left-radius: 14px; width: 34%; }
.compare thead th:last-child { border-top-right-radius: 14px; }
.compare tbody th[scope=row] { text-align: left; font-weight: 500; color: var(--ink-2); width: 34%; }
.compare tr.group th { text-align: left; background: #fafbfc; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--navy-2); padding: 10px 16px; }
.compare td { font-weight: 600; color: var(--ink); }
.compare .yes .ico { width: 18px; height: 18px; color: var(--good); stroke-width: 2.6; vertical-align: middle; }
.compare .no-mark { color: #b8c0cc; }
.compare tbody.full { display: none; }
.compare-wrap.open tbody.full { display: table-row-group; }
.compare-wrap.open tbody.key { display: none; }
.compare-foot { padding: 16px; text-align: center; }
.plan-pick { display: none; }
.cta-band { margin-bottom: 96px; border-radius: 20px; background: var(--navy); padding: 44px 48px; display: flex; align-items: center; gap: 16px; }
.cta-band > div { flex: 1; }
.cta-band h2 { color: #fff; font-size: 32px; }
.cta-band p { color: #c9d6e4; font-size: 17px; margin: 10px 0 0; }
@media (max-width: 1100px) {
  .plans { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 28px 20px; }
  .addon-grid { grid-template-columns: 1fr; }
  .cta-band { flex-wrap: wrap; }
  .cta-band > div { flex-basis: 100%; }
}
@media (max-width: 760px) {
  .p-hero { padding: 32px 0 24px; text-align: left; }
  .p-hero h1 { font-size: 32px; }
  .p-hero .lead { font-size: 16px; margin: 10px 0 20px; }
  .toggles { justify-content: flex-start; }
  .plans { grid-template-columns: 1fr; gap: 24px; }
  .tier.featured { order: -1; }
  .tier:first-child { order: 1; }
  .tier .blurb { min-height: 0; }
  .enterprise { flex-direction: column; align-items: stretch; gap: 12px; padding: 20px; }
  .enterprise .ic { display: none; }
  .sec-title { font-size: 24px; }
  .plan-pick { display: flex; margin-top: 14px; }
  .plan-pick button { flex: 1; padding: 0 6px; }
  .compare-card { margin-top: 12px; }
  .compare thead { display: none; }
  .compare th, .compare td { padding: 12px 14px; }
  .compare tbody th[scope=row] { width: auto; }
  table.compare { table-layout: auto; }
  .compare td { display: none; text-align: right; }
  ${planColumnCss} { display: table-cell; }
  .cta-band { padding: 26px; margin-bottom: 56px; }
  .cta-band h2 { font-size: 24px; }
  .cta-band .btn { width: 100%; }
}
</style>
</head>
<body>
${navHtml(app, 'pricing')}
<main>
<section class="p-hero">
  <div class="wrap">
    <span class="eyebrow">Pricing</span>
    <h1>Simple plans that grow with your projects</h1>
    <p class="lead">Every plan starts with a ${trialDays}-day free trial of every feature. No card needed.</p>
    <div class="toggles">
      <div class="seg" role="group" aria-label="Billing period">
        <button type="button" data-interval="monthly" aria-pressed="true">Monthly</button>
        <button type="button" data-interval="annually" aria-pressed="false">Yearly <span class="save">2 months free</span></button>
      </div>
    </div>
  </div>
</section>

<section class="p-plans">
  <div class="wrap">
    <div class="plans">
      ${cards}
    </div>
    ${foundingBanner}
    <article class="enterprise" id="enterprise">
      <span class="ic">${icon('shield')}</span>
      <div>
        <h2>Enterprise</h2>
        <p>For large contractors, developers and government agencies (MDAs): pay by invoice, a contract that fits your procurement, an SLA, onboarding for your teams and a named account manager. Custom pricing.</p>
      </div>
      <a class="btn" href="/?interest=enterprise#demo">Contact us</a>
    </article>
    <div class="pay-logos">${region === 'ng' ? `<span>${icon('shield')} Secure payments by Paystack</span><span>${icon('check')} Card, bank transfer or USSD</span>` : `<span>${icon('shield')} Secure card payments</span><span>${icon('check')} Prices in US dollars</span>`}<span>${icon('check')} Cancel any time</span></div>
    <p class="price-terms">${region === 'ng' ? 'Prices include VAT. Your naira price is held for at least 12 months while your subscription renews.' : 'Prices include any VAT that applies. Your price is held for at least 12 months while your subscription renews.'}</p>
  </div>
</section>

<section id="addons">
  <div class="wrap">
    <h2 class="sec-title">Add-ons</h2>
    <p class="sec-sub">Buy only when you need them.</p>
    <div class="addon-grid">
      <article class="addon">
        <div class="head"><span class="ic">${icon('ai')}</span><h3>AI programme credits</h3></div>
        <p>Pay per AI work programme, on any plan including Free. Used once your plan’s monthly allowance runs out; they never expire.</p>
        <ul class="addon-prices">${[1, 5, 10].map((n) => `<li><span>${n} ${n === 1 ? 'programme' : 'programmes'}</span><b>${both(`credits_${n}`, 'once')}</b></li>`).join('')}</ul>
        <a class="more-link" href="${app('/billing#credits')}">Buy credits ${icon('arrow')}</a>
      </article>
      <article class="addon">
        <div class="head"><span class="ic">${icon('gantt')}</span><h3>Set-up package</h3></div>
        <p>We set a project up for you: programme, budget from your BOQ, client portal, and an online training session for your team.</p>
        <ul class="addon-prices"><li><span>Per project, one-off</span><b>${both('setup', 'once')}</b></li></ul>
        <a class="more-link" href="${app('/signup')}">Start, then buy from a project ${icon('arrow')}</a>
      </article>
    </div>
  </div>
</section>

<section id="services">
  <div class="wrap">
    <h2 class="sec-title">Done-for-you services</h2>
    <p class="sec-sub">Our team prepares the work from your site data; a named Proj4D reviewer checks and signs it. Per project, billed monthly, cancel any time.</p>
    <div class="addon-grid">
      ${[
        ['svc_reports', 'Reports service', 'starter', 'Weekly and monthly client reports from your daily site reports, reviewed, signed and published to your client portal on time.'],
        ['svc_reports_valuations', 'Reports + valuations', 'professional', 'Everything in the Reports service, plus the monthly valuation and payment application, prepared and signed by a Proj4D QS.'],
        [PM_PRICE_KEYS.professional, 'Remote PM team', 'professional', 'Our project managers run the project with your site team: programme updates, report review, client reports and a weekly call.'],
      ]
        .map(
          ([key, name, plan, text]) => `<article class="addon">
        <div class="head"><span class="ic">${icon(key === 'svc_reports_valuations' ? 'gantt' : 'pm')}</span><h3>${esc(name)}</h3></div>
        <p>${esc(text)}</p>
        <ul class="addon-prices"><li><span>${esc(PLANS[plan].name)} and above, per project / month</span><b>${both(key, 'monthly')}</b></li></ul>
        <a class="more-link" href="${key.startsWith('svc') ? app('/signup') : '/?interest=pm_team#demo'}">${key.startsWith('svc') ? 'Start, then request from a project' : 'Talk to us'} ${icon('arrow')}</a>
      </article>`
        )
        .join('\n      ')}
      <article class="addon">
        <div class="head"><span class="ic">${icon('pm')}</span><h3>Owner monitoring</h3></div>
        <p>For building owners, near or far. Your contractor files daily reports and photos in Proj4D, free; we check each photo was taken on site on the day reported, and a Proj4D engineer signs a verified weekly progress report for you.</p>
        <ul class="addon-prices"><li><span>Any plan, or from your contractor’s client portal</span><b>Priced per project</b></li></ul>
        <a class="more-link" href="/?interest=owner_monitoring#demo">Talk to us ${icon('arrow')}</a>
      </article>
    </div>
  </div>
</section>

<section id="compare">
  <div class="wrap">
    <h2 class="sec-title">Compare plans</h2>
    <p class="sec-sub" style="margin-bottom:0">The headline differences. Open the full list for everything in each plan.</p>
    <div class="seg plan-pick" role="group" aria-label="Plan to compare">
      ${plans.map((p, i) => `<button type="button" data-plan="${i}" aria-pressed="${i === featuredIndex}">${esc(p.name === 'Professional' ? 'Pro' : p.name)}</button>`).join('')}
    </div>
    <div class="compare-wrap" data-plan="${featuredIndex}">
      <div class="compare-card">
        ${table}
        <div class="compare-foot"><button type="button" class="btn btn-sm" id="compare-toggle" aria-expanded="false">Show all features ${icon('down')}</button></div>
      </div>
    </div>
  </div>
</section>

<section id="faq">
  <div class="wrap faq-grid">
    <div class="intro">
      <h2 class="sec-title">Billing questions</h2>
      <p>Can’t find your answer? <a href="/home#demo">Talk to us</a>.</p>
    </div>
    <div>
    ${faqHtml(pricingFaq, PRICING_FAQ_SHOWN.filter((q) => faqSrc.some((f) => f[0] === q)).length, 'pfaq-rest', `See all ${pricingFaq.length} questions`)}
    </div>
  </div>
</section>

<section>
  <div class="wrap">
    <div class="cta-band">
      <div><h2>Start free. Choose a plan later.</h2><p>${trialDays} days of every feature, then stay on Free or upgrade.</p></div>
      <a class="btn btn-primary btn-lg" href="${app('/signup')}">Start your free trial</a>
      <a class="btn btn-ghost btn-lg" href="/home#demo">Book a demo</a>
    </div>
  </div>
</section>
</main>
${footerHtml(app, businessName)}
<script>
(function () {
  ${MENU_JS}
  var wrap = document.querySelector('.compare-wrap'), toggle = document.getElementById('compare-toggle');
  toggle.addEventListener('click', function () {
    var open = wrap.classList.toggle('open');
    toggle.setAttribute('aria-expanded', open);
    toggle.firstChild.textContent = open ? 'Show fewer features ' : 'Show all features ';
    if (!open) wrap.scrollIntoView({ block: 'start' });
  });
  document.querySelectorAll('[data-plan]').forEach(function (b) {
    if (b === wrap) return;
    b.addEventListener('click', function () {
      wrap.setAttribute('data-plan', b.dataset.plan);
      document.querySelectorAll('button[data-plan]').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
    });
  });
  var state = { interval: 'monthly', currency: '${cur}' };
  try { var saved = JSON.parse(localStorage.getItem('p4d_pricing') || 'null'); if (saved && saved.interval) state.interval = saved.interval; } catch (e) {}
  function render() {
    document.querySelectorAll('[data-interval]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.interval === state.interval); });
    var yearly = state.interval === 'annually';
    document.querySelectorAll('.tier').forEach(function (card) {
      var price = card.querySelector('.price'), amount = card.querySelector('.amount'), per = card.querySelector('.per'), pm = card.querySelector('.pm');
      var key = 'data-' + state.currency + '-' + state.interval;
      if (!price.hasAttribute(key)) { amount.textContent = '${CUR === 'NGN' ? '₦' : '$'}0'; return; }
      amount.textContent = price.getAttribute(key);
      per.textContent = yearly ? 'a year' : 'a month';
      if (pm) pm.textContent = yearly ? price.getAttribute(key + '-pm') + ' a month, billed yearly' : 'Billed monthly · cancel any time';
      var f = card.querySelector('.founding');
      if (f) { var ft = f.getAttribute(key); f.textContent = ft || ''; f.hidden = !ft; }
    });
    try { localStorage.setItem('p4d_pricing', JSON.stringify(state)); } catch (e) {}
  }
  document.querySelectorAll('[data-interval]').forEach(function (b) { b.addEventListener('click', function () { state.interval = b.dataset.interval; render(); }); });
  render();
})();
</script>
</body>
</html>`, region);
}
