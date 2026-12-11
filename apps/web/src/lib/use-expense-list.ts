'use client';

import { useCallback, useEffect, useState } from 'react';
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

  useEffect(() => {
    let current = true;
    setItems(null);
    setError(null);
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
  }, [query]);

  const loadMore = useCallback(async () => {
    if (!items) return;
    setLoadingMore(true);
    try {
      const r = await api<{ items: ExpenseListItem[]; total: number }>(`/expenses?${query}&limit=${PAGE}&offset=${items.length}`);
      const seen = new Set(items.map((i) => i.id));
      setItems([...items, ...r.items.filter((i) => !seen.has(i.id))]);
      setTotal(r.total);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }, [items, query]);

  return { items, total, error, loadMore, loadingMore, hasMore: !!items && items.length < total };
}
