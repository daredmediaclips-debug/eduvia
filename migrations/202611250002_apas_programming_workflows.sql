-- APAS programming workflow for Eduvia.
-- Apply after 202611220001_eduvia_core.sql.
-- Submitted Java is NEVER executed by Postgres, the browser, or the Vite server.

alter table public.assessments
  add column if not exists assessment_mode text not null default 'standard'
  check (assessment_mode in ('standard','programming'));

do $$ begin
  create type public.coding_submission_status as enum ('queued','running','graded','failed');
exception when duplicate_object then null;
end $$;

create table if not exists public.programming_assessment_settings (
  assessment_id uuid primary key references public.assessments(id) on delete cascade,
  language text not null default 'java' check (language = 'java'),
  starter_code text not null default '',
  allow_file_upload boolean not null default true,
  allow_editor boolean not null default true,
  max_attempts integer not null default 1 check (max_attempts between 1 and 20),
  time_limit_seconds integer check (time_limit_seconds is null or time_limit_seconds between 60 and 14400),
  show_results_after_submit boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (allow_file_upload or allow_editor)
);

-- Reference solutions are deliberately separated from student-readable settings.
create table if not exists public.coding_reference_solutions (
  assessment_id uuid primary key references public.assessments(id) on delete cascade,
  solution_code text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.coding_test_cases (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  position integer not null,
  title text not null default 'Test case',
  input_text text not null default '',
  expected_output text not null,
  points numeric(8,2) not null default 1 check (points >= 0),
  is_hidden boolean not null default false,
  category text not null default 'functional',
  created_at timestamptz not null default now(),
  unique (assessment_id, position)
);

create table if not exists public.coding_submissions (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  attempt_number integer not null check (attempt_number between 1 and 20),
  source_code text not null,
  source_filename text,
  status public.coding_submission_status not null default 'queued',
  total_score numeric(8,2),
  max_score numeric(8,2),
  grade_label text,
  summary_feedback text not null default '',
  submitted_at timestamptz not null default now(),
  graded_at timestamptz,
  claimed_at timestamptz,
  unique (assessment_id, student_id, attempt_number)
);

create table if not exists public.coding_test_results (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.coding_submissions(id) on delete cascade,
  test_case_id uuid references public.coding_test_cases(id) on delete set null,
  test_case_title text not null default 'Test case',
  is_hidden boolean not null default false,
  passed boolean not null default false,
  actual_output text not null default '',
  earned_points numeric(8,2) not null default 0 check (earned_points >= 0),
  max_points numeric(8,2) not null default 0 check (max_points >= 0),
  execution_time_ms integer,
  feedback text not null default '',
  created_at timestamptz not null default now()
);

alter table public.coding_submissions add column if not exists claimed_at timestamptz;

create index if not exists coding_cases_assessment_idx on public.coding_test_cases(assessment_id, position);
create index if not exists coding_submissions_student_idx on public.coding_submissions(student_id, submitted_at desc);
create index if not exists coding_submissions_assessment_idx on public.coding_submissions(assessment_id, submitted_at desc);
create index if not exists coding_results_submission_idx on public.coding_test_results(submission_id);

alter table public.programming_assessment_settings enable row level security;
alter table public.coding_reference_solutions enable row level security;
alter table public.coding_test_cases enable row level security;
alter table public.coding_submissions enable row level security;
alter table public.coding_test_results enable row level security;

-- Remove policies from the first APAS foundation draft, if it was applied.
drop policy if exists coding_settings_manage on public.programming_assessment_settings;
drop policy if exists coding_cases_select on public.coding_test_cases;
drop policy if exists coding_cases_manage on public.coding_test_cases;
drop policy if exists coding_submission_insert on public.coding_submissions;
drop policy if exists coding_submission_select on public.coding_submissions;
drop policy if exists coding_results_select on public.coding_test_results;

drop policy if exists coding_settings_staff_manage on public.programming_assessment_settings;
create policy coding_settings_staff_manage on public.programming_assessment_settings
for all to authenticated
using (exists (select 1 from public.assessments a where a.id = assessment_id and (public.is_admin() or public.is_group_tutor(a.course_group_id))))
with check (exists (select 1 from public.assessments a where a.id = assessment_id and (public.is_admin() or public.is_group_tutor(a.course_group_id))));

drop policy if exists coding_settings_student_read on public.programming_assessment_settings;
create policy coding_settings_student_read on public.programming_assessment_settings
for select to authenticated
using (exists (select 1 from public.assessments a where a.id = assessment_id and a.status = 'published' and a.assessment_mode = 'programming' and public.is_enrolled_group(a.course_group_id)));

drop policy if exists coding_reference_staff_only on public.coding_reference_solutions;
create policy coding_reference_staff_only on public.coding_reference_solutions
for all to authenticated
using (exists (select 1 from public.assessments a where a.id = assessment_id and (public.is_admin() or public.is_group_tutor(a.course_group_id))))
with check (exists (select 1 from public.assessments a where a.id = assessment_id and (public.is_admin() or public.is_group_tutor(a.course_group_id))));

drop policy if exists coding_cases_read on public.coding_test_cases;
create policy coding_cases_read on public.coding_test_cases
for select to authenticated
using (exists (select 1 from public.assessments a where a.id = assessment_id and (public.is_admin() or public.is_group_tutor(a.course_group_id) or (not is_hidden and a.status = 'published' and a.assessment_mode = 'programming' and public.is_enrolled_group(a.course_group_id)))));

drop policy if exists coding_cases_staff_manage on public.coding_test_cases;
create policy coding_cases_staff_manage on public.coding_test_cases
for all to authenticated
using (exists (select 1 from public.assessments a where a.id = assessment_id and (public.is_admin() or public.is_group_tutor(a.course_group_id))))
with check (exists (select 1 from public.assessments a where a.id = assessment_id and (public.is_admin() or public.is_group_tutor(a.course_group_id))));

drop policy if exists coding_submission_student_insert on public.coding_submissions;
create policy coding_submission_student_insert on public.coding_submissions
for insert to authenticated
with check (
  student_id = auth.uid() and status = 'queued' and total_score is null and max_score is null and graded_at is null
  and exists (select 1 from public.assessments a where a.id = assessment_id and a.status = 'published' and a.assessment_mode = 'programming' and public.is_enrolled_group(a.course_group_id) and (a.opens_at is null or a.opens_at <= now()) and (a.due_at is null or a.due_at >= now()))
);

drop policy if exists coding_submission_read on public.coding_submissions;
create policy coding_submission_read on public.coding_submissions
for select to authenticated
using (student_id = auth.uid() or public.is_admin() or exists (select 1 from public.assessments a where a.id = assessment_id and public.is_group_tutor(a.course_group_id)));

drop policy if exists coding_results_read on public.coding_test_results;
create policy coding_results_read on public.coding_test_results
for select to authenticated
using (exists (select 1 from public.coding_submissions s join public.assessments a on a.id = s.assessment_id where s.id = submission_id and ((s.student_id = auth.uid() and not is_hidden) or public.is_admin() or public.is_group_tutor(a.course_group_id))));

-- Enforce attempt limits and server-generated attempt numbering, not browser input.
create or replace function public.guard_coding_submission_attempt()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  allowed_attempts integer;
  used_attempts integer;
begin
  perform pg_advisory_xact_lock(hashtext(new.assessment_id::text), hashtext(new.student_id::text));
  select coalesce(s.max_attempts, 1) into allowed_attempts
  from public.assessments a left join public.programming_assessment_settings s on s.assessment_id = a.id
  where a.id = new.assessment_id;
  select count(*) into used_attempts from public.coding_submissions
  where assessment_id = new.assessment_id and student_id = new.student_id;
  if used_attempts >= allowed_attempts then raise exception 'Maximum number of attempts reached'; end if;
  new.attempt_number := used_attempts + 1;
  new.status := 'queued'; new.total_score := null; new.max_score := null; new.grade_label := null; new.graded_at := null; new.claimed_at := null;
  return new;
end;
$$;
drop trigger if exists coding_submission_attempt_guard on public.coding_submissions;
create trigger coding_submission_attempt_guard before insert on public.coding_submissions
for each row execute function public.guard_coding_submission_attempt();

-- No client-side policies permit editing submission scores or test results.
-- A trusted grading worker with a server-only credential owns those writes.


-- Atomically claim jobs so multiple worker processes do not grade the same submission.
create or replace function public.claim_coding_submissions(batch_size integer default 2)
returns setof public.coding_submissions
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required';
  end if;
  update public.coding_submissions set status = 'queued', claimed_at = null
  where status = 'running' and claimed_at < now() - interval '10 minutes';
  return query
  with next_jobs as (
    select id from public.coding_submissions
    where status = 'queued'
    order by submitted_at asc
    for update skip locked
    limit greatest(1, least(batch_size, 10))
  )
  update public.coding_submissions s
  set status = 'running', claimed_at = now()
  from next_jobs j
  where s.id = j.id
  returning s.*;
end;
$$;
revoke all on function public.claim_coding_submissions(integer) from public, anon, authenticated;
grant execute on function public.claim_coding_submissions(integer) to service_role;
