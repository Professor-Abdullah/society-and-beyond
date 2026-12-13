import { useState } from 'react';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { supabase, friendlyError } from '@/lib/supabase';
import { useSettings } from '@/hooks/data';
import { useAuth } from '@/context/AuthContext';
import { ErrorBox, Field, PageHeader } from '@/components/ui';

export function AboutPage() {
  const { data } = useSettings();
  return (
    <div className="container-page max-w-4xl py-10">
      <PageHeader title="About S&B — PU Affiliate Network" />
      <div className="space-y-4 leading-relaxed">
        <p>{data?.about?.mission ?? 'S&B — PU Affiliate Network is a student-focused academic support network.'}</p>
        <h2 className="pt-4 text-xl">Who we serve</h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>University of the Punjab students</li>
          <li>Students of Punjab University affiliated colleges</li>
          <li>BS and ADP students</li>
          <li>Matric and Intermediate students</li>
        </ul>
        <h2 className="pt-4 text-xl">How resources are organized</h2>
        <p>Each resource is classified by education level, university or board, college, degree program, department, semester or class, subject and resource type. Students can browse along this structure or search and filter the Digital Library.</p>
        <h2 className="pt-4 text-xl">How materials are reviewed</h2>
        <p>Content managers upload materials as drafts. An administrator reviews each item before it is published. Students can report incorrect materials from any resource page, and the team follows up on every report.</p>
        <h2 className="pt-4 text-xl">Independence</h2>
        <p>S&amp;B is an independent student support platform. It is not an official channel of the University of the Punjab, any affiliated college or any examination board. Always confirm dates, results and notices with the official source linked in each update.</p>
      </div>
    </div>
  );
}

const contactSchema = z.object({
  name: z.string().trim().min(2, 'Please enter your name').max(120),
  email: z.string().trim().email('Enter a valid email address').max(200),
  kind: z.enum(['contact', 'feedback', 'suggestion']),
  subject: z.string().trim().min(3, 'Subject is too short').max(200),
  message: z.string().trim().min(10, 'Message must be at least 10 characters').max(4000),
});

export function ContactPage() {
  const { data } = useSettings();
  const { profile } = useAuth();
  const [form, setForm] = useState({ name: profile?.full_name ?? '', email: profile?.email ?? '', kind: 'contact', subject: '', message: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const c = data?.contact;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = contactSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({}); setBusy(true); setErr(null);
    const { error } = await supabase.from('feedback_messages').insert(parsed.data);
    setBusy(false);
    if (error) return setErr(friendlyError(error));
    setSent(true);
  };
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="container-page grid max-w-5xl gap-10 py-10 md:grid-cols-3">
      <div className="md:col-span-2">
        <PageHeader title="Contact" description="Questions, feedback or suggestions about academic resources. For missing notes or papers you can also submit a resource request." />
        {sent ? (
          <div className="card p-6"><h2 className="text-xl">Message sent</h2><p className="mt-2 text-sm">Thank you. The S&amp;B team will reply by email.</p></div>
        ) : (
          <form onSubmit={submit} className="card space-y-4 p-6" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" required error={errors.name}>{(id, d) => <input id={id} aria-describedby={d} className="input" value={form.name} onChange={set('name')} autoComplete="name" />}</Field>
              <Field label="Email" required error={errors.email}>{(id, d) => <input id={id} aria-describedby={d} className="input" type="email" value={form.email} onChange={set('email')} autoComplete="email" />}</Field>
            </div>
            <Field label="Type">{(id) => (
              <select id={id} className="input" value={form.kind} onChange={set('kind')}>
                <option value="contact">General question</option><option value="feedback">Feedback</option><option value="suggestion">Resource suggestion</option>
              </select>)}</Field>
            <Field label="Subject" required error={errors.subject}>{(id, d) => <input id={id} aria-describedby={d} className="input" value={form.subject} onChange={set('subject')} />}</Field>
            <Field label="Message" required error={errors.message}>{(id, d) => <textarea id={id} aria-describedby={d} className="input" rows={6} value={form.message} onChange={set('message')} />}</Field>
            <ErrorBox error={err} />
            <button className="btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send message'}</button>
          </form>
        )}
      </div>
      <aside className="card h-fit p-6 text-sm">
        <h2 className="text-lg">Other ways to reach us</h2>
        <ul className="mt-3 space-y-2">
          {c?.email && <li>Email: <a className="underline" href={`mailto:${c.email}`}>{c.email}</a></li>}
          {c?.phone && <li>Phone: {c.phone}</li>}
          {c?.address && <li>{c.address}</li>}
          <li><Link className="underline" to="/requests">Request a resource</Link></li>
          <li><Link className="underline" to="/discussion">Academic Discussion</Link></li>
        </ul>
      </aside>
    </div>
  );
}

function Legal({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="container-page max-w-3xl py-10">
      <PageHeader title={title} />
      <div className="space-y-4 leading-relaxed [&_h2]:pt-4 [&_h2]:text-xl [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-6">{children}</div>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <Legal title="Privacy Policy">
      <p>This policy explains what S&amp;B — PU Affiliate Network collects and how it is used.</p>
      <h2>Information we collect</h2>
      <ul>
        <li>Account details you provide: name, email, profile picture and optional academic details (level, institution, program, department, semester).</li>
        <li>Activity needed to run the service: bookmarks, recently viewed resources, downloads, resource requests, discussion posts and reports.</li>
        <li>Security records: moderation actions, rate-limit events and administrative audit logs.</li>
      </ul>
      <h2>How we use it</h2>
      <ul>
        <li>To provide personalized history, bookmarks and relevant notifications.</li>
        <li>To review and moderate academic discussions and keep the platform safe.</li>
        <li>To produce aggregate statistics (for example total downloads). We do not sell personal data.</li>
      </ul>
      <h2>Who can see your information</h2>
      <p>Other students see only your display name and profile picture next to discussion posts. Your email and academic details are visible to you and to authorized staff with user-management permission.</p>
      <h2>Retention</h2>
      <p>Read notifications are removed after 180 days and routine security logs after 12 months. Moderation and audit records are kept while needed to protect the platform.</p>
      <h2>Your choices</h2>
      <ul>
        <li>Edit your profile and notification preferences in <Link className="underline" to="/account">My account</Link>.</li>
        <li>Download a copy of your data from your account page.</li>
        <li>Request account deletion from your account page. Your posts remain but are no longer linked to you.</li>
      </ul>
    </Legal>
  );
}

export function TermsPage() {
  return (
    <Legal title="Terms of Use">
      <p>By using S&amp;B — PU Affiliate Network you agree to these terms.</p>
      <h2>Academic use only</h2>
      <p>Resources are provided for personal study. Do not resell or redistribute materials, and do not remove the S&amp;B watermark from published files.</p>
      <h2>Accounts</h2>
      <p>Keep your password secure. You are responsible for activity on your account. Accounts that break these terms or the Academic Guidelines may be muted, restricted or suspended.</p>
      <h2>Accuracy</h2>
      <p>Materials are reviewed, but errors can happen. Examination dates, results and admission information must be confirmed with the official source.</p>
      <h2>No official affiliation</h2>
      <p>S&amp;B is an independent student platform and does not represent any university, college or board.</p>
      <h2>Copyright concerns</h2>
      <p>If you own material published here and want it removed, use the report option on the resource page or the <Link className="underline" to="/contact">contact form</Link>.</p>
    </Legal>
  );
}

export function GuidelinesPage() {
  return (
    <Legal title="Academic Discussion Guidelines">
      <p>The Open Academic Discussion is for learning. Keep every post useful to other students.</p>
      <h2>Allowed</h2>
      <ul>
        <li>Academic questions and subject guidance</li>
        <li>Requests for missing notes or past papers</li>
        <li>Suggestions of academic resources, feedback, and reports of incorrect materials</li>
        <li>Relevant academic information such as exam schedules (with an official source)</li>
      </ul>
      <h2>Not allowed</h2>
      <ul>
        <li>Off-topic chat, entertainment, sports, quotes or general social posts</li>
        <li>Spam, repeated posts, advertising or links to unrelated groups</li>
        <li>Harassment, abusive language, or sharing anyone’s personal information</li>
        <li>Sharing leaked exam papers or encouraging cheating</li>
      </ul>
      <h2>Moderation</h2>
      <p>Moderators may delete posts, issue warnings, mute accounts (1 hour, 24 hours, 7 days or a custom period), restrict posting, or suspend accounts. Muted users can still read discussions. Every action is recorded with a reason.</p>
    </Legal>
  );
}
