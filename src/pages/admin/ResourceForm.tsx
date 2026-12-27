import { useState } from 'react';
import { z } from 'zod';
import { SearchSelect } from '@/components/SearchSelect';
import { departmentsFor, useTaxonomy } from '@/hooks/data';
import type { Resource } from '@/lib/types';
import { ErrorBox, Field, Spinner } from '@/components/ui';

export const resourceSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(200),
  description: z.string().trim().max(4000).optional().nullable(),
  keywords: z.string().trim().max(500).optional().nullable(),
  category_id: z.string().uuid('Choose a resource type'),
});

export type ResourceDraft = Partial<Pick<Resource, 'title' | 'description' | 'keywords' | 'education_level_id' | 'board_id' | 'university_id' |
  'college_id' | 'degree_program_id' | 'department_id' | 'semester_id' | 'subject_id' | 'category_id' | 'academic_year_id'>>;

const FKS = ['education_level_id', 'board_id', 'university_id', 'college_id', 'degree_program_id', 'department_id', 'semester_id', 'subject_id', 'category_id', 'academic_year_id'] as const;

export function cleanDraft(d: ResourceDraft) {
  const out: Record<string, unknown> = { title: d.title?.trim(), description: d.description?.trim() || null, keywords: d.keywords?.trim() || null };
  for (const k of FKS) out[k] = d[k] || null;
  return out;
}

/** Metadata form. Options are filtered along the academic hierarchy; all lists come from the database. */
export function ResourceForm({ value, onChange, errors = {}, error }: {
  value: ResourceDraft; onChange: (v: ResourceDraft) => void; errors?: Record<string, string>; error?: string | null;
}) {
  const tax = useTaxonomy();
  const [showMore] = useState(true);
  if (!tax.data) return <Spinner />;
  const t = tax.data;
  const level = t.levels.find((l) => l.id === value.education_level_id);
  const set = (k: keyof ResourceDraft, v: string) => {
    const next = { ...value, [k]: v };
    if (k === 'education_level_id') { next.degree_program_id = next.department_id = next.semester_id = next.subject_id = ''; }
    if (k === 'degree_program_id') { next.department_id = next.subject_id = ''; }
    if (k === 'department_id' || k === 'semester_id') next.subject_id = '';
    onChange(next);
  };
  const sel = (k: keyof ResourceDraft, label: string, opts: { id: string; name?: string; label?: string }[], required = false) => (
    <Field label={label} required={required} error={errors[k]}>{(id, d) => (
      <select id={id} aria-describedby={d} className="input" value={(value[k] as string) ?? ''} onChange={(e) => set(k, e.target.value)}>
        <option value="">{required ? 'Select…' : 'Not specific'}</option>
        {opts.map((o) => <option key={o.id} value={o.id}>{o.name ?? o.label}</option>)}
      </select>)}</Field>
  );
  const programs = t.programs.filter((p) => !value.education_level_id || p.education_level_id === value.education_level_id);
  const departments = departmentsFor(t.departments, value.degree_program_id);
  const semesters = t.semesters.filter((s) => !value.education_level_id || s.education_level_id === value.education_level_id);
  const subjects = t.subjects.filter((s) => (!value.department_id || s.department_id === value.department_id)
    && (!value.semester_id || !s.semester_id || s.semester_id === value.semester_id)
    && (!value.education_level_id || !s.education_level_id || s.education_level_id === value.education_level_id));

  return (
    <div className="space-y-4">
      <Field label="Title" required error={errors.title}>{(id, d) => <input id={id} aria-describedby={d} className="input" maxLength={200} value={value.title ?? ''} onChange={(e) => onChange({ ...value, title: e.target.value })} />}</Field>
      <Field label="Description" error={errors.description}>{(id, d) => <textarea id={id} aria-describedby={d} className="input" rows={3} maxLength={4000} value={value.description ?? ''} onChange={(e) => onChange({ ...value, description: e.target.value })} />}</Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {sel('category_id', 'Resource type', t.categories, true)}
        {sel('academic_year_id', 'Academic year', t.years)}
        {sel('education_level_id', 'Education level', t.levels)}
        {level && !level.uses_university && sel('board_id', 'Board', t.boards)}
        {level?.uses_university && sel('university_id', 'University', t.universities)}
        {(level?.uses_university || !level) && sel('college_id', 'College', t.colleges.filter((c) => !value.university_id || c.university_id === value.university_id))}
        {sel('degree_program_id', 'Degree program / group', programs)}
        <SearchSelect id="rf-department" label="Department" clearLabel="Not specific" placeholder="Search departments…" value={value.department_id ?? ''} options={departments} onChange={(v) => set('department_id', v)} />
        {sel('semester_id', level?.uses_semesters ? 'Semester' : 'Class / Year', semesters)}
        {sel('subject_id', 'Subject', subjects)}
      </div>
      {showMore && <Field label="Search keywords" hint="Comma-separated, e.g. chapter 3, integration, 2023 annual">{(id, d) => <input id={id} aria-describedby={d} className="input" maxLength={500} value={value.keywords ?? ''} onChange={(e) => onChange({ ...value, keywords: e.target.value })} />}</Field>}
      <ErrorBox error={error} />
    </div>
  );
}
