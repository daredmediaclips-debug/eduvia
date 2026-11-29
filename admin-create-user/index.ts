import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization) return json({ error: "Authorization required" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const callerClient = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
    const { data: caller, error: authError } = await callerClient.auth.getUser();
    if (authError || !caller.user) return json({ error: "Invalid session" }, 401);
    const adminClient = createClient(url, service);
    const { data: callerProfile, error: roleError } = await adminClient.from("profiles").select("role,account_status").eq("id", caller.user.id).single();
    if (roleError || callerProfile?.role !== "admin" || callerProfile?.account_status === "suspended") return json({ error: "Admin access required" }, 403);

    const body = await req.json();
    const full_name = String(body.full_name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const role = body.role;
    if (!full_name || !email || password.length < 8 || !["student", "educator", "admin"].includes(role)) return json({ error: "Provide name, valid email, password (8+ characters), and role." }, 400);

    const { data: created, error: createError } = await adminClient.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name } });
    if (createError) return json({ error: createError.message }, 400);
    const { error: profileError } = await adminClient.from("profiles").upsert({ id: created.user.id, full_name, role, account_status: "active" });
    if (profileError) {
      await adminClient.auth.admin.deleteUser(created.user.id);
      return json({ error: `Profile creation failed: ${profileError.message}` }, 500);
    }
    return json({ id: created.user.id, email, role, full_name });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected server error" }, 500);
  }
});
