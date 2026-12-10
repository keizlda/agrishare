import { useMemo, useRef, useState } from "react";
import { KeyRound, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import Toast from "../ui/Toast.jsx";
import ConfirmDialog from "../ui/ConfirmDialog.jsx";
import TableFooter from "../ui/TableFooter.jsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.js";
import { useFitPageSize } from "../../hooks/useFitPageSize.js";
import { usePagination } from "../../hooks/usePagination.js";
import { useCardLabels } from "../../hooks/useCardLabels.js";
import { createFaPresident, deleteFaPresident, resetFaPresidentPassword, setFaPresidentBarangay, updateFaPresidentDetails } from "../../lib/api/faPresidents.js";
import { friendlyError } from "../../lib/friendlyError.js";
import { CONTACT_ERROR, CONTACT_PLACEHOLDER, contactInput, isValidContact } from "../../lib/contact.js";

const EMPTY = { fullName: "", email: "", contactNo: "", barangayId: "" };

// Settings → FA Presidents (MAO Admin): one account per barangay, which sees
// only that barangay's records. One Edit button per row: the name, mobile
// number and barangay, a new temporary password, and Delete are in the Edit
// window.
export default function FaPresidents({ rows, barangays, loadError, onChanged }) {
  const [search, setSearch] = useState("");
  const [barangayId, setBarangayId] = useState("all");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [credentials, setCredentials] = useState(null); // { name, email, password, barangay }
  const [toast, setToast] = useState(null);
  const nameOf = (id) => barangays.find((b) => b.id === id)?.name ?? "—";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? [])
      .filter((r) => barangayId === "all" || String(r.barangayId) === barangayId)
      .filter((r) => !q || [r.name, r.email, r.contactNo, r.loginId, nameOf(r.barangayId)].some((t) => String(t ?? "").toLowerCase().includes(q)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, search, barangayId, barangays]);

  const tableRef = useRef(null);
  const pageSize = useFitPageSize(tableRef, { fallback: 15, remeasureKey: filtered.length > 0 });
  const { page, setPage, totalPages, pageItems } = usePagination(filtered, pageSize, `${search}|${barangayId}`);
  useCardLabels(tableRef);

  return (
    <section className="agri-card agri-fill-card agri-settings-card" aria-label="FA Presidents">
      <div className="agri-settings-head">
        <div style={{ minWidth: 0 }}>
          <h2 className="agri-settings-title">Farmers&apos; Association Presidents</h2>
          <div className="agri-muted agri-settings-desc">One per barangay; each signs in with their own account and sees only that barangay&apos;s records.</div>
        </div>
        <button type="button" className="btn btn-agri-primary d-flex align-items-center gap-2" onClick={() => setAdding(true)}>
          <Plus size={16} /> Add FA President
        </button>
      </div>
      {loadError && <div className="agri-pill red" role="alert" style={{ display: "block", padding: "8px 12px", marginBottom: 10 }}>{loadError}</div>}

      <div className="agri-toolbar">
        <div className="agri-toolbar-search">
          <Search size={15} />
          <input type="search" className="form-control" placeholder="Search presidents" aria-label="Search presidents" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="form-select agri-toolbar-filter" style={{ "--agri-filter-width": "200px" }} aria-label="Barangay" value={barangayId} onChange={(e) => setBarangayId(e.target.value)}>
          <option value="all">All barangays</option>
          {barangays.map((b) => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
        </select>
      </div>

      <div className="agri-table-wrap" ref={tableRef}>
        <table className="agri-table agri-table-cards">
          <thead>
            <tr><th>Name</th><th>Signs in with</th><th>Barangay</th><th aria-label="Actions" /></tr>
          </thead>
          <tbody>
            {rows === null && !loadError && <tr><td colSpan={4} className="agri-muted text-center py-4">Loading accounts…</td></tr>}
            {rows && filtered.length === 0 && (
              <tr><td colSpan={4} className="agri-muted text-center py-4">{rows.length ? "No presidents match." : "No Farmers' Association President accounts yet."}</td></tr>
            )}
            {pageItems.map((fa) => (
              <tr key={fa.id}>
                <td className="agri-row-title">
                  {fa.name || "—"}
                  {fa.contactNo && <span className="agri-row-sub">{fa.contactNo}</span>}
                </td>
                <td>{fa.loginId ? <>Login ID {fa.loginId} <span className="agri-muted">(farmer)</span></> : fa.email}</td>
                <td><span className="agri-pill green">{nameOf(fa.barangayId)}</span></td>
                <td className="text-end">
                  <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1" onClick={() => setEditing(fa)} aria-label={`Edit ${fa.name}`}>
                    <Pencil size={14} /> Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TableFooter page={page} pageSize={pageSize} total={filtered.length} totalPages={totalPages} onPageChange={setPage} noun={["president", "presidents"]} />

      {adding && (
        <AddAccount
          barangays={barangays.filter((b) => b.isActive)}
          presidents={rows ?? []}
          initialBarangayId={barangayId === "all" ? "" : barangayId}
          onClose={() => setAdding(false)}
          onCreated={(created) => {
            setAdding(false);
            setCredentials(created);
            onChanged();
          }}
        />
      )}
      {editing && (
        <EditAccount
          fa={editing}
          barangays={barangays}
          presidents={rows ?? []}
          onClose={() => setEditing(null)}
          onDone={(message) => {
            setEditing(null);
            setToast({ tone: "success", message });
            onChanged();
          }}
          onNewPassword={(password) => {
            setEditing(null);
            setCredentials({ name: editing.name, email: editing.email, password, barangay: nameOf(editing.barangayId) });
          }}
        />
      )}
      {credentials && <CredentialsDialog {...credentials} onClose={() => setCredentials(null)} />}
      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </section>
  );
}

// "Rosario Dumdum, the current president, goes back to being a farmer."
function replacedNote(rows, barangayId, exceptId = null) {
  const current = (rows ?? []).filter((r) => r.barangayId === barangayId && r.id !== exceptId);
  if (!current.length) return "";
  return ` ${current.map((r) => r.name).join(", ")}, the current president, ${current.some((r) => r.farmerId) ? "goes back to being a farmer" : "will no longer be able to sign in"}.`;
}

function AddAccount({ barangays, presidents = [], initialBarangayId = "", onClose, onCreated }) {
  const [form, setForm] = useState({ ...EMPTY, barangayId: initialBarangayId });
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
    if (!form.barangayId) next.barangayId = "Choose the barangay.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    setError("");
    try {
      const created = await createFaPresident(form);
      onCreated({ name: form.fullName.trim(), email: created.email, password: created.password, barangay: created.barangay });
    } catch (err) {
      setError(friendlyError(err, "Couldn't create the account."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="agri-modal-backdrop" onClick={() => !saving && onClose()}>
      <form className="agri-card agri-modal" style={{ "--agri-modal-width": "460px" }} role="dialog" aria-label="Add Farmers' Association President" onClick={(e) => e.stopPropagation()} onSubmit={save} noValidate>
        <div className="agri-modal-header">
          <div className="agri-modal-title">Add Farmers&apos; Association President</div>
          <button type="button" className="agri-icon-btn" aria-label="Close" onClick={onClose} disabled={saving}><X size={16} /></button>
        </div>
        <div className="agri-modal-body">
          {error && <div className="agri-pill red" role="alert" style={{ display: "block", marginBottom: 12, padding: "8px 12px" }}>{error}</div>}
          {[["fullName", "Full name", "text"], ["email", "Email (their sign-in)", "email"], ["contactNo", "Contact no. (optional)", "tel"]].map(([k, label, type]) => (
            <div key={k} className="mb-3">
              <label className="agri-form-label" htmlFor={`fa-${k}`}>{label}</label>
              <input
                id={`fa-${k}`}
                type={type}
                className={`form-control${errors[k] ? " is-invalid" : ""}`}
                value={form[k]}
                onChange={(e) => update(k, k === "contactNo" ? contactInput(e.target.value) : e.target.value)}
                disabled={saving}
                {...(k === "contactNo" ? { inputMode: "numeric", maxLength: 11, placeholder: CONTACT_PLACEHOLDER } : {})}
              />
              {errors[k] && <div className="agri-post-field-error">{errors[k]}</div>}
            </div>
          ))}
          <label className="agri-form-label" htmlFor="fa-barangay">Barangay</label>
          <select id="fa-barangay" className={`form-select${errors.barangayId ? " is-invalid" : ""}`} value={form.barangayId} onChange={(e) => update("barangayId", e.target.value)} disabled={saving}>
            <option value="" disabled>Select barangay</option>
            {barangays.map((b) => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
          </select>
          {errors.barangayId && <div className="agri-post-field-error">{errors.barangayId}</div>}
          {form.barangayId && replacedNote(presidents, Number(form.barangayId)) && (
            <div className="agri-tag-note warn" style={{ marginTop: 8, marginBottom: 0 }}>{replacedNote(presidents, Number(form.barangayId)).trim()}</div>
          )}
          <div className="agri-muted" style={{ fontSize: "0.78rem", marginTop: 8 }}>They&apos;ll only see this barangay&apos;s records. A temporary password is made for them.</div>
        </div>
        <div className="agri-modal-footer">
          <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-agri-primary" disabled={saving}>{saving ? "Creating…" : "Create account"}</button>
        </div>
      </form>
    </div>
  );
}

// Name, mobile number and barangay (a move asks first); a new temporary
// password; Delete on the left.
function EditAccount({ fa, barangays, presidents, onClose, onDone, onNewPassword }) {
  const [form, setForm] = useState({ fullName: fa.name ?? "", contactNo: fa.contactNo ?? "", barangayId: String(fa.barangayId ?? "") });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null); // "move" | "reset" | "delete"
  useEscapeToClose(!pending, () => !busy && onClose());
  const update = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const nameOf = (id) => barangays.find((b) => String(b.id) === String(id))?.name ?? "—";
  const moving = form.barangayId !== String(fa.barangayId ?? "");
  const cleanFullName = form.fullName.trim().replace(/\s+/g, " ");

  function save(e) {
    e.preventDefault();
    const next = {};
    if (!form.fullName.trim()) next.fullName = "Enter the full name.";
    if (form.contactNo && !isValidContact(form.contactNo)) next.contactNo = CONTACT_ERROR;
    setErrors(next);
    if (Object.keys(next).length) return;
    if (moving) setPending("move");
    else commit();
  }

  async function commit() {
    setBusy(true);
    setError("");
    try {
      if (cleanFullName !== (fa.name ?? "") || form.contactNo !== (fa.contactNo ?? "")) await updateFaPresidentDetails(fa.id, form);
      if (moving) await setFaPresidentBarangay(fa.id, form.barangayId);
      onDone(moving ? `${cleanFullName} is now the Farmers' Association President of Barangay ${nameOf(form.barangayId)}.` : `Saved: ${cleanFullName}.`);
    } catch (err) {
      setError(friendlyError(err, "Couldn't save the changes."));
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword() {
    setBusy(true);
    setError("");
    try {
      const { password } = await resetFaPresidentPassword(fa.id);
      onNewPassword(password);
    } catch (err) {
      setError(friendlyError(err, "Couldn't set a new password."));
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError("");
    try {
      await deleteFaPresident(fa.id);
      onDone(fa.farmerId ? `${fa.name} is no longer the Farmers' Association President; they're a farmer again.` : `Deleted ${fa.name}'s account.`);
    } catch (err) {
      setError(friendlyError(err, "Couldn't delete the account."));
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  const dialog = {
    move: {
      title: `Move ${cleanFullName} to Barangay ${nameOf(form.barangayId)}?`,
      message: `They'll see Barangay ${nameOf(form.barangayId)}'s records only, and no longer ${nameOf(fa.barangayId)}'s.${replacedNote(presidents, Number(form.barangayId), fa.id)}`,
      confirmLabel: "Move",
      danger: false,
      onConfirm: commit,
    },
    reset: {
      title: `Set a new password for ${fa.name}?`,
      message: "Their current password stops working. You'll see the new temporary password once.",
      confirmLabel: "Set new password",
      danger: false,
      onConfirm: resetPassword,
    },
    delete: {
      title: `Delete ${fa.name}?`,
      message: fa.farmerId
        ? "This can't be undone. They go back to being a farmer (their farmer sign-in for the app stays) and can no longer use the web portal. Barangay " + nameOf(fa.barangayId) + " will have no president until you add one."
        : "This can't be undone. Their sign-in is removed for good; their name stays on what they recorded. Barangay " + nameOf(fa.barangayId) + " will have no president until you add one.",
      confirmLabel: "Yes, delete",
      danger: true,
      onConfirm: remove,
    },
  }[pending];

  return (
    <>
      <div className="agri-modal-backdrop" onClick={() => !busy && onClose()}>
        <form className="agri-card agri-modal" style={{ "--agri-modal-width": "480px" }} role="dialog" aria-label="Edit Farmers' Association President" onClick={(e) => e.stopPropagation()} onSubmit={save} noValidate>
          <div className="agri-modal-header">
            <div className="agri-modal-title">Edit Farmers&apos; Association President</div>
            <button type="button" className="agri-icon-btn" aria-label="Close" onClick={onClose} disabled={busy}><X size={16} /></button>
          </div>
          <div className="agri-modal-body">
            {error && <div className="agri-pill red" role="alert" style={{ display: "block", marginBottom: 12, padding: "8px 12px" }}>{error}</div>}
            <div className="mb-3">
              <label className="agri-form-label" htmlFor="fa-edit-name">Full name</label>
              <input id="fa-edit-name" className={`form-control${errors.fullName ? " is-invalid" : ""}`} maxLength={120} value={form.fullName} onChange={(e) => update("fullName", e.target.value)} disabled={busy} />
              {errors.fullName && <div className="agri-post-field-error">{errors.fullName}</div>}
            </div>
            <div className="mb-3">
              <label className="agri-form-label" htmlFor="fa-edit-contact">Contact no. (optional)</label>
              <input id="fa-edit-contact" type="tel" inputMode="numeric" maxLength={11} placeholder={CONTACT_PLACEHOLDER} className={`form-control${errors.contactNo ? " is-invalid" : ""}`} value={form.contactNo} onChange={(e) => update("contactNo", contactInput(e.target.value))} disabled={busy} />
              {errors.contactNo && <div className="agri-post-field-error">{errors.contactNo}</div>}
            </div>
            <div className="mb-3">
              <label className="agri-form-label" htmlFor="fa-edit-barangay">Barangay</label>
              <select id="fa-edit-barangay" className="form-select" value={form.barangayId} onChange={(e) => update("barangayId", e.target.value)} disabled={busy}>
                {barangays.filter((b) => b.isActive || b.id === fa.barangayId).map((b) => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
              </select>
              {moving && <div className="agri-field-hint">Saving moves them to Barangay {nameOf(form.barangayId)} (you&apos;ll be asked first).</div>}
            </div>
            <div className="agri-entry-section">
              <div>
                <div className="agri-form-label" style={{ marginBottom: 2 }}>Sign-in</div>
                <div className="agri-muted" style={{ fontSize: "0.8rem" }}>{fa.loginId ? `Login ID ${fa.loginId} (their farmer account)` : fa.email}</div>
              </div>
              <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1" onClick={() => setPending("reset")} disabled={busy}>
                <KeyRound size={14} /> New password
              </button>
            </div>
          </div>
          <div className="agri-modal-footer">
            <button type="button" className="btn btn-outline-danger d-flex align-items-center gap-1 me-auto" onClick={() => setPending("delete")} disabled={busy} aria-label={`Delete ${fa.name}`}>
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
          onConfirm={dialog.onConfirm}
          onCancel={() => !busy && setPending(null)}
        />
      )}
    </>
  );
}

function CredentialsDialog({ name, email, password, barangay, onClose }) {
  useEscapeToClose(true, onClose);
  return (
    <div className="agri-modal-backdrop">
      <div className="agri-card agri-modal" style={{ "--agri-modal-width": "420px" }} role="dialog" aria-label="Sign-in details">
        <div className="agri-modal-header"><div className="agri-modal-title">Sign-in details for {name}</div></div>
        <div className="agri-modal-body">
          <div className="agri-fa-cred"><span>Barangay</span><strong>{barangay}</strong></div>
          <div className="agri-fa-cred"><span>Email</span><strong>{email}</strong></div>
          <div className="agri-fa-cred"><span>Temporary password</span><strong className="agri-fa-password">{password}</strong></div>
          <div className="agri-muted" style={{ fontSize: "0.8rem", marginTop: 10 }}>This password is shown only now. Give it to them in person; they should change it in Settings after signing in.</div>
        </div>
        <div className="agri-modal-footer"><button type="button" className="btn btn-agri-primary w-100" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}
