// MAO staff accounts (Settings → MAO Users): create one with a temporary
// password, give it a new temporary password, disable or enable it, or
// delete it.
//
// Runs with the service role key (auto-injected by Supabase into every
// deployed Edge Function), so it can call auth.admin.*; every action first
// verifies the caller is a signed-in, active MAO Admin. The role goes in
// app_metadata, which only the server can set (the database's new-user
// trigger reads it from there).
//
// Rules: no one disables or deletes their own account, and the database
// keeps at least one active MAO account (keep_one_active_mao trigger).
// Delete removes the sign-in for good but keeps the profile, so the person's
// name stays on everything they approved, rejected or edited.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}

// 12 characters from an alphabet without look-alikes (no 0/O, 1/l/I).
function temporaryPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FOREVER = "876000h"; // about 100 years

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!jwt) return jsonResponse({ error: "Missing Authorization header." }, 401);
    const { data: callerData, error: callerErr } = await admin.auth.getUser(jwt);
    if (callerErr || !callerData?.user) return jsonResponse({ error: "Invalid session." }, 401);
    const callerId = callerData.user.id;
    const { data: caller, error: callerProfileErr } = await admin.from("profiles").select("role, is_active, deleted_at, full_name, is_super_admin").eq("id", callerId).single();
    if (callerProfileErr || !caller) {
      return jsonResponse({ error: `Couldn't verify your account role: ${callerProfileErr?.message ?? "no profile found for this account"}.` }, 500);
    }
    // Only a Super Admin manages MAO user accounts (MAO Staff can't).
    if (caller.role !== "mao_admin" || !caller.is_active || caller.deleted_at || !caller.is_super_admin) {
      return jsonResponse({ error: "Only the Super Admin can manage MAO user accounts." }, 403);
    }

    const body = await req.json();
    const log = (action: string, recordId: string, summary: string, changes: Record<string, unknown> = {}) =>
      admin.from("audit_logs").insert({ actor_id: callerId, user_role: "mao_admin", table_name: "profiles", action, record_id: recordId, summary, changes, details: { id: recordId } });

    if (body.action === "create") {
      const fullName = String(body.fullName ?? "").trim().replace(/\s+/g, " ");
      const email = String(body.email ?? "").trim().toLowerCase();
      const contactNo = String(body.contactNo ?? "").replace(/\s/g, "") || null;
      if (!fullName) return jsonResponse({ error: "Enter the full name." }, 400);
      if (fullName.length > 120) return jsonResponse({ error: "Keep the name to 120 characters or fewer." }, 400);
      if (!EMAIL.test(email)) return jsonResponse({ error: "Enter a valid email address." }, 400);
      if (contactNo && !/^09\d{9}$/.test(contactNo)) return jsonResponse({ error: "Enter an 11-digit mobile number starting with 09." }, 400);

      const password = temporaryPassword();
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, contact_no: contactNo },
        app_metadata: { role: "mao_admin" },
      });
      if (createErr || !created?.user) {
        const taken = /already|registered|exists/i.test(createErr?.message ?? "");
        return jsonResponse({ error: taken ? "An account with this email already exists." : createErr?.message ?? "Couldn't create the account." }, taken ? 409 : 500);
      }
      // A temporary password: they must change it before using the system.
      // The level chosen in the form (MAO Staff unless Super Admin is chosen).
      const superAdmin = body.superAdmin === true;
      await admin.from("profiles").update({ must_change_password: true, is_super_admin: superAdmin }).eq("id", created.user.id);
      await log("insert", created.user.id, `MAO user account created by ${caller.full_name ?? "the Super Admin"}: ${fullName} (${superAdmin ? "Super Admin" : "MAO Staff"})`, { new: { full_name: fullName, email, is_super_admin: superAdmin } });
      return jsonResponse({ userId: created.user.id, email, password });
    }

    // Every other action works on an existing, not deleted, MAO account.
    const userId = String(body.userId ?? "");
    const { data: target } = await admin.from("profiles").select("id, role, full_name, is_active, deleted_at").eq("id", userId).maybeSingle();
    if (!target || target.role !== "mao_admin" || target.deleted_at) return jsonResponse({ error: "That MAO user account wasn't found." }, 404);
    const self = userId === callerId;

    if (body.action === "reset-password") {
      const password = temporaryPassword();
      const { error: pwErr } = await admin.auth.admin.updateUserById(userId, { password });
      if (pwErr) return jsonResponse({ error: pwErr.message }, 500);
      await admin.from("profiles").update({ must_change_password: true }).eq("id", userId);
      await log("update", userId, `MAO user given a new temporary password: ${target.full_name}`);
      const { data: u } = await admin.auth.admin.getUserById(userId);
      return jsonResponse({ password, email: u?.user?.email ?? null });
    }

    if (body.action === "disable" || body.action === "delete") {
      if (self) return jsonResponse({ error: `You can't ${body.action} your own account.` }, 400);
      // The database refuses this when it would leave no active MAO account.
      const patch = body.action === "delete" ? { is_active: false, deleted_at: new Date().toISOString() } : { is_active: false };
      const { error: upErr } = await admin.from("profiles").update(patch).eq("id", userId);
      if (upErr) return jsonResponse({ error: upErr.message }, 400);
      const { data: u } = await admin.auth.admin.getUserById(userId);
      const oldEmail = u?.user?.email ?? null;
      // Deleted: the sign-in is gone for good, and the email can be used again.
      const authPatch = body.action === "delete"
        ? { ban_duration: FOREVER, email: `deleted-${userId}@agrishare.invalid` }
        : { ban_duration: FOREVER };
      const { error: banErr } = await admin.auth.admin.updateUserById(userId, authPatch);
      if (banErr) {
        await admin.from("profiles").update({ is_active: target.is_active, deleted_at: null }).eq("id", userId);
        return jsonResponse({ error: banErr.message }, 500);
      }
      await log(body.action === "delete" ? "delete" : "update", userId,
        body.action === "delete" ? `MAO user account deleted: ${target.full_name}` : `MAO user account disabled: ${target.full_name}`,
        body.action === "delete" ? { old: { full_name: target.full_name, email: oldEmail } } : { new: { is_active: false } });
      return jsonResponse({ ok: true });
    }

    if (body.action === "enable") {
      const { error: banErr } = await admin.auth.admin.updateUserById(userId, { ban_duration: "none" });
      if (banErr) return jsonResponse({ error: banErr.message }, 500);
      const { error: upErr } = await admin.from("profiles").update({ is_active: true }).eq("id", userId);
      if (upErr) return jsonResponse({ error: upErr.message }, 400);
      await log("update", userId, `MAO user account enabled: ${target.full_name}`, { new: { is_active: true } });
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: `Unknown action: ${body.action}` }, 400);
  } catch (err) {
    console.error("manage-mao-account", err);
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected error." }, 500);
  }
});
