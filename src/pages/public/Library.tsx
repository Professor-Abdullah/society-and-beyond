import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, SlidersHorizontal } from 'lucide-react';
import { useDebounce, useTaxonomy } from '@/hooks/data';
import { PAGE_SIZE, ResourceGrid, useResourceSearch, type ResourceFilters } from '@/components/resources';
import { AcademicFilters } from '@/components/Taxonomy';
import { EmptyState, ErrorBox, PageHeader, Pagination, Spinner } from '@/components/ui';

const KEYS: (keyof ResourceFilters)[] = ['q', 'level', 'program', 'department', 'semester', 'subject', 'category', 'year', 'college', 'sort'];

export default function Library() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => {
    const f: ResourceFilters = {};
    for (const k of KEYS) { const v = params.get(k); if (v) (f as Record<string, string>)[k] = v; }
    return f;
  }, [params]);
  const page = Math.max(1, Number(params.get('page') ?? 1));
  const [text, setText] = useState(filters.q ?? '');
  const debounced = useDebounce(text, 350);
  const [showFilters, setShowFilters] = useState(false);
  const tax = useTaxonomy();

  const update = (f: ResourceFilters, p = 1) => {
    const next = new URLSearchParams();
    for (const k of KEYS) { const v = f[k]; if (v) next.set(k, v); }
    if (p > 1) next.set('page', String(p));
    setParams(next, { replace: true });
  };
  useEffect(() => {
    if ((filters.q ?? '') !== debounced.trim()) update({ ...filters, q: debounced.trim() || undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const { data, isLoading, error, isFetching } = useResourceSearch(filters, page);

  return (
    <div className="container-page py-10">
      <PageHeader title="Digital Library" description="Search reviewed notes, past papers, handouts, slides and more. Filter by level, department, semester, subject and resource type." />
      <div className="card p-4">
        <div className="flex flex-col gap-3 md:flex-row">
          <label className="relative flex-1">
            <span className="sr-only">Search resources</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input className="input pl-9" placeholder="Search by title, subject or keyword" value={text} onChange={(e) => setText(e.target.value)} type="search" />
          </label>
          <select className="input md:w-48" aria-label="Sort" value={filters.sort ?? 'latest'}
            onChange={(e) => update({ ...filters, sort: e.target.value as ResourceFilters['sort'] })}>
            <option value="latest">Latest uploads</option>
            <option value="views">Most viewed</option>
            <option value="downloads">Most downloaded</option>
          </select>
          <button className="btn-secondary" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}>
            <SlidersHorizontal className="h-4 w-4" aria-hidden /> Filters
          </button>
        </div>
        {showFilters && tax.data && (
          <div className="mt-4 border-t border-line pt-4">
            <AcademicFilters tax={tax.data} value={filters} onChange={(f) => update(f)} />
            <button className="btn-ghost btn-sm mt-3" onClick={() => { setText(''); update({}); }}>Clear all filters</button>
          </div>
        )}
      </div>

      <div className="mt-6" aria-busy={isFetching}>
        <ErrorBox error={error} />
        {isLoading ? <Spinner label="Loading resources" /> : data && data.rows.length === 0 ? (
          <EmptyState title="No resources match your search">
            Try fewer filters, or <a className="underline" href="/requests">request the material</a> you need.
          </EmptyState>
        ) : data && (
          <>
            <ResourceGrid rows={data.rows} />
            <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onChange={(p) => { update(filters, p); window.scrollTo({ top: 0 }); }} />
          </>
        )}
      </div>
    </div>
  );
}
