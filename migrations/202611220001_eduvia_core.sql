-- Eduvia core schema for Supabase/Postgres. Review before production.
create extension if not exists pgcrypto;
create type public.user_role as enum ('student','educator','admin');
create type public.semester_status as enum ('draft','active','archived');
create type public.enrollment_status as enum ('enrolled','withdrawn','completed');
create type public.material_kind as enum ('document','slide','video','link','image','other');
create type public.assessment_kind as enum ('quiz','exam','assignment');
create type public.assessment_status as enum ('draft','published','closed');
create type public.chat_room_kind as enum ('course','group');
create type public.class_status as enum ('scheduled','live','ended','cancelled');

create table public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 full_name text not null default '', role public.user_role not null default 'student',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.semesters (
 id uuid primary key default gen_random_uuid(), name text not null unique,
 starts_on date, ends_on date, status public.semester_status not null default 'draft',
 created_by uuid references public.profiles(id), created_at timestamptz not null default now(),
 check(ends_on is null or starts_on is null or ends_on >= starts_on)
);
create unique index one_active_semester on public.semesters(status) where status='active';
create table public.courses (
 id uuid primary key default gen_random_uuid(), code text not null, title text not null,
 description text not null default '', semester_id uuid not null references public.semesters(id),
 created_by uuid references public.profiles(id), created_at timestamptz not null default now(),
 unique(code,semester_id)
);
create table public.course_groups (
 id uuid primary key default gen_random_uuid(), course_id uuid not null references public.courses(id) on delete cascade,
 group_name text not null, created_at timestamptz not null default now(),
 unique(course_id,group_name), unique(id,course_id)
);
create table public.course_tutors (
 course_group_id uuid not null references public.course_groups(id) on delete cascade,
 tutor_id uuid not null references public.profiles(id) on delete cascade,
 assigned_by uuid references public.profiles(id), assigned_at timestamptz not null default now(),
 primary key(course_group_id,tutor_id)
);
create table public.enrollments (
 id uuid primary key default gen_random_uuid(), student_id uuid not null references public.profiles(id) on delete cascade,
 course_id uuid not null references public.courses(id) on delete cascade, course_group_id uuid not null,
 semester_id uuid not null references public.semesters(id), status public.enrollment_status not null default 'enrolled',
 enrolled_at timestamptz not null default now(),
 foreign key(course_group_id,course_id) references public.course_groups(id,course_id) on delete cascade,
 unique(student_id,course_id,semester_id)
);
create table public.learning_materials (
 id uuid primary key default gen_random_uuid(), course_group_id uuid not null references public.course_groups(id) on delete cascade,
 uploaded_by uuid not null references public.profiles(id), title text not null, description text not null default '',
 kind public.material_kind not null default 'other', storage_path text, external_url text,
 week_number integer not null default 1 check(week_number between 1 and 52), published boolean not null default false,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(storage_path is not null or external_url is not null)
);
create table public.material_progress (
 material_id uuid not null references public.learning_materials(id) on delete cascade,
 student_id uuid not null references public.profiles(id) on delete cascade, viewed_at timestamptz,
 downloaded_at timestamptz, progress_percent numeric(5,2) not null default 0 check(progress_percent between 0 and 100),
 highlights jsonb not null default '[]'::jsonb, updated_at timestamptz not null default now(),
 primary key(material_id,student_id)
);
create table public.assessments (
 id uuid primary key default gen_random_uuid(), course_group_id uuid not null references public.course_groups(id) on delete cascade,
 created_by uuid not null references public.profiles(id), title text not null, instructions text not null default '',
 kind public.assessment_kind not null, status public.assessment_status not null default 'draft',
 points numeric(8,2) not null default 0 check(points>=0), opens_at timestamptz, due_at timestamptz,
 created_at timestamptz not null default now(), check(due_at is null or opens_at is null or due_at>=opens_at)
);
create table public.assessment_questions (
 id uuid primary key default gen_random_uuid(), assessment_id uuid not null references public.assessments(id) on delete cascade,
 position integer not null, question_text text not null,
 question_type text not null check(question_type in ('multiple_choice','short_answer','essay')),
 options jsonb not null default '[]'::jsonb, points numeric(8,2) not null default 0 check(points>=0),
 answer_key jsonb, unique(assessment_id,position)
);
create table public.assessment_attempts (
 id uuid primary key default gen_random_uuid(), assessment_id uuid not null references public.assessments(id) on delete cascade,
 student_id uuid not null references public.profiles(id) on delete cascade, answers jsonb not null default '{}'::jsonb,
 score numeric(8,2), submitted_at timestamptz, graded_by uuid references public.profiles(id),
 feedback text not null default '', created_at timestamptz not null default now(), unique(assessment_id,student_id)
);
create table public.chat_rooms (
 id uuid primary key default gen_random_uuid(), course_id uuid not null references public.courses(id) on delete cascade,
 course_group_id uuid references public.course_groups(id) on delete cascade, kind public.chat_room_kind not null,
 created_at timestamptz not null default now(),
 check((kind='course' and course_group_id is null) or (kind='group' and course_group_id is not null)),
 unique(course_id,kind,course_group_id)
);
create table public.chat_messages (
 id uuid primary key default gen_random_uuid(), room_id uuid not null references public.chat_rooms(id) on delete cascade,
 sender_id uuid not null references public.profiles(id) on delete cascade,
 body text not null check(length(trim(body)) between 1 and 10000), created_at timestamptz not null default now()
);
create table public.virtual_classes (
 id uuid primary key default gen_random_uuid(), course_group_id uuid not null references public.course_groups(id) on delete cascade,
 created_by uuid not null references public.profiles(id), title text not null, starts_at timestamptz not null,
 meeting_url text, status public.class_status not null default 'scheduled',
 started_at timestamptz, ended_at timestamptz, created_at timestamptz not null default now(),
 check(ended_at is null or started_at is null or ended_at>=started_at)
);
create table public.semester_archives (
 id uuid primary key default gen_random_uuid(), semester_id uuid not null references public.semesters(id),
 archived_by uuid not null references public.profiles(id), archived_at timestamptz not null default now(),
 snapshot jsonb not null
);

create function public.current_role() returns public.user_role language sql stable security definer set search_path=public
as $$ select role from public.profiles where id=auth.uid() $$;
create function public.is_admin() returns boolean language sql stable security definer set search_path=public
as $$ select coalesce(public.current_role()='admin',false) $$;
create function public.is_group_tutor(gid uuid) returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.course_tutors where course_group_id=gid and tutor_id=auth.uid()) $$;
create function public.is_enrolled_group(gid uuid) returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.enrollments where course_group_id=gid and student_id=auth.uid() and status='enrolled') $$;
create function public.is_enrolled_course(cid uuid) returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.enrollments where course_id=cid and student_id=auth.uid() and status='enrolled') $$;

create function public.enrollment_guard() returns trigger language plpgsql security definer set search_path=public
as $$ declare sem uuid; n int; begin
 if public.current_role() <> 'student' then raise exception 'Only students may enroll'; end if;
 select semester_id into sem from public.courses where id=new.course_id;
 if sem is distinct from new.semester_id then raise exception 'Semester mismatch'; end if;
 if not exists(select 1 from public.semesters where id=new.semester_id and status='active') then raise exception 'Semester is not active'; end if;
 if exists(select 1 from public.enrollments where student_id=new.student_id and course_id=new.course_id and semester_id=new.semester_id and status='enrolled') then raise exception 'Already enrolled in this course'; end if;
 select count(distinct course_id) into n from public.enrollments where student_id=new.student_id and semester_id=new.semester_id and status='enrolled';
 if n>=5 then raise exception 'Maximum 5 courses per semester'; end if;
 return new; end $$;
create trigger enrollment_guard_trigger before insert on public.enrollments for each row execute function public.enrollment_guard();

create function public.profile_role_guard() returns trigger language plpgsql security definer set search_path=public
as $$ begin if auth.uid() is not null and not public.is_admin() and new.role<>old.role then raise exception 'Admin only role change'; end if; return new; end $$;
create trigger profile_role_guard_trigger before update on public.profiles for each row execute function public.profile_role_guard();
create function public.new_auth_profile() returns trigger language plpgsql security definer set search_path=public
as $$ begin insert into public.profiles(id,full_name,role) values(new.id,coalesce(new.raw_user_meta_data->>'full_name',''),'student') on conflict(id) do nothing; return new; end $$;
create trigger auth_user_profile_trigger after insert on auth.users for each row execute function public.new_auth_profile();

alter table public.profiles enable row level security;
alter table public.semesters enable row level security;
alter table public.courses enable row level security;
alter table public.course_groups enable row level security;
alter table public.course_tutors enable row level security;
alter table public.enrollments enable row level security;
alter table public.learning_materials enable row level security;
alter table public.material_progress enable row level security;
alter table public.assessments enable row level security;
alter table public.assessment_questions enable row level security;
alter table public.assessment_attempts enable row level security;
alter table public.chat_rooms enable row level security;
alter table public.chat_messages enable row level security;
alter table public.virtual_classes enable row level security;
alter table public.semester_archives enable row level security;

create policy profile_select on public.profiles for select using(id=auth.uid() or public.is_admin());
create policy profile_update on public.profiles for update using(id=auth.uid() or public.is_admin()) with check(id=auth.uid() or public.is_admin());
create policy semester_select on public.semesters for select to authenticated using(true);
create policy semester_admin on public.semesters for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy course_select on public.courses for select to authenticated using(true);
create policy course_admin on public.courses for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy group_select on public.course_groups for select to authenticated using(true);
create policy group_admin on public.course_groups for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy tutor_select on public.course_tutors for select to authenticated using(true);
create policy tutor_admin on public.course_tutors for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy enrollment_select on public.enrollments for select to authenticated using(student_id=auth.uid() or public.is_admin() or public.is_group_tutor(course_group_id));
create policy enrollment_insert_self on public.enrollments for insert to authenticated with check(student_id=auth.uid() and public.current_role()='student');
create policy enrollment_admin_update on public.enrollments for update to authenticated using(public.is_admin()) with check(public.is_admin());

create policy material_select_members on public.learning_materials for select to authenticated using(published and (public.is_enrolled_group(course_group_id) or public.is_group_tutor(course_group_id) or public.is_admin()));
create policy material_manage_tutor_admin on public.learning_materials for all to authenticated using(public.is_group_tutor(course_group_id) or public.is_admin()) with check((public.is_group_tutor(course_group_id) or public.is_admin()) and uploaded_by=auth.uid());
create policy progress_select on public.material_progress for select to authenticated using(student_id=auth.uid() or public.is_admin() or exists(select 1 from public.learning_materials m where m.id=material_id and public.is_group_tutor(m.course_group_id)));
create policy progress_write_self on public.material_progress for all to authenticated using(student_id=auth.uid()) with check(student_id=auth.uid());

create policy assessment_select_members on public.assessments for select to authenticated using(public.is_enrolled_group(course_group_id) or public.is_group_tutor(course_group_id) or public.is_admin());
create policy assessment_manage on public.assessments for all to authenticated using(public.is_group_tutor(course_group_id) or public.is_admin()) with check((public.is_group_tutor(course_group_id) or public.is_admin()) and created_by=auth.uid());
create policy question_select on public.assessment_questions for select to authenticated using(exists(select 1 from public.assessments a where a.id=assessment_id and (public.is_group_tutor(a.course_group_id) or public.is_admin() or (public.is_enrolled_group(a.course_group_id) and a.status='published'))));
create policy question_manage on public.assessment_questions for all to authenticated using(exists(select 1 from public.assessments a where a.id=assessment_id and (public.is_group_tutor(a.course_group_id) or public.is_admin()))) with check(exists(select 1 from public.assessments a where a.id=assessment_id and (public.is_group_tutor(a.course_group_id) or public.is_admin())));
create policy attempt_select on public.assessment_attempts for select to authenticated using(student_id=auth.uid() or public.is_admin() or exists(select 1 from public.assessments a where a.id=assessment_id and public.is_group_tutor(a.course_group_id)));
create policy attempt_insert_student on public.assessment_attempts for insert to authenticated with check(student_id=auth.uid() and public.current_role()='student' and exists(select 1 from public.assessments a where a.id=assessment_id and a.status='published' and public.is_enrolled_group(a.course_group_id)));
create policy attempt_update_student_unsent on public.assessment_attempts for update to authenticated using(student_id=auth.uid() and submitted_at is null) with check(student_id=auth.uid());
create policy attempt_grade_tutor_admin on public.assessment_attempts for update to authenticated using(public.is_admin() or exists(select 1 from public.assessments a where a.id=assessment_id and public.is_group_tutor(a.course_group_id))) with check(public.is_admin() or exists(select 1 from public.assessments a where a.id=assessment_id and public.is_group_tutor(a.course_group_id)));

create policy room_select_members on public.chat_rooms for select to authenticated using(public.is_admin() or (kind='course' and public.is_enrolled_course(course_id)) or (kind='group' and public.is_enrolled_group(course_group_id)));
create policy message_select_members on public.chat_messages for select to authenticated using(exists(select 1 from public.chat_rooms r where r.id=room_id and (public.is_admin() or (r.kind='course' and public.is_enrolled_course(r.course_id)) or (r.kind='group' and public.is_enrolled_group(r.course_group_id)))));
create policy message_insert_members on public.chat_messages for insert to authenticated with check(sender_id=auth.uid() and exists(select 1 from public.chat_rooms r where r.id=room_id and ((r.kind='course' and public.is_enrolled_course(r.course_id)) or (r.kind='group' and public.is_enrolled_group(r.course_group_id)))));

create policy class_select_members on public.virtual_classes for select to authenticated using(public.is_admin() or public.is_group_tutor(course_group_id) or public.is_enrolled_group(course_group_id));
create policy class_manage_tutor_admin on public.virtual_classes for all to authenticated using(public.is_admin() or public.is_group_tutor(course_group_id)) with check((public.is_admin() or public.is_group_tutor(course_group_id)) and created_by=auth.uid());
create policy archive_admin_only on public.semester_archives for all to authenticated using(public.is_admin()) with check(public.is_admin());

create index enrollments_student_semester_idx on public.enrollments(student_id,semester_id,status);
create index enrollments_group_idx on public.enrollments(course_group_id,status);
create index materials_group_week_idx on public.learning_materials(course_group_id,week_number,published);
create index progress_student_idx on public.material_progress(student_id);
create index assessments_group_status_idx on public.assessments(course_group_id,status);
create index attempts_student_idx on public.assessment_attempts(student_id);
create index chat_messages_room_time_idx on public.chat_messages(room_id,created_at desc);
create index virtual_classes_group_start_idx on public.virtual_classes(course_group_id,starts_at);




alter table public.courses
  add column if not exists max_students integer not null default 0
  check (max_students >= 0);

create or replace function public.enrollment_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  sem uuid;
  capacity integer;
  enrolled_count integer;
  n integer;
begin
  if public.current_role() <> 'student' then
    raise exception 'Only students may enroll';
  end if;

  -- Serialize enrollment checks for the same course to prevent over-capacity races.
  perform pg_advisory_xact_lock(hashtext(new.course_id::text));

  select semester_id, max_students
    into sem, capacity
    from public.courses
   where id = new.course_id;

  if sem is distinct from new.semester_id then
    raise exception 'Semester mismatch';
  end if;

  if not exists (
    select 1 from public.semesters
     where id = new.semester_id and status = 'active'
  ) then
    raise exception 'Semester is not active';
  end if;

  if exists (
    select 1 from public.enrollments
     where student_id = new.student_id
       and course_id = new.course_id
       and semester_id = new.semester_id
       and status = 'enrolled'
  ) then
    raise exception 'Already enrolled in this course';
  end if;

  select count(distinct course_id) into n
    from public.enrollments
   where student_id = new.student_id
     and semester_id = new.semester_id
     and status = 'enrolled';

  if n >= 5 then
    raise exception 'Maximum 5 courses per semester';
  end if;

  if capacity > 0 then
    select count(*) into enrolled_count
      from public.enrollments
     where course_id = new.course_id
       and semester_id = new.semester_id
       and status = 'enrolled';

    if enrolled_count >= capacity then
      raise exception 'Course enrollment capacity reached';
    end if;
  end if;

  return new;
end;
$$;