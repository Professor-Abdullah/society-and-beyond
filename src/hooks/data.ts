import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { AcademicYear, College, Department, DegreeProgram, EducationLevel, Named, Semester, Subject } from '@/lib/types';

export function useDebounce<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export interface Taxonomy {
  levels: EducationLevel[];
  programs: DegreeProgram[];
  departments: Department[];
  semesters: Semester[];
  subjects: Subject[];
  categories: (Named & { sort_order: number })[];
  years: AcademicYear[];
  colleges: College[];
  universities: Named[];
  boards: Named[];
}

/** Departments for a program; standalone departments (no program) are always selectable. Alphabetical. */
export function departmentsFor(all: Department[], programId?: string | null): Department[] {
  return all.filter((d) => !programId || !d.degree_program_id || d.degree_program_id === programId)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Academic structure is small and changes rarely: fetched once and cached for 10 minutes. */
export function useTaxonomy() {
  return useQuery({
    queryKey: ['taxonomy'],
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<Taxonomy> => {
      const q = (t: string, cols: string, order = 'name') =>
        supabase.from(t).select(cols).eq('is_active', true).order(order).limit(1000);
      const [levels, programs, departments, semesters, subjects, categories, years, colleges, universities, boards] = await Promise.all([
        q('education_levels', 'id, name, slug, description, uses_semesters, uses_university, sort_order', 'sort_order'),
        q('degree_programs', 'id, name, slug, education_level_id, short_name, duration_terms', 'sort_order'),
        q('departments', 'id, name, slug, degree_program_id, description', 'name'),
        q('semesters', 'id, name, slug, education_level_id, number', 'number'),
        q('subjects', 'id, name, slug, education_level_id, department_id, semester_id, code'),
        q('resource_categories', 'id, name, slug, sort_order', 'sort_order'),
        q('academic_years', 'id, label, start_year', 'start_year'),
        q('colleges', 'id, name, slug, university_id, city, is_affiliated'),
        q('universities', 'id, name, slug'),
        q('boards', 'id, name, slug'),
      ]);
      const err = [levels, programs, departments, semesters, subjects, categories, years, colleges, universities, boards].find((r) => r.error);
      if (err?.error) throw err.error;
      return {
        levels: levels.data as unknown as EducationLevel[],
        programs: programs.data as unknown as DegreeProgram[],
        departments: departments.data as unknown as Department[],
        semesters: semesters.data as unknown as Semester[],
        subjects: subjects.data as unknown as Subject[],
        categories: categories.data as unknown as Taxonomy['categories'],
        years: (years.data as unknown as AcademicYear[]).reverse(),
        colleges: colleges.data as unknown as College[],
        universities: universities.data as unknown as Named[],
        boards: boards.data as unknown as Named[],
      };
    },
  });
}

export interface Branding { site_name: string; identity: string; tagline: string; logo_url: string | null; hero_image_url: string | null }
export interface PublicSettings {
  branding: Branding;
  contact: { email: string | null; phone: string | null; address: string | null; whatsapp: string | null };
  social: Record<string, string | null>;
  downloads: { require_login: boolean };
  about: { mission?: string };
}

const DEFAULT_SETTINGS: PublicSettings = {
  branding: { site_name: 'S&B — PU Affiliate Network', identity: 'PU AFFILIATE NETWORK | S&B PLATFORM',
    tagline: 'Learn Better. Prepare Smarter. Achieve More.', logo_url: null, hero_image_url: null },
  contact: { email: null, phone: null, address: null, whatsapp: null },
  social: {},
  downloads: { require_login: false },
  about: {},
};

export function useSettings() {
  return useQuery({
    queryKey: ['settings'],
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<PublicSettings> => {
      const { data, error } = await supabase.from('platform_settings').select('key, value').eq('is_public', true);
      if (error) throw error;
      const out = structuredClone(DEFAULT_SETTINGS) as unknown as Record<string, unknown>;
      for (const row of data ?? []) out[row.key] = { ...(out[row.key] as object), ...(row.value as object) };
      return out as unknown as PublicSettings;
    },
    placeholderData: DEFAULT_SETTINGS,
  });
}
