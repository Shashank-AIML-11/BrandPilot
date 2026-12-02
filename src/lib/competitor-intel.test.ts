import { describe, it, expect } from "vitest";
import { competitorUrls } from "@/lib/competitor-intel.server";
describe("competitor addresses", () => {
  it("takes websites and ignores names and emails", () => {
    expect(competitorUrls("Acme Co (acme.com), https://www.beta.in/store, owner@gmail.com, Zeta Brass")).toEqual(["acme.com", "https://www.beta.in/store"]);
  });
});
