/* eslint-disable @typescript-eslint/no-require-imports -- Next loads this file as it is, unbundled */
/* global require, module, process, Buffer, URL */
/**
 * Next's own file-system cache with a size limit. Next 16 never deletes from .next/cache/fetch-cache:
 * an expired entry is only replaced when the same URL is asked for again, so a crawler walking through
 * TMDB ids filled the server's disk (3 GB a day, Dec 2026).
 *
 * - Space is reserved before a write, so the directory never passes FETCH_CACHE_MAX_MB. At the limit
 *   the oldest entries go first, down to 90%.
 * - Calls that rarely repeat stay in Next's memory cache (50 MB, least recently used out first).
 *
 * Everything but fetch entries goes to the built-in cache untouched. It is an internal Next path:
 * the test in test/ runs against the installed version, so an upgrade that moves it fails there.
 */
const fs = require("node:fs/promises");
const path = require("node:path");
const FileSystemCache = require("next/dist/server/lib/incremental-cache/file-system-cache").default;

const DEFAULT_MAX_MB = 500;
const MAX_ENTRY_BYTES = 2 * 1024 * 1024; // Next's own limit, which it skips for custom handlers
const BLOCK = 4096;
const onDisk = (bytes) => Math.ceil(bytes / BLOCK) * BLOCK;

/** Discover parameters every call sends; anything else is a filter someone picked. */
const BASE_PARAMS = new Set(["page", "sort_by", "include_adult", "watch_region", "language", "vote_count.gte", "api_key"]);
const MAX_FILTERS = 2; // the home page's rows use one or two

/** Search, deep pages and unusual filter mixes hardly ever repeat, so they aren't worth a file. */
function keepsOnDisk(fetchUrl) {
  if (!fetchUrl || !URL.canParse(fetchUrl)) return false;
  const { pathname, searchParams: q } = new URL(fetchUrl);
  if (pathname.startsWith("/3/search/") || Number(q.get("page") ?? 1) > 1) return false;
  if (!pathname.startsWith("/3/discover/")) return true;
  return !q.has("with_watch_providers") && [...q.keys()].filter((k) => !BASE_PARAMS.has(k)).length <= MAX_FILTERS;
}

/** Keeps one directory under a size. One per process and directory: Next makes a new handler for every request. */
class DiskBudget {
  constructor(dir, maxBytes) {
    this.dir = dir;
    this.maxBytes = maxBytes;
    this.used = null; // unknown until the first sweep counts what's there
    this.writing = 0;
    this.sweeping = null;
  }

  /** Reserves room for one entry, then writes it. False when it can't fit. */
  async write(bytes, save) {
    if (bytes > this.maxBytes * 0.1) return false;
    while (this.used === null || this.used + bytes > this.maxBytes) {
      this.sweeping ??= this.sweep(this.maxBytes * 0.9 - bytes).finally(() => { this.sweeping = null; });
      await this.sweeping;
    }
    this.used += bytes;
    this.writing += bytes;
    try {
      await save();
    } finally {
      this.writing -= bytes;
    }
    return true;
  }

  /** Counts the directory and deletes oldest first until it holds `target` bytes. Files that vanish meanwhile (the cron) are fine. */
  async sweep(target) {
    this.used = this.writing; // writes under way may be missed by the count below
    const names = await fs.readdir(this.dir).catch(() => []);
    const files = [];
    for (let i = 0; i < names.length; i += 64) {
      const stats = await Promise.all(names.slice(i, i + 64).map((name) => fs.stat(path.join(this.dir, name)).catch(() => null)));
      stats.forEach((s, j) => { if (s?.isFile()) files.push({ name: names[i + j], bytes: onDisk(s.size), at: s.mtimeMs }); });
    }
    let total = files.reduce((sum, f) => sum + f.bytes, 0);
    files.sort((a, b) => b.at - a.at); // oldest last, so pop() takes it
    while (total > target && files.length) {
      const batch = [];
      while (total > target && files.length && batch.length < 64) { const f = files.pop(); total -= f.bytes; batch.push(f); }
      await Promise.all(batch.map((f) => fs.rm(path.join(this.dir, f.name), { force: true })));
    }
    this.used += total;
  }
}

const budgets = new Map();
function budgetFor(dir) {
  let budget = budgets.get(dir);
  if (!budget) budgets.set(dir, (budget = new DiskBudget(dir, (Number(process.env.FETCH_CACHE_MAX_MB) || DEFAULT_MAX_MB) * 1e6)));
  return budget;
}

module.exports = class FetchCacheHandler {
  constructor(ctx) {
    this.disk = new FileSystemCache(ctx);
    this.memory = new FileSystemCache({ ...ctx, flushToDisk: false }); // same memory cache, no files
    this.dir = path.join(ctx.serverDistDir, "..", "cache", "fetch-cache");
  }

  get(key, ctx) {
    return this.disk.get(key, ctx);
  }

  async set(key, data, ctx) {
    if (data?.kind !== "FETCH") return this.disk.set(key, data, ctx);
    const bytes = Buffer.byteLength(JSON.stringify({ ...data, tags: ctx.tags ?? [] }));
    const saved = keepsOnDisk(ctx.fetchUrl) && bytes <= MAX_ENTRY_BYTES && await budgetFor(this.dir).write(onDisk(bytes), () => this.disk.set(key, data, ctx));
    if (!saved) await this.memory.set(key, data, ctx);
  }

  revalidateTag(tags, durations) {
    return this.disk.revalidateTag(tags, durations);
  }

  resetRequestCache() {}
};
module.exports.keepsOnDisk = keepsOnDisk;
