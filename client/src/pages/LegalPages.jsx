// Terms of Service and Privacy Policy. Business details come from server settings (LEGAL_* variables).
// This is a starting template, not legal advice: have it reviewed for the countries you sell in.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Spinner } from '../components/ui.jsx';

function useLegal() {
  const [d, setD] = useState(null);
  useEffect(() => {
    api.get('/api/auth/legal').then(setD).catch(() => setD({ business_name: '[Your business name]', contact_email: '[contact email]', governing_law: '[country / state]', effective_date: '[date]' }));
  }, []);
  return d;
}

function LegalShell({ title, d, children }) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  return (
    <div className="legal-wrap">
      <article className="legal card">
        <a href="/home" className="legal-back">← Proj4D</a>
        <h1>{title}</h1>
        {d ? (
          <>
            <p className="muted">Effective {d.effective_date} · {d.business_name}</p>
            {children}
          </>
        ) : (
          <Spinner label="Loading…" />
        )}
      </article>
      <LegalFooter />
    </div>
  );
}

export function LegalFooter() {
  return (
    <footer className="legal-footer">
      <Link to="/terms">Terms of Service</Link>
      <span aria-hidden="true">·</span>
      <Link to="/privacy">Privacy Policy</Link>
    </footer>
  );
}

const Mail = ({ d }) => <a href={`mailto:${d.contact_email}`}>{d.contact_email}</a>;

export function TermsPage() {
  const d = useLegal();
  return (
    <LegalShell title="Terms of Service" d={d}>
      {d && (
        <>
          <p>
            These terms are an agreement between {d.business_name} ("we", "us") and the company that registers a Proj4D account ("Customer", "you"). By creating an
            account or using Proj4D, you agree to them on behalf of your company. If you don't agree, don't use the service.
          </p>

          <h2>1. The service</h2>
          <p>
            Proj4D is a web application for managing construction projects. Depending on the plan, it lets you import or generate work programmes; record daily site
            reports (activities, progress, weather, resources, deliveries, visitors, issues and photos), attendance and materials; control costs, variations,
            payment applications and certificates; manage RFIs, site instructions, drawings, transmittals and meetings; record inspections, hold points, snags,
            non-conformances, tests, risks and safety incidents; share a project with clients through the client portal; comment on and electronically sign
            documents; and produce PDF reports. Optional AI features help fill in reports, write summaries and progress reports, read programmes and bills of
            quantities, draft meeting minutes and suggest risks.
          </p>
          <p>
            Proj4D is a tool for recording and sharing project information. We are not a party to your construction contracts, and we do not act as your
            contract administrator, certifier, engineer or safety adviser.
          </p>

          <h2>2. Accounts</h2>
          <ul>
            <li>The person who signs up becomes the company admin and confirms they are authorised to accept these terms for the company.</li>
            <li>Company admins decide who in the company has access and are responsible for their users' activity.</li>
            <li>
              One person can belong to more than one company with a single login. A company can invite someone who already has an account; they join only once
              they accept, and that company's admin can remove them at any time without affecting their other companies.
            </li>
            <li>
              Inside each company, a person acts for that company: what they enter there is that company's Customer Data, and that company's admins are responsible
              for their activity there.
            </li>
            <li>Keep passwords confidential and tell us promptly at <Mail d={d} /> if you suspect unauthorised access.</li>
            <li>You must provide accurate information and be at least 18 years old.</li>
          </ul>

          <h2>3. Your data</h2>
          <p>
            You own everything your company puts into Proj4D ("Customer Data"). You give us permission to store, process, back up and display Customer Data only as
            needed to provide, secure and support the service, including sending it to the service providers listed in our <Link to="/privacy">Privacy Policy</Link>.
            Customer Data includes what your client portal users add to your projects, such as comments, answers, certifications and instructions. You are
            responsible for having the right to upload Customer Data, including photos, drawings and documents, and the names and details of people (such as
            visitors, meeting attendees and people involved in safety incidents) that appear in your records.
          </p>

          <h2>4. Client portal and people outside your company</h2>
          <ul>
            <li>
              You decide who to invite to a project's client portal (for example your client, consultants and certifiers), what role each has and what is shared
              with them. You are responsible for inviting the right people, keeping the list up to date and removing access when it is no longer needed.
            </li>
            <li>
              Portal users can see what you share, comment on reports and, depending on their role, certify payment applications, approve or reject variations,
              answer RFIs, release hold points and issue site instructions. These actions are recorded for you and your client; whether they are binding is
              decided by your contract with them, not by Proj4D.
            </li>
            <li>
              When you send meeting invitations, minutes, transmittals or other documents from Proj4D, they are emailed on your behalf with links that expire
              after a set time. Only send them to people entitled to receive them.
            </li>
          </ul>

          <h2>5. Electronic signatures</h2>
          <ul>
            <li>
              Each person can save a signature (drawn or uploaded) and add it to documents in the app or the client portal. Each signature records who signed,
              in what capacity, when and from which device. If a signed document is reopened or changed, its signatures are voided and the document must be signed
              again.
            </li>
            <li>
              A signature can only be added by the logged-in person it belongs to. Keep your login private: anyone using it can sign as you. We confirm a
              signer's email address and login, not their legal identity.
            </li>
            <li>
              Whether an electronic signature is acceptable for a particular document is a matter for you, the other parties and your contract and local law.
              Where a wet-ink or certified digital signature is required, use one.
            </li>
          </ul>

          <h2>6. Acceptable use</h2>
          <p>You must not:</p>
          <ul>
            <li>try to access another company's data or bypass security or usage limits;</li>
            <li>use access you have through one company to pass its data to another company without the first company's permission;</li>
            <li>upload malware, or content that is unlawful or infringes someone else's rights;</li>
            <li>use the service to send spam or to harm the service or other customers;</li>
            <li>resell or provide the service to third parties unless we agree in writing.</li>
          </ul>

          <h2>7. AI features, calculations and your records</h2>
          <p>
            AI-generated content (summaries, progress report text, form entries filled from notes, activities read from programmes, BOQ lines, draft minutes, risk
            suggestions and insights) can be incomplete or wrong. Review it before relying on it or sending it to anyone.
          </p>
          <p>
            Figures that Proj4D calculates, such as progress, forecast completion dates, value of work done, forecast final cost, valuations, retention and amounts
            due, and days since a lost-time injury, depend on the information entered and are estimates to help you manage the project. Check them before using them
            in an application, certificate or claim.
          </p>
          <p>
            Proj4D does not replace professional judgement, contract administration, or the safety, quality and statutory records you are required to keep. In
            particular, recording a safety incident in Proj4D does not report it to any authority; you remain responsible for any notifications the law requires.
          </p>

          <h2>8. Plans, trial and payment</h2>
          <ul>
            <li>Proj4D has a Free plan and paid plans. What each plan includes and its price are shown on the Plan &amp; billing page when you subscribe.</li>
            <li>New companies get a 14-day free trial of all features, or a longer trial when they sign up through a partner’s link. No card is needed. When the trial ends, the company moves to the Free plan unless it subscribes.</li>
            <li>Paid plans are billed in advance, monthly or yearly, through our payment provider Paystack, and <b>renew automatically</b> at the end of each period until cancelled.</li>
            <li>You can cancel at any time from the Plan &amp; billing page. You keep the paid plan until the end of the period already paid for; payments already made are not refunded except where the law requires.</li>
            <li>When you change to a different paid plan, the new plan starts immediately and is charged in full; unused time on the previous plan is not refunded.</li>
            <li>If a renewal payment fails we retry for a few days, then move the company to the Free plan. If the company is over the Free plan's limits, nothing is deleted: extra members are paused until the plan is upgraded.</li>
            <li>If you move to a plan that doesn't include a feature you have used (for example cost control or quality), its records are kept but can't be opened or changed until you move to a plan that includes it again. Ask us if you need an export first.</li>
            <li>
              Prices include any VAT that applies. You pay in the currency we show for the country where your company is based, which you choose when you sign up and must
              give accurately. Changing the country later does not change the currency you pay in; contact us if it should.
            </li>
            <li>
              We hold the price of your subscription for at least 12 months from your first payment at that price: while it renews, it renews at that price. After that we
              may change prices for future billing periods with at least 30 days' notice.
            </li>
            <li>
              A <b>founding price</b>, where offered, applies for a limited period from your first payment at that price (shown when you subscribe, for example 12 months). After
              that period your subscription renews at the list price shown when you subscribed; if you paid by a method that does not renew automatically (such as a bank transfer), it does not renew, and you keep the plan
              until the end of the period you paid for, then choose it again at the list price. This is part of the offer you accept, not a later price change; we remind you by
              email about two weeks before the first renewal at the list price, and you can cancel or change plan before then.
            </li>
            <li>
              <b>AI programme credits</b> are bought as one-off payments, not a subscription, and do not renew. Each credit pays for one AI work programme for your
              company, on any plan including Free, and is used only after your plan's monthly allowance of AI programmes has run out. Credits do not expire while your
              account is open, and if a generation fails its credit is returned. Price changes do not affect credits you have already bought. Credits cannot be exchanged
              for cash or moved to another company, are not refunded except where the law requires, and end when the account is closed.
            </li>
            <li>
              The <b>set-up package</b> is a one-off service for one project, paid in advance online (or free where an offer includes it, such as the first set-up package for a founding company on a yearly plan). After payment we contact you, normally within one working day,
              to agree what we will set up and to book your team's online training. While the set-up is open, our team can work on that project (and only that
              project) in your account; that access ends when we mark the set-up complete. You remain responsible for checking what we set up, such as the
              programme and the budget, before relying on it. If you cancel before we start work, we refund the payment in full; once work has started, it is not
              refunded except where the law requires.
            </li>
            <li>
              Professional and Business customers can add our remote project management team to a project for a monthly fee per project. We agree the scope with you before it starts; it
              renews monthly until cancelled, and while it runs our team can work on that project (and only that project) in your account.
            </li>
          </ul>

          <h2>9. Availability and backups</h2>
          <p>
            We aim to keep Proj4D available and to back up data, but the service is provided without a guarantee of uninterrupted availability. We recommend you
            download PDF copies of reports you need for your records.
          </p>

          <h2>10. Suspension and termination</h2>
          <ul>
            <li>You may stop using Proj4D at any time and ask us to close your account by emailing <Mail d={d} />.</li>
            <li>We may suspend or close an account that breaches these terms or puts the service or other customers at risk, with notice where reasonable.</li>
            <li>After closure you have 30 days to ask for an export of your data; after that we delete it, as described in the Privacy Policy.</li>
            <li>
              A deleted project can be restored by your company's admins for 90 days. After that, it and everything in it are permanently deleted
              and can't be recovered. Download any PDFs you need to keep before deleting a project.
            </li>
          </ul>

          <h2>11. Disclaimers</h2>
          <p>
            Except as stated in these terms, the service is provided "as is" and we make no other warranties, including fitness for a particular purpose, to the extent
            the law allows.
          </p>

          <h2>12. Limitation of liability</h2>
          <p>
            To the extent the law allows, neither party is liable for indirect or consequential losses (including lost profits, delay costs or liquidated damages), and
            our total liability in any 12-month period is limited to the fees you paid us in that period. Nothing in these terms limits liability that cannot be limited
            by law.
          </p>

          <h2>13. Changes to these terms</h2>
          <p>We may update these terms. We'll give notice of material changes by email or in the app at least 30 days before they take effect.</p>

          <h2>14. Governing law</h2>
          <p>These terms are governed by the laws of {d.governing_law}, and its courts have jurisdiction over disputes.</p>

          <h2>15. Contact</h2>
          <p>{d.business_name} · <Mail d={d} /></p>
        </>
      )}
    </LegalShell>
  );
}

export function PrivacyPage() {
  const d = useLegal();
  return (
    <LegalShell title="Privacy Policy" d={d}>
      {d && (
        <>
          <p>
            This policy explains what personal data Proj4D handles, why, and your choices. {d.business_name} operates Proj4D. For the project data a customer
            company enters, that company decides what is collected and why, and we process it on the company's behalf.
          </p>

          <h2>1. What we collect</h2>
          <ul>
            <li><b>Account details:</b> your name, work email, the companies you belong to and your role in each, and a securely hashed version of your password (we never store the password itself).</li>
            <li>
              <b>Company memberships:</b> when a company invites someone who already has an account, we record the invitation (who sent it, when and with which
              role) and whether it was accepted. Each company sees your name, email, role and last login on its own team. It is not told which other companies you
              belong to; it may only see that you have an account elsewhere, for example when choosing how to reset your password.
            </li>
            <li>
              <b>Project content your company enters:</b> projects, uploaded programmes (read to create the activity list; the uploaded file itself is not kept), documents uploaded to the
              AI programme generator (drawings, bills of quantities and similar, kept with the project until you remove them or delete the project), daily
              reports, weather, labour and equipment, deliveries, the names and organisations of site visitors, site issues, notes and site photos (which may show people).
            </li>
            <li>
              <b>Photo time and location (owner monitoring):</b> on projects where the owner monitoring service is running, when a photo is added to a daily
              report we record the time and place the photo was taken (read from the photo file) and, if you allow your browser to share it, your device's
              location and its accuracy at the time of upload. We also keep the project's site location. We use this only to check that site photos were taken
              at the site on the day reported, and the results are shared with the project owner in verified progress reports and the client portal. The
              contractor company agrees to this before the service starts and confirms that it will tell its site staff, and invitations to the project say so
              too. You can refuse to share your device's location when your browser asks. On other projects we don't record photo or device locations.
            </li>
            <li><b>Technical data:</b> a login session cookie, your IP address (used to protect sign-in from abuse and recorded in our hosting provider's logs), and the date of your last login.</li>
            <li>
              <b>Signup checks:</b> when a company signs up, we keep with its account a random identifier that our signup page stores in your browser, a
              scrambled (hashed) form of the IP address used, the company's email domain and the admin's email address. We use these only to spot the same
              person or business starting more than one free trial. A possible match is reviewed by a member of our team; nothing is decided automatically. If
              we find a repeat trial, we may end the new trial, and the company moves to the Free plan with its data kept. Contact us if you think we got it wrong.
            </li>
            <li><b>On your device:</b> an unfinished daily report may be saved in your browser's local storage until you submit it. It is not sent to us until then.</li>
            <li>
              <b>Costs, contracts and payments:</b> budgets and bills of quantities, costs with supplier names and receipt photos, variations, payment applications,
              valuations and certificates.
            </li>
            <li>
              <b>Communication records:</b> RFIs and answers, site instructions, drawings and documents with their revisions, transmittals, and meetings with
              agendas, minutes and actions. For people outside the company who receive these (for example meeting attendees and transmittal recipients) we store
              their name, email address, company, attendance and when they opened the link we emailed them.
            </li>
            <li>
              <b>Quality and safety records:</b> inspections, checklists and hold points, snags, non-conformances, tests, risks and safety incidents. Incident records
              can include the names of the people involved and the nature of any injury, which is health information. Companies should record only what they need
              for their safety records and legal duties, and limit who can see it.
            </li>
            <li>
              <b>Client portal:</b> when a company invites a client, consultant or certifier to follow a project, we store their name, email address, organisation,
              role, a hashed password and when they last logged in or viewed the project. Portal users see only the projects they were invited to, and only what the
              company chooses to share. What they add (comments, answers to RFIs, certifications, approvals and instructions) is recorded with their name and the
              time, and becomes part of that company's project records.
            </li>
            <li>
              <b>Comments:</b> comments and replies on reports, with the author's name, role, organisation and the time. Everyone on the project who can see the
              report sees its comments. When you delete a comment, its text is erased; the thread shows that a comment was deleted, so replies to it still make sense.
            </li>
            <li>
              <b>Electronic signatures:</b> the signature image you save, your position, and for each document you sign a copy of the signature with your name, the
              capacity you signed in, your organisation, the time, your IP address and your browser or device type. These records show who signed and when, and
              are kept with the document (marked void if the document is reopened or changed). You can replace or delete your saved signature at any time;
              that doesn't change documents you have already signed.
            </li>
            <li>
              <b>Purchases and add-ons:</b> for AI programme credits, a record of each purchase (amount, currency, date and payment reference), each credit used
              (with the programme generation it paid for), each credit returned after a failed generation, and any credits we add or remove, with the reason. For a
              set-up package, the project, the name, email address and phone number of the person who requested it, the notes they give us, our team's progress
              notes, and the payment details above.
            </li>
            <li><b>Notifications:</b> if you turn notifications on, we store your device's push address and your notification settings (types, reminder times, working days and time zone). You can turn them off at any time on the Notifications page or in your device settings.</li>
          </ul>

          <h2>2. How we use it</h2>
          <ul>
            <li>to provide the service: logging in, storing and showing your projects and reports, and producing PDFs;</li>
            <li>to keep it secure and fair: separating each company's data, limiting repeated login attempts, spotting repeated free trials and investigating misuse;</li>
            <li>to check the time and place of site photos on projects where the owner has asked us to verify the contractor's progress, and to report the results to that owner;</li>
            <li>to contact you about your account, for example confirming your email address, a welcome email with tips for getting started, password reset emails and important service notices;</li>
            <li>
              to send emails a company asks Proj4D to send for a project, for example portal invitations, comment and reply notifications, meeting invitations and
              minutes, transmittals, RFIs and instructions. These are sent on that company's behalf;
            </li>
            <li>to keep a reliable record of who signed, certified, approved or instructed what, and when;</li>
            <li>to count your plan's monthly AI allowance, keep your credit balance, and provide the add-ons you buy, such as calling you to arrange a set-up package;</li>
            <li>to support you when you ask for help;</li>
            <li>
              to understand how Proj4D is used and improve it, for example by counting the reports a company files and whether they are published on time. We
              look at these counts for companies as a whole, not the content of reports, and only our own team sees them.
            </li>
          </ul>
          <p>We do not sell personal data or use it for advertising.</p>
          <p>
            If your company adds our remote project management team to a project, the members of our team can view and work on that project's data (and only that
            project) for as long as the service runs. Their access ends automatically when it stops. The same applies while we carry out a set-up package: our team
            can open that project until the set-up is marked complete.
          </p>

          <h2>3. Cookies</h2>
          <p>
            We use two cookies, both needed for the service: one keeps you logged in (it expires after 30 days or when you log out), and one remembers which
            prices and currency to show you (it expires after 1 year). We also keep a few small items in your browser's local storage: unfinished daily reports,
            whether you have dismissed the notifications prompt, a partner code if you arrived through a partner's link, and the signup identifier described in
            section 1. We don't use analytics or advertising cookies.
          </p>

          <h2>4. Service providers</h2>
          <p>We share data only with providers that help us run Proj4D:</p>
          <ul>
            <li><b>Render</b> (hosting): stores the application database and photos.</li>
            <li>
              <b>Paystack</b> (payments): when an admin subscribes or buys AI programme credits or a set-up package, Paystack receives their email address and collects the payment details on its own
              secure pages. We never see or store full card numbers; we keep what was bought (the plan, credits or set-up package), amounts, dates and payment references.
            </li>
            <li><b>Email delivery provider</b>: sends account emails and the project emails described above.</li>
            <li><b>Browser push services</b> (Google, Apple or Mozilla, depending on your device): deliver the notifications you turn on. They receive the notification in encrypted form.</li>
            <li>
              <b>Anthropic</b> (AI features{d.ai_enabled ? '' : ', when enabled'}): when you use AI features, the relevant content (such as report details, typed site
              notes, a programme file, drawings and a BOQ for programme generation, the figures, notes and photos for a progress report, a meeting's notes, attendees
              and actions for draft minutes, or a project summary for risk suggestions) is sent to Anthropic's Claude API to produce the result. Anthropic processes it under its commercial terms; see
              anthropic.com/legal for how it handles API data.
            </li>
          </ul>
          <p>These providers may process data outside your country. We may also disclose data where required by law.</p>

          <h2>5. How long we keep it</h2>
          <p>
            We keep account and project data while your company's account is active. When a company deletes a project, it is hidden
            straight away and the company's admins can restore it for 90 days. After that, the project and everything in it (reports,
            photos, documents, costs, comments, signatures and every other file) are permanently deleted. When an account is closed, we delete its data within 30 days (backups are
            overwritten on their normal cycle). A company admin can remove a user from their company at any time. If that person belongs to no other company and has
            no open invitations, their account is deleted; otherwise it stays for their other companies.
          </p>
          <p>
            When a person is removed from a company or a client portal, the records they created there (reports, comments, approvals, certifications and
            signatures) stay with the project, because they form part of the company's project history. Records of payments and credits are kept for as long as
            the law requires us to keep financial records, even after an account is closed. Links emailed to people outside the company (for
            example meeting minutes and transmittals) stop working after a set period (currently 120 and 90 days).
          </p>
          <p>
            The signup checks described in section 1 are kept with the company's account and deleted with it. Photo time and location records stay with the
            daily report they belong to and are deleted with it.
          </p>

          <h2>6. Security</h2>
          <p>
            Data is sent over encrypted connections (HTTPS), passwords are hashed, sessions can be ended by logging out or changing your password, and each company's
            data is checked on every request so other companies cannot see it. No system is perfectly secure; tell us at <Mail d={d} /> if you find a problem.
          </p>

          <h2>7. Your rights</h2>
          <p>
            Depending on where you live, you may have the right to access, correct, export or delete your personal data, or to object to some processing. Each company's
            admin can correct or remove the users on their team directly. For anything else, email <Mail d={d} />. If your request concerns a company's project data, for example as a
            client portal user, meeting attendee or a person named in an incident record, we may refer it to that company, which decides how its project records are
            kept. You may also complain to your local data protection authority.
          </p>

          <h2>8. Children</h2>
          <p>Proj4D is a business tool and is not intended for anyone under 18.</p>

          <h2>9. Changes</h2>
          <p>We'll update this page when our practices change and notify account admins of material changes.</p>

          <h2>10. Contact</h2>
          <p>{d.business_name} · <Mail d={d} /></p>
        </>
      )}
    </LegalShell>
  );
}
