import { useEffect, useState } from "react";
import { KeyRound, Pencil, Plus, Power, Trash2, X } from "lucide-react";
import Toast from "../ui/Toast.jsx";
import ConfirmDialog from "../ui/ConfirmDialog.jsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.js";
import { createMaoUser, deleteMaoUser, disableMaoUser, enableMaoUser, listMaoUsers, resetMaoUserPassword, updateMaoUserDetails } from "../../lib/api/maoUsers.js";
import { friendlyError } from "../../lib/friendlyError.js";
import { formatDateTime } from "../../lib/dates.js";
import { CONTACT_ERROR, CONTACT_PLACEHOLDER, contactInput, isValidContact } from "../../lib/contact.js";

// Settings → MAO Users (MAO Admin): the office's staff accounts (Encoder 1,
// 2, 3 …). Each has its own sign-in and the MAO Admin's rights; a new one
// gets a temporary password it must change at first sign-in. No one can
// disable or delete their own account, and one active account always stays.
export default function MaoUsers({ onCount }) {
  const [rows, setRows] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [pending, setPending] = useState(null); // { kind: "reset" | "disable" | "enable" | "delete", user }
  const [credentials, setCredentials] = useState(null); // { name, email, password }
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);

  const load = () =>
    listMaoUsers()
      .then((list) => {
        setRows(list);
        onCount?.(list.length);
      })
      .catch((err) => setLoadError(friendlyError(err, "Couldn't load the accounts.")));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const activeCount = (rows ?? []).filter((r) => r.isActive).length;

  async function confirmPending() {
    const { kind, user } = pending;
    setBusy(true);
    try {
      if (kind === "reset") {
        const { password, email } = await resetMaoUserPassword(user.id);
        setCredentials({ name: user.name, email: email ?? user.email, password });
      } else {
        await { disable: disableMaoUser, enable: enableMaoUser, delete: deleteMaoUser }[kind](user.id);
        setToast({ tone: "success", message: { disable: `${user.name} can no longer sign in.`, enable: `${user.name} can sign in again.`, delete: `Deleted ${user.name}'s account.` }[kind] });
      }
      load();
    } catch (err) {
      setToast({ tone: "error", message: friendlyError(err, "Couldn't change the account.") });
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  const dialog = pending && {
    reset: { title: `Set a new password for ${pending.user.name}?`, message: "Their current password stops working. You'll see the new temporary password once.", confirmLabel: "Set new password", danger: false },
    disable: { title: `Disable ${pending.user.name}?`, message: "They can't sign in until the account is enabled again. Their name stays on what they did.", confirmLabel: "Disable", danger: true },
    enable: { title: `Enable ${pending.user.name}?`, message: "They can sign in again with their current password.", confirmLabel: "Enable", danger: false },
    delete: { title: `Delete ${pending.user.name}?`, message: "This can't be undone. Their sign-in is removed for good; their name stays on what they approved, rejected or edited.", confirmLabel: "Yes, delete", danger: true },
  }[pending.kind];

  return (
    <div className="agri-card agri-fa-accounts">
      <div className="agri-fa-head">
        <div>
          <div style={{ fontWeight: 700 }}>MAO Users</div>
          <div className="agri-muted" style={{ fontSize: "0.8rem" }}>Staff of the Municipal Agriculture Office. Each signs in with their own account and has the same access as the MAO Admin; every approval, rejection and edit is recorded under their name.</div>
        </div>
        <button type="button" className="btn btn-agri-primary d-flex align-items-center gap-2" onClick={() => setAdding(true)}>
          <Plus size={16} /> Add MAO user
        </button>
      </div>
      {loadError && <div className="agri-pill red" role="alert" style={{ display: "block", padding: "8px 12px", margin: "10px 0" }}>{loadError}</div>}
      <div className="agri-table-wrap">
        <table className="agri-table">
          <thead>
            <tr><th>Name</th><th>Signs in with</th><th>Status</th><th>Last sign-in</th><th aria-label="Actions" /></tr>
          </thead>
          <tbody>
            {rows === null && <tr><td colSpan={5} className="agri-muted text-center py-4">Loading accounts…</td></tr>}
            {rows?.map((u) => {
              const lastActive = u.isActive && activeCount <= 1;
              const selfNote = u.isMe ? "You can't disable or delete your own account." : lastActive ? "There must always be at least one active MAO account." : "";
              return (
                <tr key={u.id}>
                  <td className="agri-row-title">
                    {u.name || "—"}
                    {u.isMe && <span className="agri-muted" style={{ fontWeight: 400 }}> (you)</span>}
                    {u.contactNo && <div className="agri-muted" style={{ fontSize: "0.75rem", fontWeight: 400 }}>{u.contactNo}</div>}
                  </td>
                  <td>{u.email}</td>
                  <td>
                    {u.isActive ? <span className="agri-pill green">Active</span> : <span className="agri-pill gray">Disabled</span>}
                    {u.isActive && u.mustChangePassword && <div className="agri-muted" style={{ fontSize: "0.72rem" }}>Temporary password</div>}
                  </td>
                  <td className="agri-nowrap">{u.lastSignInAt ? formatDateTime(u.lastSignInAt) : <span className="agri-muted">Never</span>}</td>
                  <td className="text-end" style={{ whiteSpace: "nowrap" }}>
                    <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 me-2" onClick={() => setEditing(u)} aria-label={`Edit ${u.name}`}>
                      <Pencil size={14} /> Edit
                    </button>
                    <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 me-2" onClick={() => setPending({ kind: "reset", user: u })} aria-label={`New password for ${u.name}`}>
                      <KeyRound size={14} /> New password
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 me-2"
                      onClick={() => setPending({ kind: u.isActive ? "disable" : "enable", user: u })}
                      disabled={u.isActive && (u.isMe || lastActive)}
                      title={u.isActive ? selfNote || undefined : undefined}
                      aria-label={`${u.isActive ? "Disable" : "Enable"} ${u.name}`}
                    >
                      <Power size={14} /> {u.isActive ? "Disable" : "Enable"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-danger d-inline-flex align-items-center gap-1"
                      onClick={() => setPending({ kind: "delete", user: u })}
                      disabled={u.isMe || lastActive}
                      title={selfNote || undefined}
                      aria-label={`Delete ${u.name}`}
                    >
                      <Trash2 size={14} /> Delete
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {adding && (
        <UserForm
          onClose={() => setAdding(false)}
          onSaved={(created) => {
            setAdding(false);
            setCredentials(created);
            load();
          }}
        />
      )}
      {editing && (
        <UserForm
          user={editing}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            setEditing(null);
            load();
            setToast({ tone: "success", message: `Saved: ${name}.` });
          }}
        />
      )}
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
      {credentials && <CredentialsDialog {...credentials} onClose={() => setCredentials(null)} />}
      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </div>
  );
}

// Add (no `user`) or edit a staff member: full name, email (only when
// adding: their sign-in), contact no. (optional).
function UserForm({ user = null, onClose, onSaved }) {
  const editing = !!user;
  const [form, setForm] = useState({ fullName: user?.name ?? "", email: "", contactNo: user?.contactNo ?? "" });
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
    if (!editing && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = "Enter a valid email address.";
    if (form.contactNo && !isValidContact(form.contactNo)) next.contactNo = CONTACT_ERROR;
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    setError("");
    try {
      if (editing) {
        await updateMaoUserDetails(user.id, form);
        onSaved(form.fullName.trim().replace(/\s+/g, " "));
      } else {
        const created = await createMaoUser(form);
        onSaved({ name: form.fullName.trim(), email: created.email, password: created.password });
      }
    } catch (err) {
      setError(friendlyError(err, editing ? "Couldn't save the changes." : "Couldn't create the account."));
    } finally {
      setSaving(false);
    }
  }

  const fields = [["fullName", "Full name", "text"], ...(editing ? [] : [["email", "Email (their sign-in)", "email"]]), ["contactNo", "Contact no. (optional)", "tel"]];
  return (
    <div className="agri-modal-backdrop" onClick={() => !saving && onClose()}>
      <form className="agri-card agri-modal" style={{ "--agri-modal-width": "460px" }} role="dialog" aria-label={editing ? "Edit MAO user" : "Add MAO user"} onClick={(e) => e.stopPropagation()} onSubmit={save} noValidate>
        <div className="agri-modal-header">
          <div className="agri-modal-title">{editing ? "Edit MAO user" : "Add MAO user"}</div>
          <button type="button" className="agri-icon-btn" aria-label="Close" onClick={onClose} disabled={saving}><X size={16} /></button>
        </div>
        <div className="agri-modal-body">
          {error && <div className="agri-pill red" role="alert" style={{ display: "block", marginBottom: 12, padding: "8px 12px" }}>{error}</div>}
          {fields.map(([k, label, type]) => (
            <div key={k} className="mb-3">
              <label className="agri-form-label" htmlFor={`mao-${k}`}>{label}</label>
              <input
                id={`mao-${k}`}
                type={type}
                className={`form-control${errors[k] ? " is-invalid" : ""}`}
                value={form[k]}
                maxLength={k === "fullName" ? 120 : undefined}
                onChange={(e) => update(k, k === "contactNo" ? contactInput(e.target.value) : e.target.value)}
                disabled={saving}
                {...(k === "contactNo" ? { inputMode: "numeric", maxLength: 11, placeholder: CONTACT_PLACEHOLDER } : {})}
              />
              {errors[k] && <div className="agri-post-field-error">{errors[k]}</div>}
            </div>
          ))}
          <div className="agri-muted" style={{ fontSize: "0.78rem" }}>
            {editing ? `They still sign in with ${user.email}.` : "A temporary password is made for them; they must change it the first time they sign in."}
          </div>
        </div>
        <div className="agri-modal-footer">
          <button type="submit" className="btn btn-agri-primary w-100" disabled={saving}>{saving ? (editing ? "Saving…" : "Creating…") : editing ? "Save changes" : "Create account"}</button>
        </div>
      </form>
    </div>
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
