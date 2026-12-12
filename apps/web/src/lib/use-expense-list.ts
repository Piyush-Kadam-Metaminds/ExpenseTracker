'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from './api';
import type { ExpenseListItem } from './types';

const PAGE = 50;

/**
 * Loads an expense list page by page. `query` is the list's query string (view and status);
 * changing it starts over, and answers to an older query are ignored.
 */
export function useExpenseList(query: string) {
  const [items, setItems] = useState<ExpenseListItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [version, setVersion] = useState(0);
  const [moreError, setMoreError] = useState<string | null>(null);
  // What the screen shows now: the query and how often it was reloaded. Answers for anything else are ignored.
  const shown = `${version}:${query}`;
  const live = useRef(shown);
  live.current = shown;

  useEffect(() => {
    let current = true;
    setItems(null);
    setError(null);
    setMoreError(null);
    setLoadingMore(false);
    api<{ items: ExpenseListItem[]; total: number }>(`/expenses?${query}&limit=${PAGE}&offset=0`)
      .then((r) => {
        if (!current) return;
        setItems(r.items);
        setTotal(r.total);
      })
      .catch((e: unknown) => current && setError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [query, version]);

  /** Starts over from the first page, after a change made from the list. */
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  const loadMore = useCallback(async () => {
    if (!items) return;
    const asked = shown;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const r = await api<{ items: ExpenseListItem[]; total: number }>(`/expenses?${query}&limit=${PAGE}&offset=${items.length}`);
      if (live.current !== asked) return;
      setItems((prev) => {
        if (!prev) return prev;
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...r.items.filter((i) => !seen.has(i.id))];
      });
      setTotal(r.total);
    } catch (e) {
      if (live.current === asked) setMoreError(errorMessage(e));
    } finally {
      if (live.current === asked) setLoadingMore(false);
    }
  }, [items, query, shown]);

  return { items, total, error, moreError, loadMore, loadingMore, reload, hasMore: !!items && items.length < total };
}
