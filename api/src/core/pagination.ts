/**
 * Page-number pagination with the same query parameters, limits and `meta` as the Django API
 * (page, page_size; 20 by default, at most 100; an out-of-range page is a 404 "Invalid page.").
 */
import type { FastifyRequest } from "fastify";

import type { Result } from "../app.js";
import { AppError } from "./errors.js";

const DEFAULT_SIZE = 20;
const MAX_SIZE = 100;

export interface Page {
  page: number;
  pageSize: number;
  limit: number;
  offset: number;
}

export function pageOf(request: FastifyRequest): Page {
  const params = request.query as Record<string, string | undefined>;
  const rawSize = Number.parseInt(params.page_size ?? "", 10);
  const pageSize = Number.isInteger(rawSize) && rawSize > 0 ? Math.min(rawSize, MAX_SIZE) : DEFAULT_SIZE;
  const rawPage = params.page ?? "1";
  const page = rawPage === "last" ? -1 : /^\d+$/.test(rawPage) ? Number(rawPage) : 0;
  if (page === 0) throw invalidPage();
  return { page, pageSize, limit: pageSize, offset: page > 0 ? (page - 1) * pageSize : 0 };
}

const invalidPage = () => new AppError("Invalid page.", "not_found", 404);

/**
 * Run a counted, paged query. `fetch(limit, offset)` returns the rows of the page; `count()` the total.
 * Page 1 of an empty list is valid; any page past the last one is not.
 */
export async function paginate<T>(
  request: FastifyRequest,
  count: () => Promise<number>,
  fetch: (limit: number, offset: number) => Promise<T[]>,
): Promise<Result<T[]>> {
  const p = pageOf(request);
  const total = await count();
  const totalPages = Math.max(1, Math.ceil(total / p.pageSize));
  const page = p.page === -1 ? totalPages : p.page;
  if (page > totalPages) throw invalidPage();
  const rows = await fetch(p.pageSize, (page - 1) * p.pageSize);
  return { data: rows, meta: { page, page_size: p.pageSize, total, total_pages: totalPages } };
}
