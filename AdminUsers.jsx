import React, { useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";

const roleNames = { student: "Student", educator: "Educator", admin: "Admin" };
const emptyForm = { full_name: "", email: "", role: "student", password: "" };

export default function AdminUsers({ notify }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [csvPreview, setCsvPreview] = useState(null);

  async function loadUsers() {
    setLoading(true); setError("");
    const { data, error: fetchError } = await supabase.from("profiles")
      .select("id,full_name,role,account_status,created_at")
      .order("created_at", { ascending: false });
    if (fetchError) setError(fetchError.message);
    else setUsers(data || []);
    setLoading(false);
  }
  useEffect(() => { loadUsers(); }, []);

  const filtered = useMemo(() => users.filter(u => {
    const matchQuery = `${u.full_name || ""} ${u.id || ""}`.toLowerCase().includes(query.toLowerCase());
    return matchQuery && (roleFilter === "all" || u.role === roleFilter) && (statusFilter === "all" || (u.account_status || "active") === statusFilter);
  }), [users, query, roleFilter, statusFilter]);
  const counts = useMemo(() => ({ total: users.length, student: users.filter(u=>u.role==="student").length, educator: users.filter(u=>u.role==="educator").length, admin: users.filter(u=>u.role==="admin").length, suspended: users.filter(u=>u.account_status==="suspended").length }), [users]);

  const openCreate = () => { setForm(emptyForm); setEditing(null); setShowCreate(true); };
  const openEdit = (user) => { setEditing(user); setForm({full_name:user.full_name||"", role:user.role, email:"", password:""}); setShowCreate(true); };
  const saveUser = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      if (editing) {
        const { error: updateError } = await supabase.from("profiles").update({ full_name: form.full_name.trim(), role: form.role }).eq("id", editing.id);
        if (updateError) throw updateError;
        notify("Profile updated");
      } else {
        const { data, error: functionError } = await supabase.functions.invoke("admin-create-user", { body: { full_name: form.full_name.trim(), email: form.email.trim(), password: form.password, role: form.role } });
        if (functionError) throw functionError;
        if (data?.error) throw new Error(data.error);
        notify("User account created");
      }
      setShowCreate(false); await loadUsers();
    } catch (err) { setError(err.message || "Unable to save user"); }
    finally { setBusy(false); }
  };
  const toggleStatus = async (user) => {
    const next = (user.account_status || "active") === "active" ? "suspended" : "active";
    if (!window.confirm(`${next === "suspended" ? "Suspend" : "Reactivate"} ${user.full_name || "this account"}?`)) return;
    const { error: updateError } = await supabase.from("profiles").update({ account_status: next }).eq("id", user.id);
    if (updateError) setError(updateError.message); else { notify(`Account ${next}`); loadUsers(); }
  };
  const parseCSV = (file) => {
    const reader = new FileReader();
    reader.onload = () => {
      const lines = String(reader.result || "").split(/\r?\n/).filter(Boolean);
      const headers = lines.shift()?.split(",").map(x=>x.trim().toLowerCase()) || [];
      const rows = lines.map(line => {
        const cols = line.split(","); const row = {};
        headers.forEach((h,i)=>row[h]=(cols[i]||"").trim().replace(/^"|"$/g,""));
        return row;
      });
      setCsvPreview({headers, rows});
    };
    reader.readAsText(file);
  };

  return <>
    <div className="pageHeading"><div><p className="date">ADMINISTRATION</p><h1>User management</h1><p className="muted">Manage accounts, roles, and access to Eduvia.</p></div><div className="adminUserActions"><label className="secondary uploadCsv">↑ Import CSV<input type="file" accept=".csv,text/csv" hidden onChange={e=>e.target.files?.[0]&&parseCSV(e.target.files[0])}/></label><button className="primary" onClick={openCreate}>＋ Add user</button></div></div>
    <div className="stats"><StatCard value={counts.total} label="Total users" detail="All accounts" icon="♙"/><StatCard value={counts.student} label="Students" detail="Student accounts" icon="▣"/><StatCard value={counts.educator} label="Educators" detail="Teaching accounts" icon="⌑"/><StatCard value={counts.admin} label="Administrators" detail={`${counts.suspended} suspended`} icon="⚙"/></div>
    <div className="panel adminUsersPanel"><div className="usersToolbar"><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search name or profile ID..."/><select value={roleFilter} onChange={e=>setRoleFilter(e.target.value)}><option value="all">All roles</option><option value="student">Students</option><option value="educator">Educators</option><option value="admin">Admins</option></select><select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option></select><button className="secondary" onClick={loadUsers}>↻ Refresh</button></div>
      {error&&<div className="authError adminError">{error}</div>}
      {loading?<p className="muted">Loading users…</p>:<div className="table adminUsersTable"><div className="tableHead"><span>User</span><span>Role</span><span>Status</span><span>Joined</span><span>Actions</span></div>{filtered.map(u=><div className="tableRow" key={u.id}><div className="adminUserIdentity"><div className="avatar">{(u.full_name||"U").slice(0,1).toUpperCase()}</div><div><b>{u.full_name||"Unnamed user"}</b><small>{u.id}</small></div></div><span className={`roleTag role-${u.role}`}>{roleNames[u.role]||u.role}</span><span className={(u.account_status||"active")==="active"?"status":"warning"}>{u.account_status||"active"}</span><span>{u.created_at?new Date(u.created_at).toLocaleDateString():"—"}</span><div className="userRowActions"><button className="secondary" onClick={()=>openEdit(u)}>Edit</button><button className="secondary" onClick={()=>toggleStatus(u)}>{(u.account_status||"active")==="active"?"Suspend":"Activate"}</button></div></div>)}{filtered.length===0&&<div className="emptyUsers">No users match these filters.</div>}</div>}
    </div>
    {csvPreview&&<div className="panel csvPreview"><div className="panelHeader"><h3>CSV import preview</h3><button className="secondary" onClick={()=>setCsvPreview(null)}>Close</button></div><p className="muted">{csvPreview.rows.length} rows detected. Import currently previews and validates the file; account creation requires the secure server function.</p><div className="table"><div className="tableHead">{csvPreview.headers.map(h=><span key={h}>{h}</span>)}</div>{csvPreview.rows.slice(0,8).map((r,i)=><div className="tableRow" key={i}>{csvPreview.headers.map(h=><span key={h}>{r[h]}</span>)}</div>)}</div></div>}
    {showCreate&&<div className="modalBackdrop"><form className="modal" onSubmit={saveUser}><div className="panelHeader"><h2>{editing?"Edit user":"Create user"}</h2><button type="button" className="iconButton" onClick={()=>setShowCreate(false)}>×</button></div><label>Full name<input value={form.full_name} onChange={e=>setForm({...form,full_name:e.target.value})} required/></label>{!editing&&<><label>Email address<input type="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})} required/></label><label>Temporary password<input type="password" minLength={8} value={form.password} onChange={e=>setForm({...form,password:e.target.value})} required/></label></>}<label>Role<select value={form.role} onChange={e=>setForm({...form,role:e.target.value})}><option value="student">Student</option><option value="educator">Educator</option><option value="admin">Admin</option></select></label><p className="muted">{editing?"Changes update the Eduvia profile.":"The secure admin-create-user function will create the Auth account and profile."}</p><div className="modalActions"><button type="button" className="secondary" onClick={()=>setShowCreate(false)}>Cancel</button><button className="primary" disabled={busy}>{busy?"Saving…":editing?"Save changes":"Create account"}</button></div></form></div>}
  </>;
}
function StatCard({value,label,detail,icon}){return <div className="statCard"><div className="statIcon">{icon}</div><h2>{value}</h2><b>{label}</b><small>{detail}</small></div>}
