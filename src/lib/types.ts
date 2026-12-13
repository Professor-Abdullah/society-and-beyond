export interface Named { id: string; name: string; slug: string; is_active?: boolean }

export interface EducationLevel extends Named { description: string | null; uses_semesters: boolean; uses_university: boolean; sort_order: number }
export interface DegreeProgram extends Named { education_level_id: string; short_name: string | null; duration_terms: number | null }
export interface Department extends Named { degree_program_id: string | null; description: string | null }
export interface Semester extends Named { education_level_id: string; number: number }
export interface Subject extends Named { education_level_id: string | null; department_id: string | null; semester_id: string | null; code: string | null }
export interface College extends Named { university_id: string | null; city: string | null; is_affiliated: boolean }
export interface AcademicYear { id: string; label: string; start_year: number }

export type ResourceStatus = 'draft' | 'pending_review' | 'approved' | 'rejected' | 'published' | 'unpublished' | 'archived';

export interface Resource {
  id: string; slug: string; title: string; description: string | null; keywords: string | null;
  education_level_id: string | null; board_id: string | null; university_id: string | null; college_id: string | null;
  degree_program_id: string | null; department_id: string | null; semester_id: string | null; subject_id: string | null;
  category_id: string; academic_year_id: string | null; status: ResourceStatus;
  uploaded_by: string | null; reviewed_by: string | null; reviewed_at: string | null; rejection_reason: string | null;
  revision_notes: string | null; published_at: string | null; original_file_id: string | null; published_file_id: string | null;
  file_format: string | null; file_size_bytes: number | null; view_count: number; download_count: number; created_at: string;
  subject?: { name: string } | null; department?: { name: string } | null; semester?: { name: string } | null;
  category?: { name: string; slug: string } | null; academic_year?: { label: string } | null; education_level?: { name: string } | null;
  college?: { name: string } | null;
}

export const RESOURCE_CARD_SELECT =
  'id, slug, title, description, status, file_format, file_size_bytes, view_count, download_count, published_at, created_at, ' +
  'subject:subjects(name), department:departments(name), semester:semesters(name), category:resource_categories(name, slug), ' +
  'academic_year:academic_years(label), education_level:education_levels(name), college:colleges(name)';

export interface Announcement {
  id: string; slug: string; title: string; summary: string | null; body: string; category: string; status: string;
  is_pinned: boolean; publish_at: string | null; expires_at: string | null; external_url: string | null;
  eligibility: string | null; deadline: string | null; institution: string | null;
  target_education_level_id: string | null; target_department_id: string | null; created_at: string;
}

export const ANNOUNCEMENT_CATEGORIES: Record<string, string> = {
  date_sheets: 'Date Sheets',
  examination_updates: 'Examination Updates',
  results: 'Results',
  university_notices: 'University Notices',
  admissions: 'Admissions',
  scholarships: 'Scholarships',
  merit_lists: 'Merit Lists',
  educational_opportunities: 'Educational Opportunities',
  student_notices: 'Important Student Notices',
};

export interface Notification { id: string; type: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }

export interface Profile {
  id: string; email: string | null; full_name: string | null; avatar_url: string | null;
  education_level_id: string | null; board_id: string | null; university_id: string | null; college_id: string | null;
  degree_program_id: string | null; department_id: string | null; semester_id: string | null;
  status: string; discussion_restricted: boolean; created_at: string;
}

export const REQUEST_STATUS: Record<string, string> = {
  pending: 'Pending', in_progress: 'In Progress', fulfilled: 'Fulfilled', rejected: 'Rejected',
};
export const REQUEST_TYPES: Record<string, string> = {
  notes: 'Notes', books: 'Books', past_papers: 'Past papers', assignments: 'Assignments', slides: 'Slides',
  subject_material: 'Specific subject material', other: 'Other academic resource',
};
export const DISCUSSION_TOPICS: Record<string, string> = {
  question: 'Academic question', resource_request: 'Missing notes / papers', guidance: 'Subject guidance',
  suggestion: 'Resource suggestion', feedback: 'Feedback', incorrect_material: 'Incorrect material', information: 'Academic information',
};
