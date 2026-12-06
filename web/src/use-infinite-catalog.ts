import { useCallback, useEffect, useRef, useState } from "react";

const PAGE_SIZE = 40;

type InfiniteCatalogResult<T extends { id: string }> = {
  items: T[];
  total: number;
};

type UseInfiniteCatalogReturn<T extends { id: string }> = {
  items: T[];
  total: number;
  loading: boolean;
  error: string;
  retry: () => void;
  sentinelRef: (node: HTMLElement | null) => void;
  hasMore: boolean;
};

export function useInfiniteCatalog<T extends { id: string }>(
  requestKey: string | null,
  fetchPage: (start: number, signal: AbortSignal) => Promise<InfiniteCatalogResult<T>>,
  debounceMs = 0,
): UseInfiniteCatalogReturn<T> {
  type Session = { key: string; request: AbortController; next: number | null; pending: boolean };
  type View = InfiniteCatalogResult<T> & {key: string | null; loading: boolean; error: string; hasMore: boolean};
  const [view, setView] = useState<View>({ key: null, items: [], total: 0, loading: false, error: "", hasMore: false });
  const [sentinel, sentinelRef] = useState<HTMLElement | null>(null);
  const sessionRef = useRef<Session | null>(null);

  const loadNext = useCallback(async (session: Session) => {
    const start = session.next;
    const signal = session.request.signal;
    if (start === null || session.pending || signal.aborted) return;
    session.pending = true;
    setView((current) => ({ ...current, loading: true, error: "" }));
    try {
      const result = await fetchPage(start, signal);
      if (signal.aborted) return;
      const next = start + PAGE_SIZE;
      session.next = result.items.length > 0 && next < result.total ? next : null;
      setView((current) => {
        const merged = new Map(current.items.map((item) => [item.id, item]));
        for (const item of result.items) if (!merged.has(item.id)) merged.set(item.id, item);
        return { ...current, items: [...merged.values()], total: result.total, hasMore: session.next !== null };
      });
    } catch (cause) {
      if (!signal.aborted) {
        setView((current) => ({ ...current, error: cause instanceof Error ? cause.message : String(cause) }));
      }
    } finally {
      session.pending = false;
      if (!signal.aborted) setView((current) => ({ ...current, loading: false }));
    }
  }, [fetchPage]);

  useEffect(() => {
    if (requestKey === null) return;
    const session: Session = { key: requestKey, request: new AbortController(), next: 0, pending: false };
    sessionRef.current = session;
    setView({ key: requestKey, items: [], total: 0, loading: true, error: "", hasMore: false });
    const timer = window.setTimeout(() => { void loadNext(session); }, debounceMs);
    return () => {
      window.clearTimeout(timer);
      session.request.abort();
      sessionRef.current = null;
    };
  }, [requestKey, loadNext, debounceMs]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!sentinel || !view.hasMore || view.loading || view.error || session?.key !== view.key) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        void loadNext(session);
      }
    }, { rootMargin: "0px 0px 260px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel, view, loadNext]);

  const retry = () => {
    const session = sessionRef.current;
    if (session?.key === requestKey) void loadNext(session);
  };

  return {
    ...(view.key === requestKey ? view :
      { items: [], total: 0, loading: requestKey !== null, error: "", hasMore: false }),
    retry,
    sentinelRef,
  };
}
