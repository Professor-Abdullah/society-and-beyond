import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BookOpen, CheckCircle2, GraduationCap, Library as LibraryIcon, Search, School } from 'lucide-react';
import { useSettings } from '@/hooks/data';
import { ResourceGrid, useResourceSearch } from '@/components/resources';
import { AnnouncementItem, useAnnouncements } from '@/components/announcements';
import { EmptyState, Spinner } from '@/components/ui';

const LEVEL_CARDS = [
  { to: '/matric', title: 'Matric', icon: School, points: ['Class 9th and 10th', 'Past and model papers', 'Notes and MCQs', 'Pairing schemes', 'Syllabi'] },
  { to: '/intermediate', title: 'Intermediate', icon: BookOpen, points: ['FA, FSc, ICS, ICom', 'First and Second Year', 'Guess and past papers', 'Assignments', 'Notes'] },
  { to: '/bs-programs', title: 'BS Programs', icon: GraduationCap, points: ['Semester 1–8', 'Degree programs', 'Midterm and final papers', 'Handouts and course outlines', 'Assignments'] },
];

const BENEFITS = [
  ['Organized digital library', 'Materials sorted by level, department, semester, subject and resource type.'],
  ['Reviewed academic materials', 'Every upload is checked by the team before students can see it.'],
  ['Exam-focused resources', 'Past papers, guess papers, model papers and solved questions.'],
  ['Student support', 'Ask academic questions and request missing notes or papers.'],
  ['Free access', 'Available resources are free to browse and download.'],
];

export default function Home() {
  const { data: settings } = useSettings();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const recent = useResourceSearch({ sort: 'latest' }, 1, 6);
  const updates = useAnnouncements({ categories: ['date_sheets', 'examination_updates', 'results', 'university_notices', 'merit_lists', 'student_notices'], limit: 4 });
  const opportunities = useAnnouncements({ categories: ['scholarships', 'admissions', 'educational_opportunities'], limit: 4 });
  const hero = settings?.branding.hero_image_url;

  return (
    <>
      <section className="relative isolate overflow-hidden bg-navy-dark">
        {hero && <img src={hero} alt="" aria-hidden className="absolute inset-0 -z-10 h-full w-full object-cover" fetchPriority="high" />}
        <div className="absolute inset-0 -z-10 bg-navy-dark/85" aria-hidden />
        <div className="container-page py-20 text-center sm:py-28">
          {settings?.branding.logo_url && <img src={settings.branding.logo_url} alt="S&B — PU Affiliate Network" className="mx-auto mb-6 h-20 w-auto" />}
          <p className="text-xs font-semibold tracking-[0.25em] text-slate-300">{settings?.branding.identity}</p>
          <h1 className="mx-auto mt-4 max-w-3xl text-4xl leading-tight text-white sm:text-5xl">Learn Better. Prepare Smarter. Achieve More.</h1>
          <p className="mx-auto mt-5 max-w-2xl text-base text-slate-200 sm:text-lg">
            Access organized notes, past papers, assignments, handouts and academic resources for Matric, Intermediate, BS programs and Punjab University affiliated colleges.
          </p>
          <form role="search" className="mx-auto mt-8 flex max-w-xl gap-2" onSubmit={(e) => { e.preventDefault(); nav(`/library${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`); }}>
            <label className="relative flex-1">
              <span className="sr-only">Search study materials</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes, past papers, subjects…" className="input h-12 pl-10 text-base" />
            </label>
            <button className="btn h-12 bg-white px-5 text-navy hover:bg-surface">Search</button>
          </form>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link to="/library" className="btn h-11 bg-white px-5 text-navy hover:bg-surface"><LibraryIcon className="h-4 w-4" aria-hidden /> Explore Study Materials</Link>
            <Link to="/updates" className="btn h-11 border border-white/40 px-5 text-white hover:bg-white/10">Latest Updates</Link>
          </div>
        </div>
      </section>

      <section className="container-page py-14" aria-labelledby="levels">
        <h2 id="levels" className="text-2xl sm:text-3xl">Browse by education level</h2>
        <div className="mt-6 grid gap-5 md:grid-cols-3">
          {LEVEL_CARDS.map(({ to, title, icon: Icon, points }) => (
            <Link key={to} to={to} className="card group p-6 transition-shadow hover:shadow-md">
              <Icon className="h-8 w-8 text-navy" aria-hidden />
              <h3 className="mt-4 text-xl">{title}</h3>
              <ul className="mt-3 space-y-1.5 text-sm">
                {points.map((p) => <li key={p} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-navy-secondary" aria-hidden />{p}</li>)}
              </ul>
              <span className="mt-5 inline-flex items-center gap-1 text-sm font-medium text-navy">Open {title} <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden /></span>
            </Link>
          ))}
        </div>
      </section>

      <section className="bg-surface py-14" aria-labelledby="recent">
        <div className="container-page">
          <div className="flex items-end justify-between gap-4">
            <h2 id="recent" className="text-2xl sm:text-3xl">Recently uploaded resources</h2>
            <Link to="/library" className="text-sm font-medium text-navy underline">View all</Link>
          </div>
          <div className="mt-6">
            {recent.isLoading ? <Spinner /> : recent.data?.rows.length ? <ResourceGrid rows={recent.data.rows} /> : <EmptyState title="No resources published yet" />}
          </div>
        </div>
      </section>

      <section className="container-page grid gap-10 py-14 lg:grid-cols-2">
        <div aria-labelledby="updates">
          <div className="flex items-end justify-between"><h2 id="updates" className="text-2xl">Latest educational updates</h2><Link to="/updates" className="text-sm font-medium text-navy underline">All updates</Link></div>
          <p className="mt-1 text-sm">Examination announcements, date sheets, results and academic notices.</p>
          <div className="mt-4 space-y-3">
            {updates.isLoading ? <Spinner /> : updates.data?.rows.length ? updates.data.rows.map((a) => <AnnouncementItem key={a.id} a={a} />) : <EmptyState title="No updates right now" />}
          </div>
        </div>
        <div aria-labelledby="opps">
          <div className="flex items-end justify-between"><h2 id="opps" className="text-2xl">Scholarships &amp; admissions</h2><Link to="/updates?tab=opportunities" className="text-sm font-medium text-navy underline">View all</Link></div>
          <p className="mt-1 text-sm">Eligibility, deadlines and official application links.</p>
          <div className="mt-4 space-y-3">
            {opportunities.isLoading ? <Spinner /> : opportunities.data?.rows.length ? opportunities.data.rows.map((a) => <AnnouncementItem key={a.id} a={a} />) : <EmptyState title="No open opportunities listed" />}
          </div>
        </div>
      </section>

      <section className="bg-navy py-14 text-slate-200" aria-labelledby="about">
        <div className="container-page grid gap-10 lg:grid-cols-2">
          <div>
            <h2 id="about" className="text-2xl text-white sm:text-3xl">About S&amp;B</h2>
            <p className="mt-4">{settings?.about?.mission ?? 'S&B — PU Affiliate Network is a student-focused academic support network.'}</p>
            <p className="mt-3">It serves University of the Punjab students, students of Punjab University affiliated colleges, BS and ADP students, and Matric and Intermediate students.</p>
            <p className="mt-3">Resources are organized by education level, department or program, semester or class, subject and resource type, so students can find what they need quickly.</p>
            <Link to="/about" className="btn mt-6 bg-white text-navy hover:bg-surface">Learn more</Link>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {BENEFITS.map(([t, d]) => (
              <li key={t} className="rounded-xl border border-white/15 p-4">
                <p className="font-semibold text-white">{t}</p>
                <p className="mt-1 text-sm">{d}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}
