import type { MetadataRoute } from "next";

/** Crawlers that collect AI training data. deploy/Caddyfile refuses the same list on the TMDB pages. */
const AI_CRAWLERS = ["GPTBot", "ClaudeBot", "CCBot", "Bytespider", "meta-externalagent"];

/** Search engines may index every page; only the JSON endpoints are off limits. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: ["/api/", "/match/api/"] },
      { userAgent: AI_CRAWLERS, disallow: ["/title/", "/person/", "/collection/", "/search", "/api/", "/match/api/"] },
    ],
  };
}
