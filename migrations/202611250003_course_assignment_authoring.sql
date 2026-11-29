-- Course-scoped assignment folders, APAS/Auto-JAT authoring metadata and secure reference execution.
-- Run after 202611220001, 202611250001 and 202611250002.

create table if not exists public.assignment_folders (
  id uuid primary key default gen_random_uuid(),
  course_group_id uuid not null references public.course_groups(id) on delete cascade,
  created_by uuid not null references public.profiles(id),
  name text not null check (length(trim(name)) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(course_group_id, name)
);

alter table public.assessments
  add column if not exists folder_id uuid references public.assignment_folders(id) on delete set null,
  add column if not exists assignment_type text not null default 'others'
    check (assignment_type in ('multiple_choice','essay','others','programming'));

alter table public.programming_assessment_settings
  add column if not exists functional_tdg text not null default 'None',
  add column if not exists structural_tdg text not null default 'None',
  add column if not exists schema_config jsonb not null default '{}'::jsonb;

alter table public.coding_test_cases
  add column if not exists input_metadata jsonb not null default '{}'::jsonb;
alter table public.coding_test_cases alter column expected_output set default '';

alter table public.coding_reference_solutions
  add column if not exists source_filename text not null default 'Main.java',
  add column if not exists execution_status text not null default 'not_run'
    check (execution_status in ('not_run','queued','running','ready','failed')),
  add column if not exists last_execution_error text not null default '',
  add column if not exists updated_at timestamptz not null default now();

-- Expected outputs are moved out of the student-readable case table. This closes the
-- row-level-security/column-visibility gap: RLS cannot hide a single column in a row.
create table if not exists public.coding_expected_outputs (
  test_case_id uuid primary key references public.coding_test_cases(id) on delete cascade,
  expected_output text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into public.coding_expected_outputs(test_case_id, expected_output)
select id, expected_output from public.coding_test_cases where coalesce(expected_output, '') <> ''
on conflict (test_case_id) do nothing;
update public.coding_test_cases set expected_output = '' where expected_output <> '';

revoke select on public.coding_test_cases from anon, authenticated;
grant select (id, assessment_id, position, title, input_text, points, is_hidden, category, input_metadata, created_at)
  on public.coding_test_cases to authenticated;

create table if not exists public.coding_reference_run_jobs (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null unique references public.assessments(id) on delete cascade,
  requested_by uuid not null references public.profiles(id),
  status text not null default 'queued' check (status in ('queued','running','ready','failed')),
  error_message text not null default '',
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

create table if not exists public.assessment_question_keys (
  question_id uuid primary key references public.assessment_questions(id) on delete cascade,
  answer_key jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists assignment_folders_group_idx on public.assignment_folders(course_group_id, created_at);
create index if not exists assessments_folder_idx on public.assessments(folder_id, created_at desc);
create index if not exists reference_jobs_status_idx on public.coding_reference_run_jobs(status, created_at);

alter table public.assignment_folders enable row level security;
alter table public.coding_expected_outputs enable row level security;
alter table public.coding_reference_run_jobs enable row level security;
alter table public.assessment_question_keys enable row level security;

grant select, insert, update, delete on public.assignment_folders to authenticated;
grant select, insert on public.coding_reference_run_jobs to authenticated;
grant select on public.coding_expected_outputs to authenticated;
grant select, insert, update, delete on public.assessment_question_keys to authenticated;

-- Remove any older overlapping folder policies before creating the final rules.
drop policy if exists assignment_folders_member_read on public.assignment_folders;
drop policy if exists assignment_folders_staff_manage on public.assignment_folders;
create policy assignment_folders_member_read on public.assignment_folders
for select to authenticated using (public.is_admin() or public.is_group_tutor(course_group_id) or public.is_enrolled_group(course_group_id));
create policy assignment_folders_staff_manage on public.assignment_folders
for all to authenticated using (public.is_admin() or public.is_group_tutor(course_group_id))
with check ((public.is_admin() or public.is_group_tutor(course_group_id)) and created_by = auth.uid());

-- Private reference outputs are available to staff only; service_role worker bypasses RLS.
drop policy if exists coding_expected_outputs_staff_read on public.coding_expected_outputs;
create policy coding_expected_outputs_staff_read on public.coding_expected_outputs
for select to authenticated using (
  exists (select 1 from public.coding_test_cases c join public.assessments a on a.id = c.assessment_id
    where c.id = test_case_id and (public.is_admin() or public.is_group_tutor(a.course_group_id)))
);

-- Reference execution jobs may be created/viewed by the educator assigned to the group.
drop policy if exists reference_jobs_staff_read on public.coding_reference_run_jobs;
create policy reference_jobs_staff_read on public.coding_reference_run_jobs
for select to authenticated using (
  exists (select 1 from public.assessments a where a.id = assessment_id and (public.is_admin() or public.is_group_tutor(a.course_group_id)))
);
drop policy if exists reference_jobs_staff_insert on public.coding_reference_run_jobs;
create policy reference_jobs_staff_insert on public.coding_reference_run_jobs
for insert to authenticated with check (
  requested_by = auth.uid() and exists (select 1 from public.assessments a where a.id = assessment_id and (public.is_admin() or public.is_group_tutor(a.course_group_id)))
);
drop policy if exists reference_jobs_staff_update on public.coding_reference_run_jobs;
create policy reference_jobs_staff_update on public.coding_reference_run_jobs
for update to authenticated using (
  exists (select 1 from public.assessments a where a.id = assessment_id and (public.is_admin() or public.is_group_tutor(a.course_group_id)))
) with check (
  exists (select 1 from public.assessments a where a.id = assessment_id and (public.is_admin() or public.is_group_tutor(a.course_group_id)))
);

-- Answer keys stay in a separate staff-only relation. The question row remains readable to enrolled students.
drop policy if exists question_keys_staff_read on public.assessment_question_keys;
create policy question_keys_staff_read on public.assessment_question_keys
for select to authenticated using (
  exists (select 1 from public.assessment_questions q join public.assessments a on a.id = q.assessment_id
    where q.id = question_id and (public.is_admin() or public.is_group_tutor(a.course_group_id)))
);
drop policy if exists question_keys_staff_manage on public.assessment_question_keys;
create policy question_keys_staff_manage on public.assessment_question_keys
for all to authenticated using (
  exists (select 1 from public.assessment_questions q join public.assessments a on a.id = q.assessment_id
    where q.id = question_id and (public.is_admin() or public.is_group_tutor(a.course_group_id)))
) with check (
  exists (select 1 from public.assessment_questions q join public.assessments a on a.id = q.assessment_id
    where q.id = question_id and (public.is_admin() or public.is_group_tutor(a.course_group_id)))
);

create or replace function public.claim_reference_run_jobs(batch_size integer default 1)
returns setof public.coding_reference_run_jobs
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required'; end if;
  update public.coding_reference_run_jobs
    set status = 'queued', started_at = null
    where status = 'running' and started_at < now() - interval '10 minutes';
  return query
  with next_jobs as (
    select id from public.coding_reference_run_jobs where status = 'queued'
    order by created_at asc for update skip locked limit greatest(1, least(batch_size, 5))
  )
  update public.coding_reference_run_jobs j set status = 'running', started_at = now(), error_message = ''
    from next_jobs n where j.id = n.id returning j.*;
end;
$$;
revoke all on function public.claim_reference_run_jobs(integer) from public, anon, authenticated;
grant execute on function public.claim_reference_run_jobs(integer) to service_role;

-- Reference files are always private; old policy from 250002 remains staff-only.

-- Migrate any legacy keys to the private relation, then blank the old student-readable column.
insert into public.assessment_question_keys(question_id, answer_key)
select id, answer_key from public.assessment_questions where answer_key is not null
on conflict (question_id) do nothing;
update public.assessment_questions set answer_key = null where answer_key is not null;

-- Students must not discover draft assignments by querying the REST API directly.
drop policy if exists assessment_select_members on public.assessments;
create policy assessment_select_members on public.assessments
for select to authenticated using (
  public.is_admin() or public.is_group_tutor(course_group_id)
  or (public.is_enrolled_group(course_group_id) and status = 'published')
);

-- Generic responses cannot be submitted before an assessment opens or after it is due.
drop policy if exists attempt_insert_student on public.assessment_attempts;
create policy attempt_insert_student on public.assessment_attempts
for insert to authenticated with check (
  student_id = auth.uid() and public.current_role() = 'student'
  and score is null and graded_by is null
  and exists (
    select 1 from public.assessments a
    where a.id = assessment_id and a.status = 'published'
      and public.is_enrolled_group(a.course_group_id)
      and (a.opens_at is null or a.opens_at <= now())
      and (a.due_at is null or a.due_at >= now())
  )
);

-- Educators may re-queue reference execution on draft questions.
grant select, insert, update on public.coding_reference_run_jobs to authenticated;

-- Only a validated educator action may queue or re-queue reference code. Clients
-- cannot mark their own reference job as ready; only the service-role worker can.
create or replace function public.queue_coding_reference_run(
  p_assessment_id uuid,
  p_solution_code text,
  p_source_filename text default 'Main.java'
)
returns public.coding_reference_run_jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  requester uuid := auth.uid();
  job public.coding_reference_run_jobs;
begin
  if requester is null or auth.role() <> 'authenticated' then
    raise exception 'Authenticated educator session required';
  end if;
  if p_solution_code is null or length(p_solution_code) = 0 or octet_length(p_solution_code) > 65536 then
    raise exception 'Reference Java source must be between 1 byte and 64 KB';
  end if;
  if not exists (
    select 1 from public.assessments a
    where a.id = p_assessment_id and a.status = 'draft'
      and (public.is_admin() or public.is_group_tutor(a.course_group_id))
  ) then
    raise exception 'Only the assigned educator may queue a reference solution for a draft assignment';
  end if;

  insert into public.coding_reference_solutions(
    assessment_id, solution_code, source_filename, execution_status,
    last_execution_error, updated_at
  ) values (
    p_assessment_id, p_solution_code,
    coalesce(nullif(trim(p_source_filename), ''), 'Main.java'),
    'queued', '', now()
  )
  on conflict (assessment_id) do update set
    solution_code = excluded.solution_code,
    source_filename = excluded.source_filename,
    execution_status = 'queued',
    last_execution_error = '',
    updated_at = now();

  insert into public.coding_reference_run_jobs(
    assessment_id, requested_by, status, error_message, created_at, started_at, completed_at
  ) values (p_assessment_id, requester, 'queued', '', now(), null, null)
  on conflict (assessment_id) do update set
    requested_by = excluded.requested_by,
    status = 'queued',
    error_message = '',
    created_at = now(),
    started_at = null,
    completed_at = null
  returning * into job;

  return job;
end;
$$;
revoke all on function public.queue_coding_reference_run(uuid, text, text) from public, anon;
grant execute on function public.queue_coding_reference_run(uuid, text, text) to authenticated;

-- Browser sessions may inspect reference status/code as educators, but only the
-- RPC above may change the queued solution or run-job state. The service worker
-- retains full access to publish trusted execution results.
revoke insert, update, delete on public.coding_reference_solutions from authenticated;
grant select on public.coding_reference_solutions to authenticated;
revoke insert, update, delete on public.coding_reference_run_jobs from authenticated;
grant select on public.coding_reference_run_jobs to authenticated;
drop policy if exists reference_jobs_staff_insert on public.coding_reference_run_jobs;
drop policy if exists reference_jobs_staff_update on public.coding_reference_run_jobs;
grant all privileges on public.coding_reference_solutions, public.coding_reference_run_jobs, public.coding_expected_outputs to service_role;


-- Multiple-choice questions are auto-marked server-side without exposing answer keys.
-- The student insert policy requires a null score; this AFTER trigger applies the
-- authoritative mark using the private answer-key table.
create or replace function public.auto_grade_multiple_choice_attempt()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  question_id uuid;
  question_points numeric(8,2);
  correct_answer text;
  submitted_answer text;
begin
  select q.id, q.points, k.answer_key ->> 'correct'
    into question_id, question_points, correct_answer
  from public.assessment_questions q
  join public.assessment_question_keys k on k.question_id = q.id
  where q.assessment_id = new.assessment_id and q.question_type = 'multiple_choice'
  order by q.position asc
  limit 1;

  if question_id is not null then
    submitted_answer := new.answers ->> question_id::text;
    update public.assessment_attempts
      set score = case when submitted_answer is not distinct from correct_answer then question_points else 0 end,
          feedback = case when submitted_answer is not distinct from correct_answer
            then 'Automatically graded: correct answer.'
            else 'Automatically graded: incorrect answer.' end,
          graded_by = null
    where id = new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists assessment_attempt_auto_grade_mcq on public.assessment_attempts;
create trigger assessment_attempt_auto_grade_mcq
after insert on public.assessment_attempts
for each row execute function public.auto_grade_multiple_choice_attempt();
