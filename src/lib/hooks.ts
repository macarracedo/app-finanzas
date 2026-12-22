import { useEffect, useId, useRef, useState } from 'react';
import { onSnapshot, type DocumentReference, type Query } from 'firebase/firestore';

export interface ListState<T> {
  data: T[];
  loading: boolean;
  error: string | null;
}

/**
 * Realtime union of several queries, de-duplicated by document id.
 * `make` is re-evaluated whenever `deps` change. Returning [] yields an empty list.
 */
export function useQueries<T extends { id: string }>(make: () => Query[], deps: unknown[]): ListState<T> {
  const [state, setState] = useState<ListState<T>>({ data: [], loading: true, error: null });

  useEffect(() => {
    const queries = make();
    if (queries.length === 0) {
      setState({ data: [], loading: false, error: null });
      return;
    }
    const parts: (Map<string, T> | null)[] = queries.map(() => null);
    const errors: (string | null)[] = queries.map(() => null);
    setState((s) => ({ ...s, loading: true }));

    const emit = () => {
      const merged = new Map<string, T>();
      for (const p of parts) p?.forEach((v, k) => merged.set(k, v));
      setState({
        data: Array.from(merged.values()),
        loading: parts.some((p, i) => p === null && errors[i] === null),
        error: errors.find((e) => e !== null) ?? null,
      });
    };

    const unsubs = queries.map((q, i) =>
      onSnapshot(
        q,
        (snap) => {
          const m = new Map<string, T>();
          snap.docs.forEach((d) => m.set(d.id, { id: d.id, ...d.data() } as T));
          parts[i] = m;
          errors[i] = null;
          emit();
        },
        (err) => {
          parts[i] = new Map();
          errors[i] = err.message;
          emit();
        },
      ),
    );
    return () => unsubs.forEach((u) => u());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return state;
}

export function useCollection<T extends { id: string }>(make: () => Query | null, deps: unknown[]): ListState<T> {
  return useQueries<T>(() => {
    const q = make();
    return q ? [q] : [];
  }, deps);
}

export interface DocState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

export function useDocument<T>(make: () => DocumentReference | null, deps: unknown[]): DocState<T> {
  const [state, setState] = useState<DocState<T>>({ data: null, loading: true, error: null });

  useEffect(() => {
    const ref = make();
    if (!ref) {
      setState({ data: null, loading: false, error: null });
      return;
    }
    setState((s) => ({ ...s, loading: true }));
    return onSnapshot(
      ref,
      (snap) =>
        setState({
          data: snap.exists() ? ({ id: snap.id, ...snap.data() } as T) : null,
          loading: false,
          error: null,
        }),
      (err) => setState({ data: null, loading: false, error: err.message }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return state;
}

/** Realtime subscription to many documents by id (each read is checked by rules individually). */
export function useDocumentsById<T extends { id: string }>(
  collectionRef: (id: string) => DocumentReference,
  ids: string[],
): ListState<T> {
  const key = [...ids].sort().join('|');
  const [state, setState] = useState<ListState<T>>({ data: [], loading: true, error: null });

  useEffect(() => {
    const list = key ? key.split('|') : [];
    if (list.length === 0) {
      setState({ data: [], loading: false, error: null });
      return;
    }
    const parts = new Map<string, T | null | undefined>(list.map((id) => [id, undefined]));
    let error: string | null = null;
    const emit = () =>
      setState({
        data: Array.from(parts.values()).filter((v): v is T => !!v),
        loading: Array.from(parts.values()).some((v) => v === undefined),
        error,
      });
    const unsubs = list.map((id) =>
      onSnapshot(
        collectionRef(id),
        (snap) => {
          parts.set(id, snap.exists() ? ({ id: snap.id, ...snap.data() } as T) : null);
          emit();
        },
        (err) => {
          parts.set(id, null);
          error = err.message;
          emit();
        },
      ),
    );
    return () => unsubs.forEach((u) => u());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return state;
}

/** localStorage-backed state for per-viewer conveniences (never for real data). */
export function useLocalState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = (v: T) => {
    setValue(v);
    try {
      window.localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* storage unavailable */
    }
  };
  return [value, set];
}

const overlayStack: string[] = [];
let overlaySeq = 0;
let ignoreNextPopState = 0;

/** Closes the topmost overlay when the browser/mobile back action triggers popstate. */
export function useBackToClose(open: boolean, onClose: () => void, enabled = true): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const id = useId();

  useEffect(() => {
    if (!open || !enabled || typeof window === 'undefined') return;
    let closedByPopState = false;
    const token = `${id}-${++overlaySeq}`;
    const pushedHref = window.location.href;
    overlayStack.push(token);
    window.history.pushState({ ...(window.history.state ?? {}), __overlayId: token }, '');

    const onPopState = () => {
      if (ignoreNextPopState > 0) {
        ignoreNextPopState--;
        return;
      }
      if (overlayStack[overlayStack.length - 1] !== token) return;
      closedByPopState = true;
      overlayStack.pop();
      onCloseRef.current();
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      const idx = overlayStack.lastIndexOf(token);
      if (idx !== -1) overlayStack.splice(idx, 1);
      if (closedByPopState) return;
      // Defer history.back() by a microtask so simultaneous overlay swaps,
      // StrictMode remounts, or onClose()+navigate() don't undo the new state.
      queueMicrotask(() => {
        if (
          window.location.href === pushedHref &&
          (window.history.state as { __overlayId?: string } | null)?.__overlayId === token
        ) {
          ignoreNextPopState++;
          window.history.back();
        }
      });
    };
  }, [open, enabled, id]);
}
