import { useCallback, useEffect, useState } from 'react';

// Load something from the API when `deps` change, with the same pattern every page uses:
// a status, the data, the error, and retry(). An answer for old deps (the user already moved
// on to another PR) is ignored, so it can't overwrite the newer one.
export default function useLoader(load, deps) {
  const [state, setState] = useState({ status: 'loading', data: null, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, status: 'loading', error: null }));
    load()
      .then((data) => {
        if (!cancelled) setState({ status: 'ready', data, error: null });
      })
      .catch((error) => {
        if (!cancelled) setState({ status: 'error', data: null, error });
      });
    return () => {
      cancelled = true;
    };
    // `load` is a new function every render; `deps` says when to load again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}
