import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTaxonomy } from '@/hooks/data';
import { PAGE_SIZE, ResourceGrid, useResourceSearch, type ResourceFilters } from '@/components/resources';
import { AcademicFilters } from '@/components/Taxonomy';
import { EmptyState, ErrorBox, PageHeader, Pagination, Spinner } from '@/components/ui';

/** Matric / Intermediate / BS pages. Level, programs and classes come from the database by slug. */
export default function LevelPage({ slugs, title, intro }: { slugs: string[]; title: string; intro: string }) {
  const tax = useTaxonomy();
  const levels = tax.data?.levels.filter((l) => slugs.includes(l.slug)) ?? [];
  const [levelId, setLevelId] = useState<string | undefined>();
  const level = levels.find((l) => l.id === levelId) ?? levels[0];
  const [filters, setFilters] = useState<ResourceFilters>({});
  const [page, setPage] = useState(1);
  const active: ResourceFilters = { ...filters, level: level?.id };
  const res = useResourceSearch(active, page);

  if (tax.isLoading) return <Spinner />;
  if (tax.error) return <div className="container-page py-10"><ErrorBox error={tax.error} /></div>;
  if (!level) return <div className="container-page py-10"><EmptyState title={`${title} is not configured yet`} /></div>;

  const programs = tax.data!.programs.filter((p) => p.education_level_id === level.id);
  const semesters = tax.data!.semesters.filter((s) => s.education_level_id === level.id);

  return (
    <div className="container-page py-10">
      <PageHeader title={title} description={intro} />
      {levels.length > 1 && (
        <div className="mb-6 flex gap-2" role="tablist">
          {levels.map((l) => (
            <button key={l.id} role="tab" aria-selected={l.id === level.id} className={l.id === level.id ? 'btn-primary' : 'btn-secondary'}
              onClick={() => { setLevelId(l.id); setFilters({}); setPage(1); }}>{l.name}</button>
          ))}
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {programs.length > 0 && (
          <div className="card p-5">
            <h2 className="text-lg">{level.uses_semesters ? 'Degree programs' : 'Groups'}</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {programs.map((p) => (
                <button key={p.id} className={filters.program === p.id ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}
                  onClick={() => { setFilters((f) => ({ ...f, program: f.program === p.id ? undefined : p.id, department: undefined })); setPage(1); }}>{p.name}</button>
              ))}
            </div>
          </div>
        )}
        {semesters.length > 0 && (
          <div className="card p-5">
            <h2 className="text-lg">{level.uses_semesters ? 'Semesters' : 'Classes'}</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {semesters.map((s) => (
                <button key={s.id} className={filters.semester === s.id ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}
                  onClick={() => { setFilters((f) => ({ ...f, semester: f.semester === s.id ? undefined : s.id })); setPage(1); }}>{s.name}</button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="card mt-4 p-4">
        <AcademicFilters tax={tax.data!} value={active} onChange={(v) => { const { level: _l, ...rest } = v; setFilters(rest); setPage(1); }}
          show={['department', 'subject', 'category', 'year', ...(level.uses_university ? ['college' as const] : [])]} />
      </div>
      <section className="mt-8" aria-label={`${level.name} resources`}>
        <ErrorBox error={res.error} />
        {res.isLoading ? <Spinner /> : res.data?.rows.length ? (
          <>
            <ResourceGrid rows={res.data.rows} />
            <Pagination page={page} pageSize={PAGE_SIZE} total={res.data.total} onChange={setPage} />
          </>
        ) : <EmptyState title="No resources here yet">Can’t find something? <Link className="underline" to="/requests">Request it</Link>.</EmptyState>}
      </section>
    </div>
  );
}
