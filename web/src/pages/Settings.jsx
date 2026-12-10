import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Eye, EyeOff, KeyRound, Landmark, MapPin, Ruler, Save, ShieldCheck, SlidersHorizontal, Sprout, UserCog, Users } from "lucide-react";
import Toast from "../components/ui/Toast.jsx";
import ListPanel from "../components/settings/ListPanel.jsx";
import { LIST_PANELS } from "../components/settings/listPanels.js";
import FaPresidents from "../components/accounts/FaPresidents.jsx";
import MaoUsers from "../components/accounts/MaoUsers.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { supabase } from "../lib/supabaseClient.js";
import { getOrgSettings, updateOrgSettings } from "../lib/api/orgSettings.js";
import { clearListCache, listAllEntries, listUsage } from "../lib/api/lists.js";
import { listFaPresidents } from "../lib/api/faPresidents.js";
import { listMaoUsers } from "../lib/api/maoUsers.js";
import { friendlyError } from "../lib/friendlyError.js";
import { CONTACT_ERROR, CONTACT_PLACEHOLDER, contactInput, isValidContact } from "../lib/contact.js";

// The MAO Admin's Settings menu. The chosen item is kept in the URL
// (?tab=lists&list=sitios, ?tab=accounts&list=mao), so a refresh stays on it.
const MENU = [
  { group: "Office", items: [{ key: "general", label: "General", icon: SlidersHorizontal }] },
  {
    group: "Lists",
    items: [
      { key: "barangays", label: "Barangays", icon: Landmark },
      { key: "sitios", label: "Sitios / Puroks", icon: MapPin },
      { key: "associations", label: "Farmers' Associations", icon: Users },
      { key: "types", label: "Types of Farmer", icon: Sprout },
      { key: "units", label: "Units", icon: Ruler },
    ],
  },
  {
    group: "Accounts",
    items: [
      { key: "fa", label: "FA Presidents", icon: UserCog },
      { key: "mao", label: "MAO Users", icon: ShieldCheck },
    ],
  },
];
const LIST_KEYS = ["barangays", "sitios", "associations", "types", "units"];

function sectionFrom(params) {
  const tab = params.get("tab");
  const list = params.get("list");
  if (tab === "fa" || tab === "mao") return tab; // older links
  if (list === "mao" || list === "mao-users") return "mao";
  if (list === "fa" || list === "fa-presidents") return "fa";
  if (tab === "accounts") return "fa";
  if (tab === "lists") return LIST_KEYS.includes(list) ? list : "barangays";
  return "general";
}
function paramsFor(key) {
  if (key === "general") return {};
  if (key === "fa" || key === "mao") return { tab: "accounts", list: key };
  return { tab: "lists", list: key };
}

export default function Settings() {
  const { user } = useAuth();
  const isMAO = user?.role !== "FA President";

  // General Information is org-wide config (MAO-only); Change Password is
  // per-user, so FA President reaches this same page for just that.
  if (!isMAO) {
    return (
      <div style={{ maxWidth: 420 }}>
        <ChangePassword />
      </div>
    );
  }

  // A new MAO user with a temporary password: nothing else until it's changed.
  if (user?.mustChangePassword) {
    return (
      <div style={{ maxWidth: 440 }}>
        <div className="agri-warning-box" role="status" style={{ marginBottom: 12 }}>
          <KeyRound size={16} style={{ flexShrink: 0 }} />
          <div>You&apos;re signed in with a temporary password. Set your own password to continue.</div>
        </div>
        <ChangePassword />
      </div>
    );
  }

  return <MaoSettings />;
}

const NO_USAGE = { sitios: {}, associations: {}, farmerTypes: {}, barangays: {}, crops: {}, units: {} };

// Left: the grouped menu with counts (stacked above the content on phones).
// Right: one list or account table at a time, or the General settings.
function MaoSettings() {
  const { user } = useAuth();
  // The Super Admin: the Accounts group, office info and changing the lists.
  // MAO Staff see the lists (read-only) and their own password.
  const isSuper = !!user?.isSuperAdmin;
  const [params, setParams] = useSearchParams();
  const asked = sectionFrom(params);
  const blocked = !isSuper && (asked === "fa" || asked === "mao");
  const section = blocked ? "barangays" : asked;
  // An account page opened by MAO Staff (e.g. ?list=mao-users): back to the
  // first list they can see.
  useEffect(() => {
    if (blocked) setParams(paramsFor("barangays"), { replace: true });
  }, [blocked, setParams]);
  const [lists, setLists] = useState(null);
  const [usage, setUsage] = useState(NO_USAGE);
  const [listsError, setListsError] = useState("");
  const [fa, setFa] = useState(null);
  const [faError, setFaError] = useState("");
  const [mao, setMao] = useState(null);
  const [maoError, setMaoError] = useState("");

  const loadLists = useCallback(() => {
    clearListCache();
    return Promise.all([listAllEntries(), listUsage().catch(() => null)])
      .then(([l, u]) => {
        setLists(l);
        setUsage(u ?? NO_USAGE);
        setListsError("");
      })
      .catch((err) => setListsError(friendlyError(err, "Couldn't load the lists.")));
  }, []);
  const loadFa = useCallback(
    () => listFaPresidents().then((r) => { setFa(r); setFaError(""); }).catch((err) => setFaError(friendlyError(err, "Couldn't load the accounts."))),
    [],
  );
  const loadMao = useCallback(
    () => listMaoUsers().then((r) => { setMao(r); setMaoError(""); }).catch((err) => setMaoError(friendlyError(err, "Couldn't load the accounts."))),
    [],
  );
  useEffect(() => {
    loadLists();
    if (isSuper) {
      loadFa();
      loadMao();
    }
  }, [loadLists, loadFa, loadMao, isSuper]);

  const barangays = lists?.barangays ?? [];
  const counts = {
    barangays: lists?.barangays.length,
    sitios: lists?.sitios.length,
    associations: lists?.associations.length,
    types: lists?.farmerTypes.length,
    units: lists?.units?.length,
    fa: fa?.length,
    mao: mao?.length,
  };

  let content;
  if (LIST_KEYS.includes(section)) {
    const panel = LIST_PANELS[section];
    content = listsError ? (
      <div className="agri-card" style={{ padding: 16 }}>
        <div className="agri-pill red" role="alert" style={{ display: "block", padding: "8px 12px" }}>{listsError}</div>
        <button type="button" className="btn btn-sm btn-outline-secondary mt-3" onClick={loadLists}>Try again</button>
      </div>
    ) : (
      <ListPanel key={section} panel={panel} entries={lists?.[panel.kind] ?? null} barangays={barangays} usage={usage[panel.kind]} onChanged={loadLists} readOnly={!isSuper} />
    );
  } else if (section === "fa") {
    content = <FaPresidents rows={fa} barangays={barangays} loadError={faError} onChanged={() => { loadFa(); loadLists(); }} />;
  } else if (section === "mao") {
    content = <MaoUsers rows={mao} loadError={maoError} onChanged={loadMao} />;
  } else {
    content = (
      <div className="agri-settings-scroll">
        <div className="agri-settings-grid">
          <GeneralInformation readOnly={!isSuper} />
          <ChangePassword />
        </div>
      </div>
    );
  }

  return (
    <div className="agri-fill-root agri-settings">
      <nav className="agri-card agri-settings-menu" aria-label="Settings">
        {MENU.filter((g) => isSuper || g.group !== "Accounts").map((g) => (
          <div key={g.group} className="agri-settings-group">
            <div className="agri-settings-group-label">{g.group}</div>
            {g.items.map(({ key, label, icon: Icon }) => {
              const active = section === key;
              return (
                <button
                  key={key}
                  type="button"
                  className={`agri-settings-item${active ? " active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setParams(paramsFor(key), { replace: true })}
                >
                  <Icon size={16} />
                  <span className="agri-settings-item-label">{label}</span>
                  {counts[key] != null && <span className="agri-settings-count">{counts[key]}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="agri-settings-panel">{content}</div>
    </div>
  );
}

// 2023 through next year (and a saved year outside that range).
function fiscalYears(saved) {
  const next = new Date().getFullYear() + 1;
  const years = Array.from({ length: next - 2022 }, (_, i) => String(2023 + i));
  return saved && !years.includes(String(saved)) ? [String(saved), ...years] : years;
}

function GeneralInformation({ readOnly = false }) {
  const [form, setForm] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [toast, setToast] = useState(null);

  useEffect(() => {
    getOrgSettings()
      .then(setForm)
      .catch((err) => setLoadError(friendlyError(err, "Couldn't load settings.")))
      .finally(() => setLoading(false));
  }, []);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  const [contactError, setContactError] = useState("");
  const [radiusError, setRadiusError] = useState("");

  async function handleSave(e) {
    e.preventDefault();
    if (form.contactNumber && !isValidContact(form.contactNumber)) {
      setContactError(CONTACT_ERROR);
      return;
    }
    const radius = Number(form.duplicateRadiusM);
    if (!Number.isInteger(radius) || radius < 10 || radius > 1000) {
      setRadiusError("Enter a whole number of meters from 10 to 1,000.");
      return;
    }
    setRadiusError("");
    setContactError("");
    setSaving(true);
    try {
      const saved = await updateOrgSettings(form);
      setForm(saved);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setToast({ tone: "error", message: friendlyError(err, "Couldn't save settings.") });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="agri-card" style={{ padding: 20 }}>
      <div style={{ fontWeight: 700, marginBottom: 16 }}>General Information</div>

      {loadError && (
        <div className="agri-pill red" style={{ display: "block", marginBottom: 14, padding: "8px 12px" }}>{loadError}</div>
      )}

      {loading ? (
        <div className="agri-muted" style={{ fontSize: "0.85rem" }}>Loading…</div>
      ) : !form ? null : (
        <form onSubmit={handleSave}>
          {readOnly && <div className="agri-field-hint" style={{ marginBottom: 10 }}>Only the Super Admin can change the office information.</div>}
          <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <div className="row g-3">
            <Field label="LGU / Office Name" col={6}>
              <input className="form-control" value={form.lguName} onChange={(e) => update("lguName", e.target.value)} />
            </Field>
            <Field label="System Name" col={6}>
              <input className="form-control" value={form.systemName} onChange={(e) => update("systemName", e.target.value)} />
            </Field>
            <Field label="Address" col={6}>
              <input className="form-control" value={form.address} onChange={(e) => update("address", e.target.value)} />
            </Field>
            <Field label="Contact Number" col={6}>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={11}
                className={`form-control${contactError ? " is-invalid" : ""}`}
                value={form.contactNumber ?? ""}
                placeholder={CONTACT_PLACEHOLDER}
                onChange={(e) => { update("contactNumber", contactInput(e.target.value)); setContactError(""); }}
              />
              {contactError && <div style={{ color: "var(--agri-red)", fontSize: "0.72rem", marginTop: 4 }}>{contactError}</div>}
            </Field>
            <Field label="Email Address" col={6}>
              <input type="email" className="form-control" value={form.email} onChange={(e) => update("email", e.target.value)} />
            </Field>
            <Field label="Fiscal Year" col={6}>
              <select className="form-select" value={form.fiscalYear} onChange={(e) => update("fiscalYear", e.target.value)}>
                {fiscalYears(form.fiscalYear).map((y) => <option key={y}>{y}</option>)}
              </select>
            </Field>
            <Field label="Duplicate location distance (meters)" col={6}>
              <input
                type="number"
                min={10}
                max={1000}
                step={1}
                className={`form-control${radiusError ? " is-invalid" : ""}`}
                value={form.duplicateRadiusM}
                onChange={(e) => { update("duplicateRadiusM", e.target.value); setRadiusError(""); }}
              />
              {radiusError ? (
                <div style={{ color: "var(--agri-red)", fontSize: "0.72rem", marginTop: 4 }}>{radiusError}</div>
              ) : (
                <div className="agri-field-hint">Proof of planting this close to another farmer&apos;s farm is marked &ldquo;Possible duplicate location&rdquo; for review. In the duplicate farm check, farms this close count as near, and up to twice this distance as partly near. Default 50.</div>
              )}
            </Field>
          </div>
          </fieldset>
          {!readOnly && (
            <button type="submit" className="btn btn-agri-primary d-flex align-items-center gap-2 mt-4" disabled={saving}>
              <Save size={16} /> {saving ? "Saving…" : saved ? "Saved!" : "Save Changes"}
            </button>
          )}
        </form>
      )}

      <hr style={{ margin: "24px 0", borderColor: "var(--agri-divider)" }} />

      <div style={{ fontWeight: 700, marginBottom: 16 }}>System Preferences</div>
      <div className="row g-3">
        <Field label="Date Format" col={4}>
          <select className="form-select"><option>MM/DD/YYYY</option></select>
        </Field>
        <Field label="Time Format" col={4}>
          <select className="form-select"><option>12-Hour (AM/PM)</option><option>24-Hour</option></select>
        </Field>
        <Field label="Language" col={4}>
          <select className="form-select"><option>English</option><option>Filipino</option></select>
        </Field>
      </div>

      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </div>
  );
}

const MIN_PASSWORD_LENGTH = 8;

function ChangePassword() {
  const { user, passwordChanged } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);

  function validate() {
    const next = {};
    if (!currentPassword) next.current = "Current password is required.";
    if (!newPassword) next.new = "New password is required.";
    else if (newPassword.length < MIN_PASSWORD_LENGTH) next.new = `New password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
    else if (currentPassword && newPassword === currentPassword) next.new = "New password must be different from your current password.";
    if (!confirmPassword) next.confirm = "Please confirm your new password.";
    else if (confirmPassword !== newPassword) next.confirm = "Passwords do not match.";
    return next;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const found = validate();
    setSaving(true);
    try {
      // The current password is checked even when another field has a
      // problem, so every error shows at once. No dedicated "verify current
      // password" API — re-authenticating with it is the standard way to
      // confirm it's correct before changing it.
      if (currentPassword) {
        const { error: verifyError } = await supabase.auth.signInWithPassword({ email: user.email, password: currentPassword });
        // Only a rejected password means "incorrect" — no connection or a
        // server problem is reported as what it is (the catch below).
        if (verifyError?.code === "invalid_credentials" || verifyError?.message === "Invalid login credentials") {
          found.current = "Current password is incorrect.";
        } else if (verifyError) {
          throw verifyError;
        }
      }
      setErrors(found);
      if (Object.keys(found).length > 0) return;

      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) throw updateError;
      // No longer a temporary password (the reminder goes away).
      await supabase.rpc("clear_must_change_password");
      passwordChanged();
      setToast({ tone: "success", message: "Password updated" });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setToast({ tone: "error", message: friendlyError(err, "Couldn't update your password.") });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="agri-card" style={{ padding: 20, alignSelf: "flex-start" }}>
      <div style={{ fontWeight: 700, marginBottom: 16, display: "flex", alignItems: "center", gap: 8 }}>
        <KeyRound size={17} /> Change Password
      </div>
      <form onSubmit={handleSubmit}>
        <PasswordField
          label="Current Password"
          placeholder="Enter current password"
          value={currentPassword}
          onChange={(v) => { setCurrentPassword(v); setErrors((e) => ({ ...e, current: undefined })); }}
          show={showCurrent}
          onToggleShow={() => setShowCurrent((s) => !s)}
          error={errors.current}
          disabled={saving}
        />
        <PasswordField
          label="New Password"
          placeholder="Enter new password"
          value={newPassword}
          onChange={(v) => { setNewPassword(v); setErrors((e) => ({ ...e, new: undefined })); }}
          show={showNew}
          onToggleShow={() => setShowNew((s) => !s)}
          error={errors.new}
          disabled={saving}
        />
        <PasswordField
          label="Confirm New Password"
          placeholder="Confirm new password"
          value={confirmPassword}
          onChange={(v) => { setConfirmPassword(v); setErrors((e) => ({ ...e, confirm: undefined })); }}
          show={showConfirm}
          onToggleShow={() => setShowConfirm((s) => !s)}
          error={errors.confirm}
          disabled={saving}
        />
        <button type="submit" className="btn btn-agri-primary w-100 d-flex align-items-center justify-content-center gap-2" disabled={saving}>
          {saving && <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />}
          {saving ? "Updating…" : "Update Password"}
        </button>
      </form>

      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </div>
  );
}

function PasswordField({ label, placeholder, value, onChange, show, onToggleShow, error, disabled }) {
  return (
    <div className="mb-3">
      <label className="agri-form-label">{label}</label>
      <div style={{ position: "relative" }}>
        <input
          type={show ? "text" : "password"}
          className="form-control"
          style={{ paddingRight: 36, borderColor: error ? "var(--agri-red)" : undefined }}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        />
        <button
          type="button"
          onClick={onToggleShow}
          style={{ position: "absolute", right: 10, top: 9, background: "none", border: "none", color: "var(--agri-icon-muted)" }}
          aria-label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          tabIndex={-1}
        >
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
      {error && <div style={{ color: "var(--agri-red)", fontSize: "0.78rem", marginTop: 4 }}>{error}</div>}
    </div>
  );
}

// One column on phones; `col` (of 12) from 576px up.
function Field({ label, col, children }) {
  return (
    <div className={`col-12 col-sm-${col}`}>
      <label className="agri-form-label">{label}</label>
      {children}
    </div>
  );
}
