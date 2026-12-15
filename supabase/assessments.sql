-- elDnevnik: Провере знања
-- Покренути једном у Supabase SQL Editor-у.
-- Исправка постојећег FK-а који је раније упућивао на непостојећу/погрешну табелу users.
-- ИД наставника у апликацији је profiles.id.
alter table public.grades
  drop constraint if exists grades_teacher_id_fkey;
alter table public.grades
  add constraint grades_teacher_id_fkey
  foreign key (teacher_id) references public.profiles(id) not valid;

 create table if not exists public.assessments (
  id uuid primary key default gen_random_uuid(),
  class_id text not null,
  subject_id text not null,
  teacher_id text not null,
  content text not null,
  types text[] not null default '{}',
  assessment_date date not null,
  grading_mode text not null default 'numeric'
    check (grading_mode in ('numeric', 'formative')),
  graded_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists assessments_subject_date_idx
  on public.assessments (subject_id, assessment_date desc);
create index if not exists assessments_class_date_idx
  on public.assessments (class_id, assessment_date desc);
create index if not exists assessments_teacher_idx
  on public.assessments (teacher_id);

-- Веза оцене/активности са провером. Брисање провере брише и њене оцене/активности.
alter table public.grades
  drop constraint if exists grades_assessment_id_fkey;
alter table public.grades
  add constraint grades_assessment_id_fkey
  foreign key (assessment_id) references public.assessments(id) on delete cascade;

alter table public.student_activities
  drop constraint if exists student_activities_assessment_id_fkey;
alter table public.student_activities
  add constraint student_activities_assessment_id_fkey
  foreign key (assessment_id) references public.assessments(id) on delete cascade;

create index if not exists grades_assessment_id_idx
  on public.grades (assessment_id);
create index if not exists student_activities_assessment_id_idx
  on public.student_activities (assessment_id);

-- Табела се користи преко серверског service-role клијента; директан приступ клијентима није потребан.
alter table public.assessments enable row level security;

-- Једна оцена/активност по ученику у оквиру једне провере; омогућава безбедно поновно чување.
create unique index if not exists grades_assessment_student_unique
  on public.grades (assessment_id, student_id);
create unique index if not exists activities_assessment_student_unique
  on public.student_activities (assessment_id, student_id);
