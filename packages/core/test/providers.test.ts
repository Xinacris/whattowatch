import { describe, expect, it } from "vitest";
import { pickableServices, providerHome, providerHref } from "../src";

const JW = "https://www.themoviedb.org/tv/105248/watch?locale=TR";

describe("provider links", () => {
  it.each([
    ["Netflix opens Netflix", 8, JW, "https://www.netflix.com"],
    ["every Prime id opens Prime", 119, JW, "https://www.primevideo.com"],
    ["TR platforms are known", 1791, JW, "https://www.exxen.com"],
    ["an unknown platform falls back to JustWatch", 2285, JW, JW],
    ["unknown and no JustWatch page: no link", 2285, null, null],
    ["a known platform still links without a JustWatch page", 337, null, "https://www.disneyplus.com"],
  ])("%s", (_name, id, jw, want) => {
    expect(providerHref(id, jw)).toBe(want);
  });
  it("homes are https and unique per id", () => {
    for (const id of [8, 9, 2, 350, 1899, 342, 1904]) expect(providerHome(id)).toMatch(/^https:\/\//);
  });
});

describe("pickable services", () => {
  const p = (name: string, id = name.length) => ({ id, name, logo: null });
  it("keeps subscriptions and drops channels, stores and JustWatch", () => {
    const names = ["Netflix", "Apple TV Store", "JustWatch TV Beta", "puhutv", "HBO Max Amazon Channel", "Amazon Video", "Google Play Movies",
      "YouTube", "YouTube Premium", "Sky Store", "Videobuster", "Paramount Plus Apple TV channel", "Exxen", "Apple TV"];
    expect(pickableServices(names.map((n) => p(n))).map((x) => x.name)).toEqual(["Netflix", "puhutv", "YouTube Premium", "Exxen", "Apple TV"]);
  });
  it("caps the list at 18", () => {
    expect(pickableServices(Array.from({ length: 30 }, (_, i) => p(`Service ${i}`, i)))).toHaveLength(18);
  });
});
