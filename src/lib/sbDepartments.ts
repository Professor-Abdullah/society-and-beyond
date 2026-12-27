/** S&B department seed list (53 departments + Sociology and Criminology, 55 entries) (import dataset only; Supabase `departments` remains the source of truth). */
export const SB_DEPARTMENTS: string[] = [
  'Applied Psychology', 'Arabic', 'Biochemistry', 'Biotechnology', 'Botany', 'Business and Information Technology',
  'Business Administration', 'Business Education', 'Chemistry', 'Clinical Psychology', 'Communication Studies',
  'Computer Science', 'Data Science', 'Development Communication', 'Digital Media', 'Environmental Sciences',
  'Earth and Environmental Sciences', 'Economics', 'Education and Research', 'English Studies', 'Food Sciences', 'French',
  'Gender Studies', 'Geography', 'Geology', 'Hailey Banking And Finance', 'Hailey College of Commerce',
  'Health and Physical Education', 'History and Pakistan Studies', 'Home Economics', 'Information Management',
  'Information Technology', 'Islamic Studies', 'Journalism Studies', 'Languages and Linguistics', 'Law', 'Mathematics',
  'Persian', 'Philosophy', 'Physics', 'Political Science', 'Public Relations', 'Quality and Technology Management',
  'Science Education', 'Social and Cultural Studies', 'Sociology', 'Criminology', 'Social Work', 'Software Engineering', 'Solid State Physics',
  'Special Education', 'Statistical Sciences', 'Technology Education', 'Urdu Language and Literature', 'Zoology',
];

/** Descriptions record the Social and Cultural Studies association without needing a schema change. */
export const SB_DEPARTMENT_NOTES: Record<string, string> = {
  'Social and Cultural Studies': 'Includes Sociology, Criminology and Gender Studies.',
  Sociology: 'Associated with Social and Cultural Studies.',
  Criminology: 'Associated with Social and Cultural Studies.',
  'Gender Studies': 'Associated with Social and Cultural Studies.',
};

export const normalizeName = (s: string) =>
  s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');

export const slugifyName = (s: string) => normalizeName(s).replace(/ /g, '-');

export interface ExistingDept { name: string; slug: string }
export interface ProposedDept { name: string; slug: string; description: string | null }

/** Returns the departments from the seed list that are not yet present (by normalized name). Slugs never collide with existing ones. */
export function planDepartmentImport(existing: ExistingDept[], seed: string[] = SB_DEPARTMENTS): { missing: ProposedDept[]; present: string[] } {
  const names = new Set(existing.map((d) => normalizeName(d.name)));
  const slugs = new Set(existing.map((d) => d.slug));
  const missing: ProposedDept[] = [];
  const present: string[] = [];
  for (const name of seed) {
    const key = normalizeName(name);
    if (names.has(key)) { present.push(name); continue; }
    let slug = slugifyName(name);
    if (slugs.has(slug)) slug = `${slug}-dept`;
    names.add(key); slugs.add(slug);
    missing.push({ name, slug, description: SB_DEPARTMENT_NOTES[name] ?? null });
  }
  return { missing, present };
}
