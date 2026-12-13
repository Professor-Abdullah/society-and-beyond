import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  BarChart3, BookOpen, Building2, CheckSquare, ClipboardList, FileStack, FolderTree, GraduationCap, Layers, LayoutDashboard,
  Megaphone, Menu, MessagesSquare, ScrollText, Settings, Shield, ShieldAlert, Stamp, Upload, Users, X, Award, Lock,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { Logo } from '@/components/Logo';
import { NotificationBell } from '@/components/NotificationBell';

export const ADMIN_NAV: { to: string; label: string; icon: typeof Users; perm: string[] }[] = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard, perm: [] },
  { to: '/admin/users', label: 'Users', icon: Users, perm: ['users.view'] },
  { to: '/admin/admins', label: 'Admin Management', icon: Shield, perm: ['roles.manage'] },
  { to: '/admin/library', label: 'Digital Library', icon: BookOpen, perm: ['resources.view_all'] },
  { to: '/admin/upload', label: 'Upload Resources', icon: Upload, perm: ['resources.create', 'resources.manage'] },
  { to: '/admin/approvals', label: 'Pending Approvals', icon: CheckSquare, perm: ['resources.approve'] },
  { to: '/admin/categories', label: 'Resource Categories', icon: FolderTree, perm: ['academic.manage'] },
  { to: '/admin/institutions', label: 'Universities & Colleges', icon: Building2, perm: ['academic.manage'] },
  { to: '/admin/programs', label: 'Departments & Programs', icon: GraduationCap, perm: ['academic.manage'] },
  { to: '/admin/subjects', label: 'Subjects & Semesters', icon: Layers, perm: ['academic.manage'] },
  { to: '/admin/discussion', label: 'Academic Discussion', icon: MessagesSquare, perm: ['discussion.manage', 'discussion.moderate'] },
  { to: '/admin/lounge', label: 'Admin Lounge', icon: Lock, perm: ['admin_lounge.access'] },
  { to: '/admin/requests', label: 'Resource Requests', icon: ClipboardList, perm: ['requests.manage'] },
  { to: '/admin/announcements', label: 'Announcements', icon: Megaphone, perm: ['announcements.manage'] },
  { to: '/admin/scholarships', label: 'Scholarships & Admissions', icon: Award, perm: ['announcements.manage'] },
  { to: '/admin/moderation', label: 'Reports & Moderation', icon: ShieldAlert, perm: ['reports.manage', 'discussion.moderate'] },
  { to: '/admin/watermark', label: 'Watermark Manager', icon: Stamp, perm: ['watermark.manage'] },
  { to: '/admin/analytics', label: 'Analytics', icon: BarChart3, perm: ['analytics.view'] },
  { to: '/admin/audit', label: 'Audit Logs', icon: ScrollText, perm: ['audit.view'] },
  { to: '/admin/settings', label: 'Platform Settings', icon: Settings, perm: ['settings.manage'] },
];

export default function AdminLayout() {
  const { can, profile, roles } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const items = ADMIN_NAV.filter((n) => n.perm.length === 0 || n.perm.some(can));

  const nav = (
    <nav aria-label="Dashboard" className="space-y-0.5 p-3">
      {items.map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to} end={to === '/admin'}
          className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${isActive ? 'bg-white/10 font-medium text-white' : 'text-slate-300 hover:bg-white/5 hover:text-white'}`}>
          <Icon className="h-4 w-4 shrink-0" aria-hidden /> {label}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-surface">
      <aside className="hidden w-64 shrink-0 bg-navy-dark lg:block">
        <div className="sticky top-0 max-h-screen overflow-y-auto">
          <div className="border-b border-white/10 p-4"><Logo light compact /></div>
          {nav}
        </div>
      </aside>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Dashboard menu">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 overflow-y-auto bg-navy-dark">
            <div className="flex items-center justify-between border-b border-white/10 p-4"><Logo light compact /><button onClick={() => setOpen(false)} className="text-white" aria-label="Close menu"><X className="h-5 w-5" /></button></div>
            {nav}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-white px-4">
          <div className="flex items-center gap-2">
            <button className="btn-ghost p-2 lg:hidden" onClick={() => setOpen(true)} aria-label="Open dashboard menu"><Menu className="h-5 w-5" /></button>
            <span className="font-serif text-navy">S&amp;B Dashboard</span>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <NavLink to="/" className="btn-ghost btn-sm"><FileStack className="h-4 w-4" aria-hidden /> View site</NavLink>
            <NotificationBell />
            <span className="hidden text-right sm:block">
              <span className="block font-medium text-navy">{profile?.full_name || profile?.email}</span>
              <span className="block text-xs capitalize">{roles.filter((r) => r !== 'student').map((r) => r.replace('_', ' ')).join(', ')}</span>
            </span>
          </div>
        </header>
        <main id="main" className="min-w-0 flex-1 p-4 sm:p-6"><Outlet /></main>
      </div>
    </div>
  );
}
