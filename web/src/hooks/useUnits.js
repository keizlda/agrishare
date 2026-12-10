import { useCallback, useEffect, useState } from "react";
import { listEntries } from "../lib/api/lists.js";
import { registerUnits } from "../lib/quantity.js";

// The Units list (kg, bags, pieces…, Settings → Lists → Units), loaded once by
// the page that uses it; empty until it arrives. `addUnit(entry)` puts a unit
// just added (commodity form's "+ Add new unit") on the list right away.
export function useUnits() {
  const [units, setUnits] = useState([]);
  useEffect(() => {
    let cancelled = false;
    listEntries("units").then((list) => !cancelled && setUnits(list)).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const addUnit = useCallback((entry) => {
    registerUnits([entry]);
    setUnits((list) => [...list.filter((u) => u.id !== entry.id), entry].sort((a, b) => a.name.localeCompare(b.name)));
  }, []);
  return [units, addUnit];
}
