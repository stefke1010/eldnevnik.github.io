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
