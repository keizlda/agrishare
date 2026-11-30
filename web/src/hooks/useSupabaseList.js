import { useCallback, useEffect, useState } from "react";
import { friendlyError } from "../lib/friendlyError.js";
import { fetchCached, peek, remember } from "../lib/dataCache.js";

// Loads a list from Supabase and exposes setData so pages can patch local
// state immediately after a mutation instead of round-tripping a full reload.
// Every page using this hook gets the raw-error-never-shown-to-users
// guarantee for free, in one place, instead of repeating it per page.
//
// Cached (lib/dataCache.js): returning to a page shows the last list at once
// and refreshes it quietly; a load started early (menu link hovered) is
// picked up instead of a second request.
export function useSupabaseList(fetcher) {
  const [data, setDataState] = useState(() => peek(fetcher) ?? []);
  const [loading, setLoading] = useState(() => peek(fetcher) === undefined);
  const [error, setError] = useState(null);

  // Local changes go into the cache too (the next visit shows them).
  const setData = useCallback(
    (value) =>
      setDataState((prev) => {
        const next = typeof value === "function" ? value(prev) : value;
        remember(fetcher, next);
        return next;
      }),
    [fetcher],
  );

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    return fetchCached(fetcher, { force: true })
      .then((rows) => setDataState(rows))
      .catch((err) => setError(friendlyError(err, "Couldn't load this list. Please try again.")))
      .finally(() => setLoading(false));
  }, [fetcher]);

  useEffect(() => {
    let cancelled = false;
    const hadData = peek(fetcher) !== undefined;
    setError(null);
    fetchCached(fetcher)
      .then((rows) => !cancelled && setDataState(rows))
      .catch((err) => !cancelled && !hadData && setError(friendlyError(err, "Couldn't load this list. Please try again.")))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [fetcher]);

  return { data, setData, loading, error, reload };
}
