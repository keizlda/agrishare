import { useMemo, useRef, useState } from "react";
import { KeyRound, Pencil, Plus, Search, Trash2, UserCheck, UserX, X } from "lucide-react";
import Toast from "../ui/Toast.jsx";
import ConfirmDialog from "../ui/ConfirmDialog.jsx";
import TableFooter from "../ui/TableFooter.jsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.js";
import { useFitPageSize } from "../../hooks/useFitPageSize.js";
import { usePagination } from "../../hooks/usePagination.js";
import { useCardLabels } from "../../hooks/useCardLabels.js";
import { createMaoUser, deleteMaoUser, disableMaoUser, enableMaoUser, resetMaoUserPassword, setMaoUserRole, updateMaoUserDetails } from "../../lib/api/maoUsers.js";
import { friendlyError } from "../../lib/friendlyError.js";
import { formatDateTime } from "../../lib/dates.js";
import { CONTACT_ERROR, CONTACT_PLACEHOLDER, contactInput, isValidContact } from "../../lib/contact.js";

// Settings → MAO Users (MAO Admin): the office's staff accounts (Encoder 1,
// 2, 3 …). Each has its own sign-in and the MAO Admin's rights; a new one
// gets a temporary password it must change at first sign-in. One Edit
// button per row: name and number, a new password, disable / enable and
// Delete are in the Edit window. No one can disable or delete their own
// account, and one active account always stays (the server checks too).
export default function MaoUsers({ rows, loadError, onChanged }) {
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [credentials, setCredentials] = useState(null); // { name, email, password }
  const [toast, setToast] = useState(null);
  const activeCount = (rows ?? []).filter((r) => r.isActive).length;
  const superCount = (rows ?? []).filter((r) => r.isActive && r.isSuperAdmin).length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? []).filter((u) => !q || [u.name, u.email, u.contactNo].some((t) => String(t ?? "").toLowerCase().includes(q)));
  }, [rows, search]);

  const tableRef = useRef(null);
  const pageSize = useFitPageSize(tableRef, { fallback: 15, remeasureKey: filtered.length > 0 });
  const { page, setPage, totalPages, pageItems } = usePagination(filtered, pageSize, search);
  useCardLabels(tableRef);

  return (
    <section className="agri-card agri-fill-card agri-settings-card" aria-label="MAO Users">
      <div className="agri-settings-head">
        <div style={{ minWidth: 0 }}>
          <h2 className="agri-settings-title">MAO Users</h2>
          <div className="agri-muted agri-settings-desc">Office staff with the MAO Admin&apos;s access; every approval, rejection and edit is recorded under their own name.</div>
        </div>
        <button type="button" className="btn btn-agri-primary d-flex align-items-center gap-2" onClick={() => setAdding(true)}>
          <Plus size={16} /> Add MAO user
        </button>
      </div>
      {loadError && <div className="agri-pill red" role="alert" style={{ display: "block", padding: "8px 12px", marginBottom: 10 }}>{loadError}</div>}

      <div className="agri-toolbar">
        <div className="agri-toolbar-search">
          <Search size={15} />
          <input type="search" className="form-control" placeholder="Search MAO users" aria-label="Search MAO users" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <div className="agri-table-wrap" ref={tableRef}>
        <table className="agri-table agri-table-cards">
          <thead>
            <tr><th>Name</th><th>Signs in with</th><th>Role</th><th>Status</th><th>Last sign-in</th><th aria-label="Actions" /></tr>
          </thead>
          <tbody>
            {rows === null && !loadError && <tr><td colSpan={6} className="agri-muted text-center py-4">Loading accounts…</td></tr>}
            {rows && filtered.length === 0 && <tr><td colSpan={6} className="agri-muted text-center py-4">No MAO users match.</td></tr>}
            {pageItems.map((u) => (
              <tr key={u.id}>
                <td className="agri-row-title">
                  {u.name || "—"}
                  {u.isMe && <span className="agri-muted" style={{ fontWeight: 400 }}> (you)</span>}
                  {u.contactNo && <span className="agri-row-sub">{u.contactNo}</span>}
                </td>
                <td>{u.email}</td>
                <td>{u.isSuperAdmin ? <span className="agri-pill purple">Super Admin</span> : <span className="agri-pill gray">MAO Staff</span>}</td>
                <td>
                  {u.isActive ? <span className="agri-pill green">Active</span> : <span className="agri-pill gray">Disabled</span>}
                  {u.isActive && u.mustChangePassword && <span className="agri-row-sub">Temporary password</span>}
                </td>
                <td className="agri-nowrap">{u.lastSignInAt ? formatDateTime(u.lastSignInAt) : <span className="agri-muted">Never</span>}</td>
                <td className="text-end">
                  <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1" onClick={() => setEditing(u)} aria-label={`Edit ${u.name}`}>
                    <Pencil size={14} /> Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TableFooter page={page} pageSize={pageSize} total={filtered.length} totalPages={totalPages} onPageChange={setPage} noun={["user", "users"]} />

      {adding && (
        <AddUser
          onClose={() => setAdding(false)}
          onSaved={(created) => {
            setAdding(false);
            setCredentials(created);
            onChanged();
          }}
        />
      )}
      {editing && (
        <EditUser
          user={editing}
          lastActive={editing.isActive && activeCount <= 1}
          lastSuper={editing.isSuperAdmin && editing.isActive && superCount <= 1}
          onClose={() => setEditing(null)}
          onDone={(message) => {
            setEditing(null);
            setToast({ tone: "success", message });
            onChanged();
          }}
          onNewPassword={(created) => {
            setEditing(null);
            setCredentials(created);
            onChanged();
          }}
        />
      )}
      {credentials && <CredentialsDialog {...credentials} onClose={() => setCredentials(null)} />}
      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </section>
  );
}

function AddUser({ onClose, onSaved }) {
  const [form, setForm] = useState({ fullName: "", email: "", contactNo: "", superAdmin: false });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEscapeToClose(true, () => !saving && onClose());
  const update = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  async function save(e) {
    e.preventDefault();
    const next = {};
    if (!form.fullName.trim()) next.fullName = "Enter the full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = "Enter a valid email address.";
    if (form.contactNo && !isValidContact(form.contactNo)) next.contactNo = CONTACT_ERROR;
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    setError("");
    try {
      const created = await createMaoUser(form);
      onSaved({ name: form.fullName.trim(), email: created.email, password: created.password });
    } catch (err) {
      setError(friendlyError(err, "Couldn't create the account."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="agri-modal-backdrop" onClick={() => !saving && onClose()}>
      <form className="agri-card agri-modal" style={{ "--agri-modal-width": "460px" }} role="dialog" aria-label="Add MAO user" onClick={(e) => e.stopPropagation()} onSubmit={save} noValidate>
        <div className="agri-modal-header">
          <div className="agri-modal-title">Add MAO user</div>
          <button type="button" className="agri-icon-btn" aria-label="Close" onClick={onClose} disabled={saving}><X size={16} /></button>
        </div>
        <div className="agri-modal-body">
          {error && <div className="agri-pill red" role="alert" style={{ display: "block", marginBottom: 12, padding: "8px 12px" }}>{error}</div>}
          <UserFields form={form} errors={errors} update={update} disabled={saving} withEmail />
          <RoleField value={form.superAdmin} onChange={(v) => update("superAdmin", v)} disabled={saving} />
          <div className="agri-muted" style={{ fontSize: "0.78rem" }}>A temporary password is made for them; they must change it the first time they sign in.</div>
        </div>
        <div className="agri-modal-footer">
          <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-agri-primary" disabled={saving}>{saving ? "Creating…" : "Create account"}</button>
        </div>
      </form>
    </div>
  );
}

// Super Admin (accounts, Settings, Activity Log) or MAO Staff (everything else).
function RoleField({ value, onChange, disabled, note = "" }) {
  return (
    <div className="mb-3">
      <label className="agri-form-label" htmlFor="mao-role">Role</label>
      <select id="mao-role" className="form-select" value={value ? "super" : "staff"} onChange={(e) => onChange(e.target.value === "super")} disabled={disabled}>
        <option value="staff">MAO Staff</option>
        <option value="super">Super Admin</option>
      </select>
      <div className="agri-field-hint">{note || "Only a Super Admin manages accounts, Settings and the Activity Log; MAO Staff do everything else."}</div>
    </div>
  );
}

function UserFields({ form, errors, update, disabled, withEmail = false }) {
  const fields = [["fullName", "Full name", "text"], ...(withEmail ? [["email", "Email (their sign-in)", "email"]] : []), ["contactNo", "Contact no. (optional)", "tel"]];
  return fields.map(([k, label, type]) => (
    <div key={k} className="mb-3">
      <label className="agri-form-label" htmlFor={`mao-${k}`}>{label}</label>
      <input
        id={`mao-${k}`}
        type={type}
        className={`form-control${errors[k] ? " is-invalid" : ""}`}
        value={form[k]}
        maxLength={k === "fullName" ? 120 : undefined}
        onChange={(e) => update(k, k === "contactNo" ? contactInput(e.target.value) : e.target.value)}
        disabled={disabled}
        {...(k === "contactNo" ? { inputMode: "numeric", maxLength: 11, placeholder: CONTACT_PLACEHOLDER } : {})}
      />
      {errors[k] && <div className="agri-post-field-error">{errors[k]}</div>}
    </div>
  ));
}

// Name and number; the account (new password, disable / enable); Delete on
// the left. Your own account and the last active one can't be disabled or
// deleted.
function EditUser({ user, lastActive, lastSuper = false, onClose, onDone, onNewPassword }) {
  const [form, setForm] = useState({ fullName: user.name ?? "", contactNo: user.contactNo ?? "", superAdmin: user.isSuperAdmin });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null); // "reset" | "disable" | "enable" | "delete"
  useEscapeToClose(!pending, () => !busy && onClose());
  const update = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const locked = user.isMe ? "You can't disable or delete your own account." : lastActive ? "There must always be at least one active MAO account." : "";

  async function save(e) {
    e.preventDefault();
    const next = {};
    if (!form.fullName.trim()) next.fullName = "Enter the full name.";
    if (form.contactNo && !isValidContact(form.contactNo)) next.contactNo = CONTACT_ERROR;
    setErrors(next);
    if (Object.keys(next).length) return;
    const name = form.fullName.trim().replace(/\s+/g, " ");
    const roleChanged = form.superAdmin !== user.isSuperAdmin;
    if (name === (user.name ?? "") && form.contactNo === (user.contactNo ?? "") && !roleChanged) {
      onClose();
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (name !== (user.name ?? "") || form.contactNo !== (user.contactNo ?? "")) await updateMaoUserDetails(user.id, form);
      if (roleChanged) await setMaoUserRole(user.id, form.superAdmin);
      onDone(roleChanged ? `Saved: ${name} is now ${form.superAdmin ? "a Super Admin" : "MAO Staff"}.` : `Saved: ${name}.`);
    } catch (err) {
      setError(friendlyError(err, "Couldn't save the changes."));
    } finally {
      setBusy(false);
    }
  }

  async function confirmPending() {
    setBusy(true);
    setError("");
    try {
      if (pending === "reset") {
        const { password, email } = await resetMaoUserPassword(user.id);
        onNewPassword({ name: user.name, email: email ?? user.email, password });
        return;
      }
      await { disable: disableMaoUser, enable: enableMaoUser, delete: deleteMaoUser }[pending](user.id);
      onDone({ disable: `${user.name} can no longer sign in.`, enable: `${user.name} can sign in again.`, delete: `Deleted ${user.name}'s account.` }[pending]);
    } catch (err) {
      setError(friendlyError(err, "Couldn't change the account."));
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  const dialog = pending && {
    reset: { title: `Set a new password for ${user.name}?`, message: "Their current password stops working. You'll see the new temporary password once.", confirmLabel: "Set new password", danger: false },
    disable: { title: `Disable ${user.name}?`, message: "They can't sign in until the account is enabled again. Their name stays on what they did.", confirmLabel: "Disable", danger: true },
    enable: { title: `Enable ${user.name}?`, message: "They can sign in again with their current password.", confirmLabel: "Enable", danger: false },
    delete: { title: `Delete ${user.name}?`, message: "This can't be undone. Their sign-in is removed for good; their name stays on what they approved, rejected or edited.", confirmLabel: "Yes, delete", danger: true },
  }[pending];

  return (
    <>
      <div className="agri-modal-backdrop" onClick={() => !busy && onClose()}>
        <form className="agri-card agri-modal" style={{ "--agri-modal-width": "480px" }} role="dialog" aria-label="Edit MAO user" onClick={(e) => e.stopPropagation()} onSubmit={save} noValidate>
          <div className="agri-modal-header">
            <div className="agri-modal-title">Edit MAO user</div>
            <button type="button" className="agri-icon-btn" aria-label="Close" onClick={onClose} disabled={busy}><X size={16} /></button>
          </div>
          <div className="agri-modal-body">
            {error && <div className="agri-pill red" role="alert" style={{ display: "block", marginBottom: 12, padding: "8px 12px" }}>{error}</div>}
            <UserFields form={form} errors={errors} update={update} disabled={busy} />
            <RoleField
              value={form.superAdmin}
              onChange={(v) => update("superAdmin", v)}
              disabled={busy || user.isMe || (user.isSuperAdmin && lastSuper)}
              note={user.isMe ? "You can't change your own level." : user.isSuperAdmin && lastSuper ? "There must always be at least one active Super Admin." : ""}
            />
            <div className="agri-entry-section">
              <div style={{ minWidth: 0 }}>
                <div className="agri-form-label" style={{ marginBottom: 2 }}>Sign-in</div>
                <div className="agri-muted" style={{ fontSize: "0.8rem", overflowWrap: "anywhere" }}>
                  {user.email} · {user.isActive ? "Active" : "Disabled"}
                </div>
              </div>
              <div className="agri-entry-section-actions">
                <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1" onClick={() => setPending("reset")} disabled={busy}>
                  <KeyRound size={14} /> New password
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                  onClick={() => setPending(user.isActive ? "disable" : "enable")}
                  disabled={busy || (user.isActive && !!locked)}
                  aria-label={`${user.isActive ? "Disable" : "Enable"} ${user.name}`}
                >
                  {user.isActive ? <UserX size={14} /> : <UserCheck size={14} />} {user.isActive ? "Disable" : "Enable"}
                </button>
              </div>
            </div>
            {locked && <div className="agri-field-hint">{locked}</div>}
          </div>
          <div className="agri-modal-footer">
            <button type="button" className="btn btn-outline-danger d-flex align-items-center gap-1 me-auto" onClick={() => setPending("delete")} disabled={busy || !!locked} title={locked || undefined} aria-label={`Delete ${user.name}`}>
              <Trash2 size={15} /> Delete
            </button>
            <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn-agri-primary" disabled={busy}>{busy && !pending ? "Saving…" : "Save"}</button>
          </div>
        </form>
      </div>
      {pending && (
        <ConfirmDialog
          title={dialog.title}
          message={dialog.message}
          confirmLabel={dialog.confirmLabel}
          danger={dialog.danger}
          busy={busy}
          onConfirm={confirmPending}
          onCancel={() => !busy && setPending(null)}
        />
      )}
    </>
  );
}

function CredentialsDialog({ name, email, password, onClose }) {
  useEscapeToClose(true, onClose);
  return (
    <div className="agri-modal-backdrop">
      <div className="agri-card agri-modal" style={{ "--agri-modal-width": "420px" }} role="dialog" aria-label="Sign-in details">
        <div className="agri-modal-header"><div className="agri-modal-title">Sign-in details for {name}</div></div>
        <div className="agri-modal-body">
          <div className="agri-fa-cred"><span>Email</span><strong>{email}</strong></div>
          <div className="agri-fa-cred"><span>Temporary password</span><strong className="agri-fa-password">{password}</strong></div>
          <div className="agri-muted" style={{ fontSize: "0.8rem", marginTop: 10 }}>This password is shown only now. Give it to them in person; they must change it the first time they sign in.</div>
        </div>
        <div className="agri-modal-footer"><button type="button" className="btn btn-agri-primary w-100" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}
