-- Pokreni jednom u Supabase -> SQL Editor
-- 1) Kolona za profilne slike učenika
alter table public.students add column if not exists avatar_url text;

-- 2) Indeksi za brže učitavanje (bezbedno je pokrenuti više puta)
create index if not exists idx_students_class_id            on public.students (class_id);
create index if not exists idx_grades_student_id            on public.grades (student_id);
create index if not exists idx_concluded_grades_student_id  on public.concluded_grades (student_id);
create index if not exists idx_student_activities_student   on public.student_activities (student_id);
create index if not exists idx_absences_student_id          on public.absences (student_id);
create index if not exists idx_absences_class_id            on public.absences (class_id);
create index if not exists idx_behavior_grades_student      on public.behavior_grades (student_id);
create index if not exists idx_behavior_measures_student    on public.behavior_measures (student_id);
create index if not exists idx_behavior_notes_student       on public.behavior_notes (student_id);
create index if not exists idx_teacher_assignments_teacher  on public.teacher_assignments (teacher_id, class_id);
create index if not exists idx_profiles_username            on public.profiles (username);

-- 3) Predmeti učenika: "excluded" = učenik je izuzet sa predmeta svog odeljenja,
--    "added" = učenik je dodat na predmet iz drugog odeljenja.
create table if not exists public.student_subjects (
  id bigint generated always as identity primary key,
  student_id text not null,
  subject_id text not null,
  mode text not null check (mode in ('excluded', 'added')),
  created_at timestamptz not null default now(),
  unique (student_id, subject_id)
);
create index if not exists idx_student_subjects_subject on public.student_subjects (subject_id);
create index if not exists idx_student_subjects_student on public.student_subjects (student_id);

-- 4) Pol (za podrazumevanu profilnu sliku): 'female' | 'male'
alter table public.students add column if not exists gender text;
alter table public.profiles add column if not exists gender text;

-- 5) Lični podaci učenika (administrator / odeljenjski starešina).
-- JMBG se čuva kao TEXT da se sačuvaju vodeće nule.
alter table public.students
  add column if not exists jmbg text,
  add column if not exists address text,
  add column if not exists parent1_name text,
  add column if not exists parent1_phone text,
  add column if not exists parent1_email text,
  add column if not exists parent2_name text,
  add column if not exists parent2_phone text,
  add column if not exists parent2_email text;

-- 6) Identifikacioni podaci korisnika za povezivanje sa IDP prijavom.
alter table public.profiles
  add column if not exists jmbg text,
  add column if not exists email text;

-- 7) Osveži PostgREST šemu da nove kolone odmah postanu vidljive API-ju.
notify pgrst, 'reload schema';

-- 8) Ocene treba da referenciraju profiles, jer se aplikacija autentifikuje
-- preko public.profiles (a ne preko legacy public.users tabele).
-- NOT VALID čuva postojeće istorijske redove, ali proverava sve nove/updejtovane.
alter table public.grades
  drop constraint if exists grades_teacher_id_fkey;

alter table public.grades
  add constraint grades_teacher_id_fkey
  foreign key (teacher_id) references public.profiles(id) not valid;


-- 9) Trajno čuvanje dodatnog stanja učenika (vladanje, napomene i mere).
-- Bez ove tabele API ne može da sačuva podatke sa stranice učenika.
create table if not exists public.student_states (
  student_id uuid primary key references public.students(id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists idx_student_states_updated_at on public.student_states (updated_at);
notify pgrst, 'reload schema';
