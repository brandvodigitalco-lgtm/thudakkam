"use client";

import { useCallback, useEffect, useState } from "react";

import { ApiError, api } from "../lib/api";
import type { PageMeta } from "../lib/types";
import { useI18n } from "./i18n-context";
import { localePath } from "../i18n";

export interface Query<T> {
  data?: T;
  meta?: PageMeta;
  error?: ApiError;
  loading: boolean;
  reload: () => void;
  /** Replace the data with an authoritative copy (e.g. a mutation response) without re-fetching. */
  setData: (data: T) => void;
}

/** Public lists (castes, countries, languages) are the same for everyone and rarely change, so each
 * is fetched once and kept in memory for a while. Failed loads are not kept. */
const LISTS = "/api/backend/reference/";
const KEEP_LISTS_MS = 10 * 60 * 1000;
const lists = new Map<string, { at: number; result: ReturnType<typeof api> }>();

function loadList<T>(path: string, locale: "en" | "ml", fresh: boolean): ReturnType<typeof api<T>> {
  const key = `${locale} ${path}`;
  const kept = lists.get(key);
  if (!fresh && kept && Date.now() - kept.at < KEEP_LISTS_MS) return kept.result as ReturnType<typeof api<T>>;
  const result = api<T>(path, { locale });
  lists.set(key, { at: Date.now(), result });
  result.catch(() => {
    if (lists.get(key)?.result === result) lists.delete(key);
  });
  return result;
}

/** For tests that answer the same list differently. */
export const forgetLists = () => lists.clear();

/** GET a BFF path; re-runs when the path changes. Pass null to skip. */
export function useApiQuery<T>(path: string | null): Query<T> {
  const { locale } = useI18n();
  const [state, setState] = useState<{ data?: T; meta?: PageMeta; error?: ApiError; loading: boolean }>({ loading: !!path });
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const setData = useCallback((data: T) => setState((s) => ({ ...s, data, error: undefined, loading: false })), []);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true, error: undefined }));
    const load = path.startsWith(LISTS) ? loadList<T>(path, locale, nonce > 0) : api<T>(path, { locale, signal: controller.signal });
    load
      .then((result) => {
        if (!controller.signal.aborted) setState({ data: result.data, meta: result.meta, loading: false });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401 && typeof window !== "undefined") {
          window.location.assign(localePath(locale, `/login?next=${encodeURIComponent(window.location.pathname)}`));
          return;
        }
        setState({ loading: false, error: error instanceof ApiError ? error : new ApiError("error", 0, "unknown") });
      });
    return () => controller.abort();
  }, [path, locale, nonce]);

  return { ...state, reload, setData };
}

/** Translate an ApiError into a user-facing message (known codes first, then the server message). */
export function useErrorMessage() {
  const { t } = useI18n();
  return useCallback(
    (error: unknown): string => {
      if (!(error instanceof ApiError)) return t("errors.generic");
      if (error.code === "network_error") return t("errors.network");
      const known = t(`errors.${error.code}`);
      if (known !== `errors.${error.code}`) return known;
      return error.message && error.message !== "error" ? error.message : t("errors.generic");
    },
    [t],
  );
}
