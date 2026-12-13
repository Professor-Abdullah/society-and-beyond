import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LogOut, Menu, MessagesSquare, User, X, LayoutDashboard, FileQuestion } from 'lucide-react';
import { Logo } from './Logo';
import { NotificationBell } from './NotificationBell';
import { useAuth } from '@/context/AuthContext';
import { useSettings } from '@/hooks/data';
import { supabaseConfigured } from '@/lib/supabase';
import { safeExternalUrl } from '@/lib/format';

const NAV = [
  { to: '/', label: 'Home', end: true },
  { to: '/matric', label: 'Matric' },
  { to: '/intermediate', label: 'Intermediate' },
  { to: '/bs-programs', label: 'BS Programs' },
  { to: '/departments', label: 'Departments' },
  { to: '/library', label: 'Digital Library' },
  { to: '/updates', label: 'Updates' },
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
];

function Header() {
  const { user, isStaff, signOut, profile } = useAuth();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => { setOpen(false); setMenu(false); }, [loc.pathname]);

  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `rounded-md px-2.5 py-2 text-sm font-medium transition-colors ${isActive ? 'bg-surface text-navy' : 'text-slatetext hover:text-navy'}`;

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50 focus:rounded focus:bg-navy focus:px-3 focus:py-2 focus:text-white">Skip to content</a>
      <div className="container-page flex h-16 items-center justify-between gap-4">
        <Logo />
        <nav className="hidden items-center gap-0.5 xl:flex" aria-label="Main">
          {NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={linkCls}>{n.label}</NavLink>)}
        </nav>
        <div className="flex items-center gap-1">
          {user ? (
            <>
              <NotificationBell />
              <div className="relative">
                <button className="btn-secondary" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-haspopup="menu">
                  <User className="h-4 w-4" aria-hidden />
                  <span className="hidden max-w-[8rem] truncate sm:inline">{profile?.full_name || 'Account'}</span>
                </button>
                {menu && (
                  <div role="menu" className="card absolute right-0 mt-2 w-56 p-1">
                    {isStaff && <MenuLink to="/admin" icon={<LayoutDashboard className="h-4 w-4" />} label="Dashboard" />}
                    <MenuLink to="/account" icon={<User className="h-4 w-4" />} label="My account" />
                    <MenuLink to="/discussion" icon={<MessagesSquare className="h-4 w-4" />} label="Academic Discussion" />
                    <MenuLink to="/requests" icon={<FileQuestion className="h-4 w-4" />} label="Resource requests" />
                    <button role="menuitem" className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-navy hover:bg-surface"
                      onClick={async () => { await signOut(); nav('/'); }}>
                      <LogOut className="h-4 w-4" aria-hidden /> Sign out
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <Link to="/login" className="btn-primary">Dashboard / Login</Link>
          )}
          <button className="btn-ghost p-2 xl:hidden" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Toggle menu">
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>
      {open && (
        <nav className="border-t border-line bg-white xl:hidden" aria-label="Mobile">
          <div className="container-page grid gap-1 py-3 sm:grid-cols-2">
            {NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={linkCls}>{n.label}</NavLink>)}
            {user && <NavLink to="/discussion" className={linkCls}>Academic Discussion</NavLink>}
            {isStaff && <NavLink to="/admin" className={linkCls}>Dashboard</NavLink>}
          </div>
        </nav>
      )}
    </header>
  );
}

function MenuLink({ to, icon, label }: { to: string; icon: React.ReactNode; label: string }) {
  return (
    <Link role="menuitem" to={to} className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-navy hover:bg-surface">
      <span aria-hidden>{icon}</span>{label}
    </Link>
  );
}

function Footer() {
  const { data } = useSettings();
  const social = Object.entries(data?.social ?? {}).filter(([, v]) => safeExternalUrl(v));
  return (
    <footer className="mt-16 bg-navy-dark text-slate-300">
      <div className="container-page grid gap-10 py-12 md:grid-cols-4">
        <div className="md:col-span-2">
          <Logo light />
          <p className="mt-4 max-w-md text-sm">{data?.branding.tagline}</p>
          <p className="mt-3 max-w-md text-xs text-slate-400">
            S&amp;B — PU Affiliate Network is an independent student support platform. It is not an official channel of any university or board.
          </p>
        </div>
        <div>
          <h2 className="font-sans text-sm font-semibold uppercase tracking-wider text-white">Platform</h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li><Link className="hover:text-white" to="/about">About</Link></li>
            <li><Link className="hover:text-white" to="/contact">Contact</Link></li>
            <li><Link className="hover:text-white" to="/library">Digital Library</Link></li>
            <li><Link className="hover:text-white" to="/updates">Updates</Link></li>
          </ul>
        </div>
        <div>
          <h2 className="font-sans text-sm font-semibold uppercase tracking-wider text-white">Policies</h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li><Link className="hover:text-white" to="/privacy">Privacy Policy</Link></li>
            <li><Link className="hover:text-white" to="/terms">Terms of Use</Link></li>
            <li><Link className="hover:text-white" to="/guidelines">Academic Guidelines</Link></li>
          </ul>
          {social.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-3 text-sm">
              {social.map(([k, v]) => (
                <li key={k}><a className="capitalize hover:text-white" href={v!} target="_blank" rel="noopener noreferrer">{k.replace(/_/g, ' ')}</a></li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="border-t border-white/10">
        <p className="container-page py-4 text-xs text-slate-400">© {new Date().getFullYear()} S&amp;B — PU Affiliate Network. All rights reserved.</p>
      </div>
    </footer>
  );
}

export function Layout() {
  return (
    <div className="flex min-h-screen flex-col">
      {!supabaseConfigured && (
        <div className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">
          Supabase is not configured. Copy <code>.env.example</code> to <code>.env</code> and set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.
        </div>
      )}
      <Header />
      <main id="main" className="flex-1"><Outlet /></main>
      <Footer />
    </div>
  );
}
