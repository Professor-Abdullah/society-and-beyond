-- Seeds the 55 unique S&B selectable departments (src/lib/sbDepartments.ts) into the departments table.
-- Idempotent: inserts only names not already present (normalized comparison), never updates or deletes
-- existing rows, so IDs, programs and profile associations are preserved. Retry-safe.
insert into public.departments (name, slug, description, sort_order)
select v.name,
       case when exists (select 1 from public.departments d2 where d2.slug = v.nslug) then v.nslug || '-dept' else v.nslug end,
       v.note,
       0
from (
  values
    ('Applied Psychology', 'applied psychology', 'applied-psychology', null),
    ('Arabic', 'arabic', 'arabic', null),
    ('Biochemistry', 'biochemistry', 'biochemistry', null),
    ('Biotechnology', 'biotechnology', 'biotechnology', null),
    ('Botany', 'botany', 'botany', null),
    ('Business and Information Technology', 'business and information technology', 'business-and-information-technology', null),
    ('Business Administration', 'business administration', 'business-administration', null),
    ('Business Education', 'business education', 'business-education', null),
    ('Chemistry', 'chemistry', 'chemistry', null),
    ('Clinical Psychology', 'clinical psychology', 'clinical-psychology', null),
    ('Communication Studies', 'communication studies', 'communication-studies', null),
    ('Computer Science', 'computer science', 'computer-science', null),
    ('Data Science', 'data science', 'data-science', null),
    ('Development Communication', 'development communication', 'development-communication', null),
    ('Digital Media', 'digital media', 'digital-media', null),
    ('Environmental Sciences', 'environmental sciences', 'environmental-sciences', null),
    ('Earth and Environmental Sciences', 'earth and environmental sciences', 'earth-and-environmental-sciences', null),
    ('Economics', 'economics', 'economics', null),
    ('Education and Research', 'education and research', 'education-and-research', null),
    ('English Studies', 'english studies', 'english-studies', null),
    ('Food Sciences', 'food sciences', 'food-sciences', null),
    ('French', 'french', 'french', null),
    ('Gender Studies', 'gender studies', 'gender-studies', 'Associated with Social and Cultural Studies.'),
    ('Geography', 'geography', 'geography', null),
    ('Geology', 'geology', 'geology', null),
    ('Hailey Banking And Finance', 'hailey banking and finance', 'hailey-banking-and-finance', null),
    ('Hailey College of Commerce', 'hailey college of commerce', 'hailey-college-of-commerce', null),
    ('Health and Physical Education', 'health and physical education', 'health-and-physical-education', null),
    ('History and Pakistan Studies', 'history and pakistan studies', 'history-and-pakistan-studies', null),
    ('Home Economics', 'home economics', 'home-economics', null),
    ('Information Management', 'information management', 'information-management', null),
    ('Information Technology', 'information technology', 'information-technology', null),
    ('Islamic Studies', 'islamic studies', 'islamic-studies', null),
    ('Journalism Studies', 'journalism studies', 'journalism-studies', null),
    ('Languages and Linguistics', 'languages and linguistics', 'languages-and-linguistics', null),
    ('Law', 'law', 'law', null),
    ('Mathematics', 'mathematics', 'mathematics', null),
    ('Persian', 'persian', 'persian', null),
    ('Philosophy', 'philosophy', 'philosophy', null),
    ('Physics', 'physics', 'physics', null),
    ('Political Science', 'political science', 'political-science', null),
    ('Public Relations', 'public relations', 'public-relations', null),
    ('Quality and Technology Management', 'quality and technology management', 'quality-and-technology-management', null),
    ('Science Education', 'science education', 'science-education', null),
    ('Social and Cultural Studies', 'social and cultural studies', 'social-and-cultural-studies', 'Includes Sociology, Criminology and Gender Studies.'),
    ('Sociology', 'sociology', 'sociology', 'Associated with Social and Cultural Studies.'),
    ('Criminology', 'criminology', 'criminology', 'Associated with Social and Cultural Studies.'),
    ('Social Work', 'social work', 'social-work', null),
    ('Software Engineering', 'software engineering', 'software-engineering', null),
    ('Solid State Physics', 'solid state physics', 'solid-state-physics', null),
    ('Special Education', 'special education', 'special-education', null),
    ('Statistical Sciences', 'statistical sciences', 'statistical-sciences', null),
    ('Technology Education', 'technology education', 'technology-education', null),
    ('Urdu Language and Literature', 'urdu language and literature', 'urdu-language-and-literature', null),
    ('Zoology', 'zoology', 'zoology', null)
) as v(name, nname, nslug, note)
where not exists (
  select 1 from public.departments d
   where btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(d.name), '&', ' and ', 'g'), '[^a-z0-9]+', ' ', 'g'), '\s+', ' ', 'g'), ' ', '')) =
         replace(v.nname, ' ', '')
);
