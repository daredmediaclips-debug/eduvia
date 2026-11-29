import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase.js";
import "./programming-assessments.css";

const blankCase = () => ({ title: "Test case", input_text: "", expected_output: "", points: 1, is_hidden: false });
const errorText = (error) => error?.message || "Something went wrong. Please try again.";

export default function ProgrammingAssessments({ role, user, notify }) {
  const isEducator = role === "Educator" || role === "Admin";
  const [items, setItems] = useState([]);
  const [groups, setGroups] = useState([]);
  const [selected, setSelected] = useState(null);
  const [cases, setCases] = useState([]);
  const [submissions, setSubmissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showCreator, setShowCreator] = useState(false);
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [groupId, setGroupId] = useState("");
  const [points, setPoints] = useState("100");
  const [dueAt, setDueAt] = useState("");
  const [maxAttempts, setMaxAttempts] = useState("1");
  const [starterCode, setStarterCode] = useState("public class Main {\n    public static void main(String[] args) {\n        // Write your solution here\n    }\n}");
  const [referenceSolution, setReferenceSolution] = useState("");
  const [draftCases, setDraftCases] = useState([blankCase()]);
  const [sourceCode, setSourceCode] = useState("");
  const [sourceFilename, setSourceFilename] = useState("Main.java");
  const [mySubmissions, setMySubmissions] = useState([]);

  const loadData = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true); setError("");
    try {
      let groupQuery = supabase.from("course_groups").select("id, group_name, course_id, courses(id, code, title)").order("group_name");
      if (role === "Educator") {
        const { data: tutorRows, error: tutorError } = await supabase.from("course_tutors").select("course_group_id").eq("tutor_id", user.id);
        if (tutorError) throw tutorError;
        const ids = (tutorRows || []).map((row) => row.course_group_id);
        groupQuery = ids.length ? groupQuery.in("id", ids) : groupQuery.eq("id", "00000000-0000-0000-0000-000000000000");
      } else if (role === "Student") {
        const { data: enrollments, error: enrollmentError } = await supabase.from("enrollments").select("course_group_id").eq("student_id", user.id).eq("status", "enrolled");
        if (enrollmentError) throw enrollmentError;
        const ids = (enrollments || []).map((row) => row.course_group_id);
        groupQuery = ids.length ? groupQuery.in("id", ids) : groupQuery.eq("id", "00000000-0000-0000-0000-000000000000");
      }
      const { data: groupRows, error: groupError } = await groupQuery;
      if (groupError) throw groupError;
      setGroups(groupRows || []);
      const groupIds = (groupRows || []).map((g) => g.id);
      if (!groupIds.length) { setItems([]); setLoading(false); return; }
      let assessmentQuery = supabase.from("assessments").select("id, course_group_id, title, instructions, kind, status, points, opens_at, due_at, created_at, assessment_mode, course_groups(group_name, courses(code, title))").eq("assessment_mode", "programming").in("course_group_id", groupIds).order("created_at", { ascending: false });
      if (role === "Student") assessmentQuery = assessmentQuery.eq("status", "published");
      const { data: assessmentRows, error: assessmentError } = await assessmentQuery;
      if (assessmentError) throw assessmentError;
      setItems(assessmentRows || []);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }, [role, user?.id]);

  useEffect(() => { loadData(); }, [loadData]);

  const loadDetail = async (assessment) => {
    setSelected(assessment); setCases([]); setSubmissions([]); setMySubmissions([]); setError("");
    const settingsQuery = supabase.from("programming_assessment_settings").select("starter_code").eq("assessment_id", assessment.id).maybeSingle();
    const caseQuery = supabase.from("coding_test_cases").select("id, position, title, input_text, expected_output, points, is_hidden, category").eq("assessment_id", assessment.id).order("position");
    const submissionQuery = supabase.from("coding_submissions").select("id, student_id, attempt_number, status, total_score, max_score, grade_label, summary_feedback, submitted_at, graded_at, coding_test_results(id, test_case_title, is_hidden, passed, actual_output, earned_points, max_points, execution_time_ms, feedback)").eq("assessment_id", assessment.id).order("submitted_at", { ascending: false });
    const [{ data: settingsRow }, { data: caseRows, error: caseError }, { data: submissionRows, error: submissionError }] = await Promise.all([settingsQuery, caseQuery, submissionQuery]);
    if (!isEducator && settingsRow?.starter_code) setSourceCode(settingsRow.starter_code);
    if (caseError) setError(errorText(caseError)); else setCases(caseRows || []);
    if (submissionError) setError(errorText(submissionError));
    else {
      const rows = submissionRows || [];
      if (isEducator) setSubmissions(rows); else setMySubmissions(rows.filter((s) => s.student_id === user.id));
    }
  };

  const totalCasePoints = useMemo(() => draftCases.reduce((sum, c) => sum + Math.max(0, Number(c.points) || 0), 0), [draftCases]);

  const createAssessment = async (event) => {
    event.preventDefault();
    if (!title.trim() || !groupId || !draftCases.length || draftCases.some((c) => !c.expected_output.trim())) {
      setError("Add a title, choose a course group, and provide expected output for every test case."); return;
    }
    setSaving(true); setError("");
    try {
      const assessmentPoints = Math.max(0, Number(points) || totalCasePoints);
      const { data: assessment, error: createError } = await supabase.from("assessments").insert({
        course_group_id: groupId, created_by: user.id, title: title.trim(), instructions: instructions.trim(),
        kind: "assignment", status: "draft", points: assessmentPoints, due_at: dueAt ? new Date(dueAt).toISOString() : null, assessment_mode: "programming"
      }).select("id").single();
      if (createError) throw createError;
      const { error: settingsError } = await supabase.from("programming_assessment_settings").insert({
        assessment_id: assessment.id, language: "java", starter_code: starterCode,
        max_attempts: Math.max(1, Math.min(20, Number(maxAttempts) || 1)),
        allow_editor: true, allow_file_upload: true
      });
      if (settingsError) throw settingsError;
      if (referenceSolution.trim()) {
        const { error: referenceError } = await supabase.from("coding_reference_solutions").insert({ assessment_id: assessment.id, solution_code: referenceSolution });
        if (referenceError) throw referenceError;
      }
      const rows = draftCases.map((c, index) => ({
        assessment_id: assessment.id, position: index + 1, title: c.title.trim() || `Test case ${index + 1}`,
        input_text: c.input_text, expected_output: c.expected_output, points: Math.max(0, Number(c.points) || 0),
        is_hidden: Boolean(c.is_hidden), category: "functional"
      }));
      const { error: casesError } = await supabase.from("coding_test_cases").insert(rows);
      if (casesError) throw casesError;
      setShowCreator(false); setTitle(""); setInstructions(""); setReferenceSolution(""); setDraftCases([blankCase()]);
      await loadData(); notify?.("Programming assessment saved as a draft.");
    } catch (err) { setError(errorText(err)); }
    finally { setSaving(false); }
  };

  const publishAssessment = async (assessment) => {
    setSaving(true); setError("");
    const { error: updateError } = await supabase.from("assessments").update({ status: "published" }).eq("id", assessment.id);
    setSaving(false);
    if (updateError) { setError(errorText(updateError)); return; }
    notify?.("Assessment published."); await loadData();
  };

  const submitCode = async (event) => {
    event.preventDefault();
    if (!selected || !sourceCode.trim()) return;
    if (new Blob([sourceCode]).size > 65536) { setError("Your Java source file must be 64 KB or smaller."); return; }
    setSaving(true); setError("");
    const { error: submitError } = await supabase.from("coding_submissions").insert({
      assessment_id: selected.id, student_id: user.id, source_code: sourceCode, source_filename: sourceFilename, status: "queued"
    });
    setSaving(false);
    if (submitError) { setError(errorText(submitError)); return; }
    setSourceCode(""); await loadDetail(selected);
    notify?.("Your Java submission has been queued for grading.");
  };

  const setCase = (index, field, value) => setDraftCases((prev) => prev.map((c, i) => i === index ? { ...c, [field]: value } : c));

  if (loading) return <div className="pa-page"><div className="pa-empty">Loading programming assessments…</div></div>;
  return <div className="pa-page">
    <div className="pageHeading"><div><p className="date">APAS · PROGRAMMING</p><h1>Programming assessments</h1><p className="muted">Java coding assignments, functional test cases and automated grading.</p></div>{isEducator && <button className="primary" onClick={() => { setError(""); setShowCreator(true); }}>＋ Create programming assessment</button>}</div>
    {error && <div className="pa-error" role="alert">{error}</div>}
    {selected ? <>
      <div className="pa-detailTop"><button className="secondary" onClick={() => setSelected(null)}>← Back to assessments</button><span className={`pa-status ${selected.status}`}>{selected.status}</span></div>
      <section className="panel pa-assessmentIntro"><div><p className="date">{selected.course_groups?.courses?.code || "COURSE"} · {selected.course_groups?.group_name || "GROUP"}</p><h2>{selected.title}</h2><p className="muted">{selected.instructions || "Complete the Java programming task and submit your solution."}</p></div><div className="pa-meta"><b>{selected.points} points</b><small>{selected.due_at ? `Due ${new Date(selected.due_at).toLocaleString()}` : "No due date"}</small></div></section>
      {isEducator ? <>
        <section className="panel"><div className="panelHeader"><h3>Functional test cases</h3><span className="muted">{cases.length} cases · hidden cases remain private to students</span></div>
          {cases.map((c) => <div className="pa-caseView" key={c.id}><div><b>{c.title}</b>{c.is_hidden && <span className="pa-hiddenTag">Hidden</span>}<small>{c.points} points</small></div><pre>{c.input_text || "(no standard input)"}</pre><small>Expected output: {c.is_hidden ? "Hidden from students" : c.expected_output}</small></div>)}
        </section>
        <section className="panel"><div className="panelHeader"><h3>Student submissions</h3><span className="muted">{submissions.length} attempts</span></div>{submissions.length ? submissions.map((s) => <div className="pa-submissionRow" key={s.id}><div><b>Student {s.student_id.slice(0, 8)}…</b><small>Attempt {s.attempt_number} · {new Date(s.submitted_at).toLocaleString()}</small></div><span className={`pa-status ${s.status}`}>{s.status}</span><b>{s.total_score == null ? "Awaiting grade" : `${s.total_score}/${s.max_score}`}</b><div className="pa-resultList">{(s.coding_test_results || []).map((r) => <div key={r.id} className="pa-resultLine"><span className={r.passed ? "pa-pass" : "pa-fail"}>{r.passed ? "Passed" : "Failed"}</span><span>{r.test_case_title}</span><small>{r.earned_points}/{r.max_points} pts · {r.feedback}</small></div>)}</div></div>) : <p className="muted">No submissions yet.</p>}</section>
      </> : <>
        <section className="panel pa-editorPanel"><div className="panelHeader"><div><h3>Your Java solution</h3><p className="muted">Paste your solution or upload a .java file.</p></div><label className="secondary pa-upload">Upload .java<input type="file" accept=".java,text/x-java-source" onChange={(e) => { const file = e.target.files?.[0]; if (!file) return; setSourceFilename(file.name); const reader = new FileReader(); reader.onload = () => setSourceCode(String(reader.result || "")); reader.readAsText(file); }}/></label></div><textarea className="pa-codeEditor" spellCheck="false" value={sourceCode} onChange={(e) => setSourceCode(e.target.value)} placeholder="public class Main {\n    public static void main(String[] args) {\n        // Your code\n    }\n}"/><div className="pa-editorFooter"><span className="muted">{sourceFilename} · Java</span><button className="primary" disabled={saving || !sourceCode.trim()} onClick={submitCode}> {saving ? "Submitting…" : "Submit for grading"}</button></div><p className="pa-note">Code execution is handled by Eduvia's isolated grading worker. A submission remains queued until that worker is deployed and running; this page does not execute untrusted code in your browser or web server.</p></section>
        <section className="panel"><h3>My submissions</h3>{mySubmissions.length ? mySubmissions.map((s) => <div className="pa-submissionRow" key={s.id}><div><b>Attempt {s.attempt_number}</b><small>{new Date(s.submitted_at).toLocaleString()}</small></div><span className={`pa-status ${s.status}`}>{s.status}</span><b>{s.total_score == null ? "Pending" : `${s.total_score}/${s.max_score}`}</b><small>{s.summary_feedback}</small><div className="pa-resultList">{(s.coding_test_results || []).filter((r) => !r.is_hidden).map((r) => <div key={r.id} className="pa-resultLine"><span className={r.passed ? "pa-pass" : "pa-fail"}>{r.passed ? "Passed" : "Failed"}</span><span>{r.test_case_title}</span><small>{r.earned_points}/{r.max_points} pts · {r.feedback}</small></div>)}</div></div>) : <p className="muted">You have not submitted a solution yet.</p>}</section>
      </>}
    </> : <div className="pa-list">{items.length ? items.map((a) => <article className="panel pa-assessmentCard" key={a.id}><div className="pa-cardMain"><p className="date">{a.course_groups?.courses?.code || "COURSE"} · {a.course_groups?.group_name || "GROUP"}</p><h3>{a.title}</h3><p className="muted">{a.instructions || "Java programming assessment"}</p><div className="pa-cardMeta"><span>{a.points} points</span><span>{a.due_at ? `Due ${new Date(a.due_at).toLocaleDateString()}` : "No due date"}</span><span className={`pa-status ${a.status}`}>{a.status}</span></div></div><div className="pa-cardActions"><button className="secondary" onClick={() => loadDetail(a)}>{isEducator ? "Manage" : "Open assessment"}</button>{isEducator && a.status === "draft" && <button className="primary" disabled={saving} onClick={() => publishAssessment(a)}>Publish</button>}</div></article>) : <div className="panel pa-empty"><h3>No programming assessments yet</h3><p className="muted">{isEducator ? "Create a Java programming assessment for one of your assigned course groups." : "Published programming assessments for your enrolled groups will appear here."}</p></div>}</div>}

    {showCreator && <div className="modalBackdrop" onClick={() => setShowCreator(false)}><form className="modal pa-creator" onSubmit={createAssessment} onClick={(e) => e.stopPropagation()}><div className="panelHeader"><div><h2>Create programming assessment</h2><p className="muted">APAS-style Java assignment authoring</p></div><button type="button" className="iconButton" onClick={() => setShowCreator(false)}>×</button></div>
      <label>Assessment title<input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Array processing and searching"/></label>
      <label>Course group<select required value={groupId} onChange={(e) => setGroupId(e.target.value)}><option value="">Select a course group</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.courses?.code} — {g.courses?.title} · {g.group_name}</option>)}</select></label>
      <label>Instructions<textarea rows="3" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Describe the programming task and requirements."/></label>
      <div className="pa-formGrid"><label>Total marks<input type="number" min="0" step="0.5" value={points} onChange={(e) => setPoints(e.target.value)}/></label><label>Maximum attempts<input type="number" min="1" max="20" value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)}/></label><label>Due date<input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)}/></label></div>
      <label>Starter Java code<textarea className="pa-codeEditor pa-smallEditor" value={starterCode} onChange={(e) => setStarterCode(e.target.value)} spellCheck="false"/></label>
      <label>Reference solution (educator only)<textarea className="pa-codeEditor pa-smallEditor" value={referenceSolution} onChange={(e) => setReferenceSolution(e.target.value)} spellCheck="false" placeholder="Optional Java reference solution. Execution and expected-output generation will be performed by the isolated grading worker."/></label>
      <div className="pa-casesHeading"><div><h3>Functional test cases</h3><p className="muted">Enter stdin and the exact expected output for each case.</p></div><button type="button" className="secondary" onClick={() => setDraftCases((prev) => [...prev, blankCase()])}>＋ Add test case</button></div>
      {draftCases.map((c, index) => <div className="pa-caseEditor" key={index}><div className="pa-caseTitle"><b>Test case {index + 1}</b><button type="button" className="textButton" disabled={draftCases.length === 1} onClick={() => setDraftCases((prev) => prev.filter((_, i) => i !== index))}>Remove</button></div><label>Case name<input value={c.title} onChange={(e) => setCase(index, "title", e.target.value)}/></label><div className="pa-formGrid"><label>Input (stdin)<textarea rows="3" value={c.input_text} onChange={(e) => setCase(index, "input_text", e.target.value)}/></label><label>Expected output<textarea rows="3" required value={c.expected_output} onChange={(e) => setCase(index, "expected_output", e.target.value)}/></label></div><div className="pa-formGrid"><label>Points<input type="number" min="0" step="0.5" value={c.points} onChange={(e) => setCase(index, "points", e.target.value)}/></label><label className="pa-checkbox"><input type="checkbox" checked={c.is_hidden} onChange={(e) => setCase(index, "is_hidden", e.target.checked)}/> Hide this test case from students</label></div></div>)}
      <div className="pa-totalPoints">Total test-case points: <b>{totalCasePoints}</b></div><div className="modalActions"><button type="button" className="secondary" onClick={() => setShowCreator(false)}>Cancel</button><button className="primary" disabled={saving || !groups.length}>{saving ? "Saving…" : "Save as draft"}</button></div>
    </form></div>}
  </div>;
}
