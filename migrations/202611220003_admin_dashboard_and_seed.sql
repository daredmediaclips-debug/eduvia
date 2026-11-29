-- Eduvia: admin overview metrics and database-backed sample records
alter table public.courses add column if not exists published boolean not null default false;
create index if not exists courses_semester_published_idx on public.courses(semester_id,published);

-- Published course visibility: admins see everything; students only see published courses.
drop policy if exists course_select on public.courses;
create policy course_select on public.courses for select to authenticated
using (public.is_admin() or published or public.current_role()='educator' or public.is_enrolled_course(id));



-- Prevent admins from lowering a course capacity below its current enrolled count.
create or replace function public.course_capacity_guard()
returns trigger language plpgsql set search_path=public
as $$
declare enrolled_count integer;
begin
  if new.max_students < old.max_students then
    select count(*) into enrolled_count from public.enrollments where course_id=old.id and status='enrolled';
    if new.max_students < enrolled_count then raise exception 'Capacity cannot be lower than current enrollment (% students)', enrolled_count; end if;
  end if;
  return new;
end $$;
drop trigger if exists course_capacity_guard_trigger on public.courses;
create trigger course_capacity_guard_trigger before update of max_students on public.courses for each row execute function public.course_capacity_guard();

-- Students may enroll only in published courses. Capacity is enforced as well.
create or replace function public.enrollment_guard()
returns trigger language plpgsql security definer set search_path=public
as $$
declare sem uuid; capacity integer; enrolled_count integer; n integer; is_published boolean;
begin
  if public.current_role() <> 'student' then raise exception 'Only students may enroll'; end if;
  perform pg_advisory_xact_lock(hashtext(new.course_id::text));
  select semester_id,max_students,published into sem,capacity,is_published from public.courses where id=new.course_id;
  if sem is distinct from new.semester_id then raise exception 'Semester mismatch'; end if;
  if not is_published then raise exception 'Course is not published'; end if;
  if not exists(select 1 from public.semesters where id=new.semester_id and status='active') then raise exception 'Semester is not active'; end if;
  if exists(select 1 from public.enrollments where student_id=new.student_id and course_id=new.course_id and semester_id=new.semester_id and status='enrolled') then raise exception 'Already enrolled in this course'; end if;
  select count(distinct course_id) into n from public.enrollments where student_id=new.student_id and semester_id=new.semester_id and status='enrolled';
  if n>=5 then raise exception 'Maximum 5 courses per semester'; end if;
  if capacity>0 then
    select count(*) into enrolled_count from public.enrollments where course_id=new.course_id and semester_id=new.semester_id and status='enrolled';
    if enrolled_count>=capacity then raise exception 'Course enrollment capacity reached'; end if;
  end if;
  return new;
end $$;

-- Seed an active semester only if one does not exist.
insert into public.semesters(name,starts_on,ends_on,status)
select 'Eduvia Demo Semester 2026',date '2026-09-01',date '2027-01-31','active'
where not exists(select 1 from public.semesters where status='active');

-- Seed courses using the active semester. Codes are intentionally distinct and idempotent.
insert into public.courses(code,title,description,semester_id,max_students,published)
select s.code,s.title,s.description,sem.id,s.capacity,false
from (values
 ('STIA114','Introduction to Information Systems','Sample course used to demonstrate course management and assessment analytics.',50),
 ('STIA201','Database Management','Sample database course with course groups and graded assessment records.',40),
 ('BUS310','Business Management','Sample business course for enrollment and performance reports.',50),
 ('DS201','Foundations of Data Science','Sample data analytics course for dashboard charts.',40)
) s(code,title,description,capacity)
join (select id from public.semesters where status='active' order by starts_on desc nulls last limit 1) sem on true
on conflict(code,semester_id) do nothing;

insert into public.course_groups(course_id,group_name)
select c.id,g.group_name from public.courses c
cross join (values('Group A'),('Group B')) g(group_name)
where c.code in ('STIA114','STIA201','BUS310','DS201')
on conflict(course_id,group_name) do nothing;

-- Assign the first available educators to seeded groups. If no educators exist, this step safely does nothing.
insert into public.course_tutors(course_group_id,tutor_id,assigned_by)
select g.id,educator.id,null
from public.course_groups g
join public.courses c on c.id=g.course_id
cross join lateral (select id from public.profiles where role='educator' order by created_at limit 1) educator
where c.code in ('STIA114','STIA201','BUS310','DS201')
on conflict(course_group_id,tutor_id) do nothing;

-- Publish seeded courses that have a tutor assigned; courses without educators remain unpublished.
update public.courses c set published=exists(
 select 1 from public.course_groups g join public.course_tutors t on t.course_group_id=g.id where g.course_id=c.id
) where c.code in ('STIA114','STIA201','BUS310','DS201');

-- Enroll up to 12 existing student profiles across demo courses/groups. This creates real enrollment rows.
alter table public.enrollments disable trigger enrollment_guard_trigger;
with students as (select id,row_number() over(order by created_at,id) rn from public.profiles where role='student' limit 12),
seed_courses as (select c.id,c.code,sem.id semester_id,row_number() over(order by c.code) course_no from public.courses c join public.semesters sem on sem.id=c.semester_id where c.code in ('STIA114','STIA201','BUS310','DS201') and sem.status='active' and c.published),
groups as (select g.id,g.course_id,row_number() over(partition by g.course_id order by g.group_name) group_no from public.course_groups g)
insert into public.enrollments(student_id,course_id,course_group_id,semester_id,status)
select s.id,c.id,g.id,c.semester_id,'enrolled'
from students s join seed_courses c on c.course_no=((s.rn-1)%4)+1
join groups g on g.course_id=c.id and g.group_no=((s.rn-1)%2)+1
on conflict(student_id,course_id,semester_id) do nothing;
alter table public.enrollments enable trigger enrollment_guard_trigger;

-- Add one sample graded assessment per seeded course/group, then graded attempts for enrolled students.
insert into public.assessments(course_group_id,created_by,title,instructions,kind,status,points)
select g.id,coalesce((select tutor_id from public.course_tutors where course_group_id=g.id limit 1),(select id from public.profiles where role='admin' limit 1)),
       c.code||' Sample Assessment','Seeded database record for dashboard performance analytics.','quiz','closed',100
from public.course_groups g join public.courses c on c.id=g.course_id
where c.code in ('STIA114','STIA201','BUS310','DS201')
and coalesce((select tutor_id from public.course_tutors where course_group_id=g.id limit 1),(select id from public.profiles where role='admin' limit 1)) is not null
and not exists(select 1 from public.assessments a where a.course_group_id=g.id and a.title=c.code||' Sample Assessment');

insert into public.assessment_attempts(assessment_id,student_id,answers,score,submitted_at,feedback)
select a.id,e.student_id,'{}'::jsonb,
       (55 + ((row_number() over(partition by a.id order by e.student_id)*7 + length(c.code)*3) % 46)::numeric),
       now() - ((row_number() over(partition by a.id order by e.student_id))::int * interval '1 day'),
       'Sample graded attempt for dashboard demonstration.'
from public.assessments a join public.course_groups g on g.id=a.course_group_id join public.courses c on c.id=g.course_id
join public.enrollments e on e.course_group_id=g.id and e.status='enrolled'
where a.title=c.code||' Sample Assessment' and c.code in ('STIA114','STIA201','BUS310','DS201')
on conflict(assessment_id,student_id) do nothing;
