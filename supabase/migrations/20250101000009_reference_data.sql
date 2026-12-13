-- Reference data: roles, permissions, academic structure from the project brief, defaults.
-- Everything here is editable from the admin dashboard.

insert into public.roles (code, name, description, rank) values
  ('super_admin', 'Super Admin', 'Complete platform access', 100),
  ('administrator', 'Administrator', 'Manages content, approvals, users and announcements', 80),
  ('content_manager', 'Content Manager', 'Uploads and maintains resources', 60),
  ('moderator', 'Moderator', 'Moderates academic discussion', 40),
  ('student', 'Student', 'Default role for registered users', 0);

insert into public.permissions (code, description) values
  ('users.view', 'View user accounts'),
  ('users.manage', 'Suspend/activate users, handle deletion requests'),
  ('roles.manage', 'Grant and revoke roles, edit role permissions'),
  ('resources.create', 'Upload resources and edit own drafts'),
  ('resources.view_all', 'View every resource regardless of status'),
  ('resources.manage', 'Edit any resource metadata'),
  ('resources.approve', 'Approve, reject, publish, unpublish, archive resources'),
  ('watermark.manage', 'Apply, remove and regenerate watermarks'),
  ('academic.manage', 'Manage levels, institutions, programs, departments, subjects, categories'),
  ('announcements.manage', 'Create and publish announcements'),
  ('requests.manage', 'Respond to and fulfil resource requests'),
  ('discussion.moderate', 'Delete messages, warn, mute and restrict users'),
  ('discussion.manage', 'Create and lock discussion rooms'),
  ('reports.manage', 'Review resource and message reports'),
  ('admin_lounge.access', 'Read and post in the Admin Lounge'),
  ('admin_lounge.moderate', 'Delete any Admin Lounge message'),
  ('admin_lounge.manage', 'Create admin rooms and manage membership'),
  ('analytics.view', 'View analytics'),
  ('audit.view', 'View audit logs'),
  ('settings.manage', 'Edit platform settings and branding'),
  ('security.view', 'View security events'),
  ('feedback.manage', 'Read contact and feedback messages');

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r cross join public.permissions p where r.code = 'super_admin';

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.code in (
  'users.view', 'users.manage', 'resources.create', 'resources.view_all', 'resources.manage', 'resources.approve',
  'watermark.manage', 'academic.manage', 'announcements.manage', 'requests.manage', 'discussion.moderate',
  'discussion.manage', 'reports.manage', 'admin_lounge.access', 'admin_lounge.moderate', 'analytics.view', 'feedback.manage')
where r.code = 'administrator';

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.code in (
  'resources.create', 'resources.view_all', 'watermark.manage', 'admin_lounge.access')
where r.code = 'content_manager';

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.code in (
  'users.view', 'discussion.moderate', 'reports.manage', 'admin_lounge.access')
where r.code = 'moderator';

-- ---------------------------------------------------------------- academic structure
insert into public.education_levels (name, slug, description, uses_semesters, uses_university, sort_order) values
  ('Matric', 'matric', 'Class 9th and 10th', false, false, 1),
  ('Intermediate', 'intermediate', 'First and Second Year (FA, FSc, ICS, ICom)', false, false, 2),
  ('BS Programs', 'bs', 'Four-year BS degree programs, Semester 1–8', true, true, 3),
  ('ADP', 'adp', 'Associate Degree Programs', true, true, 4);

insert into public.universities (name, slug, short_name, website_url) values
  ('University of the Punjab', 'university-of-the-punjab', 'PU', 'https://pu.edu.pk');

insert into public.semesters (education_level_id, name, slug, number)
select id, 'Class 9', 'class-9', 1 from public.education_levels where slug = 'matric' union all
select id, 'Class 10', 'class-10', 2 from public.education_levels where slug = 'matric' union all
select id, 'First Year', 'first-year', 1 from public.education_levels where slug = 'intermediate' union all
select id, 'Second Year', 'second-year', 2 from public.education_levels where slug = 'intermediate';

insert into public.semesters (education_level_id, name, slug, number)
select l.id, 'Semester ' || n, 'semester-' || n, n
from public.education_levels l cross join generate_series(1, 8) n where l.slug = 'bs';
insert into public.semesters (education_level_id, name, slug, number)
select l.id, 'Semester ' || n, 'semester-' || n, n
from public.education_levels l cross join generate_series(1, 4) n where l.slug = 'adp';

insert into public.degree_programs (education_level_id, name, slug, short_name, duration_terms, sort_order)
select l.id, v.name, v.slug, v.short, 2, v.ord
from public.education_levels l,
     (values ('FA', 'fa', 'FA', 1), ('FSc Pre-Medical', 'fsc-pre-medical', 'FSc', 2),
             ('FSc Pre-Engineering', 'fsc-pre-engineering', 'FSc', 3), ('ICS', 'ics', 'ICS', 4),
             ('ICom', 'icom', 'ICom', 5)) v(name, slug, short, ord)
where l.slug = 'intermediate';

insert into public.degree_programs (education_level_id, name, slug, short_name, duration_terms, sort_order)
select l.id, v.name, v.slug, v.short, 8, v.ord
from public.education_levels l,
     (values ('BS Computer Science', 'bs-computer-science', 'BSCS', 1),
             ('BS Information Technology', 'bs-information-technology', 'BSIT', 2),
             ('BBA', 'bba', 'BBA', 3), ('BS Commerce', 'bs-commerce', 'BCom', 4),
             ('BS Statistics', 'bs-statistics', 'BS Stat', 5), ('BS Mathematics', 'bs-mathematics', 'BS Math', 6),
             ('BS Economics', 'bs-economics', 'BS Eco', 7), ('BS Islamiyat', 'bs-islamiyat', 'BS Isl', 8),
             ('BS Urdu', 'bs-urdu', 'BS Urdu', 9), ('BS English', 'bs-english', 'BS Eng', 10),
             ('BS Zoology', 'bs-zoology', 'BS Zoo', 11)) v(name, slug, short, ord)
where l.slug = 'bs';

insert into public.degree_programs (education_level_id, name, slug, short_name, duration_terms, sort_order)
select l.id, v.name, v.slug, v.short, 4, v.ord
from public.education_levels l,
     (values ('ADP Arts', 'adp-arts', 'ADP Arts', 1), ('ADP Science', 'adp-science', 'ADP Sci', 2),
             ('ADP Commerce', 'adp-commerce', 'ADP Com', 3)) v(name, slug, short, ord)
where l.slug = 'adp';

-- one department per BS program (name without the "BS " prefix)
insert into public.departments (degree_program_id, name, slug, sort_order)
select dp.id, regexp_replace(dp.name, '^BS ', ''), regexp_replace(dp.slug, '^bs-', ''), dp.sort_order
from public.degree_programs dp join public.education_levels l on l.id = dp.education_level_id
where l.slug = 'bs';

insert into public.academic_years (label, start_year)
select y::text, y from generate_series(2018, extract(year from now())::int) y;

insert into public.resource_categories (name, slug, sort_order) values
  ('Notes', 'notes', 1), ('Past Papers', 'past-papers', 2), ('Guess Papers', 'guess-papers', 3),
  ('Model Papers', 'model-papers', 4), ('MCQs', 'mcqs', 5), ('Solved Questions', 'solved-questions', 6),
  ('Books & PDFs', 'books', 7), ('Assignments', 'assignments', 8), ('Handouts', 'handouts', 9),
  ('Lecture Slides', 'lecture-slides', 10), ('Presentations', 'presentations', 11),
  ('Practical Files', 'practical-files', 12), ('Lab Manuals', 'lab-manuals', 13),
  ('Course Outlines', 'course-outlines', 14), ('Syllabi', 'syllabi', 15), ('Pairing Schemes', 'pairing-schemes', 16),
  ('Midterm Papers', 'midterm-papers', 17), ('Final Papers', 'final-papers', 18);

-- ---------------------------------------------------------------- communication defaults
insert into public.discussion_rooms (name, slug, description, sort_order) values
  ('General Academic Questions', 'general', 'Ask subject questions and get guidance from seniors and staff.', 1),
  ('Resource Requests & Suggestions', 'resource-requests', 'Ask for missing notes or papers and suggest resources.', 2),
  ('Matric', 'matric', 'Class 9 and 10 academic questions.', 3),
  ('Intermediate', 'intermediate', 'FA, FSc, ICS and ICom academic questions.', 4),
  ('BS & ADP', 'bs-adp', 'Semester courses, outlines and exam preparation.', 5),
  ('Admissions & Scholarships', 'admissions-scholarships', 'Questions about admissions, merit lists and scholarships.', 6);

insert into public.admin_rooms (name, description, is_default) values
  ('Admin Lounge', 'Private coordination channel for the S&B team.', true),
  ('Content Review', 'Coordinate uploads and approvals.', true);

insert into public.watermark_presets (name, mode, text, font, color, opacity, size, rotation, position, tiled, is_default) values
  ('S&B Diagonal Text', 'text', 'S&B — PU AFFILIATE NETWORK', 'helvetica_bold', '#0B1F3A', 0.12, 40, 45, 'center', false, true),
  ('S&B Tiled', 'text', 'S&B PLATFORM', 'helvetica_bold', '#0B1F3A', 0.08, 22, 30, 'center', true, false),
  ('S&B Footer Mark', 'text', 'S&B — PU Affiliate Network', 'helvetica', '#243B5A', 0.5, 10, 0, 'bottom_center', false, false);

insert into public.platform_settings (key, value, is_public) values
  ('branding', jsonb_build_object(
     'site_name', 'S&B — PU Affiliate Network',
     'identity', 'PU AFFILIATE NETWORK | S&B PLATFORM',
     'tagline', 'Learn Better. Prepare Smarter. Achieve More.',
     'logo_url', null,
     'hero_image_url', 'https://images.unsplash.com/photo-1507842217343-583bb7270b66?auto=format&fit=crop&w=1920&q=70'), true),
  ('contact', jsonb_build_object('email', null, 'phone', null, 'address', null, 'whatsapp', null), true),
  ('social', jsonb_build_object('facebook', null, 'instagram', null, 'youtube', null, 'whatsapp_channel', null), true),
  ('downloads', jsonb_build_object('require_login', false, 'signed_url_seconds', 60), true),
  ('uploads', jsonb_build_object('max_file_mb', 50), false),
  ('about', jsonb_build_object('mission', 'S&B — PU Affiliate Network helps students find organized, reviewed study materials and reliable academic updates in one place.'), true);
