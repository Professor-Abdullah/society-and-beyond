import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { Layout } from '@/components/Layout';
import { RequireAuth, RequireStaff } from '@/components/Guards';
import { Spinner, EmptyState } from '@/components/ui';

const Home = lazy(() => import('@/pages/public/Home'));
const Library = lazy(() => import('@/pages/public/Library'));
const ResourceDetail = lazy(() => import('@/pages/public/ResourceDetail'));
const LevelPage = lazy(() => import('@/pages/public/LevelPage'));
const DepartmentsPage = lazy(() => import('@/pages/public/Departments').then((m) => ({ default: m.DepartmentsPage })));
const DepartmentDetail = lazy(() => import('@/pages/public/Departments').then((m) => ({ default: m.DepartmentDetail })));
const UpdatesPage = lazy(() => import('@/pages/public/Updates').then((m) => ({ default: m.UpdatesPage })));
const UpdateDetail = lazy(() => import('@/pages/public/Updates').then((m) => ({ default: m.UpdateDetail })));
const AboutPage = lazy(() => import('@/pages/public/StaticPages').then((m) => ({ default: m.AboutPage })));
const ContactPage = lazy(() => import('@/pages/public/StaticPages').then((m) => ({ default: m.ContactPage })));
const PrivacyPage = lazy(() => import('@/pages/public/StaticPages').then((m) => ({ default: m.PrivacyPage })));
const TermsPage = lazy(() => import('@/pages/public/StaticPages').then((m) => ({ default: m.TermsPage })));
const GuidelinesPage = lazy(() => import('@/pages/public/StaticPages').then((m) => ({ default: m.GuidelinesPage })));
const LoginPage = lazy(() => import('@/pages/auth/AuthPages').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('@/pages/auth/AuthPages').then((m) => ({ default: m.RegisterPage })));
const ForgotPasswordPage = lazy(() => import('@/pages/auth/AuthPages').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('@/pages/auth/AuthPages').then((m) => ({ default: m.ResetPasswordPage })));
const AccountPage = lazy(() => import('@/pages/student/Account'));
const NotificationsPage = lazy(() => import('@/pages/student/Notifications'));
const RequestsPage = lazy(() => import('@/pages/student/Requests'));
const DiscussionPage = lazy(() => import('@/pages/student/Discussion'));

const AdminLayout = lazy(() => import('@/pages/admin/AdminLayout'));
const Overview = lazy(() => import('@/pages/admin/Overview'));
const UsersAdmin = lazy(() => import('@/pages/admin/Users'));
const AdminsPage = lazy(() => import('@/pages/admin/Admins'));
const LibraryAdmin = lazy(() => import('@/pages/admin/LibraryAdmin'));
const UploadResource = lazy(() => import('@/pages/admin/UploadResource'));
const Approvals = lazy(() => import('@/pages/admin/Approvals'));
const CategoriesAdmin = lazy(() => import('@/pages/admin/AcademicAdmin').then((m) => ({ default: m.CategoriesAdmin })));
const InstitutionsAdmin = lazy(() => import('@/pages/admin/AcademicAdmin').then((m) => ({ default: m.InstitutionsAdmin })));
const ProgramsAdmin = lazy(() => import('@/pages/admin/AcademicAdmin').then((m) => ({ default: m.ProgramsAdmin })));
const SubjectsAdmin = lazy(() => import('@/pages/admin/AcademicAdmin').then((m) => ({ default: m.SubjectsAdmin })));
const DiscussionAdmin = lazy(() => import('@/pages/admin/SystemAdmin').then((m) => ({ default: m.DiscussionAdmin })));
const AnalyticsPage = lazy(() => import('@/pages/admin/SystemAdmin').then((m) => ({ default: m.AnalyticsPage })));
const AuditPage = lazy(() => import('@/pages/admin/SystemAdmin').then((m) => ({ default: m.AuditPage })));
const SettingsPage = lazy(() => import('@/pages/admin/SystemAdmin').then((m) => ({ default: m.SettingsPage })));
const AdminLounge = lazy(() => import('@/pages/admin/AdminLounge'));
const RequestsAdmin = lazy(() => import('@/pages/admin/RequestsAdmin'));
const AnnouncementsAdmin = lazy(() => import('@/pages/admin/AnnouncementsAdmin'));
const ModerationAdmin = lazy(() => import('@/pages/admin/ModerationAdmin'));
const WatermarkManager = lazy(() => import('@/pages/admin/WatermarkManager'));

const authed = (el: React.ReactNode) => <RequireAuth>{el}</RequireAuth>;

export default function App() {
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="matric" element={<LevelPage slugs={['matric']} title="Matric" intro="Class 9th and 10th: past and model papers, notes, MCQs, pairing schemes and syllabi." />} />
          <Route path="intermediate" element={<LevelPage slugs={['intermediate']} title="Intermediate" intro="FA, FSc Pre-Medical, FSc Pre-Engineering, ICS and ICom — First and Second Year notes, guess papers, past papers and assignments." />} />
          <Route path="bs-programs" element={<LevelPage slugs={['bs', 'adp']} title="BS & ADP Programs" intro="Semester 1–8 resources: midterm and final papers, handouts, course outlines and assignments for degree programs." />} />
          <Route path="departments" element={<DepartmentsPage />} />
          <Route path="departments/:slug" element={<DepartmentDetail />} />
          <Route path="library" element={<Library />} />
          <Route path="resources/:slug" element={<ResourceDetail />} />
          <Route path="updates" element={<UpdatesPage />} />
          <Route path="updates/:slug" element={<UpdateDetail />} />
          <Route path="about" element={<AboutPage />} />
          <Route path="contact" element={<ContactPage />} />
          <Route path="privacy" element={<PrivacyPage />} />
          <Route path="terms" element={<TermsPage />} />
          <Route path="guidelines" element={<GuidelinesPage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="register" element={<RegisterPage />} />
          <Route path="forgot-password" element={<ForgotPasswordPage />} />
          <Route path="reset-password" element={<ResetPasswordPage />} />
          <Route path="account" element={authed(<AccountPage />)} />
          <Route path="notifications" element={authed(<NotificationsPage />)} />
          <Route path="requests" element={authed(<RequestsPage />)} />
          <Route path="discussion" element={authed(<DiscussionPage />)} />
          <Route path="*" element={<div className="container-page py-20"><EmptyState title="Page not found" /></div>} />
        </Route>
        <Route path="admin" element={<RequireStaff><AdminLayout /></RequireStaff>}>
          <Route index element={<Overview />} />
          <Route path="users" element={<UsersAdmin />} />
          <Route path="admins" element={<AdminsPage />} />
          <Route path="library" element={<LibraryAdmin />} />
          <Route path="upload" element={<UploadResource />} />
          <Route path="approvals" element={<Approvals />} />
          <Route path="categories" element={<CategoriesAdmin />} />
          <Route path="institutions" element={<InstitutionsAdmin />} />
          <Route path="programs" element={<ProgramsAdmin />} />
          <Route path="subjects" element={<SubjectsAdmin />} />
          <Route path="discussion" element={<DiscussionAdmin />} />
          <Route path="lounge" element={<AdminLounge />} />
          <Route path="requests" element={<RequestsAdmin />} />
          <Route path="announcements" element={<AnnouncementsAdmin />} />
          <Route path="scholarships" element={<AnnouncementsAdmin opportunities />} />
          <Route path="moderation" element={<ModerationAdmin />} />
          <Route path="watermark" element={<WatermarkManager />} />
          <Route path="analytics" element={<AnalyticsPage />} />
          <Route path="audit" element={<AuditPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
