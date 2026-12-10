import { supabase } from "../supabaseClient.js";

// MAO staff accounts (Settings → MAO Users, MAO Admin). Every staff member
// signs in with their own account and has the MAO Admin's rights; accounts
// are created, disabled, enabled and deleted by the manage-mao-account Edge
// Function (deleted ones keep their name on their past records).
const mapUser = (r) => ({
  id: r.id,
  name: r.full_name,
  email: r.email,
  contactNo: r.contact_no ?? "",
  isActive: !!r.is_active,
  mustChangePassword: !!r.must_change_password,
  createdAt: r.created_at,
  lastSignInAt: r.last_sign_in_at,
  isMe: !!r.is_me,
  // Super Admin (accounts, Settings, Activity Log) or MAO Staff.
  isSuperAdmin: !!r.is_super_admin,
});

export async function listMaoUsers() {
  const { data, error } = await supabase.rpc("list_mao_users");
  if (error) throw error;
  return (data ?? []).map(mapUser);
}

export async function updateMaoUserDetails(userId, { fullName, contactNo }) {
  const { error } = await supabase.rpc("update_mao_user_details", { p_user: userId, p_full_name: fullName, p_contact_no: contactNo || null });
  if (error) throw error;
}

async function callAccountFn(body) {
  const { data, error } = await supabase.functions.invoke("manage-mao-account", { body });
  if (error) {
    // The function's own message (e.g. "You can't disable your own account.").
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.error ?? error.message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

// Returns { userId, email, password }: the temporary password is shown once.
export const createMaoUser = ({ fullName, email, contactNo, superAdmin = false }) => callAccountFn({ action: "create", fullName, email, contactNo, superAdmin });

// Super Admin: another MAO user's level (not your own; one active Super
// Admin always stays — the database checks both).
export async function setMaoUserRole(userId, superAdmin) {
  const { error } = await supabase.rpc("set_mao_user_role", { p_user: userId, p_super: !!superAdmin });
  if (error) throw error;
}
export const resetMaoUserPassword = (userId) => callAccountFn({ action: "reset-password", userId });
export const disableMaoUser = (userId) => callAccountFn({ action: "disable", userId });
export const enableMaoUser = (userId) => callAccountFn({ action: "enable", userId });
export const deleteMaoUser = (userId) => callAccountFn({ action: "delete", userId });
