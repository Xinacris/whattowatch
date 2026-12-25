import { createRequire } from "node:module";
import path from "node:path";
import type { NextConfig } from "next";
import { withMicrofrontends } from "@vercel/microfrontends/next/config";

// Self-host (Docker on Coolify) builds with NEXT_OUTPUT=standalone. Vercel leaves it unset.
const standalone = process.env.NEXT_OUTPUT === "standalone";

const nextConfig: NextConfig = {
  transpilePackages: ["@wtw/core", "@wtw/tokens", "@wtw/ui"],
  ...(standalone && {
    output: "standalone" as const,
    // Trace from the monorepo root so the workspace packages are included.
    outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  }),
  // Next never deletes from its fetch cache; this handler caps it (FETCH_CACHE_MAX_MB).
  cacheHandler: createRequire(import.meta.url).resolve("@wtw/ui/fetch-cache-handler"),
  images: { remotePatterns: [{ protocol: "https", hostname: "image.tmdb.org" }] },
};

export default withMicrofrontends(nextConfig);
