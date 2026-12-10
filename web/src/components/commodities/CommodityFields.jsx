import { useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { COMMODITY_CATEGORIES } from "../../lib/api/commodities.js";
import { addEntry } from "../../lib/api/lists.js";
import { checkName } from "../../lib/listMatch.js";
import { friendlyError } from "../../lib/friendlyError.js";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.js";

const NEW_UNIT = "__new";

// Unit dropdown (Settings → Lists → Units: kg, bags, pieces…). Its last
// option, "+ Add new unit", opens a small window (name + whole numbers only)
// and selects the new unit once saved. `value`: the unit id (string).
// currentName: the chosen unit's name, shown while the list is still loading.
export function UnitSelect({ id, units, value, onChange, onUnitAdded, invalid, disabled, small, canAdd = true, label = "Unit", currentName = "" }) {
  const [adding, setAdding] = useState(false);
  const options = units.filter((u) => u.isActive || String(u.id) === String(value));
  const missing = value && !options.some((u) => String(u.id) === String(value));
  return (
    <>
      <select
        id={id}
        className={`form-select${small ? " form-select-sm" : ""}${invalid ? " is-invalid" : ""}`}
        value={value ?? ""}
        onChange={(e) => (e.target.value === NEW_UNIT ? setAdding(true) : onChange(e.target.value))}
        disabled={disabled}
        aria-label={label}
      >
        {!value && <option value="">Choose a unit</option>}
        {missing && <option value={value}>{currentName || "…"}</option>}
        {options.map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
        {canAdd && <option value={NEW_UNIT}>+ Add new unit</option>}
      </select>
      {adding && (
        <NewUnitWindow
          units={units}
          onClose={() => setAdding(false)}
          onSaved={(entry) => {
            setAdding(false);
            onUnitAdded?.(entry);
            onChange(String(entry.id));
          }}
        />
      )}
    </>
  );
}

// "+ Add new unit": its name and whether it's whole numbers only. It then
// shows in Settings → Lists → Units too. Rendered at the page level: the
// commodity form sits inside the distribution form, and a form inside a form
// would submit the outer one.
function NewUnitWindow({ units, onClose, onSaved }) {
  const [name, setName] = useState("");
  const [whole, setWhole] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEscapeToClose(true, () => !saving && onClose());

  async function save(e) {
    e.preventDefault();
    e.stopPropagation();
    const check = checkName(units, name);
    if (check.error) {
      setError(check.same ? `${check.same.name} is already on the list.` : check.error);
      return;
    }
    setSaving(true);
    setError("");
    try {
      onSaved(await addEntry("units", check.name, null, { whole_numbers: whole }));
    } catch (err) {
      setError(friendlyError(err, "Couldn't add this unit."));
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="agri-modal-backdrop agri-modal-backdrop-top" onClick={() => !saving && onClose()}>
      <form className="agri-card agri-modal" style={{ "--agri-modal-width": "380px" }} role="dialog" aria-label="Add new unit" onClick={(e) => e.stopPropagation()} onSubmit={save} noValidate>
        <div className="agri-modal-header">
          <div className="agri-modal-title">Add new unit</div>
          <button type="button" className="agri-icon-btn" aria-label="Close" onClick={onClose} disabled={saving}><X size={16} /></button>
        </div>
        <div className="agri-modal-body">
          <label className="agri-form-label" htmlFor="new-unit-name">Name</label>
          <input id="new-unit-name" className={`form-control${error ? " is-invalid" : ""}`} value={name} maxLength={30} placeholder="e.g. bundles" onChange={(e) => { setName(e.target.value); setError(""); }} disabled={saving} autoFocus />
          {error && <div className="invalid-feedback d-block">{error}</div>}
          <div className="form-check mt-3">
            <input id="new-unit-whole" type="checkbox" className="form-check-input" checked={whole} onChange={(e) => setWhole(e.target.checked)} disabled={saving} />
            <label className="form-check-label" htmlFor="new-unit-whole">Whole numbers only</label>
          </div>
          <div className="agri-field-hint">On for things that can&apos;t be split (bags, pieces…): each farmer gets a whole number.</div>
        </div>
        <div className="agri-modal-footer">
          <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-agri-primary" disabled={saving}>{saving ? "Saving…" : "Save unit"}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

// Commodity form fields shared by the distribution form's commodity picker
// and the Manage commodities window (the rules: lib/commodityRules.js).

// Category dropdown. A stored category that isn't one of the choices (from
// before the list) stays selectable so editing doesn't change it.
export function CategorySelect({ id, value, onChange, invalid, disabled, small }) {
  const options = COMMODITY_CATEGORIES.includes(value) || !value ? COMMODITY_CATEGORIES : [value, ...COMMODITY_CATEGORIES];
  return (
    <select id={id} className={`form-select${small ? " form-select-sm" : ""}${invalid ? " is-invalid" : ""}`} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
      {!value && <option value="">Choose a category</option>}
      {options.map((c) => <option key={c} value={c}>{c}</option>)}
    </select>
  );
}

// "Allocation (per hectare)": a number with "kg/ha", "bags/ha"… shown inside, right.
export function RateInput({ id, value, onChange, invalid, disabled, small, autoFocus, label, unit = "kg" }) {
  return (
    <div className="agri-unit-input">
      <input
        id={id}
        inputMode="decimal"
        className={`form-control${small ? " form-control-sm" : ""} text-end${invalid ? " is-invalid" : ""}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        placeholder="e.g. 40"
        autoFocus={autoFocus}
        aria-label={label}
      />
      <span className="agri-unit-input-unit" aria-hidden="true">{unit || "kg"}/ha</span>
    </div>
  );
}
