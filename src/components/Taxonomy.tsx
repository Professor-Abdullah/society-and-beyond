import { departmentsFor, type Taxonomy } from '@/hooks/data';
import { SearchSelect } from './SearchSelect';
import type { ResourceFilters } from './resources';

/** Dependent academic selects (level → program → department → semester → subject). Data comes from the database. */
export function AcademicFilters({ tax, value, onChange, show = ['level', 'program', 'department', 'semester', 'subject', 'category', 'year', 'college'] }: {
  tax: Taxonomy; value: ResourceFilters; onChange: (v: ResourceFilters) => void; show?: (keyof ResourceFilters)[];
}) {
  const programs = tax.programs.filter((p) => !value.level || p.education_level_id === value.level);
  const programIds = new Set(programs.map((p) => p.id));
  const departments = value.program ? departmentsFor(tax.departments, value.program)
    : departmentsFor(tax.departments).filter((d) => !value.level || !d.degree_program_id || programIds.has(d.degree_program_id));
  const semesters = tax.semesters.filter((s) => !value.level || s.education_level_id === value.level);
  const subjects = tax.subjects.filter((s) =>
    (!value.level || s.education_level_id === value.level || (s.department_id && departments.some((d) => d.id === s.department_id)))
    && (!value.department || s.department_id === value.department)
    && (!value.semester || s.semester_id === value.semester));

  const set = (k: keyof ResourceFilters, v: string) => {
    const next: ResourceFilters = { ...value, [k]: v || undefined };
    if (k === 'level') { next.program = next.department = next.semester = next.subject = undefined; }
    if (k === 'program') { next.department = next.subject = undefined; }
    if (k === 'department' || k === 'semester') { next.subject = undefined; }
    onChange(next);
  };
  const sel = (k: keyof ResourceFilters, label: string, opts: { id: string; name?: string; label?: string }[]) =>
    show.includes(k) && (
      <div key={k}>
        <label className="label text-xs" htmlFor={`f-${k}`}>{label}</label>
        <select id={`f-${k}`} className="input" value={(value[k] as string) ?? ''} onChange={(e) => set(k, e.target.value)}>
          <option value="">All</option>
          {opts.map((o) => <option key={o.id} value={o.id}>{o.name ?? o.label}</option>)}
        </select>
      </div>
    );

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {sel('level', 'Education level', tax.levels)}
      {sel('program', 'Degree program', programs)}
      {show.includes('department') && <SearchSelect id="f-department" label="Department" clearLabel="All" placeholder="All departments" value={value.department ?? ''} options={departments} onChange={(v) => set('department', v)} />}
      {sel('semester', 'Semester / Class', semesters)}
      {sel('subject', 'Subject', subjects)}
      {sel('category', 'Resource type', tax.categories)}
      {sel('year', 'Academic year', tax.years)}
      {sel('college', 'College', tax.colleges)}
    </div>
  );
}
