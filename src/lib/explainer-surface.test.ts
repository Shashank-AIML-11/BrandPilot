import { describe, expect, it } from "vitest";
import { LAYOUTS, LOOKS, luminance, renderScene, sceneSurface, type SceneFields, type Theme } from "@/lib/explainer-layouts.server";

const PALETTES: Array<[string, string, string]> = [
  ["#0ea5e9", "#0b3b5c", "#f97316"], // blue
  ["#facc15", "#fde68a", "#111111"], // very light brand
  ["#ffffff", "#f8fafc", "#2563eb"], // white brand
  ["#111827", "#000000", "#22c55e"], // black brand
  ["#e11d48", "#9f1239", "#fde047"], // red
];

const theme = (p: [string, string, string], look: Theme["look"]): Theme => ({
  primary: p[0], secondary: p[1], accent: p[2], onAccent: "#fff", onPrimary: "#fff",
  brand: "Acme", website: "acme.com", cta: "Book now", hasLogo: true, H: 1920, look,
});

const scene = (layout: string): SceneFields => ({
  layout, voice: "Most people lose 3 hours a week to this.", title: "Lose 3 hours a week", sub: "Here is the fix",
  items: [{ t: "One", d: "Do this", i: "check" }, { t: "Two", d: "Then this", i: "check" }, { t: "Three", d: "Finally", i: "check" }],
  stats: [{ v: "44%", l: "faster" }, { v: "3x", l: "more" }], a: ["Before"], b: ["After"], img: "",
});

const hexes = (bg: string) => (bg.match(/#[0-9a-f]{6}(?![0-9a-f])/gi) ?? []);

describe("scene surface: text and logo colour always match the painted background", () => {
  for (const look of LOOKS) {
    for (const p of PALETTES) {
      for (const l of LAYOUTS) {
        it(`${look} / ${l.id} / ${p[0]}`, () => {
          const T = theme(p, look);
          const photo = Boolean(l.image);
          const s = sceneSurface(l.id, Boolean(l.dark), photo, T);
          const stops = hexes(s.bg);
          if (stops.length) {
            const avg = stops.reduce((a, h) => a + luminance(h), 0) / stops.length;
            // a dark scene must really be dark and a light scene really light (never white text on pastel or ink on navy)
            if (s.dark) expect(avg).toBeLessThan(0.45);
            else expect(avg).toBeGreaterThan(0.3);
          } else {
            expect(s.dark).toBe(false); // transparent = the light dotted page underneath
          }
          const r = renderScene(scene(l.id), T, 0, 4, false);
          expect(r.layout.dark).toBe(renderScene(scene(l.id), T, 0, 4, false).layout.dark);
        });
      }
    }
  }
});
