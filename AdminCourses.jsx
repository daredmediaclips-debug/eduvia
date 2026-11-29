import React, { useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";

const emptyCourse = { code: "", title: "", description: "", max_students: 50, semester_id: "", groups: "Group A\nGroup B", educator_ids: [] };

export default function AdminCourses({ notify }) {
  const [courses, setCourses] = useState([]);
  const [semesters, setSemesters] = useState([]);
  const [educators, setEducators] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [courseModal, setCourseModal] = useState(null);
  const [semesterModal, setSemesterModal] = useState(false);
  const [groupModal, setGroupModal] = useState(null);
  const [busy, setBusy] = useState(false);

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const [courseRes, semesterRes, educatorRes, groupRes, tutorRes, enrollmentRes] = await Promise.all([
        supabase.from("courses").select("id,code,title,description,max_students,semester_id,created_at,semesters(name)").order("created_at", { ascending: false }),
        supabase.from("semesters").select("id,name,status,starts_on,ends_on").order("starts_on", { ascending: false }),
        supabase.from("profiles").select("id,full_name").eq("role", "educator").order("full_name"),
        supabase.from("course_groups").select("id,course_id,group_name").order("group_name"),
        supabase.from("course_tutors").select("course_group_id,tutor_id"),
        supabase.from("enrollments").select("course_group_id,status").eq("status", "enrolled"),
      ]);
      for (const result of [courseRes, semesterRes, educatorRes, groupRes, tutorRes, enrollmentRes]) {
        if (result.error) throw result.error;
      }
      const educatorMap = Object.fromEntries((educatorRes.data || []).map((person) => [person.id, person.full_name || "Unnamed educator"]));
      const tutorsByGroup = {};
      (tutorRes.data || []).forEach((row) => {
        (tutorsByGroup[row.course_group_id] ||= []).push(row.tutor_id);
      });
      const enrolledByGroup = {};
      (enrollmentRes.data || []).forEach((row) => {
        enrolledByGroup[row.course_group_id] = (enrolledByGroup[row.course_group_id] || 0) + 1;
      });
      const groupsByCourse = {};
      (groupRes.data || []).forEach((group) => {
        (groupsByCourse[group.course_id] ||= []).push({
          ...group,
          tutorIds: tutorsByGroup[group.id] || [],
          tutors: (tutorsByGroup[group.id] || []).map((id) => educatorMap[id]).filter(Boolean),
          enrolled: enrolledByGroup[group.id] || 0,
        });
      });
      setCourses((courseRes.data || []).map((course) => ({
        ...course,
        groups: groupsByCourse[course.id] || [],
        enrolled: (groupsByCourse[course.id] || []).reduce((total, group) => total + group.enrolled, 0),
      })));
      setSemesters(semesterRes.data || []);
      setEducators(educatorRes.data || []);
    } catch (err) {
      setError(err.message || "Unable to load course data.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadData(); }, []);

  const activeSemesters = semesters.filter((semester) => semester.status === "active");
  const filtered = useMemo(() => courses.filter((course) => `${course.code} ${course.title} ${course.description}`.toLowerCase().includes(search.toLowerCase())), [courses, search]);

  async function createCourse(form) {
    setBusy(true);
    try {
      const groupNames = form.groups.split(/\r?\n/).map((name) => name.trim()).filter(Boolean);
      if (!groupNames.length) throw new Error("Add at least one course group.");
      const { data, error: rpcError } = await supabase.rpc("admin_create_course", {
        p_code: form.code.trim().toUpperCase(),
        p_title: form.title.trim(),
        p_description: form.description.trim(),
        p_semester_id: form.semester_id,
        p_max_students: Number(form.max_students),
        p_group_names: groupNames,
        p_educator_ids: form.educator_ids,
      });
      if (rpcError) throw rpcError;
      setCourseModal(null);
      await loadData();
      notify("Course created successfully.");
    } catch (err) {
      notify(err.message || "Course creation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function updateCourse(courseId, form) {
    setBusy(true);
    try {
      const { error: updateError } = await supabase.from("courses").update({
        code: form.code.trim().toUpperCase(),
        title: form.title.trim(),
        description: form.description.trim(),
        max_students: Number(form.max_students),
      }).eq("id", courseId);
      if (updateError) throw updateError;
      setCourseModal(null);
      await loadData();
      notify("Course updated.");
    } catch (err) {
      notify(err.message || "Course update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function createSemester(form) {
    setBusy(true);
    try {
      const { error: insertError } = await supabase.from("semesters").insert({
        name: form.name.trim(),
        starts_on: form.starts_on || null,
        ends_on: form.ends_on || null,
        status: "active",
      });
      if (insertError) throw insertError;
      setSemesterModal(false);
      await loadData();
      notify("Active semester created.");
    } catch (err) {
      notify(err.message || "Semester creation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function addGroup(courseId, groupName, educatorIds) {
    setBusy(true);
    try {
      const { error: rpcError } = await supabase.rpc("admin_add_course_group", {
        p_course_id: courseId,
        p_group_name: groupName.trim(),
        p_educator_ids: educatorIds,
      });
      if (rpcError) throw rpcError;
      setGroupModal(null);
      await loadData();
      notify("Group added.");
    } catch (err) {
      notify(err.message || "Unable to add group.");
    } finally {
      setBusy(false);
    }
  }

  async function saveGroupTutors(groupId, educatorIds) {
    try {
      const { error: rpcError } = await supabase.rpc("admin_set_group_tutors", {
        p_group_id: groupId,
        p_educator_ids: educatorIds,
      });
      if (rpcError) throw rpcError;
      await loadData();
      notify("Educator assignments saved.");
    } catch (err) {
      notify(err.message || "Unable to save educator assignments.");
    }
  }

  return (
    <>
      <div className="pageHeading adminCourseHeading">
        <div>
          <p className="date">ADMINISTRATION · COURSE CATALOG</p>
          <h1>Course management</h1>
          <p className="muted">Create courses, control enrollment capacity, organize groups, and assign educators.</p>
        </div>
        <button className="primary" onClick={() => setCourseModal({ mode: "create", form: { ...emptyCourse, semester_id: activeSemesters[0]?.id || "" } })}>＋ Create course</button>
      </div>

      <div className="adminCourseStats">
        <div className="panel"><small>COURSES</small><strong>{courses.length}</strong></div>
        <div className="panel"><small>ACTIVE SEMESTER</small><strong>{activeSemesters[0]?.name || "Not set"}</strong></div>
        <div className="panel"><small>EDUCATORS</small><strong>{educators.length}</strong></div>
      </div>

      {!activeSemesters.length && <div className="adminCourseNotice"><div><b>No active semester found</b><p>Create an active semester before adding courses.</p></div><button className="primary" onClick={() => setSemesterModal(true)}>＋ Create semester</button></div>}
      {error && <div className="authError" role="alert">{error}</div>}

      <div className="panel adminCoursePanel">
        <div className="panelHeader adminCourseToolbar"><div><h3>Courses</h3><p className="muted">Capacity is shared across all groups within each course.</p></div><label className="adminCourseSearchWrap"><span aria-hidden="true">⌕</span><input className="adminCourseSearch" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search courses by code, title or description…" aria-label="Search courses"/><button type="button" className="adminCourseSearchClear" onClick={() => setSearch("")} aria-label="Clear course search" disabled={!search}>×</button></label></div>
        {loading ? <div className="adminCourseEmpty">Loading course data…</div> : filtered.length === 0 ? <div className="adminCourseEmpty">No courses found. Create your first course to get started.</div> : <div className="adminCourseList">
          {filtered.map((course) => {
            const full = course.enrolled >= course.max_students;
            return <article className="adminCourseItem" key={course.id}>
              <div className="adminCourseItemTop"><div className="adminCourseCode">{course.code}</div><div className="adminCourseTitle"><h3>{course.title}</h3><p>{course.semesters?.name || "Semester not assigned"}</p></div><button className="secondary" onClick={() => setCourseModal({ mode: "edit", course, form: { code: course.code, title: course.title, description: course.description || "", max_students: course.max_students || 50 } })}>Edit course</button></div>
              <div className="adminCapacity"><div><span>Enrollment</span><b>{course.enrolled} / {course.max_students}</b></div><div className="adminCapacityBar"><i className={full ? "full" : ""} style={{ width: `${Math.min(100, course.max_students ? course.enrolled / course.max_students * 100 : 0)}%` }}/></div></div>
              <div className="adminCourseGroups"><div className="adminGroupHeading"><b>Groups & educators</b><button className="textButton" onClick={() => setGroupModal({ course, name: "", educator_ids: [] })}>＋ Add group</button></div>
                {course.groups.length ? course.groups.map((group) => <GroupAssignment key={group.id} group={group} educators={educators} onSave={saveGroupTutors}/> ) : <p className="muted">No groups yet.</p>}
              </div>
            </article>;
          })}
        </div>}
      </div>

      {courseModal && <CourseModal mode={courseModal.mode} course={courseModal.course} form={courseModal.form} semesters={activeSemesters} educators={educators} busy={busy} onClose={() => setCourseModal(null)} onSave={(form) => courseModal.mode === "create" ? createCourse(form) : updateCourse(courseModal.course.id, form)}/>}
      {semesterModal && <SemesterModal busy={busy} onClose={() => setSemesterModal(false)} onSave={createSemester}/>}
      {groupModal && <GroupModal course={groupModal.course} educators={educators} busy={busy} onClose={() => setGroupModal(null)} onSave={(name, ids) => addGroup(groupModal.course.id, name, ids)}/>}
    </>
  );
}

function EducatorChecks({ educators, selected, onChange }) {
  return <div className="adminEducatorChecks">{educators.length ? educators.map((educator) => <label className="adminCheck" key={educator.id}><input type="checkbox" checked={selected.includes(educator.id)} onChange={(event) => onChange(event.target.checked ? [...selected, educator.id] : selected.filter((id) => id !== educator.id))}/><span>{educator.full_name || "Unnamed educator"}</span></label>) : <p className="muted">No educator accounts found.</p>}</div>;
}

function CourseModal({ mode, course, form: initialForm, semesters, educators, busy, onClose, onSave }) {
  const [form, setForm] = useState(initialForm);
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  return <div className="modalBackdrop"><div className="modal adminCourseModal"><div className="panelHeader"><h2>{mode === "create" ? "Create course" : "Edit course"}</h2><button className="iconButton" onClick={onClose}>×</button></div>
    <label>Course code<input value={form.code} onChange={(e) => set("code", e.target.value)} placeholder="e.g. STIA114" required/></label>
    <label>Course title<input value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="Course name" required/></label>
    <label>Description<textarea value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="Course overview and learning outcomes" rows={3}/></label>
    <label>Maximum students<input type="number" min="1" max="10000" value={form.max_students} onChange={(e) => set("max_students", e.target.value)} required/><small>Enrollment limit across all groups.</small></label>
    {mode === "create" && <>
      <label>Semester<select value={form.semester_id} onChange={(e) => set("semester_id", e.target.value)} required><option value="">Select active semester</option>{semesters.map((semester) => <option key={semester.id} value={semester.id}>{semester.name}</option>)}</select></label>
      <label>Groups<textarea rows={3} value={form.groups} onChange={(e) => set("groups", e.target.value)} placeholder="One group per line, e.g. Group A"/><small>Enter one group name per line.</small></label>
      <label>Assign educators to all groups</label><EducatorChecks educators={educators} selected={form.educator_ids} onChange={(ids) => set("educator_ids", ids)}/>
    </>}
    <div className="modalActions"><button className="secondary" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !form.code.trim() || !form.title.trim() || Number(form.max_students) < 1 || (mode === "create" && !form.semester_id)} onClick={() => onSave(form)}>{busy ? "Saving…" : mode === "create" ? "Create course" : "Save changes"}</button></div>
  </div></div>;
}

function GroupAssignment({ group, educators, onSave }) {
  const [selected, setSelected] = useState(group.tutorIds);
  const [saving, setSaving] = useState(false);
  useEffect(() => setSelected(group.tutorIds), [group.tutorIds.join(",")]);
  const changed = selected.slice().sort().join(",") !== group.tutorIds.slice().sort().join(",");
  async function save() { setSaving(true); await onSave(group.id, selected); setSaving(false); }
  return <div className="adminGroupRow"><div className="adminGroupMeta"><b>{group.group_name}</b><small>{group.enrolled} enrolled</small></div><div className="adminGroupEducators"><EducatorChecks educators={educators} selected={selected} onChange={setSelected}/></div><button className="secondary" disabled={!changed || saving} onClick={save}>{saving ? "Saving…" : "Save educators"}</button></div>;
}

function GroupModal({ course, educators, busy, onClose, onSave }) {
  const [name, setName] = useState("");
  const [selected, setSelected] = useState([]);
  return <div className="modalBackdrop"><div className="modal adminCourseModal"><div className="panelHeader"><h2>Add group to {course.code}</h2><button className="iconButton" onClick={onClose}>×</button></div><label>Group name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Group C"/></label><label>Assign educators</label><EducatorChecks educators={educators} selected={selected} onChange={setSelected}/><div className="modalActions"><button className="secondary" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !name.trim()} onClick={() => onSave(name, selected)}>{busy ? "Saving…" : "Add group"}</button></div></div></div>;
}

function SemesterModal({ busy, onClose, onSave }) {
  const [form, setForm] = useState({ name: "", starts_on: "", ends_on: "" });
  return <div className="modalBackdrop"><div className="modal"><div className="panelHeader"><h2>Create semester</h2><button className="iconButton" onClick={onClose}>×</button></div><p className="muted">This semester will become active so new courses can be created.</p><label>Semester name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Semester 1 2026/2027"/></label><label>Start date<input type="date" value={form.starts_on} onChange={(e) => setForm({ ...form, starts_on: e.target.value })}/></label><label>End date<input type="date" value={form.ends_on} onChange={(e) => setForm({ ...form, ends_on: e.target.value })}/></label><div className="modalActions"><button className="secondary" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !form.name.trim()} onClick={() => onSave(form)}>{busy ? "Saving…" : "Create active semester"}</button></div></div></div>;
}
