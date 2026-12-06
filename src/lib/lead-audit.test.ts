import { describe, expect, it } from "vitest";
import { analyzeHtml, auditFindings } from "@/lib/lead-audit";

const GOOD = `<html><head><title>Glow Salon Indiranagar, hair and bridal</title>
<meta name="description" content="Hair, skin and bridal services in Indiranagar, Bengaluru. Book on WhatsApp today.">
<meta name="viewport" content="width=device-width"><meta property="og:image" content="x.png">
<script type="application/ld+json">{}</script></head><body><h1>Glow</h1><a href="https://wa.me/919876543210">Chat</a><a href="https://instagram.com/glow/">ig</a></body></html>`;

describe("analyzeHtml", () => {
  it("reads the basics from a well-made page", () => {
    const f = analyzeHtml(GOOD, "https://glow.in/");
    expect(f).toMatchObject({ https: true, viewport: true, h1Count: 1, ogImage: true, jsonLd: true, social: true, contactLink: true });
    expect(f.metaDescription.length).toBeGreaterThan(50);
  });
  it("reports gaps on a bare page", () => {
    const f = analyzeHtml("<html><head></head><body>hi</body></html>", "http://x.in");
    expect(f).toMatchObject({ https: false, title: "", metaDescription: "", viewport: false, h1Count: 0, ogImage: false, jsonLd: false });
  });
});

describe("auditFindings", () => {
  it("suggests a website and photos for a thin listing, max three", () => {
    const r = auditFindings({ website: null, photos: 1, reviews: 4 }, null);
    expect(r).toHaveLength(3);
    expect(r[0]).toMatch(/website/i);
  });
  it("finds nothing to say about a strong listing and site", () => {
    expect(auditFindings({ website: "https://glow.in", photos: 10, reviews: 200 }, analyzeHtml(GOOD, "https://glow.in/"))).toEqual([]);
  });
  it("uses website checks when the listing is fine", () => {
    const r = auditFindings({ website: "https://x.in", photos: 10, reviews: 200 }, analyzeHtml("<html><head></head><body></body></html>", "http://x.in"));
    expect(r.join(" ")).toMatch(/phone|secure|description/i);
    expect(r.length).toBe(3);
  });
  it("never uses critical words", () => {
    const r = auditFindings({ website: null, photos: 0, reviews: 0 }, null);
    expect(r.join(" ")).not.toMatch(/bad|poor|weak|missing|rating|fail/i);
  });
});

import { isPrivateIp } from "@/lib/site-fetch.server";
describe("isPrivateIp", () => {
  it("blocks internal ranges and allows public ones", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.5", "172.20.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1"]) expect(isPrivateIp(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "142.250.1.1", "172.32.0.1"]) expect(isPrivateIp(ip)).toBe(false);
  });
});

import { siteChecklist } from "@/lib/lead-audit";
describe("siteChecklist", () => {
  it("passes everything on a good page and flags gaps on a bare one", () => {
    expect(siteChecklist(analyzeHtml(GOOD, "https://glow.in/")).passed).toBe(9);
    const bare = siteChecklist(analyzeHtml("<html></html>", "http://x.in"));
    expect(bare.passed).toBe(0);
    expect(bare.checks.every((c) => c.ok || c.tip.length > 10)).toBe(true);
  });
});
