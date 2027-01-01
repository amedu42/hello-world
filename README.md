# Proj4D – construction project management

Proj4D is a web app for construction contractors to plan, track and report on their projects. It covers work programmes, daily site
reports, attendance and materials, cost control and payments, RFIs, site instructions and meetings, quality and safety, and client
reports, with a client portal for clients, consultants and certifiers. AI features (Claude) are optional.

- [Features](#features)
- [Plans and billing](#plans-and-billing)
- [Running it locally](#running-it-locally)
- [Configuration](#configuration)
- [Deploying to Render](#deploying-to-render)
- [Data, uploads and backups](#data-uploads-and-backups)
- [Code structure](#code-structure)

## Features

Features marked **Pro** need the Professional or Business plan, and those marked **Business** need the Business plan. Everything
else is on every plan, including Free. During the 14-day trial (30 days through a partner link) every feature is on.

### Programmes and progress
- **Programme upload:** Excel (.xlsx), CSV or MS Project XML. Column headings such as *ID, Task Name, Duration, Start, Finish* are found
  automatically, and summary rows become sections. You can preview, edit and then import. With AI on, PDF programmes and unusual layouts
  are read by AI.
- **AI programme generator:** describe the project and upload drawings or a BOQ, and AI drafts a full work programme. You can edit it,
  then download it as a PDF or MS Project XML. Each plan has a daily limit: 5 on Starter, 20 on Professional and 50 on Business.
- **Auto-calculated progress:** every task's progress is the latest figure entered for it, from a daily report or an
  update made straight from the task list (tap a task's %; shows the task's history, and the person who made an update or a
  project admin can remove it). Figures go by their date; on the same date, the most recent change counts.
  Overall progress is the duration-weighted average, or weighted by a Weight/Value column or a weight you set per task.
- **Project dashboard:** overall progress against the plan for today, an S-curve (actual vs planned), tasks by section with status
  (complete, on track, slipping, behind), the forecast completion date, and panels for attendance, materials, costs, risks and safety,
  and open client comments.
- **Forecast completion:** comes from the programme dates and how far ahead or behind the work is (earned schedule), and includes any
  extensions of time granted.

### Site reporting
- **Daily site report:** activities from the programme with cumulative %, weather, labour, plant, deliveries, visitors, site issues
  (category, severity, action), photos with captions, and notes. Drafts are saved in the browser until you submit. With AI on you can
  **fill the report from site notes** (Pro) and get an **AI summary** on Starter and above (other plans get a template summary).
- **Attendance register** (each morning): a workforce list per project. Each worker is marked present, late (with arrival time) or
  absent (with a reason). There's a day or period register as a PDF, and the evening report's labour is pre-filled from it.
- **Materials register:** stock on site, deliveries, usage by activity, wastage and low-stock warnings. You can download a
  register PDF covering 1 to 92 days.
- **Progress reports**: weekly (Starter and up), monthly, project status (WIP) and milestone reports (Professional and up). AI drafts the narrative from the
  project's figures, notes and photos, and you edit it and publish it to the client portal.

### Costs, contracts and payments (Pro)
- **Budget** from a BOQ (Excel or CSV, or a PDF read with AI) or from programme sections.
- **Costs** recorded from site, with receipt photos. Material deliveries can be priced.
- **Value of work done, cost to date and forecast final cost**, with alerts when costs run ahead of work.
- **Variations and extensions of time:** drafted and submitted by the contractor, then approved or rejected by the certifier in the
  portal (or the decision is recorded in the app), with PDFs.
- **Payment applications, valuations and certificates:** the contractor applies, and a certifier certifies in the portal.
  Retention and amounts due are calculated, and PDFs are signed.

### Communication (Pro)
- **RFIs:** raise, send and track RFIs, answered by a consultant or certifier in the portal, with overdue reminders.
- **Site instructions:** issued in the portal, or recorded by the contractor when given verbally or in writing. Each is
  acknowledged, actioned and closed.
- **Drawing and document register:** revisions, sharing with the portal, and **transmittals** emailed with secure links (valid 90 days).
- **Meetings:** agendas, attendance, AI-drafted minutes from notes, action tracking, and minutes emailed with secure links
  (valid 120 days).

### Quality and safety (Business)
- **Inspections** with checklists and **hold points**. A consultant releases or rejects hold points in the portal, and an inspection
  becomes read-only once signed off.
- **Snag lists**, **non-conformance reports (NCRs)** and **test records**.
- **Risk register** with ratings, owners, actions, review dates and AI-suggested risks.
- **Safety incidents** (near miss up to lost time), with days since the last lost-time injury.

### Client portal (Starter: 1 client; Pro: 10 with roles)
- Invite clients, consultants and certifiers to a project. They have their own login, separate from company users. Starter
  includes 1 client per project with no consultant or certifier roles (the client follows progress and comments on reports; a
  role kept from a higher plan is ignored), Professional includes 10 per project and Business is unlimited. Portal users don't
  count as team members.
- You choose what each project shares: progress against the programme, daily reports, site issues, attendance, materials, quality,
  risks and safety, and variations. Published progress reports are always shared.
- When someone is added to a project's portal, removed from it, or given a different role, the company's other admins are
  emailed (the person who made the change isn't).
- **What portal users can do:**
  - Everyone can comment on reports. On Professional and Business they can also issue site instructions.
  - *Consultants* and *certifiers* also answer RFIs.
  - *Consultants* release hold points.
  - *Certifiers* certify payment applications and approve variations.

### Sign-off and collaboration (all plans)
- **Electronic signatures:** each person saves a signature once (drawn or uploaded) and signs reports, certificates, variations,
  inspections, NCRs, minutes and instructions. Each signature records the signer, their capacity, the time, IP address and device.
  It is voided if the document is reopened or changed.
- **Comments on reports:** threads on daily and progress reports between the team and portal users, with email notifications. The
  team marks client comments *Accepted* or *Noted*. Deleting a comment erases its text.
- **PDFs** carry the company's logo and colours. On Free and Starter they also show "Made with Proj4D"; Pro removes it.

### Push notifications
Each person turns notifications on per device (user menu → **Notifications**) and chooses which types to receive: attendance
and daily report reminders, register and report submitted, high-severity issues, low stock, behind schedule, cost alerts,
risk reminders, quality (hold points and snags), RFIs and meetings, and client portal sharing changes (admins only: what a
project shares in the portal, sent as one notification a minute after someone's last change). Reminders use each person's time zone and working days.

- Push uses standard Web Push. The VAPID keys are generated on first start and kept in `DATA_DIR/vapid.json` (or set
  `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`). Keep the data disk so existing subscriptions stay valid.
- On iPhone and iPad, push works from iOS 16.4 once Proj4D has been added to the home screen.

### Accounts and companies
- **Companies sign up themselves** at `/signup`, and the person who signs up becomes the company admin. Each company sees only its own data.
- **Team and roles:** *global admins* (company role `admin`) create and delete projects, manage the team, billing and company
  settings, and have full access to every project. Everyone else is a *member*, set on the Team page to:
  - *only the projects you choose* (`company_members.project_access = 'selected'`, projects in `member_projects`), with a role
    on each: **project admin** (`member_projects.role = 'admin'`: everything on that project, including cost control, sending
    RFIs, issuing minutes, approvals and sign-offs, and the admin notifications for it) or **project member**; or
  - *all projects, including new ones*, as a project member.

  Project members file daily reports and site records but don't see budgets and cost totals and can't send, issue or approve.
  Only global admins create projects. Per-project checks use `isProjectAdmin(req, projectId)` in `server/auth.js`. A member
  sees, opens and is notified about only their projects, and appears only in those projects' team pickers (RFIs, meetings,
  risk owners). One person can belong to several companies with one login and switch between them.
- **Email confirmation:** new users confirm their email address before using the app. If email isn't set up, they're confirmed
  automatically.
- **Forgot password:** a one-time link that expires after 60 minutes and logs out the user's other sessions.
- **Security:** passwords are hashed with scrypt, sessions are HTTP-only cookies valid for 30 days, and repeated login attempts are
  rate-limited.
- **Platform admin** (the account whose email is `PLATFORM_ADMIN_EMAIL`):
  - lists every company with its usage;
  - suspends or reactivates companies;
  - sets plan prices and gives complimentary plans;
  - handles demo requests and remote PM team requests.

### Public site
- `/` shows the homepage to visitors and sends logged-in users straight to their projects. The homepage is also at `/home`, and
  `/pricing` shows plans and current prices. Both are server-rendered HTML (`server/landing.js`), with screenshots in
  `client/public/home/`.
- **Book a demo** form: requests appear on the Platform admin page, and the owner is alerted by push and email. Spam protection
  is a honeypot field, 5 requests per hour per address and a same-site check.
- **Legal pages:** `/terms` and `/privacy`, filled in from the `LEGAL_*` settings. New companies accept them at sign-up. The text is a
  starting template, not legal advice: have it reviewed for the countries you sell in.
- `robots.txt` and `sitemap.xml` are served.
- **Installable app (PWA):** add to the home screen on a phone or install from Chrome or Edge. The service worker (`client/public/sw.js`)
  caches only the app's code and an offline page, never API data, photos or PDFs.

## Plans and billing

| | Free | Starter | Professional | Business |
|---|---|---|---|---|
| Team members | 3 | 10 | 30 | Unlimited |
| Projects | 1 | 10 | 30 | Unlimited |
| AI summaries, programme generator, PDF programmes | – | ✓ (10 programmes a month) | ✓ (30 a month) | ✓ (fair use, up to 100 a month) |
| Weekly progress reports (AI narrative) | – | ✓ (Proj4D footer) | ✓ | ✓ |
| AI from site notes, insights; monthly, status and milestone reports | – | – | ✓ | ✓ |
| Costs, variations, payments; RFIs, instructions, documents, meetings | – | – | ✓ | ✓ |
| Client portal (users per project) | – | 1 (client only) | 10 | Unlimited |
| No Proj4D branding on PDFs | – | – | ✓ | ✓ |
| Quality, risks and safety | – | – | – | ✓ |

- Plans are defined in `server/plans.js`. Prices are stored in the database and edited by the platform admin; the defaults are
  ₦25,000 / $29, ₦75,000 / $69 and ₦195,000 / $179 a month. Yearly billing costs 10 × the monthly price.
- **Founding offer:** the first 100 companies (`FOUNDING_COMPANIES`) to pay for Professional or Business pay the founding price
  (₦60,000 / ₦150,000 a month; yearly, the list price less 3 months' saving: ₦705,000 / ₦1,815,000) for their first 3 months.
  The lock starts with the first founding payment and also covers switching between the two plans. Before the first renewal
  after the lock, a billing job (every 6 hours) replaces the Paystack subscription with one at the list price, starting on that
  renewal date and charged to the same card, and stops the founding one. A company with no reusable card (paid by bank transfer
  or USSD) has its founding subscription stopped instead: it keeps the plan to the end of the paid period, then chooses it again
  at the list price. Admins are emailed 14 days before. If Paystack refuses, the platform admin is emailed and it is retried. Founding prices are edited with the other
  prices in Platform admin; an empty founding price means none. `PROJ4D_BILLING_JOBS=off` turns the job off.
- **Trial:** every new company gets 14 days of every feature, with no card. Afterwards it moves to Free unless it subscribes.
- **AI programmes:** the allowance is per calendar month (UTC) and renews on the 1st; the trial includes 10 for the whole trial
  (`TRIAL_PROGRAMMES`). A generation that fails is given back. `PROGRAMME_MONTHLY_LIMIT` overrides every plan's allowance.
- **AI cost per company:** every AI call is logged in `ai_usage` with its feature, model, tokens and an estimated cost in US
  dollars at Anthropic's list prices (`server/aiUsage.js`). Platform admin shows the cost per company for each month.
- **Partner links:** in Platform admin → Partner links, create a link such as `/signup?partner=acme`. Companies that sign up
  through it get a longer trial (30 days by default, up to 90) and are counted against the partner (signups, on trial, paying).
- **Payments** go through **Paystack**, by card, bank transfer or USSD, in NGN or USD. Subscriptions renew automatically. A cancelled plan
  runs to the end of the period already paid for. If a renewal fails, the plan is kept for 3 days while Paystack retries.
- **Going over limits** never deletes data: extra members are paused, and records from features the plan no longer includes are
  kept until the company upgrades again.
- **AI programme credits** (`server/addons.js`): one AI work programme each, bought online (Paystack, one-off) one at a time
  or in packs of 5 or 10 (defaults ₦7,000 / $5, ₦30,000 / $20 and ₦50,000 / $35). They work on any plan, including Free
  (buying credits opens the generator), are used only once the monthly or trial allowance has run out, never expire, and a
  failed generation gives its credit back. Generations paid with a credit don't count against the allowance. The platform
  admin edits the prices and can give or take away credits from the companies table.
- **Set-up package** (`server/addons.js`): one-off per project (default ₦100,000 / $100), bought from the project's More
  menu. Once paid, the platform owner is alerted and the platform company's team can open that project until the package is
  marked done on the Platform admin page (the customer is emailed at each step).
- **Enterprise** (contact us): shown under the plans on the pricing page for large contractors and MDAs (invoice billing,
  contract, SLA, onboarding, account manager). "Contact us" opens the homepage demo form with *Interested in: Enterprise*;
  demo requests record what the visitor is interested in, shown on the Platform admin page. Enterprise companies are set up
  by the platform admin (e.g. a complimentary Business plan while invoiced outside Paystack).
- **Remote PM team** (Professional and Business add-on): our project managers work on one project for a monthly fee per project
  (defaults ₦550,000 / $900 on Professional and ₦450,000 / $750 on Business, set by the platform admin). The company requests it
  from the project page, and it is managed on the Platform admin page.

## Running it locally

Requires **Node.js 22.13 or later** (Proj4D uses the built-in `node:sqlite`).

```bash
npm install
cp .env.example .env        # optional: see Configuration
npm run seed                # optional: a demo company and project (log in as demo@example.com / demo-password)
npm run dev                 # web on http://localhost:5173, API on http://localhost:3001
```

Production build:

```bash
npm run build               # builds the React app into dist/
npm start                   # serves the app, homepage and API on http://localhost:3001
```

Things to know:
- **Without email (SMTP):** emails are printed to the server log, which includes password reset links, invitations and
  minutes. New sign-ups are confirmed automatically.
- **Without an Anthropic API key:** AI features are hidden and daily reports get a template summary.
- **Without a Paystack key:** the Plan & billing page shows the plans but asks people to contact you to subscribe.
- A sample programme to upload is in `samples/sample-programme.csv`.
- The homepage images in `client/public/home/` are served from `dist/`, so run `npm run build` after changing them.

## Configuration

Settings are environment variables. Locally they go in `.env` (see `.env.example`); on Render they go in the service's
**Environment** tab. Never commit keys or passwords.

| Setting | What it does |
|---|---|
| `PLATFORM_ADMIN_EMAIL` | Your email as the platform owner. This account gets the Platform admin page and new-signup alerts. |
| `DATA_DIR` | Where the SQLite database and uploads are stored. Default `./data`; `/var/data` on Render. |
| `PORT` | Port to listen on. Default `3001`. |
| `APP_URL` | Public address of the app, used in email links. On Render it's detected automatically; set it for a custom domain. |
| **AI** | |
| `ANTHROPIC_API_KEY` | Turns on the AI features. |
| `CLAUDE_MODEL` | Claude model to use. Default `claude-opus-5-5`. |
| `PROJ4D_AI` | `off` turns AI off even when a key is set. |
| `PROGRAMME_MONTHLY_LIMIT` | Overrides each plan's monthly allowance of AI programmes (and the trial's). |
| **Email** | |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Any SMTP provider (e.g. Resend, Brevo, Mailgun). Port 587 is usual. |
| `MAIL_FROM` | Sender, e.g. `Proj4D <no-reply@yourdomain.com>`. Use a domain you have verified with your email provider. |
| `SIGNUP_ALERT_EMAILS` | Extra addresses (comma-separated) for new-signup alerts. `SIGNUP_ALERTS=off` turns the alerts off. |
| `ALERT_TIMEZONE` | Time zone used for times in signup alerts. Default `Africa/Lagos`. |
| **Payments** | |
| `PAYSTACK_SECRET_KEY` | Paystack secret key (`sk_live_…`, or `sk_test_…` for testing). Turns on subscriptions. |
| **Public site and legal** | |
| `HOMEPAGE_URL` | Canonical address for search engines, link previews and the sitemap. |
| `APP_ORIGIN` | Only if the app is on a different domain from the homepage (e.g. `https://app.proj4d.com`). |
| `CANONICAL_REDIRECT` | `off` stops redirecting the `…onrender.com` address to your custom domain. |
| `CONTACT_WHATSAPP` | Shows a "Chat on WhatsApp" button, e.g. `+234 803 000 0000`. |
| `CONTACT_EMAIL` | Shown under the demo form. Defaults to `LEGAL_CONTACT_EMAIL`. |
| `LEGAL_BUSINESS_NAME`, `LEGAL_CONTACT_EMAIL`, `LEGAL_GOVERNING_LAW`, `LEGAL_EFFECTIVE_DATE` | Shown on the Terms and Privacy pages. |
| **Push and reminders** | |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push keys. Generated automatically if not set. |
| `PROJ4D_REMINDERS` | `off` turns off the reminder clock, e.g. on a second server. |
| `FOUNDING_COMPANIES` | Number of founding places (default 100). `0` closes the founding offer. |
| `PROJ4D_BILLING_JOBS` | `off` turns off the job that moves founding subscriptions to the list price (e.g. on a second server). |
| `PROJ4D_RETENTION` | `off` turns off the daily removal of projects deleted more than 90 days ago (and of unused files). |

The older `SITEPULSE_*` names (`SITEPULSE_AI`, `SITEPULSE_REMINDERS`) are still accepted.

## Deploying to Render

The repo includes `render.yaml`, a Render Blueprint. It sets up a Node web service on the Starter plan with a 1 GB persistent disk at
`/var/data` for the database and uploads. A paid plan is needed for the disk.

1. In the Render dashboard choose **New + → Blueprint**, connect GitHub and pick this repository. Render deploys the default
   branch (`master`).
2. Fill in the settings it asks for. Only `PLATFORM_ADMIN_EMAIL` is needed to start; the rest can be added later.
3. Click **Apply**. The first build takes a few minutes, and the app is then at `https://<service>.onrender.com`.
4. Sign up on the site with your `PLATFORM_ADMIN_EMAIL` to get the Platform admin page.

Every push to `master` redeploys, and the disk keeps its data. Health check: `/healthz`.

### After the first deploy
- **Email:** set the `SMTP_*` settings and `MAIL_FROM`, then send yourself a password reset to check it works.
- **AI:** set `ANTHROPIC_API_KEY`.
- **Payments:**
  1. Set `PAYSTACK_SECRET_KEY`.
  2. In the Paystack dashboard (Settings → API Keys & Webhooks), set the webhook URL to
     `https://<your-domain>/api/billing/paystack/webhook`. Renewals, failed payments and cancellations arrive there.
  3. Check the prices on the Platform admin page. Paystack plans are created automatically the first time someone subscribes
     at each price.
- **Custom domain:** add it under the service's **Settings → Custom Domains**, then set `APP_URL` (and `HOMEPAGE_URL`) to it.
  Requests to the `…onrender.com` address are then redirected there.
- **Legal pages:** set the four `LEGAL_*` settings, and have the Terms and Privacy text reviewed.

### When the app is slow or can't be reached
Search the service's **Logs** for these tags (from `server/slowLog.js`):
- `[slow]`: a request that took over 2 seconds (`SLOW_REQUEST_MS`), or was "closed before answering" because the phone gave up.
- `[stall]`: the server froze for over 0.5 s (`STALL_MS`), so nothing else could answer.
- `[memory]`: memory use over 400 MB (`MEMORY_WARN_MB`). The Starter plan restarts the service at 512 MB.
- `[health]`: an hourly summary of memory use and the longest freeze.
- `[start]`, `[stop]`, `[crash]`: when the server started, why it stopped (a deploy or restart), or that it crashed.

Only the method, the path (never the query string), the status, the time and the size are logged.
A service with a disk is unreachable for a short time during each deploy, between `[stop]` and the next `[start]`.

## Data, uploads and backups

- Everything lives in `DATA_DIR`:
  - `sitepulse.db`: the SQLite database, which is created and migrated automatically on start;
  - `uploads/`: photos, receipts, documents, signatures and logos;
  - `vapid.json`: the push keys.
- **Upload limits:**
  - Photos must be JPEG or PNG (up to 15 MB each) so they can go into PDFs.
  - Logos can be up to 2 MB.
  - Programmes can be up to 25 MB. `.mpp` and `.xls` files must first be exported to `.xlsx`, `.csv` or MS Project XML.
  - Documents can be up to 40 MB.
- **Photo size:** site photos are shrunk in the browser before upload to 1600 pixels on the long side (about 0.3 MB for a
  phone photo). Progress report figures use 1800 pixels, and drawings for the AI programme generator 2400.
- **Storage warning:** Platform admin shows how full the data disk is. The platform admin is emailed and notified when it
  passes 80% (`DISK_WARN_PCT`), 90% and 95%, and warned again if it fills up after space is freed. From 97% full, or
  under 50 MB free, uploads are refused with a clear message so the database always has room; forms without files
  (a daily report with no photos) still save. To add space, increase the disk size on the service's **Disks** tab in Render.
- **Backups:** Render takes daily snapshots of the disk, and you can restore them from the service's **Disks** tab. For your own copy,
  open the service's **Shell** and copy `DATA_DIR` somewhere safe. With the server stopped, a copy of `sitepulse.db` (plus its `-wal`
  file if present) is a complete database backup.
- **Deleted projects** are hidden straight away: from the team, the client portal, emailed links and reminders. The
  project's portal users are emailed that it's no longer in their portal (and again if it's restored). They also stop
  counting toward the plan's project limit. Admins can restore them from **Recently deleted** on the Projects page for
  90 days (a project can't be deleted while our remote PM team is working on it). After 90 days a daily job (`server/retention.js`)
  removes the project for good: every record, the signatures on its documents and every uploaded file it referred to.
  The company's admins are emailed when it's deleted, if it's restored, 7 days before removal (with a link to restore it)
  and when it's removed. Removal always
  waits until the warning went out at least 7 days earlier, so a missed day (server down) moves the removal back rather
  than shortening the notice.
  The same job also removes uploaded files that nothing refers to any more, once they are a week old. `PROJ4D_RETENTION=off`
  turns the job off.
- A closed company's data is deleted within 30 days, as the Privacy Policy says.

## Code structure

```
server/
  index.js          Express app: projects, activities, daily reports, uploads and route wiring
  db.js             SQLite schema, migrations and progress calculations
  auth.js           users, companies, sessions, invitations, password reset, email confirmation
  plans.js          plans, limits and feature checks
  billing.js        Paystack subscriptions, webhook, prices, complimentary plans
  portal.js         client portal (its own login), sharing settings, portal views and actions
  programme.js      programme parsing (xlsx / csv / MS Project XML / AI)
  programmeGen.js   AI programme generator (+ programmePdf.js)
  progressReports.js  weekly / monthly / status / milestone reports and forecasting (+ progressReportPdf.js)
  attendance.js, materials.js           registers (+ attendancePdf.js, materialsPdf.js)
  costs.js, variations.js               budget, costs, valuations, applications, certificates, variations (+ valuationPdf.js, variationPdf.js)
  comms.js, meetings.js, instructions.js  RFIs, documents, transmittals, meetings, site instructions (+ commsPdf.js, meetingPdf.js, instructionsPdf.js)
  quality.js, risks.js                  inspections, snags, NCRs, tests; risks and incidents (+ qualityPdf.js, riskPdf.js)
  retention.js      deleted projects: 90-day restore, then permanent removal of records and files
  comments.js, signatures.js            report comments and electronic signatures
  notifications.js  Web Push and reminders
  mail.js           email (SMTP) and email templates
  ai.js             Claude API calls, with non-AI fallbacks
  pdf.js            daily report PDF and shared PDF helpers
  landing.js        homepage and pricing page (server-rendered HTML)
  demo.js, signupAlerts.js, pmService.js  demo requests, signup alerts, remote PM team
  seed.js           demo data (npm run seed)
client/
  src/pages/        app screens (dashboard, reports, costs, comms, quality, risks, portal, billing, settings…)
  src/components/   shared UI, charts, comments, signatures
  public/           manifest, service worker, icons, homepage images
render.yaml         Render Blueprint
```
