import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTaxonomy } from '@/hooks/data';
import { PAGE_SIZE, ResourceGrid, useResourceSearch, type ResourceFilters } from '@/components/resources';
import { AcademicFilters } from '@/components/Taxonomy';
import { EmptyState, PageHeader, Pagination, Spinner } from '@/components/ui';

export function DepartmentsPage() {
  const tax = useTaxonomy();
  if (tax.isLoading) return <Spinner />;
  const t = tax.data!;
  const levelsWithDepts = t.levels.map((l) => ({
    level: l,
    programs: t.programs.filter((p) => p.education_level_id === l.id)
      .map((p) => ({ program: p, departments: t.departments.filter((d) => d.degree_program_id === p.id) })),
  })).filter((x) => x.programs.some((p) => p.departments.length));
  const unassigned = t.departments.filter((d) => !d.degree_program_id);

  return (
    <div className="container-page py-10">
      <PageHeader title="Departments & Programs" description="Browse BS and ADP departments. Each department lists its subjects and reviewed materials." />
      {levelsWithDepts.map(({ level, programs }) => (
        <section key={level.id} className="mb-10">
          <h2 className="mb-4 text-xl">{level.name}</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {programs.flatMap(({ program, departments }) => departments.map((d) => (
              <Link key={d.id} to={`/departments/${d.slug}`} className="card p-5 transition-shadow hover:shadow-md">
                <p className="text-xs uppercase tracking-wider">{program.name}</p>
                <h3 className="mt-1 text-lg">{d.name}</h3>
                <p className="mt-2 text-sm">{t.subjects.filter((s) => s.department_id === d.id).length} subjects</p>
              </Link>
            )))}
          </div>
        </section>
      ))}
      {unassigned.length > 0 && (
        <section><h2 className="mb-4 text-xl">Other departments</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {unassigned.map((d) => <Link key={d.id} to={`/departments/${d.slug}`} className="card p-5 hover:shadow-md"><h3 className="text-lg">{d.name}</h3></Link>)}
          </div>
        </section>
      )}
      {levelsWithDepts.length === 0 && unassigned.length === 0 && <EmptyState title="No departments configured yet" />}
    </div>
  );
}

export function DepartmentDetail() {
  const { slug } = useParams();
  const tax = useTaxonomy();
  const [filters, setFilters] = useState<ResourceFilters>({});
  const [page, setPage] = useState(1);
  const dept = tax.data?.departments.find((d) => d.slug === slug);
  const res = useResourceSearch({ ...filters, department: dept?.id ?? '00000000-0000-0000-0000-000000000000' }, page);
  if (tax.isLoading) return <Spinner />;
  if (!dept) return <div className="container-page py-16"><EmptyState title="Department not found"><Link className="underline" to="/departments">All departments</Link></EmptyState></div>;
  const program = tax.data!.programs.find((p) => p.id === dept.degree_program_id);
  const subjects = tax.data!.subjects.filter((s) => s.department_id === dept.id);

  return (
    <div className="container-page py-10">
      <nav className="mb-3 text-sm"><Link className="hover:underline" to="/departments">Departments</Link> / <span className="text-navy">{dept.name}</span></nav>
      <PageHeader title={dept.name} description={dept.description ?? program?.name} />
      {subjects.length > 0 && (
        <div className="card mb-4 p-5">
          <h2 className="text-lg">Subjects</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {subjects.map((s) => (
              <button key={s.id} className={filters.subject === s.id ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}
                onClick={() => { setFilters((f) => ({ ...f, subject: f.subject === s.id ? undefined : s.id })); setPage(1); }}>
                {s.code ? `${s.code} · ` : ''}{s.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="card mb-6 p-4">
        <AcademicFilters tax={tax.data!} value={{ ...filters, level: program?.education_level_id }} onChange={(v) => { setFilters({ semester: v.semester, category: v.category, year: v.year, college: v.college, subject: v.subject }); setPage(1); }}
          show={['semester', 'category', 'year', 'college']} />
      </div>
      {res.isLoading ? <Spinner /> : res.data?.rows.length ? (
        <><ResourceGrid rows={res.data.rows} /><Pagination page={page} pageSize={PAGE_SIZE} total={res.data.total} onChange={setPage} /></>
      ) : <EmptyState title="No resources for this selection yet" />}
    </div>
  );
}
