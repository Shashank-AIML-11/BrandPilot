import { describe, expect, it } from "vitest";
import { bannedHits, bannedTerms, clichesIn, numbersAllowed, plainDashes, ruleFindings, similarity } from "@/lib/content-quality.server";
import { ANGLE_BANK, HOOK_STYLES, planVariety, slotsFromQuotas } from "@/lib/variety.server";

describe("AI-sounding phrases", () => {
  it("spots stock phrases and ignores plain writing", () => {
    expect(clichesIn("Unlock your brand's potential and elevate your feed")).not.toHaveLength(0);
    expect(clichesIn("In today's fast-paced world, you need a game-changer")).not.toHaveLength(0);
    expect(clichesIn("Our brass diyas are hand-cast in Jaipur and ship in 3 days")).toHaveLength(0);
  });
  it("replaces spaced long dashes with commas", () => {
    expect(plainDashes("Fresh bread — baked at 5am – every day")).toBe("Fresh bread, baked at 5am, every day");
    expect(plainDashes("well-known")).toBe("well-known");
  });
});

describe("similarity", () => {
  it("rates a reworded copy high and an unrelated post low", () => {
    const a = "3 mistakes people make with root canal care. Brush gently after treatment.";
    expect(similarity(a, "Three mistakes people make with root canal care: brush gently after treatment")).toBeGreaterThan(0.45);
    expect(similarity(a, "Eggless brownie boxes for Christmas, order before 20 December")).toBeLessThan(0.2);
  });
  it("flags a piece that repeats an earlier one in the batch", () => {
    const rows = [
      { title: "Why small batches teach better", caption: "Only 12 students per batch means every doubt gets answered." },
      { title: "Why small batches teach better", caption: "Only 12 students per batch means every doubt gets answered today." },
    ];
    expect(ruleFindings(rows, []).map((f) => f.index)).toEqual([1]);
  });
});

describe("invented numbers", () => {
  it("allows only numbers already in the brand information or original text", () => {
    const brand = "Batches capped at 12 students. Fees under Rs 2,500 a month.";
    expect(numbersAllowed("Only 12 students per batch, under 2500 a month", brand)).toBe(true);
    expect(numbersAllowed("97% of students score above 90", brand)).toBe(false);
  });
});

describe("variety planner", () => {
  it("gives every piece on one day a different angle and hook", async () => {
    const admin = {
      from: () => ({
        select: () => ({ eq: () => ({ eq: () => ({ not: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }) }),
      }),
    } as never;
    const playbook = {
      pillars: ["Education", "Proof", "Offers", "Behind the scenes", "Tips", "Stories"].map((name) => ({ name, angle: "x" })),
      preferred_templates: [],
      occasions: [],
      photo_subjects: [],
      visual_avoid: [],
    } as never;
    const date = "2026-12-14";
    const slots = slotsFromQuotas([date], { [date]: { linkedin_post: 2, instagram_post: 2, instagram_reel: 1, facebook_post: 1, twitter_post: 1, carousel: 1, blog: 1 } } as never);
    const plan = await planVariety(admin, { userId: "u", brandId: "b", slots, playbook });
    const metas = [...(plan?.values() ?? [])];
    expect(metas).toHaveLength(slots.length);
    expect(new Set(metas.map((m) => m.angle)).size).toBe(metas.length);
    expect(new Set(metas.map((m) => m.hook)).size).toBe(metas.length);
    expect(ANGLE_BANK.length).toBeGreaterThanOrEqual(20);
    expect(HOOK_STYLES.length).toBeGreaterThanOrEqual(16);
  });
});

import { SEED_PATTERNS, anglesFor, industryGroupOf } from "@/lib/pattern-library";

describe("pattern library", () => {
  it("has unique keys per dimension and enough breadth", () => {
    const seen = new Set<string>();
    for (const r of SEED_PATTERNS) {
      const k = `${r.dimension}|${r.key}`;
      expect(seen.has(k), k).toBe(false);
      seen.add(k);
      expect(r.template.length).toBeGreaterThan(10);
    }
    expect(SEED_PATTERNS.filter((r) => r.dimension === "hook").length).toBeGreaterThanOrEqual(45);
  });
  it("maps industries and adds industry angles", () => {
    expect(industryGroupOf("Dental clinic")).toBe("local_service");
    expect(industryGroupOf("Brass handicrafts")).toBe("product_brand");
    expect(industryGroupOf("Home bakery")).toBe("food");
    expect(anglesFor(SEED_PATTERNS, "food").length).toBeGreaterThan(anglesFor(SEED_PATTERNS, null).length);
  });
});

import { brandContext, withoutCarousels, weeklyContentPlan } from "@/lib/content.server";
import { WEEKLY_POSTING } from "@/lib/weekly-posting";

describe("brand profile coverage", () => {
  it("passes every filled profile field into the writer's brand context", () => {
    const tokens = {
      business_name: "zzName", website: "zzSite", description: "zzDesc", products_services: "zzProducts", icp: "zzIcp",
      propositions: "zzProps", tone: "zzTone", keywords: "zzKeys", industry: "zzIndustry", current_offers: "zzOffers",
      testimonials: "zzTesti", competitors: "zzComp", locations: "zzPlaces", languages: "zzLang",
      voice_dos_donts: "zzVoice", compliance_notes: "zzRules",
    };
    const ctx = brandContext({ ...tokens, social_handles: { Instagram: "zzHandle" }, brand_colors: { primary: "#112233", secondary: "#445566", accent: "#778899" } } as never);
    for (const t of Object.values(tokens)) expect(ctx, t).toContain(t);
    expect(ctx).toContain("zzHandle");
    expect(ctx).toContain("#112233");
  });
  it("never mixes languages even when the audience speaks Hindi", () => {
    expect(brandContext({ business_name: "x", languages: "Hindi, English", social_handles: null } as never)).not.toContain("Hinglish");
  });
  it("posts something every day of the week even with carousels off", () => {
    delete process.env["CAROUSEL_ENABLED"];
    // The allocation is by weekday: a day with no new card (Fri, Sat) is filled by repeats of earlier cards.
    for (let d = 0; d < 7; d++) {
      expect(WEEKLY_POSTING[d]!.some((t) => t !== "carousel"), `weekday ${d}`).toBe(true);
    }
    const dates = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"];
    const plan = weeklyContentPlan(dates);
    withoutCarousels(plan);
    const total = Object.values(plan).reduce((n, q) => n + Object.values(q).reduce((a, b) => a + b, 0), 0);
    expect(total).toBe(10); // one card of every type except the carousel
  });
});

import { pickVideoLanguage, spokenLanguagesOf, voiceSpecFor, HINDI_KEEP_ENGLISH } from "@/lib/languages";

describe("spoken languages", () => {
  it("detects Hindi and English in the profile field", () => {
    expect(spokenLanguagesOf("English, Hindi")).toEqual(["hi", "en"]);
    expect(spokenLanguagesOf("Tamil")).toEqual([]);
  });
  it("stays English unless the audience speaks Hindi", () => {
    expect(pickVideoLanguage("English", "a")).toBe("en");
    expect(pickVideoLanguage("", "a")).toBe("en");
    expect(pickVideoLanguage("Hindi", "a")).toBe("hi");
    const picks = new Set(["a", "b", "c", "d", "e", "f"].map((x) => pickVideoLanguage("English, Hindi", x)));
    expect(picks.size).toBe(2);
  });
  it("uses a native Hindi voice by default and keeps common English words", () => {
    expect(voiceSpecFor("hi")).toMatchObject({ model: "polly-neural", voice: "Kajal", language: "hi-IN" });
    expect(HINDI_KEEP_ENGLISH).toEqual(expect.arrayContaining(["table", "chair", "phone"]));
  });
});

import { occasionLine, occasionsNear } from "@/lib/occasions";

describe("occasion calendar", () => {
  it("shows Christmas, not Diwali, for the 21-27 Dec 2026 week", () => {
    for (const d of ["2026-12-21", "2026-12-23", "2026-12-27"]) {
      const names = occasionsNear(d).map((o) => o.name);
      expect(names).toContain("Christmas");
      expect(names).not.toContain("Diwali");
    }
  });
  it("lists Diwali for early November and says none when nothing is close", () => {
    expect(occasionsNear("2026-10-25").map((o) => o.name)).toContain("Diwali");
    expect(occasionLine("2026-08-05")).not.toContain("Diwali");
    expect(occasionLine("2026-06-25")).toContain("do not mention any festival");
  });
  it("alternates the Hindi reel by day", () => {
    const a = pickVideoLanguage("English, Hindi", "2026-12-23");
    const b = pickVideoLanguage("English, Hindi", "2026-12-26");
    expect(a).not.toBe(b);
  });
});

import { unsupportedClaims } from "@/lib/content-quality.server";

describe("claims the brand never made", () => {
  const brand = "Brew Cafe. Offer: buy 2 weekday coffees get a pastry free before 11 AM. Beans roasted weekly.";
  it("flags invented numbers, stories and off-season festivals", () => {
    const bad = { title: "21 cups a week", caption: "Meet Arjun, he went from 50% to 80%. Happy Diwali!", scheduled_date: "2026-12-08" };
    const found = unsupportedClaims(bad, brand).join(" | ");
    expect(found).toContain("numbers");
    expect(found).toContain("customer story");
    expect(found).toContain("Diwali");
  });
  it("accepts numbers from the brand text and Christmas near 21 Dec", () => {
    const ok = { title: "Buy 2, get a pastry free before 11 AM", caption: "Christmas gifting is close.", scheduled_date: "2026-12-21" };
    expect(unsupportedClaims(ok, brand)).toEqual([]);
  });
});

describe("poster copy separators", () => {
  it("accepts a single pipe between the parts", () => {
    const c = posterCopyFor({ image_prompt: "Weekly tests keep parents informed | Weekly test | Parent report | Free demo | Book a demo" }, { website: "" });
    expect(c.headline).toBe("Weekly tests keep parents informed");
    expect(c.points.length).toBe(3);
  });
});

import { withoutListCounts } from "@/lib/content-quality.server";
import { withoutUnavailableChannels } from "@/lib/content.server";
import { posterCopyFor } from "@/lib/poster.server";

describe("whole numbers, list counts, channels and weak headlines", () => {
  it("does not accept a number just because it sits inside a longer one", () => {
    expect(numbersAllowed("7 cups a week", "open 2027 and 70 seats")).toBe(false);
    expect(numbersAllowed("From 55 to 70", "classes of 20 students")).toBe(false);
    expect(numbersAllowed("only 20 students, Rs 1,499", "20 students at Rs 1499")).toBe(true);
  });
  it("lets a piece count its own list items", () => {
    expect(numbersAllowed(withoutListCounts("5 quick tips and 3 ways"), "nothing")).toBe(true);
    expect(numbersAllowed(withoutListCounts("7 cups a week"), "nothing")).toBe(false);
  });
  it("generates each content type on the weekday it is first posted, whichever day the week starts", () => {
    const mon = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
    const plan = weeklyContentPlan(mon);
    expect(plan["2026-12-07"]!.linkedin_post).toBe(1);
    expect(plan["2026-12-07"]!.instagram_reel).toBe(1);
    expect(plan["2026-12-08"]!.carousel).toBe(1);
    expect(plan["2026-12-09"]!.product_service_video).toBe(1);
    expect(plan["2026-12-10"]!.tiktok_video).toBe(1);
    expect(Object.values(plan["2026-12-11"]!).every((n) => n === 0)).toBe(true); // Friday: repeats only
    expect(plan["2026-12-13"]!.blog).toBe(1);
    const thu = ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"];
    const p2 = weeklyContentPlan(thu);
    const total = Object.values(p2).reduce((n, q) => n + Object.values(q).reduce((a, b) => a + b, 0), 0);
    expect(total).toBe(11);
    expect(p2["2026-12-10"]!.tiktok_video).toBe(1); // Thursday
    expect(p2["2026-12-14"]!.linkedin_post).toBe(1); // the next Monday
  });
  it("plans TikTok only when the brand has a TikTok handle", () => {
    const dates = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
    const a = weeklyContentPlan(dates);
    withoutUnavailableChannels(a, { social_handles: { instagram: "x" } } as never);
    expect(Object.values(a).some((q) => q.tiktok_video > 0)).toBe(false);
    expect(a["2026-12-09"]!.product_service_video).toBe(1);
    const b = weeklyContentPlan(dates);
    withoutUnavailableChannels(b, { social_handles: { TikTok: "x" } } as never);
    expect(b["2026-12-10"]!.tiktok_video).toBe(1);
  });
  it("uses the title when the poster headline is only a label", () => {
    const c = posterCopyFor({ title: "First-Time Gift Givers, Avoid the Common Mistake", summary: "", image_prompt: "Checklist || Pick a size || Check the finish || Add a note" }, { website: "" });
    expect(c.headline).toMatch(/Gift Givers/);
  });
});

import { finalizeRows, unsupportedClaims as claimsOf } from "@/lib/content-quality.server";

describe("last-line clean-up", () => {
  const brand = "Smile Studio Dental. Fixed prices. Free first consultation.";
  it("flags placeholders and promises the brand never made, but not script markers", () => {
    expect(claimsOf({ title: "Root canal", caption: "Try the [thing] today", scheduled_date: "2026-12-08" }, brand).join(" ")).toMatch(/placeholder/);
    expect(claimsOf({ title: "Guaranteed results", caption: "ok", scheduled_date: "2026-12-08" }, brand).join(" ")).toMatch(/never made/);
    expect(claimsOf({ title: "Guaranteed results", caption: "ok", scheduled_date: "2026-12-08" }, `${brand} guaranteed`).length).toBe(0);
    expect(claimsOf({ title: "Painless root canal", caption: "ok", scheduled_date: "2026-12-08" }, `${brand} painless`).join(" ")).toMatch(/cannot make/);
    expect(claimsOf({ title: "Demo", caption: "ok", video_script: "[HOOK] Hi. [BODY] Fixed prices. [CTA] Book.", scheduled_date: "2026-12-08" }, brand).length).toBe(0);
  });
  it("keeps X posts short, scripts finished and poster text free of made-up acronyms", () => {
    const rows: Array<Record<string, unknown>> = [
      { type: "twitter_post", caption: `${"Fixed prices for every visit. ".repeat(12)}` },
      { type: "product_service_video", video_script: "[HOOK] Book today. [BODY] Our fixed prices help you plan. We also" },
      { type: "instagram_post", title: "Draft a GST invoice", caption: "Fast invoices", image_prompt: "GPS invoice || a || b || c || d" },
    ];
    finalizeRows(rows, "LedgerLoop GST invoices");
    expect(String(rows[0]!["caption"]).length).toBeLessThanOrEqual(280);
    expect(String(rows[1]!["video_script"])).toMatch(/plan\.$/);
    expect(String(rows[2]!["image_prompt"])).toMatch(/^Draft a GST invoice/);
  });
});

describe("hard promises and poster numbers", () => {
  it("flags painless and instant even when the brand text mentions the word", () => {
    const r = { title: "Painless Root Canal Experience", caption: "Instant payment for you", image_prompt: "", scheduled_date: "2026-12-10" } as never;
    const out = unsupportedClaims(r, "Compliance notes: never promise painless results");
    expect(out.join(" ")).toMatch(/painless/i);
  });
  it("flags instant promises", () => {
    const r = { title: "Get paid", caption: "Instant payment for you", image_prompt: "", scheduled_date: "2026-12-10" } as never;
    expect(unsupportedClaims(r, "LedgerLoop invoices").join(" ")).toMatch(/instant/i);
  });
  it("checks numbers written only in the poster text", () => {
    const r = { title: "Fixed prices", caption: "Clear prices", image_prompt: "Save up to 20% || x || y", scheduled_date: "2026-12-12" } as never;
    expect(unsupportedClaims(r, "Smile Studio fixed prices").join(" ")).toMatch(/20/);
  });
});

describe("amounts, offers, keywords and language", () => {
  const brandTxt = "Business name: Cafe\nCurrent offers (promote only these): Buy 2 weekday coffees, get a pastry free before 11 AM\nFocus keywords (must appear naturally): specialty coffee Indiranagar, brunch Bengaluru\nOpen 3 days a week from 8 AM";
  const row = (caption: string) => ({ title: "Coffee", caption, scheduled_date: "2026-12-10" }) as never;
  it("flags money, percent and weights that are not in the brand text", () => {
    expect(unsupportedClaims(row("Only ₹2,500 today, specialty coffee Indiranagar"), brandTxt).join(" ")).toMatch(/2,500/);
    expect(unsupportedClaims(row("A 3% rise, specialty coffee Indiranagar"), brandTxt).join(" ")).toMatch(/3%/);
    expect(unsupportedClaims(row("8-kg beans, specialty coffee Indiranagar"), brandTxt).join(" ")).toMatch(/8-kg/);
  });
  it("accepts units that the brand text states", () => {
    expect(unsupportedClaims(row("Open 3 days a week, specialty coffee Indiranagar"), brandTxt)).toEqual([]);
  });
  it("allows natural offer wording but flags changed figures", () => {
    expect(unsupportedClaims(row("Get a free pastry when you order 2 weekday coffees before 11 AM, specialty coffee Indiranagar"), brandTxt)).toEqual([]);
    expect(unsupportedClaims(row("Buy 3 weekday coffees, get a pastry free before 11 AM at our specialty coffee Indiranagar cafe"), brandTxt).join(" ")).toMatch(/offer's figures/);
    expect(unsupportedClaims(row("Buy 2 weekday coffees, get a pastry free before 11 AM at our specialty coffee Indiranagar cafe"), brandTxt)).toEqual([]);
  });
  it("flags invented events and giveaways", () => {
    expect(unsupportedClaims(row("Join our live webinar on coffee, specialty coffee Indiranagar"), brandTxt).join(" ")).toMatch(/never announced/);
  });
  it("does not hold a piece for a missing focus keyword, but needs English only", () => {
    expect(unsupportedClaims(row("Fresh roasts every week"), brandTxt).join(" ")).not.toMatch(/focus keywords/);
    expect(unsupportedClaims(row("Aapka ghar jaisa cafe, specialty coffee Indiranagar"), brandTxt).join(" ")).toMatch(/non-English/);
  });
});

describe("hashtags", () => {
  it("never contain spaces", async () => {
    const { fixHashtags } = await import("@/lib/content-quality.server");
    expect(fixHashtags("#cafe to work from #BrewBarrel #brunch Bengaluru")).toBe("#cafeToWorkFrom #BrewBarrel #brunchBengaluru");
  });
});

describe("invented offers, hype and time promises", () => {
  const b = "Business name: LedgerLoop\nCurrent offers (promote only these): Free plan for freelancers\nFocus keywords (must appear naturally): GST invoice software";
  const r = (caption: string) => ({ title: "Invoices", caption: `${caption} GST invoice software`, scheduled_date: "2026-12-10" }) as never;
  it("flags a free trial the brand never offered, but not its own free plan", () => {
    expect(unsupportedClaims(r("Start your 24-hour free trial today."), b).join(" ")).toMatch(/offer the brand never made|not in the brand/);
    expect(unsupportedClaims(r("Start on the free plan for freelancers."), b)).toEqual([]);
  });
  it("flags hype words and hours-saved promises", () => {
    expect(unsupportedClaims(r("A little magic for your invoices."), b).join(" ")).toMatch(/promise the brand never made/);
    expect(unsupportedClaims(r("Save hours every week on billing."), b).join(" ")).toMatch(/promise the brand never made/);
  });
});

describe("words and names the brand does not allow", () => {
  const brand = [
    "Business name: Brewhouse Roasters",
    "Competitors (for positioning only; NEVER name, mention or criticise them in any content): Blue Tokai, Third Wave (cafe chain)",
    `Voice do's and don'ts (follow strictly): Never say "cheap" or "discount". Always say "roasted this week". Avoid the word "premium".`,
    "Compliance notes (these OVERRIDE everything else): Banned words: miracle, guaranteed. No medical claims.",
  ].join("\n");
  it("collects quoted never-say words, banned-word lists and competitor names, but not required phrases", () => {
    const terms = bannedTerms(brand);
    expect(terms).toEqual(expect.arrayContaining(["cheap", "discount", "premium", "miracle", "guaranteed", "blue tokai", "third wave"]));
    expect(terms).not.toContain("roasted this week");
    expect(terms).not.toContain("brewhouse roasters");
  });
  it("matches whole words in any case and ignores look-alikes", () => {
    const terms = bannedTerms(brand);
    expect(bannedHits("Great coffee at a CHEAP price", terms)).toEqual(["cheap"]);
    expect(bannedHits("Better than Blue Tokai", terms)).toEqual(["blue tokai"]);
    expect(bannedHits("An inexpensive cheapskate treat", terms)).toEqual([]);
    expect(bannedHits("Roasted this week, tasting notes of cocoa", terms)).toEqual([]);
  });
  it("returns nothing when the brand states no restrictions", () => {
    expect(bannedTerms("Business name: Acme\nTone of voice (imitate exactly): friendly")).toEqual([]);
  });
  it("is raised as a claim so the editor and the last-resort cut remove it", () => {
    const rows = [{ title: "Fresh beans", caption: "A cheap way to start your morning. Roasted this week.", scheduled_date: "2026-12-10" }];
    const found = ruleFindings(rows as never, [], brand);
    expect(found[0]?.claims.join(" ")).toMatch(/does not allow \(cheap\)/);
  });
});

describe("quality summary for the Admin view", () => {
  it("groups by week, averages scores and counts rewrites, drops and leftover claims", async () => {
    const { summarizeQuality } = await import("@/lib/quality-stats");
    const rows = [
      { created_at: "2026-11-30T10:00:00Z", style_meta: { q: { score: 8, fixed: false } } },
      { created_at: "2026-12-02T10:00:00Z", style_meta: { q: { score: 6, fixed: true } } },
      { created_at: "2026-12-03T10:00:00Z", style_meta: { q: { score: 5, fixed: false, dropped: true }, claims_left: "a number" } },
      { created_at: "2026-11-24T10:00:00Z", style_meta: { q: { score: 9, fixed: false } } },
      { created_at: "2026-11-25T10:00:00Z", style_meta: null },
    ];
    const s = summarizeQuality(rows);
    expect(s.weeks.map((w) => w.weekStart)).toEqual(["2026-11-30", "2026-11-23"]);
    const [thisWeek, lastWeek] = s.weeks;
    expect(thisWeek).toMatchObject({ scored: 3, avgScore: 6.3, rewrittenPct: 33, dropped: 1, claimsLeft: 1, passPct: 33 });
    expect(lastWeek).toMatchObject({ scored: 1, avgScore: 9, passPct: 100 });
    expect(s.total.scored).toBe(4);
  });
});

describe("stripCaptionLabels", () => {
  it("removes CTA/Hook labels but keeps the sentence", async () => {
    const { stripCaptionLabels } = await import("@/lib/content.server");
    expect(stripCaptionLabels("Great post.\n\n**CTA**: Check out LOVIZA today!")).toBe("Great post.\n\nCheck out LOVIZA today!");
    expect(stripCaptionLabels("CTA: Book now")).toBe("Book now");
    expect(stripCaptionLabels("We love CTA buttons in design.")).toBe("We love CTA buttons in design.");
  });
});

describe("stripScriptMarkers", () => {
  it("removes markers and the CTA word", async () => {
    const { stripScriptMarkers, stripCtaWord } = await import("@/lib/content.server");
    expect(stripScriptMarkers("[HOOK] Hi there. [BODY] Middle. [CTA] Visit us.")).toBe("Hi there.\nMiddle.\nVisit us.");
    expect(stripCtaWord("pain point, solution, and CTA.")).toBe("pain point, solution, and closing message.");
  });
});

describe("poster copy labels without punctuation", () => {
  it("drops POINT n and CTA labels", async () => {
    const { posterCopyFor } = await import("@/lib/poster.server");
    const c = posterCopyFor({ title: "T", image_prompt: "Grow Your Brand | POINT 1 Update Your Profile | POINT 2 Watch Growth Happen | POINT 3 Stress-Free Scheduling | CTA Start Growing Today" }, { website: "" });
    expect(c.points).toEqual(["Update Your Profile", "Watch Growth Happen", "Stress-Free Scheduling"]);
    expect(c.cta).toBe("Start Growing Today");
  });
});

describe("sarvam voice helpers", () => {
  it("cleans text for speech and respects the provider switch", async () => {
    const { speakable, sarvamEnabled } = await import("@/lib/sarvam-tts.server");
    expect(speakable("**Namaste** 👋  dosto #1")).toBe("Namaste dosto 1");
    const old = { ...process.env };
    delete process.env["SARVAM_API_KEY"];
    expect(sarvamEnabled("hi")).toBe(false);
    process.env["SARVAM_API_KEY"] = "k";
    delete process.env["VOICE_PROVIDER"];
    expect(sarvamEnabled("hi")).toBe(true);
    expect(sarvamEnabled("en")).toBe(false);
    process.env["VOICE_PROVIDER"] = "shotstack";
    expect(sarvamEnabled("hi")).toBe(false);
    process.env = old;
  });
});
