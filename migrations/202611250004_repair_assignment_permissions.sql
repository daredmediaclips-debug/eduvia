-- Repair explicit table and RPC privileges for Eduvia's course assignments + APAS worker.
-- Run after 202611250003_course_assignment_authoring.sql.
-- The RLS policies remain the row-level security boundary; these GRANTs provide the
-- table/function privileges PostgREST checks before evaluating those policies.

-- Ensure PostgREST roles can resolve objects in public.
grant usage on schema public to authenticated, service_role;

-- Browser-facing tables. RLS still decides which rows each user can read/change.
grant select, insert, update, delete on table
  public.assessments,
  public.assessment_questions,
  public.assessment_attempts,
  public.programming_assessment_settings,
  public.assignment_folders,
  public.assessment_question_keys
  to authenticated;

-- coding_test_cases has a deliberately restricted column SELECT grant from migration 003.
-- Add mutation privileges without granting SELECT on the private expected_output column.
grant insert, update, delete on table public.coding_test_cases to authenticated;

-- Students can create and read their own submissions; RLS constrains the rows.
grant select, insert on table public.coding_submissions to authenticated;
grant select on table public.coding_test_results to authenticated;
grant select on table public.coding_reference_solutions to authenticated;
grant select on table public.coding_reference_run_jobs to authenticated;
grant select on table public.coding_expected_outputs to authenticated;

-- The grading worker must be able to claim jobs and write trusted results/expected outputs.
grant all privileges on table
  public.coding_submissions,
  public.coding_test_results,
  public.coding_test_cases,
  public.coding_reference_solutions,
  public.coding_reference_run_jobs,
  public.coding_expected_outputs,
  public.programming_assessment_settings,
  public.assessments
  to service_role;

-- Re-apply RPC permissions explicitly. A worker using the anon key will still be rejected
-- by the role check inside each SECURITY DEFINER function; use the service-role secret.
revoke all on function public.claim_coding_submissions(integer) from public, anon, authenticated;
grant execute on function public.claim_coding_submissions(integer) to service_role;

revoke all on function public.claim_reference_run_jobs(integer) from public, anon, authenticated;
grant execute on function public.claim_reference_run_jobs(integer) to service_role;

-- Educator browser RPC: allowed only for the logged-in assigned tutor/admin, and only
-- queues source; the worker alone can mark the execution successful.
revoke all on function public.queue_coding_reference_run(uuid, text, text) from public, anon;
grant execute on function public.queue_coding_reference_run(uuid, text, text) to authenticated;

comment on function public.claim_coding_submissions(integer) is
  'Service-role-only RPC that atomically claims queued student coding submissions.';
comment on function public.claim_reference_run_jobs(integer) is
  'Service-role-only RPC that atomically claims educator reference-solution execution jobs.';
