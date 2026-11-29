-- Reliable per-test-case reference execution tracking and publish validation.
-- Apply after 202611250004_repair_assignment_permissions.sql.

alter table public.coding_test_cases
  add column if not exists reference_status text not null default 'pending'
    check (reference_status in ('pending','running','ready','failed')),
  add column if not exists reference_error text not null default '',
  add column if not exists reference_executed_at timestamptz;

-- Keep already-generated outputs marked as ready when upgrading an existing project.
update public.coding_test_cases c
set reference_status = 'ready', reference_error = '',
    reference_executed_at = coalesce(c.reference_executed_at, now())
where exists (select 1 from public.coding_expected_outputs o where o.test_case_id = c.id);

-- The educator UI only inserts cases and reads them. The grading worker is the only
-- component that may update per-case execution states or delete individual cases.
revoke update, delete on table public.coding_test_cases from authenticated;
grant insert on table public.coding_test_cases to authenticated;
grant select (reference_status, reference_error, reference_executed_at)
  on table public.coding_test_cases to authenticated;
grant all privileges on table public.coding_test_cases to service_role;
grant all privileges on table public.coding_expected_outputs to service_role;
grant all privileges on table public.coding_reference_solutions to service_role;
grant all privileges on table public.coding_reference_run_jobs to service_role;

-- Never allow a programming assessment to be published while any Auto-JAT case
-- is missing an expected output or has not completed reference execution.
create or replace function public.guard_programming_assessment_publish()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  total_cases integer;
  incomplete_cases integer;
  outputs_count integer;
  job_status text;
  solution_status text;
begin
  if new.status = 'published'
     and old.status is distinct from new.status
     and new.assessment_mode = 'programming' then
    select count(*) into total_cases
    from public.coding_test_cases c
    where c.assessment_id = new.id;

    if total_cases = 0 then
      raise exception 'Cannot publish this programming question: no Auto-JAT test cases were generated.';
    end if;

    select count(*) into incomplete_cases
    from public.coding_test_cases c
    where c.assessment_id = new.id and c.reference_status <> 'ready';

    select count(*) into outputs_count
    from public.coding_expected_outputs o
    join public.coding_test_cases c on c.id = o.test_case_id
    where c.assessment_id = new.id;

    select j.status into job_status
    from public.coding_reference_run_jobs j
    where j.assessment_id = new.id;

    select r.execution_status into solution_status
    from public.coding_reference_solutions r
    where r.assessment_id = new.id;

    if job_status is distinct from 'ready'
       or solution_status is distinct from 'ready'
       or incomplete_cases > 0
       or outputs_count <> total_cases then
      raise exception 'Cannot publish yet: reference solution must successfully generate expected outputs for all % test cases. Completed: %, outputs saved: %.',
        total_cases, total_cases - incomplete_cases, outputs_count;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_programming_assessment_publish() from public, anon, authenticated;
drop trigger if exists assessments_programming_publish_guard on public.assessments;
create trigger assessments_programming_publish_guard
before update of status on public.assessments
for each row execute function public.guard_programming_assessment_publish();

comment on column public.coding_test_cases.reference_status is
  'Trusted grading-worker status for executing the educator reference solution against this case.';
comment on column public.coding_test_cases.reference_error is
  'Reference execution compiler/runtime error for this specific test case.';


-- Expected execution outcomes for Auto-JAT programming assessments.
-- Execution rules are private to educators/admins.
-- Verified reference exceptions are also private.

create table if not exists public.coding_execution_rules (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null
    references public.assessments(id) on delete cascade,
  input_variable text not null,
  condition_key text not null,
  execution_mode text not null default 'normal'
    check (execution_mode in (
      'normal',
      'expected_exception',
      'handle_invalid'
    )),
  exception_class text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint coding_execution_rules_unique
    unique (assessment_id, input_variable, condition_key),

  constraint coding_execution_rules_exception_check
    check (
      (execution_mode = 'expected_exception'
        and exception_class is not null
        and length(trim(exception_class)) > 0)
      or
      (execution_mode <> 'expected_exception'
        and exception_class is null)
    )
);

create table if not exists public.coding_reference_exceptions (
  test_case_id uuid primary key
    references public.coding_test_cases(id) on delete cascade,
  exception_class text not null,
  exception_message text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists coding_execution_rules_assessment_idx
  on public.coding_execution_rules(assessment_id);

alter table public.coding_execution_rules enable row level security;
alter table public.coding_reference_exceptions enable row level security;

-- Educators and admins can manage execution rules for their assessments.
drop policy if exists "Staff manage coding execution rules"
  on public.coding_execution_rules;

create policy "Staff manage coding execution rules"
on public.coding_execution_rules
for all
to authenticated
using (
  exists (
    select 1
    from public.assessments a
    where a.id = assessment_id
      and (
        public.is_admin()
        or public.is_group_tutor(a.course_group_id)
      )
  )
)
with check (
  exists (
    select 1
    from public.assessments a
    where a.id = assessment_id
      and (
        public.is_admin()
        or public.is_group_tutor(a.course_group_id)
      )
  )
);

-- Only staff can read verified reference exception outcomes.
drop policy if exists "Staff read coding reference exceptions"
  on public.coding_reference_exceptions;

create policy "Staff read coding reference exceptions"
on public.coding_reference_exceptions
for select
to authenticated
using (
  exists (
    select 1
    from public.coding_test_cases tc
    join public.assessments a on a.id = tc.assessment_id
    where tc.id = test_case_id
      and (
        public.is_admin()
        or public.is_group_tutor(a.course_group_id)
      )
  )
);

grant select, insert, update, delete
  on public.coding_execution_rules to authenticated;

grant select
  on public.coding_reference_exceptions to authenticated;

grant all
  on public.coding_execution_rules to service_role;

grant all
  on public.coding_reference_exceptions to service_role;


-- Update the database publish guard.
-- Each case must have a completed reference execution and either:
--   1. A normal expected-output record, or
--   2. A verified expected-exception record.

create or replace function public.guard_programming_assessment_publish()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_case_count integer;
  v_incomplete_count integer;
  v_job_status text;
  v_reference_status text;
begin
  if new.status <> 'published'
     or (
       coalesce(new.assignment_type, '') <> 'programming'
       and coalesce(new.assessment_mode, '') <> 'programming'
     )
  then
    return new;
  end if;

  select count(*)
  into v_case_count
  from public.coding_test_cases
  where assessment_id = new.id;

  if v_case_count = 0 then
    raise exception 'A programming assessment must have at least one test case.';
  end if;

  select count(*)
  into v_incomplete_count
  from public.coding_test_cases tc
  where tc.assessment_id = new.id
    and (
      tc.reference_status <> 'ready'
      or (
        not exists (
          select 1
          from public.coding_expected_outputs eo
          where eo.test_case_id = tc.id
        )
        and not exists (
          select 1
          from public.coding_reference_exceptions re
          where re.test_case_id = tc.id
        )
      )
    );

  if v_incomplete_count > 0 then
    raise exception
      'Cannot publish: % test case(s) do not have a verified expected output or expected exception.',
      v_incomplete_count;
  end if;

  select status
  into v_job_status
  from public.coding_reference_run_jobs
  where assessment_id = new.id;

  if v_job_status is distinct from 'ready' then
    raise exception
      'Cannot publish: the reference execution job is not ready.';
  end if;

  select execution_status
  into v_reference_status
  from public.coding_reference_solutions
  where assessment_id = new.id;

  if v_reference_status is distinct from 'ready' then
    raise exception
      'Cannot publish: the reference solution is not ready.';
  end if;

  return new;
end;
$$;


-- ============================================================
-- Eduvia: Attempt history, 60-minute window, score penalties,
--         per-test-case lecturer feedback and class analytics
-- Migration: 202611260002_attempt_history_feedback.sql
-- ============================================================

-- 1. Extend existing submissions.
ALTER TABLE public.coding_submissions
  ADD COLUMN IF NOT EXISTS first_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS raw_score numeric,
  ADD COLUMN IF NOT EXISTS score_multiplier numeric(5,2) NOT NULL DEFAULT 1.00;

-- Backfill existing submissions using the earliest attempt.
WITH first_attempts AS (
  SELECT
    assessment_id,
    student_id,
    MIN(submitted_at) AS first_submitted_at
  FROM public.coding_submissions
  GROUP BY assessment_id, student_id
)
UPDATE public.coding_submissions s
SET first_attempt_at = f.first_submitted_at
FROM first_attempts f
WHERE s.assessment_id = f.assessment_id
  AND s.student_id = f.student_id
  AND s.first_attempt_at IS NULL;

-- Preserve existing scores as raw scores for historical submissions.
UPDATE public.coding_submissions
SET raw_score = total_score
WHERE raw_score IS NULL
  AND total_score IS NOT NULL;

-- Backfill the historical attempt multipliers.
UPDATE public.coding_submissions
SET score_multiplier =
  GREATEST(0, 1 - (0.10 * (attempt_number - 1)));

ALTER TABLE public.coding_submissions
  ALTER COLUMN first_attempt_at SET NOT NULL;


-- 2. Extend the existing attempt guard.
--    Existing advisory locking and maximum-attempt enforcement remain.
--    The 60-minute deadline is measured from the first submission.

CREATE OR REPLACE FUNCTION public.guard_coding_submission_attempt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  allowed_attempts integer;
  used_attempts integer;
  original_first_attempt timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtext(NEW.assessment_id::text),
    hashtext(NEW.student_id::text)
  );

  SELECT COALESCE(s.max_attempts, 1)
  INTO allowed_attempts
  FROM public.assessments a
  LEFT JOIN public.programming_assessment_settings s
    ON s.assessment_id = a.id
  WHERE a.id = NEW.assessment_id;

  allowed_attempts := COALESCE(allowed_attempts, 1);

  SELECT
    COUNT(*),
    MIN(first_attempt_at)
  INTO
    used_attempts,
    original_first_attempt
  FROM public.coding_submissions
  WHERE assessment_id = NEW.assessment_id
    AND student_id = NEW.student_id;

  -- Enforce the lecturer's maximum number of attempts.
  IF used_attempts >= allowed_attempts THEN
    RAISE EXCEPTION 'Maximum number of attempts reached';
  END IF;

  -- First attempt starts the 60-minute submission window.
  IF used_attempts = 0 THEN
    NEW.first_attempt_at := COALESCE(
      NEW.submitted_at,
      clock_timestamp()
    );
  ELSE
    NEW.first_attempt_at := original_first_attempt;

    IF NEW.first_attempt_at IS NULL THEN
      RAISE EXCEPTION 'Unable to determine the first attempt time';
    END IF;

    IF clock_timestamp() >
       NEW.first_attempt_at + INTERVAL '60 minutes' THEN
      RAISE EXCEPTION
        'The 60-minute submission window has expired';
    END IF;
  END IF;

  NEW.attempt_number := used_attempts + 1;

  -- First attempt = 100%, each subsequent attempt loses 10%.
  NEW.score_multiplier := GREATEST(
    0,
    1 - (0.10 * (NEW.attempt_number - 1))
  );

  NEW.status := 'queued';
  NEW.total_score := NULL;
  NEW.raw_score := NULL;
  NEW.max_score := NULL;
  NEW.grade_label := NULL;
  NEW.graded_at := NULL;
  NEW.claimed_at := NULL;

  RETURN NEW;
END;
$function$;


-- 3. Create per-test-case lecturer feedback.
--    Each feedback entry belongs to one student's specific test result.

CREATE TABLE IF NOT EXISTS public.coding_test_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  test_result_id uuid NOT NULL UNIQUE
    REFERENCES public.coding_test_results(id)
    ON DELETE CASCADE,

  feedback text NOT NULL DEFAULT '',

  educator_id uuid NOT NULL DEFAULT auth.uid(),

  created_at timestamptz NOT NULL DEFAULT now(),

  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.coding_test_feedback ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE
ON public.coding_test_feedback
TO authenticated;

GRANT ALL
ON public.coding_test_feedback
TO service_role;

-- Students can read feedback on their own submissions.
-- Admins and tutors can read feedback for assessments they manage.
DROP POLICY IF EXISTS coding_test_feedback_select
ON public.coding_test_feedback;

CREATE POLICY coding_test_feedback_select
ON public.coding_test_feedback
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.coding_test_results r
    JOIN public.coding_submissions s
      ON s.id = r.submission_id
    JOIN public.assessments a
      ON a.id = s.assessment_id
    WHERE r.id = coding_test_feedback.test_result_id
      AND (
        s.student_id = auth.uid()
        OR public.is_admin()
        OR public.is_group_tutor(a.course_group_id)
      )
  )
);

-- Only admins and tutors can create feedback.
DROP POLICY IF EXISTS coding_test_feedback_insert
ON public.coding_test_feedback;

CREATE POLICY coding_test_feedback_insert
ON public.coding_test_feedback
FOR INSERT
TO authenticated
WITH CHECK (
  educator_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.coding_test_results r
    JOIN public.coding_submissions s
      ON s.id = r.submission_id
    JOIN public.assessments a
      ON a.id = s.assessment_id
    WHERE r.id = coding_test_feedback.test_result_id
      AND (
        public.is_admin()
        OR public.is_group_tutor(a.course_group_id)
      )
  )
);

-- Only admins and tutors can edit feedback.
DROP POLICY IF EXISTS coding_test_feedback_update
ON public.coding_test_feedback;

CREATE POLICY coding_test_feedback_update
ON public.coding_test_feedback
FOR UPDATE
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.coding_test_results r
    JOIN public.coding_submissions s
      ON s.id = r.submission_id
    JOIN public.assessments a
      ON a.id = s.assessment_id
    WHERE r.id = coding_test_feedback.test_result_id
      AND (
        public.is_admin()
        OR public.is_group_tutor(a.course_group_id)
      )
  )
)
WITH CHECK (
  educator_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.coding_test_results r
    JOIN public.coding_submissions s
      ON s.id = r.submission_id
    JOIN public.assessments a
      ON a.id = s.assessment_id
    WHERE r.id = coding_test_feedback.test_result_id
      AND (
        public.is_admin()
        OR public.is_group_tutor(a.course_group_id)
      )
  )
);


-- 4. Most-missed test-case analytics.
--    Each student is counted only once, using their latest attempt.
--    This prevents repeated submissions from inflating failure counts.

CREATE OR REPLACE VIEW public.coding_most_missed_test_cases
WITH (security_invoker = true)
AS
WITH ranked_submissions AS (
  SELECT
    s.id,
    s.assessment_id,
    s.student_id,
    s.attempt_number,
    s.status,
    ROW_NUMBER() OVER (
      PARTITION BY s.assessment_id, s.student_id
      ORDER BY s.attempt_number DESC, s.submitted_at DESC
    ) AS attempt_rank
  FROM public.coding_submissions s
),
latest_graded AS (
  SELECT
    id,
    assessment_id,
    student_id
  FROM ranked_submissions
  WHERE attempt_rank = 1
    AND status = 'graded'
)
SELECT
  ls.assessment_id,
  r.test_case_id,
  r.test_case_title,
  COUNT(DISTINCT ls.student_id) AS total_students,
  COUNT(DISTINCT ls.student_id)
    FILTER (WHERE r.passed = false) AS failed_students,
  ROUND(
    100.0 * COUNT(DISTINCT ls.student_id)
      FILTER (WHERE r.passed = false)
      / NULLIF(COUNT(DISTINCT ls.student_id), 0),
    2
  ) AS failure_rate
FROM latest_graded ls
JOIN public.coding_test_results r
  ON r.submission_id = ls.id
WHERE r.test_case_id IS NOT NULL
GROUP BY
  ls.assessment_id,
  r.test_case_id,
  r.test_case_title;

GRANT SELECT
ON public.coding_most_missed_test_cases
TO authenticated;


-- ============================================================
-- End migration
-- ============================================================

ALTER TABLE public.coding_test_results
ADD COLUMN IF NOT EXISTS feedback_level integer
CHECK (feedback_level BETWEEN 1 AND 3);