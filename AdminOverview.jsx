import React, { useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";

const fmt = (n) => new Intl.NumberFormat().format(n || 0);
const pct = (n) => `${Math.round(Number(n || 0))}%`;

export default function AdminOverview({ onPage }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState({ students: 0, activeStudents: 0, average: null, educators: 0, activeEducators: 0, courses: 0, activeCourses: 0, courseRows: [], educatorRows: [], attempts: [], enrollments: [], semester: null });
  const [performanceOpen, setPerformanceOpen] = useState(false);

  useEffect(() => { load(); }, []);

  async function load() {
    setLoading(true); setError("");
    try {
      const [profiles, semesters, courses, groups, tutors, enrollments, assessments, attempts] = await Promise.all([
        supabase.from("profiles").select("id,full_name,role,created_at"),
        supabase.from("semesters").select("id,name,status,starts_on,ends_on").eq("status", "active").limit(1),
        supabase.from("courses").select("id,code,title,max_students,semester_id,published,created_at,semesters(name)"),
        supabase.from("course_groups").select("id,course_id,group_name"),
        supabase.from("course_tutors").select("course_group_id,tutor_id"),
        supabase.from("enrollments").select("id,student_id,course_id,course_group_id,semester_id,status,enrolled_at"),
        supabase.from("assessments").select("id,title,course_group_id,points,status"),
        supabase.from("assessment_attempts").select("id,assessment_id,student_id,score,submitted_at").not("score", "is", null),
      ]);
      for (const r of [profiles,semesters,courses,groups,tutors,enrollments,assessments,attempts]) if (r.error) throw r.error;
      const semester = semesters.data?.[0] || null;
      const students = (profiles.data || []).filter(p => p.role === "student");
      const educators = (profiles.data || []).filter(p => p.role === "educator");
      const activeEnrollments = (enrollments.data || []).filter(e => e.status === "enrolled" && (!semester || e.semester_id === semester.id));
      const activeStudentIds = new Set(activeEnrollments.map(e => e.student_id));
      const activeCourseIds = new Set(activeEnrollments.map(e => e.course_id));
      const currentCourses = (courses.data || []).filter(c => semester && c.semester_id === semester.id);
      const currentCourseIds = new Set(currentCourses.map(c => c.id));
      const groupCourse = Object.fromEntries((groups.data || []).map(g => [g.id,g.course_id]));
      const assignedEducatorIds = new Set((tutors.data || []).filter(t => currentCourseIds.has(groupCourse[t.course_group_id])).map(t => t.tutor_id));
      const assessmentMap = Object.fromEntries((assessments.data || []).map(a => [a.id,a]));
      const graded = (attempts.data || []).filter(a => a.submitted_at && assessmentMap[a.assessment_id]).map(a => ({...a, points:Number(assessmentMap[a.assessment_id]?.points || 100)}));
      const validScores = graded.map(a => { const points = Number(assessmentMap[a.assessment_id]?.points || 100); return points > 0 ? Number(a.score) / points * 100 : null; }).filter(n => Number.isFinite(n));
      const average = validScores.length ? validScores.reduce((a,b)=>a+b,0)/validScores.length : null;
      const scoresByCourse = {};
      graded.forEach(a => { const courseId = groupCourse[assessmentMap[a.assessment_id]?.course_group_id]; if (!courseId) return; const points=Number(assessmentMap[a.assessment_id]?.points||100); (scoresByCourse[courseId] ||= []).push(points>0?Number(a.score)/points*100:0); });
      const courseRows = (courses.data || []).map(c => {
        const courseEnrollments = (enrollments.data || []).filter(e => e.course_id === c.id && e.status === "enrolled");
        const scores = scoresByCourse[c.id] || [];
        const assigned = (tutors.data || []).filter(t => (groups.data || []).some(g => g.id === t.course_group_id && g.course_id === c.id)).map(t => educators.find(e=>e.id===t.tutor_id)?.full_name).filter(Boolean);
        return {...c, enrolled: courseEnrollments.length, educators: [...new Set(assigned)], average: scores.length ? scores.reduce((a,b)=>a+b,0)/scores.length : null, scoresCount:scores.length};
      });
      const educatorRows = educators.map(e => {
        const educatorGroups = (tutors.data || []).filter(t => t.tutor_id === e.id).map(t => t.course_group_id);
        const educatorCourses = new Set(educatorGroups.map(g => groupCourse[g]).filter(id => currentCourseIds.has(id)));
        const educatorStudents = new Set(activeEnrollments.filter(en => educatorCourses.has(en.course_id)).map(en => en.student_id));
        return {...e, courseCount:educatorCourses.size, studentCount:educatorStudents.size, active:educatorCourses.size>0};
      });
      setData({ students:students.length, activeStudents:activeStudentIds.size, average, educators:educators.length, activeEducators:assignedEducatorIds.size, courses:courses.length, activeCourses:activeCourseIds.size, courseRows, educatorRows, attempts:graded, enrollments:activeEnrollments, semester });
    } catch (e) { setError(e.message || "Unable to load dashboard data."); }
    finally { setLoading(false); }
  }

  const courseRank = useMemo(() => data.courseRows.filter(c=>c.scoresCount).sort((a,b)=>b.average-a.average), [data.courseRows]);
  const monthly = useMemo(() => {
    const counts = new Map();
    data.enrollments.forEach(e => { const d = new Date(e.enrolled_at); if (!Number.isNaN(d.getTime())) { const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`; counts.set(key,(counts.get(key)||0)+1); }});
    const sorted = [...counts.entries()].sort((a,b)=>a[0].localeCompare(b[0])).slice(-6);
    return sorted.map(([key,value])=>({label:new Date(`${key}-01T00:00:00`).toLocaleDateString(undefined,{month:"short",year:"2-digit"}),value}));
  }, [data.enrollments]);
  const courseShare = useMemo(()=>data.courseRows.filter(c=>c.enrolled && data.semester && c.semester_id===data.semester.id).sort((a,b)=>b.enrolled-a.enrolled).slice(0,5),[data.courseRows]);
  const gradeBands = useMemo(()=>{const bands=[{label:"90–100",count:0},{label:"80–89",count:0},{label:"70–79",count:0},{label:"60–69",count:0},{label:"Below 60",count:0}]; data.attempts.forEach(a=>{const points=Number(a.points||100);const s=points>0?Number(a.score)/points*100:0;if(s>=90)bands[0].count++;else if(s>=80)bands[1].count++;else if(s>=70)bands[2].count++;else if(s>=60)bands[3].count++;else bands[4].count++;});return bands;},[data.attempts]);

  const cards = [
    {label:"Total Students",value:fmt(data.students),sub:"Registered student accounts",icon:"♟",tone:"blue",go:"Users"},
    {label:"Active Students",value:fmt(data.activeStudents),sub:"Enrolled in the active semester",icon:"♙",tone:"teal",go:"Users"},
    {label:"Average Performance",value:data.average===null?"—":pct(data.average),sub:data.average===null?"No graded submissions yet":"From submitted graded assessments",icon:"▥",tone:"violet",go:"Reports"},
    {label:"Total Educators",value:fmt(data.educators),sub:"Registered educator accounts",icon:"♧",tone:"blue",go:"Users"},
    {label:"Active Educators",value:fmt(data.activeEducators),sub:"Assigned to active-semester courses",icon:"✓",tone:"teal",go:"Users"},
    {label:"Total Courses",value:fmt(data.courses),sub:"Across all semesters",icon:"▤",tone:"violet",go:"Courses"},
    {label:"Active Courses",value:fmt(data.activeCourses),sub:"Courses with current-semester enrollment",icon:"▣",tone:"teal",go:"Courses"},
  ];

  return <div className="adminOverview">
    <div className="pageHeading adminOverviewHeading"><div><p className="date">ADMINISTRATION · OVERVIEW</p><h1>Institution dashboard</h1><p className="muted">Live statistics from your Eduvia database{data.semester ? ` · ${data.semester.name}` : " · No active semester"}.</p></div><div className="overviewActions"><button className="secondary" onClick={load} disabled={loading}>↻ Refresh</button><button className="primary" onClick={()=>onPage("Courses")}>＋ Manage courses</button></div></div>
    {error && <div className="authError" role="alert">{error}</div>}
    {loading && <div className="adminOverviewLoading">Loading live database statistics…</div>}
    <section className="adminOverviewStats adminStatsThree">{cards.slice(0,3).map((c,i)=><StatCard key={c.label} card={c} onClick={()=>onPage(c.go)} loading={loading}/>)}</section>
    <section className="adminOverviewStats adminStatsTwo">{cards.slice(3,5).map(c=><StatCard key={c.label} card={c} onClick={()=>onPage(c.go)} loading={loading}/>)}</section>
    <section className="adminOverviewStats adminStatsThree">{cards.slice(5).map(c=><StatCard key={c.label} card={c} onClick={()=>onPage(c.go)} loading={loading}/>) }<button className="adminPerformanceCard" onClick={()=>setPerformanceOpen(true)}><span className="adminMetricIcon violet">↗</span><span className="adminMetricLabel">Course Performance</span><strong>Explore</strong><small>Compare top and low-performing courses</small></button></section>
    <section className="adminOverviewCharts">
      <div className="panel adminChartPanel"><div className="panelHeader"><div><h3>Enrollment trend</h3><p className="muted">Monthly enrollment · active semester</p></div><span className="adminChartBadge">{fmt(data.enrollments.length)} active enrollments</span></div>{monthly.length?<MiniLine data={monthly}/>:<EmptyChart text="No enrollment records available for this semester."/>}</div>
      <div className="panel adminChartPanel"><div className="panelHeader"><div><h3>Most enrolled courses</h3><p className="muted">Current-semester enrollment</p></div></div>{courseShare.length?<div className="adminRankList">{courseShare.map(c=><div className="adminRankRow" key={c.id}><div className="adminRankName"><b>{c.code}</b><small>{c.title}</small></div><div className="adminRankBar"><i style={{width:`${courseShare[0].enrolled?c.enrolled/courseShare[0].enrolled*100:0}%`}}/></div><strong>{c.enrolled}</strong></div>)}</div>:<EmptyChart text="No enrolled courses in the active semester."/>}</div>
      <div className="panel adminChartPanel"><div className="panelHeader"><div><h3>Assessment performance</h3><p className="muted">Submitted graded attempts by score band</p></div></div>{gradeBands.some(b=>b.count)?<div className="adminGradeBars">{gradeBands.map(b=><div className="adminGradeBar" key={b.label}><div className="adminGradeTrack"><i style={{height:`${Math.max(4,b.count/(Math.max(...gradeBands.map(x=>x.count),1))*100)}%`}}/></div><b>{b.count}</b><small>{b.label}</small></div>)}</div>:<EmptyChart text="No graded assessment submissions yet."/>}</div>
      <div className="panel adminChartPanel"><div className="panelHeader"><div><h3>Course performance</h3><p className="muted">Average submitted assessment scores</p></div><button className="textButton" onClick={()=>setPerformanceOpen(true)}>View report →</button></div>{courseRank.length?<div className="adminPerformanceList">{courseRank.slice(0,5).map(c=><div className="adminPerformanceRow" key={c.id}><div><b>{c.code}</b><small>{c.title}</small></div><div className="adminPerformanceTrack"><i style={{width:`${Math.min(100,Math.max(0,c.average))}%`}}/></div><strong>{pct(c.average)}</strong></div>)}</div>:<EmptyChart text="Course performance will appear after assessments are graded."/>}</div>
    </section>
    <section className="panel adminOverviewTablePanel"><div className="panelHeader"><div><h3>Recent courses</h3><p className="muted">Course activity and enrollment capacity</p></div><button className="textButton" onClick={()=>onPage("Courses")}>View all courses →</button></div><RecentCourses rows={data.courseRows.slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,5)} loading={loading}/></section>
    <section className="panel adminOverviewTablePanel"><div className="panelHeader"><div><h3>Educator activity</h3><p className="muted">Assignments and current-semester student reach</p></div><button className="textButton" onClick={()=>onPage("Users")}>View educators →</button></div><EducatorTable rows={data.educatorRows.slice().sort((a,b)=>b.courseCount-a.courseCount).slice(0,5)} loading={loading}/></section>
    {performanceOpen&&<div className="modalBackdrop" onClick={()=>setPerformanceOpen(false)}><div className="modal adminPerformanceModal" onClick={e=>e.stopPropagation()}><div className="panelHeader"><div><h2>Course performance report</h2><p className="muted">Courses with graded submissions, ranked by average score.</p></div><button className="iconButton" onClick={()=>setPerformanceOpen(false)}>×</button></div>{courseRank.length?<div className="adminPerformanceList">{courseRank.map((c,i)=><div className="adminPerformanceRow" key={c.id}><span className="adminRankIndex">{i+1}</span><div><b>{c.code} · {c.title}</b><small>{c.scoresCount} graded submissions</small></div><div className="adminPerformanceTrack"><i style={{width:`${Math.min(100,Math.max(0,c.average))}%`}}/></div><strong className={c.average<60?"below":""}>{pct(c.average)}</strong></div>)}</div>:<EmptyChart text="No graded assessment data to compare."/>}</div></div>}
  </div>;
}
function StatCard({card,onClick,loading}){return <button className="adminMetricCard" onClick={onClick}><span className={`adminMetricIcon ${card.tone}`}>{card.icon}</span><span className="adminMetricLabel">{card.label}</span><strong>{loading?"…":card.value}</strong><small>{card.sub}</small><span className="adminMetricArrow">↗</span></button>}
function EmptyChart({text}){return <div className="adminEmptyChart"><span>▥</span><p>{text}</p></div>}
function MiniLine({data}){const max=Math.max(...data.map(d=>d.value),1);const points=data.map((d,i)=>`${data.length===1?50:i/(data.length-1)*90+5},${90-d.value/max*72}`).join(" ");return <div className="adminLineChart"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><line x1="5" y1="90" x2="95" y2="90" className="adminChartAxis"/><polyline points={points} className="adminChartLine"/><polygon points={`5,90 ${points} 95,90`} className="adminChartFill"/></svg><div className="adminChartLabels">{data.map(d=><span key={d.label}>{d.label}</span>)}</div></div>}
function RecentCourses({rows,loading}){if(loading)return <div className="adminTableEmpty">Loading courses…</div>;if(!rows.length)return <div className="adminTableEmpty">No courses have been created yet.</div>;return <div className="adminDataTableWrap"><table className="adminDataTable"><thead><tr><th>Course</th><th>Educator</th><th>Status</th><th>Students</th><th>Capacity</th><th>Performance</th></tr></thead><tbody>{rows.map(c=><tr key={c.id}><td><b>{c.code}</b><small>{c.title}</small></td><td>{c.educators.length?c.educators.join(", "):"Unassigned"}</td><td><span className={`adminStatus ${c.published?"published":"unpublished"}`}>{c.published?"Published":"Unpublished"}</span></td><td>{c.enrolled}</td><td>{c.max_students||"Unlimited"}</td><td>{c.average===null?"—":pct(c.average)}</td></tr>)}</tbody></table></div>}
function EducatorTable({rows,loading}){if(loading)return <div className="adminTableEmpty">Loading educators…</div>;if(!rows.length)return <div className="adminTableEmpty">No educator accounts found.</div>;return <div className="adminDataTableWrap"><table className="adminDataTable"><thead><tr><th>Educator</th><th>Courses</th><th>Students</th><th>Status</th></tr></thead><tbody>{rows.map(e=><tr key={e.id}><td><b>{e.full_name||"Unnamed educator"}</b></td><td>{e.courseCount}</td><td>{e.studentCount}</td><td><span className={`adminStatus ${e.active?"published":"unpublished"}`}>{e.active?"Active":"Unassigned"}</span></td></tr>)}</tbody></table></div>}
