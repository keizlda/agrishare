import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import Pill from "../ui/Pill.jsx";
import FarmerAvatar from "../ui/FarmerAvatar.jsx";
import { searchFarmers } from "../../lib/api/farmers.js";

// Gmail-style farmer tagging: type a name/RSBSA/@name, pick from a debounced
// dropdown (photo or initials, name, RSBSA, barangay, status badge),
// Enter/click to add, chip ✕ or Backspace-on-empty to remove. showChips
// false: just the search ("Or add by name"); the tagged farmers are listed
// elsewhere, each with its own ✕.
// Inactive farmers can still be added but need a confirm step —
// handled by the parent via onRequestAdd's return value (see Distributions.jsx).
// barangayId: only that barangay's farmers are suggested (a distribution is
// for one barangay); with `requireBarangay` the box waits until one is chosen.
export default function FarmerTagInput({ taggedFarmers, onAddFarmer, onRemoveFarmer, disabled, showChips = true, barangayId = null, requireBarangay = false }) {
  const waiting = requireBarangay && !barangayId;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [searching, setSearching] = useState(false);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    const term = query.replace(/^@/, "").trim();
    if (!term || waiting) {
      setResults([]);
      setOpen(false);
      return undefined;
    }
    setSearching(true);
    const timer = setTimeout(() => {
      searchFarmers(term, 8, { barangayId })
        .then((rows) => {
          const taggedIds = new Set(taggedFarmers.map((f) => f.farmerId));
          setResults(rows.filter((r) => !taggedIds.has(r.id)));
          setOpen(true);
          setActiveIndex(-1);
        })
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, barangayId, waiting]);

  useEffect(() => {
    function onDocClick(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  function selectFarmer(farmer) {
    onAddFarmer(farmer);
    setQuery("");
    setResults([]);
    setOpen(false);
    inputRef.current?.focus();
  }

  function handleKeyDown(e) {
    if (showChips && e.key === "Backspace" && query === "" && taggedFarmers.length > 0) {
      onRemoveFarmer(taggedFarmers[taggedFarmers.length - 1].farmerId);
      return;
    }
    if (!open || results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = results[activeIndex] ?? results[0];
      if (pick) selectFarmer(pick);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <div className="agri-tag-input" onClick={() => inputRef.current?.focus()}>
        {showChips && taggedFarmers.map((f) => (
          <span key={f.farmerId} className={`agri-tag-chip${f.duplicateWarning ? " warn" : ""}`}>
            <FarmerAvatar url={f.avatarUrl} firstName={f.firstName} lastName={f.lastName} size={20} />
            {f.firstName} {f.lastName}
            <button
              type="button"
              aria-label={`Remove ${f.firstName} ${f.lastName}`}
              onClick={(e) => {
                e.stopPropagation();
                onRemoveFarmer(f.farmerId);
              }}
            >
              <X size={11} />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          className="agri-tag-input-field"
          placeholder={waiting ? "Choose the barangay first" : !showChips ? "Type a name or RSBSA number" : taggedFarmers.length === 0 ? "Type a name, RSBSA number, or @name…" : "Add another…"}
          value={query}
          disabled={disabled || waiting}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => results.length > 0 && setOpen(true)}
        />
      </div>

      {open && (
        <div className="agri-tag-suggestions" role="listbox">
          {searching && <div className="agri-tag-suggestion-empty">Searching…</div>}
          {!searching && results.length === 0 && <div className="agri-tag-suggestion-empty">No matching farmers.</div>}
          {results.map((f, i) => (
            <button
              type="button"
              key={f.id}
              role="option"
              aria-selected={i === activeIndex}
              className={`agri-tag-suggestion${i === activeIndex ? " active" : ""}`}
              onMouseEnter={() => setActiveIndex(i)}
              onClick={() => selectFarmer(f)}
            >
              <FarmerAvatar url={f.avatarUrl} firstName={f.firstName} lastName={f.lastName} size={28} />
              <span className="agri-tag-suggestion-info">
                <span className="agri-tag-suggestion-name">{f.firstName} {f.lastName}</span>
                <span className="agri-tag-suggestion-meta">RSBSA {f.rsbsaNo} · {f.barangay}</span>
              </span>
              <span className="agri-tag-suggestion-badges">
                <Pill status={f.status} />
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
