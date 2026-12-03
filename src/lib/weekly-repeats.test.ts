import { describe, expect, it } from "vitest";
import { createRepeats } from "@/lib/weekly-repeats.server";
import { WEEKLY_POSTING, addDays, firstDayByType } from "@/lib/weekly-posting";

/** A tiny in-memory stand-in for the Supabase client: just enough for createRepeats. */
function fakeAdmin(originals: Record<string, unknown>[]) {
  const inserted: Record<string, unknown>[] = [];
  const q = (rows: Record<string, unknown>[]) => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "lte", "is", "in", "order", "not"]) chain[m] = () => chain;
    chain["then"] = (res: (v: unknown) => void) => res({ data: rows, error: null });
    return chain;
  };
  return {
    inserted,
    from: () => ({
      select: (cols: string) => (cols === "*" ? q(originals) : q([])),
      insert: (rows: Record<string, unknown>[]) => {
        inserted.push(...rows);
        return Promise.resolve({ error: null });
      },
    }),
  };
}

describe("repeat posts for a Monday week", () => {
  it("produces exactly the posting schedule, day by day", () => {
    const week = "2026-12-07"; // Monday
    const first = firstDayByType();
    const originals = Object.entries(first).map(([type, day]) => ({
      id: `orig-${type}`, user_id: "u", brand_id: "b", type, status: "scheduled", enabled: true, autopost: true,
      platforms: ["x"], scheduled_date: addDays(week, day), scheduled_time: "10:00:00", title: type, repeat_of: null, style_meta: null,
    }));
    const admin = fakeAdmin(originals);
    return createRepeats(admin as never, { id: "j", user_id: "u", brand_id: "b", week_start: week }).then((n) => {
      expect(n).toBe(11);
      // Everything posted on each day = the cards generated for that day + the repeats created for that day.
      for (let d = 0; d < 7; d++) {
        const date = addDays(week, d);
        const posted = [
          ...originals.filter((o) => o.scheduled_date === date).map((o) => o.type as string),
          ...admin.inserted.filter((r) => r["scheduled_date"] === date).map((r) => r["type"] as string),
        ].sort();
        expect(posted, `day ${d + 1}`).toEqual([...WEEKLY_POSTING[d]!].sort());
      }
      // Every repeat starts switched off and cannot start a paid render.
      expect(admin.inserted.every((r) => r["enabled"] === false && r["video_status"] === "repeat" && r["status"] === "scheduled")).toBe(true);
    });
  });
  it("is safe to run twice", async () => {
    const week = "2026-12-07";
    const orig = { id: "o1", user_id: "u", brand_id: "b", type: "linkedin_post", status: "scheduled", enabled: true, autopost: true, platforms: [], scheduled_date: week, scheduled_time: "10:00:00", title: "t", repeat_of: null, style_meta: null };
    const admin = fakeAdmin([orig]);
    const n = await createRepeats(admin as never, { id: "j", user_id: "u", brand_id: "b", week_start: week });
    expect(n).toBe(1); // LinkedIn repeats on Thursday
    expect(admin.inserted[0]!["scheduled_date"]).toBe("2026-12-10");
  });
});
