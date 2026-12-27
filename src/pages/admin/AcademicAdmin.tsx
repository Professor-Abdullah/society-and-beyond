import { useTaxonomy } from '@/hooks/data';
import { PageHeader, Spinner } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';
import { CrudTable } from './CrudTable';
import { DepartmentImport } from './DepartmentImport';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

/** Includes inactive rows so admins can pick them in selects. */
function useAllRows(table: string, label = 'name') {
  return useQuery({
    queryKey: ['all-rows', table],
    queryFn: async () => ((await supabase.from(table).select(`id, ${label}`).order(label).limit(1000)).data ?? [])
      .map((r) => ({ id: (r as unknown as Record<string, string>).id, name: (r as unknown as Record<string, string>)[label] })),
  });
}

export function CategoriesAdmin() {
  return (
    <RequirePermission perm="academic.manage">
      <PageHeader title="Resource Categories" description="Resource types shown in library filters (notes, past papers, handouts…)." />
      <CrudTable table="resource_categories" title="Categories" orderBy="sort_order" columns={[
        { key: 'name', label: 'Name', required: true }, { key: 'description', label: 'Description', type: 'textarea', hideInTable: true },
        { key: 'sort_order', label: 'Order', type: 'number' }, { key: 'is_active', label: 'Active', type: 'bool' },
      ]} />
    </RequirePermission>
  );
}

export function InstitutionsAdmin() {
  const unis = useAllRows('universities');
  if (unis.isLoading) return <Spinner />;
  return (
    <RequirePermission perm="academic.manage">
      <PageHeader title="Universities & Colleges" description="Manage Punjab University affiliated colleges, universities and examination boards. Deactivated items are hidden from students but keep their resources." />
      <div className="space-y-6">
        <CrudTable table="colleges" title="Colleges" columns={[
          { key: 'name', label: 'College name', required: true }, { key: 'university_id', label: 'University', type: 'select', options: unis.data },
          { key: 'city', label: 'City' }, { key: 'address', label: 'Address', type: 'textarea', hideInTable: true },
          { key: 'is_affiliated', label: 'Affiliated', type: 'bool' }, { key: 'is_active', label: 'Active', type: 'bool' },
        ]} />
        <CrudTable table="universities" title="Universities" columns={[
          { key: 'name', label: 'Name', required: true }, { key: 'short_name', label: 'Short name' },
          { key: 'website_url', label: 'Official website', type: 'url', nullable: true }, { key: 'is_active', label: 'Active', type: 'bool' },
        ]} />
        <CrudTable table="boards" title="Boards (Matric / Intermediate)" columns={[
          { key: 'name', label: 'Name', required: true }, { key: 'city', label: 'City' },
          { key: 'website_url', label: 'Official website', type: 'url', nullable: true }, { key: 'is_active', label: 'Active', type: 'bool' },
        ]} />
      </div>
    </RequirePermission>
  );
}

export function ProgramsAdmin() {
  const levels = useAllRows('education_levels');
  const programs = useAllRows('degree_programs');
  if (levels.isLoading || programs.isLoading) return <Spinner />;
  return (
    <RequirePermission perm="academic.manage">
      <PageHeader title="Departments & Programs" description="Education levels, degree programs (FA, FSc, BS, ADP…) and departments." />
      <DepartmentImport />
      <div className="space-y-6">
        <CrudTable table="departments" title="Departments" orderBy="sort_order" columns={[
          { key: 'name', label: 'Department', required: true }, { key: 'degree_program_id', label: 'Degree program', type: 'select', options: programs.data },
          { key: 'description', label: 'Description', type: 'textarea', hideInTable: true }, { key: 'sort_order', label: 'Order', type: 'number' },
          { key: 'is_active', label: 'Active', type: 'bool' },
        ]} />
        <CrudTable table="degree_programs" title="Degree programs" orderBy="sort_order" columns={[
          { key: 'name', label: 'Program', required: true }, { key: 'education_level_id', label: 'Education level', type: 'select', options: levels.data, required: true },
          { key: 'short_name', label: 'Short name' }, { key: 'duration_terms', label: 'Terms', type: 'number' },
          { key: 'sort_order', label: 'Order', type: 'number' }, { key: 'is_active', label: 'Active', type: 'bool' },
        ]} />
        <CrudTable table="education_levels" title="Education levels" orderBy="sort_order" columns={[
          { key: 'name', label: 'Level', required: true }, { key: 'description', label: 'Description', type: 'textarea', hideInTable: true },
          { key: 'uses_semesters', label: 'Uses semesters', type: 'bool' }, { key: 'uses_university', label: 'Uses university', type: 'bool' },
          { key: 'sort_order', label: 'Order', type: 'number' }, { key: 'is_active', label: 'Active', type: 'bool' },
        ]} />
      </div>
    </RequirePermission>
  );
}

export function SubjectsAdmin() {
  const tax = useTaxonomy();
  const levels = useAllRows('education_levels');
  const depts = useAllRows('departments');
  const sems = useQuery({
    queryKey: ['all-semesters'],
    queryFn: async () => ((await supabase.from('semesters').select('id, name, education_levels(name)').order('number')).data ?? [])
      .map((s) => ({ id: s.id as string, name: `${(s as unknown as { education_levels: { name: string } | null }).education_levels?.name ?? ''} · ${s.name}` })),
  });
  if (levels.isLoading || depts.isLoading || sems.isLoading || tax.isLoading) return <Spinner />;
  return (
    <RequirePermission perm="academic.manage">
      <PageHeader title="Subjects & Semesters" description="Subjects, semesters / classes and academic years." />
      <div className="space-y-6">
        <CrudTable table="subjects" title="Subjects" columns={[
          { key: 'name', label: 'Subject', required: true }, { key: 'code', label: 'Course code' },
          { key: 'education_level_id', label: 'Education level', type: 'select', options: levels.data },
          { key: 'department_id', label: 'Department', type: 'select', options: depts.data },
          { key: 'semester_id', label: 'Semester / Class', type: 'select', options: sems.data },
          { key: 'is_active', label: 'Active', type: 'bool' },
        ]} />
        <CrudTable table="semesters" title="Semesters / Classes" orderBy="number" hasSlug columns={[
          { key: 'name', label: 'Name', required: true }, { key: 'education_level_id', label: 'Education level', type: 'select', options: levels.data, required: true },
          { key: 'number', label: 'Number', type: 'number', required: true }, { key: 'is_active', label: 'Active', type: 'bool' },
        ]} />
        <CrudTable table="academic_years" title="Academic years" orderBy="start_year" hasSlug={false} searchKey="label" columns={[
          { key: 'label', label: 'Label (e.g. 2024 or 2024-25)', required: true }, { key: 'start_year', label: 'Start year', type: 'number', required: true },
          { key: 'is_active', label: 'Active', type: 'bool' },
        ]} />
      </div>
    </RequirePermission>
  );
}
