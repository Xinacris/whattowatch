import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { nodeFs } = require("next/dist/server/lib/node-fs-methods");
const FetchCacheHandler = require("../src/server/fetch-cache-handler.cjs");
const { keepsOnDisk } = FetchCacheHandler;

const TMDB = "https://api.themoviedb.org/3";
const LIMIT_MB = 2;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "wtw-fetch-cache-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

let run = 0;
let distDir;
let cacheDir;
beforeEach(() => {
  process.env.FETCH_CACHE_MAX_MB = String(LIMIT_MB);
  distDir = path.join(root, String(++run), ".next");
  cacheDir = path.join(distDir, "cache", "fetch-cache");
  fs.mkdirSync(path.join(distDir, "server"), { recursive: true });
});

/** Next makes a new handler for every request; memory is off unless a test asks for it, so reads prove what's on disk. */
const handler = (maxMemoryCacheSize = 0) => new FetchCacheHandler({ fs: nodeFs, flushToDisk: true, serverDistDir: path.join(distDir, "server"), revalidatedTags: [], maxMemoryCacheSize });
const entry = (url, bytes = 14_000) => ({ kind: "FETCH", data: { headers: {}, body: "x".repeat(bytes), status: 200, url }, revalidate: 3600 });
const put = (h, key, url, bytes) => h.set(key, entry(url, bytes), { fetchCache: true, fetchUrl: url, tags: [] });
const read = (h, key) => h.get(key, { kind: "FETCH", tags: [], softTags: [] });
const files = () => (fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir) : []);
/** What `du` would say: whole 4 KB blocks. */
const diskBytes = () => files().reduce((sum, f) => { const s = fs.statSync(path.join(cacheDir, f), { throwIfNoEntry: false }); return sum + (s ? Math.ceil(s.size / 4096) * 4096 : 0); }, 0);

describe("fetch cache on disk", () => {
  it("never passes the limit while a crawler opens thousands of different titles", async () => {
    let peak = 0;
    for (let batch = 0; batch < 100; batch++) {
      await Promise.all(Array.from({ length: 20 }, (_, i) => put(handler(), `k${batch}-${i}`, `${TMDB}/movie/${batch * 20 + i}`)));
      peak = Math.max(peak, diskBytes());
    }
    assert.ok(peak <= LIMIT_MB * 1e6, `peak was ${peak} bytes`);
    assert.ok(peak > LIMIT_MB * 1e6 * 0.8, "the space is actually used");
    assert.ok(await read(handler(), "k99-19"), "the newest entry is still there");
    assert.equal(await read(handler(), "k0-0"), null);
  });

  it("removes the oldest entries first", async () => {
    fs.mkdirSync(cacheDir, { recursive: true });
    for (let i = 0; i < 120; i++) {
      const f = path.join(cacheDir, `old${String(i).padStart(3, "0")}`);
      fs.writeFileSync(f, "x".repeat(16_000));
      fs.utimesSync(f, 1_700_000_000 + i, 1_700_000_000 + i);
    }
    await put(handler(), "new", `${TMDB}/movie/1`, 60_000);
    const left = files().filter((f) => f.startsWith("old")).sort();
    assert.ok(left.length > 0 && left.length < 120);
    assert.equal(left[0], `old${String(120 - left.length).padStart(3, "0")}`, "what's left is the newest run");
    assert.ok(left.includes("old119"));
  });

  it("counts what an earlier process left behind, and survives files deleted by the cleanup cron", async () => {
    fs.mkdirSync(cacheDir, { recursive: true });
    for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(cacheDir, `left${i}`), "x".repeat(16_000));
    await put(handler(), "a", `${TMDB}/movie/1`);
    assert.ok(diskBytes() <= LIMIT_MB * 1e6);
    for (const f of files()) fs.rmSync(path.join(cacheDir, f));
    for (let i = 0; i < 300; i++) await put(handler(), `b${i}`, `${TMDB}/movie/${i}`);
    assert.ok(diskBytes() <= LIMIT_MB * 1e6);
    assert.ok(await read(handler(), "b299"));
  });

  it("serves rare calls from memory and leaves them off the disk", async () => {
    const url = `${TMDB}/search/multi?query=dune&page=1`;
    await put(handler(1e6), "rare", url);
    assert.deepEqual(files(), []);
    assert.equal((await read(handler(1e6), "rare")).value.data.url, url);
  });
});

describe("which TMDB calls go to disk", () => {
  const discover = (q) => `${TMDB}/discover/movie?page=1&sort_by=popularity.desc&include_adult=false&watch_region=TR&vote_count.gte=0&language=tr-TR${q}`;
  const cases = [
    [true, `${TMDB}/movie/550?language=en-US&append_to_response=credits`],
    [true, `${TMDB}/trending/all/week?language=en-US`],
    [true, `${TMDB}/watch/providers/movie?watch_region=TR`],
    [true, discover("&with_runtime.lte=100")],
    [true, discover("&primary_release_date.lte=1999-12-31&vote_average.gte=7.5")],
    [true, discover("&primary_release_date.lte=1999-12-31&vote_average.gte=7.5&api_key=k")],
    [false, discover("&with_runtime.lte=100").replace("page=1", "page=2")],
    [false, discover("&with_genres=18&with_runtime.lte=100&vote_average.gte=7")],
    [false, discover("&with_watch_providers=8|119&with_watch_monetization_types=flatrate")],
    [false, `${TMDB}/search/multi?query=dune&page=1`],
    [false, `${TMDB}/search/collection?query=dune`],
    [false, undefined],
  ];
  for (const [expected, url] of cases) it(`${expected ? "disk  " : "memory"} ${url}`, () => assert.equal(keepsOnDisk(url), expected));
});
