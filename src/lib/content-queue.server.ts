import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { chatJSON, writerChatOptions } from "@/lib/ai.server";
import {
  SYSTEM_PROMPT,
  activePlatforms,
  rowsForDay,
  weekPrompt,
  emptyQuota,
  buildWeekResponseSchema,
  packGenerationBatch,
  type DailyContentQuota,
} from "@/lib/content.server";
import { getGenerationEntitlement } from "@/lib/generation-entitlements";
import { loadBrand } from "@/lib/brand.server";

type AdminClient = SupabaseClient<Database>;

const DAYS_PER_CYCLE = 7;

/** Email the user once when a job has just finished. Never breaks generation. */
async function notifyIfDone(
  admin: AdminClient,
  job: { id: string; user_id: string; brand_id?: string | null; week_start?: string | null },
  status: string,
) {
  if (status !== "completed") return;
  try {
    // Weekly posting allocation: schedule the repeat posts of this week's cards.
    const { createRepeats } = await import("@/lib/weekly-repeats.server");
    await createRepeats(admin as never, job as never);
  } catch (error) {
    console.error("[repeats] could not create repeat posts", error);
  }
  try {
    const { notifyContentReady } = await import("@/lib/content-ready.server");
    await notifyContentReady(admin, job);
  } catch (error) {
    console.error("[content-ready] notify failed", error);
  }
}

/**
 * Generates one chunk of days for a queued month job.
 *
 * IMPORTANT:
 * - If userId is supplied, ONLY that user's job is processed.
 * - Only one batch is processed per call.
 * - This makes it safe for the browser to call this repeatedly.
 * - The job is re-checked after AI generation so that
 *   "Refresh Calendar" can safely cancel an in-flight job.
 */
export async function processGenerationQueue(admin: AdminClient, userId?: string) {
  let query = admin
    .from("content_generation_jobs")
    .select("*")
    .in("status", ["pending", "running"])
    .order("created_at", { ascending: true })
    .limit(1);

  if (userId) {
    query = query.eq("user_id", userId);
  }

  const { data: job, error: jobError } = await query.maybeSingle();
  if (jobError) throw new Error(jobError.message);
  if (!job) return { job: null as string | null, generated: 0 };

  // Only one runner may work on a job at a time. The browser and the scheduled hook both call this;
  // without the claim they can pick up the same job together, write every piece twice and spend the
  // model and image credits twice.
  if (!(await claimJob(admin, job.id))) return { job: job.id, generated: 0, busy: true as const };
  try {
    return await runJob(admin, job);
  } finally {
    await releaseJob(admin, job.id);
  }
}

type JobRow = Database["public"]["Tables"]["content_generation_jobs"]["Row"];
const LOCK_MINUTES = 4;

/** Takes the job for this runner. False when another runner holds it. Works even before the lock column exists. */
async function claimJob(admin: AdminClient, jobId: string): Promise<boolean> {
  const now = new Date();
  const until = new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString();
  const { data, error } = await admin
    .from("content_generation_jobs")
    .update({ locked_until: until } as never)
    .eq("id", jobId)
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select("id");
  if (error) {
    // the migration has not been run yet: carry on without the lock rather than stop generating
    console.warn("[generate] job lock unavailable:", error.message);
    return true;
  }
  return (data ?? []).length > 0;
}

async function releaseJob(admin: AdminClient, jobId: string) {
  const { error } = await admin.from("content_generation_jobs").update({ locked_until: null } as never).eq("id", jobId);
  if (error) console.warn("[generate] job unlock failed:", error.message);
}

async function runJob(admin: AdminClient, job: JobRow) {
  const pending = (job.pending_dates ?? []).slice(0, DAYS_PER_CYCLE);

  if (!pending.length) {
    await admin
      .from("content_generation_jobs")
      .update({ status: "completed", pending_dates: [] })
      .eq("id", job.id);
    await notifyIfDone(admin, job, "completed");
    return { job: job.id, generated: 0 };
  }

  await admin.from("content_generation_jobs").update({ status: "running" }).eq("id", job.id);

  try {
    // The job belongs to one brand (a Scale-plan user can own several).
    await (await import("@/lib/spend-guard.server")).setSpendContext(job.brand_id ?? null, job.user_id);
    const brand = await loadBrand(admin, job.user_id, job.brand_id);

    if (!brand || !brand.business_name) {
      throw new Error("Complete your Brand Profile before generating content.");
    }

    const entitlement = await getGenerationEntitlement(admin, job.user_id);
    const platforms = activePlatforms(brand as never).slice(
      0,
      entitlement.plan.channelLimit ?? undefined,
    );

    // content_plan is the REMAINING quota per date. Each pass writes what fits in one AI call
    // and subtracts it, so a day with many content types is finished over a few passes instead
    // of asking for everything at once (which overflows the model's output limit).
    const contentPlan = (job.content_plan ?? {}) as unknown as Record<string, DailyContentQuota>;
    const remainingQuotas = Object.fromEntries(
      pending.map((date) => [date, contentPlan[date] ?? emptyQuota()]),
    ) as Record<string, DailyContentQuota>;

    const batch = packGenerationBatch(pending, remainingQuotas);
    const batchDates = batch.dates;
    const quotas = batch.quotas;
    const batchActiveTypes = batch.types;

    const { latestStrategy } = await import("@/lib/strategy-queue.server");
    const strategy = await latestStrategy(admin, job.user_id, brand.id);

    // Nothing left to write for these days (all quotas already used or zero): just close them.
    if (!batchDates.length) {
      const rest = (job.pending_dates ?? []).slice(pending.length);
      await admin
        .from("content_generation_jobs")
        .update({
          pending_dates: rest,
          days_done: job.days_done + pending.length,
          status: rest.length ? "running" : "completed",
          error: null,
        })
        .eq("id", job.id);
      await notifyIfDone(admin, job, rest.length ? "running" : "completed");
      return { job: job.id, generated: 0 };
    }

    // The model occasionally leaves out an (empty) type key and the strict schema check
    // rejects the reply. That is random, so retry a couple of times before giving up.
    // Brand brain: the playbook plus a per-piece plan (pillar, hook, template); both fail soft.
    const { ensurePlaybook, playbookContext } = await import("@/lib/playbook.server");
    const { planVariety, varietyContext, slotsFromQuotas } = await import("@/lib/variety.server");
    const playbook = await ensurePlaybook(admin, brand as never);
    const brainSlots = slotsFromQuotas(batchDates, quotas, batchActiveTypes);
    const brainPlan = await planVariety(admin, {
      userId: job.user_id,
      brandId: brand.id,
      slots: brainSlots,
      playbook,
    });
    // What the brand uploaded (strategy documents, product photos) and the Brand Brain has read.
    const { knowledgeContext } = await import("@/lib/brand-knowledge.server");
    const knowledge = await knowledgeContext(admin, brand.id);
    // Campaign mode (root): fixed topics per card, and exact posting times.
    const { campaignOf, campaignContext, applyCampaign, CAMPAIGN_KEY, NOT_CAMPAIGN } = await import("@/lib/campaign");
    const campaign = campaignOf(job.content_plan);
    const campaignAutopost =
      (job.content_plan as unknown as Record<string, unknown> | null)?.[`${CAMPAIGN_KEY}_autopost`] !== false;
    const { ensureGrowthPlan, growthContext, annotateStyles } = await import("@/lib/growth-plan.server");
    const growth = await ensureGrowthPlan(admin, brand as never);
    annotateStyles(brainPlan, growth, brainSlots);
    const brainContext =
      playbookContext(playbook) + knowledge + varietyContext(playbook, brainPlan, brainSlots) + growthContext(growth, brainSlots) + campaignContext(campaign, batchDates);

    let result: { days?: Array<Record<string, unknown>> } = {};
    for (let attempt = 1; ; attempt += 1) {
      try {
        result = await chatJSON<{ days?: Array<Record<string, unknown>> }>(
          SYSTEM_PROMPT,
          weekPrompt(brand as never, batchDates, strategy, quotas, batchActiveTypes, brainContext),
          buildWeekResponseSchema(batchActiveTypes),
          writerChatOptions(),
        );
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt >= 3 || !message.includes("json_validate_failed")) throw error;
        console.warn(`[generate] schema miss, retrying (${attempt}/3)`);
      }
    }

    const days = (result.days ?? []) as Array<{ date?: string }>;

    /*
     * IMPORTANT: the user may have clicked "Refresh Calendar" while the AI
     * was generating. Refresh deletes the generation job — re-check it
     * before inserting anything.
     */
    const { data: currentJob, error: currentJobError } = await admin
      .from("content_generation_jobs")
      .select("id, status")
      .eq("id", job.id)
      .eq("user_id", job.user_id)
      .maybeSingle();

    if (currentJobError) throw new Error(currentJobError.message);
    if (!currentJob || !["pending", "running"].includes(currentJob.status)) {
      return { job: job.id, generated: 0, cancelled: true };
    }

    let rows = batchDates.flatMap((date, index) => {
      const day = days.find((d) => (d as { date?: string }).date === date) ?? days[index] ?? {};
      return rowsForDay(
        day as never,
        {
          userId: job.user_id,
          brandId: brand.id,
          date,
          platforms,
          autopost: entitlement.plan.autoPost,
          styles: brainPlan,
        },
        quotas[date]!,
      );
    });

    // The model sometimes returns fewer pieces than asked for one type (for example a reel).
    // Ask once more for just the missing pieces instead of leaving "Content generation failed" slots.
    // Fails soft: if the second call also fails, the usual failed-slot handling below applies.
    let askedAgain = false;
    let retryNote = "";
    try {
      const missingQuotas: Record<string, DailyContentQuota> = {};
      const missingTypes = new Set<string>();
      for (const date of batchDates) {
        for (const type of Object.keys(quotas[date] ?? {}) as Array<keyof DailyContentQuota>) {
          const want = quotas[date]?.[type] ?? 0;
          if (want <= 0) continue;
          const got = rows.filter((r) => String(r.scheduled_date) === date && String(r.type) === type).length;
          if (got < want) {
            missingQuotas[date] = { ...(missingQuotas[date] ?? emptyQuota()) } as DailyContentQuota;
            missingQuotas[date]![type] = want - got;
            missingTypes.add(String(type));
          }
        }
      }
      const retryDates = Object.keys(missingQuotas);
      if (retryDates.length) {
        console.warn(`[generate] model left out pieces, asking again for ${retryDates.length} day(s): ${[...missingTypes].join(", ")}`);
        askedAgain = true;
        const retryTypes = batchActiveTypes.filter((t) => missingTypes.has(String(t)));
        const again = await chatJSON<{ days?: Array<Record<string, unknown>> }>(
          SYSTEM_PROMPT,
          weekPrompt(brand as never, retryDates, strategy, missingQuotas, retryTypes as never, brainContext),
          buildWeekResponseSchema(retryTypes as never),
          writerChatOptions(),
        );
        const extraDays = (again.days ?? []) as Array<{ date?: string }>;
        const extra = retryDates.flatMap((date, index) => {
          const day = extraDays.find((d) => d.date === date) ?? extraDays[index] ?? {};
          return rowsForDay(
            day as never,
            { userId: job.user_id, brandId: brand.id, date, platforms, autopost: entitlement.plan.autoPost, styles: brainPlan },
            missingQuotas[date]!,
          );
        });
        rows = [...rows, ...extra];
      }
    } catch (retryError) {
      retryNote = retryError instanceof Error ? retryError.message.slice(0, 120) : "second pass failed";
      console.warn("[generate] second pass for missing pieces failed", retryError);
    }

    // Last resort: anything still missing is requested one piece at a time (a small call is far
    // less likely to be cut short), at most 4 pieces so cost stays bounded.
    try {
      const stillMissing: Array<{ date: string; type: keyof DailyContentQuota }> = [];
      for (const date of batchDates) {
        for (const type of Object.keys(quotas[date] ?? {}) as Array<keyof DailyContentQuota>) {
          const want = quotas[date]?.[type] ?? 0;
          const got = rows.filter((r) => String(r.scheduled_date) === date && String(r.type) === type).length;
          for (let k = got; k < want; k += 1) stillMissing.push({ date, type });
        }
      }
      for (const m of stillMissing.slice(0, 4)) {
        try {
          const one: Record<string, DailyContentQuota> = { [m.date]: { ...emptyQuota(), [m.type]: 1 } as DailyContentQuota };
          const single = await chatJSON<{ days?: Array<Record<string, unknown>> }>(
            SYSTEM_PROMPT,
            weekPrompt(brand as never, [m.date], strategy, one, [m.type] as never, brainContext),
            buildWeekResponseSchema([m.type] as never),
          writerChatOptions(),
          );
          const day = (single.days ?? [])[0] ?? {};
          rows = [
            ...rows,
            ...rowsForDay(
              day as never,
              { userId: job.user_id, brandId: brand.id, date: m.date, platforms, autopost: entitlement.plan.autoPost, styles: brainPlan },
              one[m.date]!,
            ),
          ];
        } catch (singleError) {
          retryNote = `${m.type}: ${singleError instanceof Error ? singleError.message.slice(0, 100) : "failed"}`;
          console.warn(`[generate] single-piece retry failed for ${m.type} on ${m.date}`, singleError);
        }
      }
    } catch {
      /* fail soft */
    }

    if (!rows.length) {
      throw new Error("The generator returned no content for this batch.");
    }

    // Quality gate: plain clean-ups, then one editor pass that scores every piece and rewrites weak ones.
    // Fails soft, so a slow or failed editor call never blocks the week.
    {
      const { polishRows } = await import("@/lib/content-quality.server");
      const { brandContext } = await import("@/lib/content.server");
      const polished = await polishRows(admin, {
        userId: job.user_id,
        brandId: brand.id,
        rows: rows as Array<Record<string, unknown>>,
        brandText: brandContext(brand as never) + brainContext,
      });
      rows = polished.rows;
      console.log(`[quality] ${polished.note}`);
    }
    {
      const { addContactToRows } = await import("@/lib/caption-url");
      const b = brand as { website?: string | null; whatsapp_number?: string | null };
      rows = addContactToRows(rows as never, { website: b.website, whatsapp: b.whatsapp_number }) as typeof rows;
    }
    if (Object.keys(campaign).length) rows = applyCampaign(rows as never, campaign, campaignAutopost) as typeof rows;

    /*
     * ============================================================
     * FIND THE PLACEHOLDER "RENDERING" ROWS
     * ============================================================
     * queueMonthGeneration() created these rows before AI generation
     * started, so the calendar shows something instantly.
     */
    // A campaign job fills only campaign placeholders; a routine job never touches them.
    const placeholderQuery = admin
      .from("content_items")
      .select("id, scheduled_date, type, scheduled_time")
      .eq("user_id", job.user_id)
      .eq("brand_id", brand.id)
      .in("scheduled_date", batchDates)
      .eq("calendar_hidden", false)
      .eq("status", "draft");
    const { data: renderingItems, error: renderingReadError } = await (Object.keys(campaign).length
      ? placeholderQuery.eq("style_meta->>campaign", "true")
      : placeholderQuery.or(NOT_CAMPAIGN)
    )
      .order("scheduled_date", { ascending: true })
      .order("scheduled_time", { ascending: true });

    if (renderingReadError) throw new Error(renderingReadError.message);

    /*
     * ============================================================
     * GROUP PLACEHOLDER ROWS BY DATE + TYPE
     * ============================================================
     */
    const placeholderMap = new Map<
      string,
      Array<{ id: string; scheduled_date: string; type: string; scheduled_time: string }>
    >();

    for (const item of renderingItems ?? []) {
      const key = `${item.scheduled_date}:${item.type}`;
      const list = placeholderMap.get(key) ?? [];
      list.push(item);
      placeholderMap.set(key, list);
    }
    // Only this pass's share of each slot; the rest stay "rendering" for the next pass.
    for (const [key, list] of placeholderMap) {
      const [date, type] = key.split(":") as [string, keyof DailyContentQuota];
      placeholderMap.set(key, list.slice(0, quotas[date]?.[type] ?? 0));
    }

    /*
     * ============================================================
     * UPDATE EXISTING RENDERING ROWS
     * ============================================================
     */
    const generatedRows = rows as Array<Record<string, unknown>>;
    const updatedIds = new Set<string>();

    const { checkContentSafety } = await import("@/lib/content-safety.server");
    for (const row of generatedRows) {
      const date = String(row.scheduled_date);
      const type = String(row.type);
      const key = `${date}:${type}`;
      const candidates = placeholderMap.get(key) ?? [];
      const placeholder = candidates.shift();

      // Safety gate: check what the AI actually wrote. Unsafe content is never saved or
      // published; the slot is marked failed (no image/video is ever generated for it).
      const verdict = await checkContentSafety(row);
      if (!verdict.ok) {
        console.error(`[safety] blocked ${type} on ${date}: ${verdict.reason} (${verdict.layer})`);
        if (placeholder) {
          await admin
            .from("content_items")
            .update({
              status: "failed",
              title: "Blocked by safety check",
              summary: `This content was blocked (${verdict.reason}). Use Generate Content again for a clean version.`,
            } as never)
            .eq("id", placeholder.id)
            .eq("user_id", job.user_id);
          updatedIds.add(placeholder.id);
        }
        continue;
      }

      if (!placeholder) {
        // Safety fallback: if the AI returned more content than the
        // placeholder count, create a new row instead of dropping it.
        const { status: _ignoredStatus, ...insertRow } = row;
        const { error: fallbackInsertError } = await admin
          .from("content_items")
          .insert({ ...insertRow, status: "scheduled" } as never);
        if (fallbackInsertError) throw new Error(fallbackInsertError.message);
        continue;
      }

      // Update the existing Rendering row.
      // draft = Rendering, scheduled = Ready — this is the key transition.
      const { error: updateError } = await admin
        .from("content_items")
        .update({ ...row, status: "scheduled" } as never)
        .eq("id", placeholder.id)
        .eq("user_id", job.user_id);

      if (updateError) throw new Error(updateError.message);
      updatedIds.add(placeholder.id);
    }

    /*
     * ============================================================
     * HANDLE ANY PLACEHOLDERS THE AI FAILED TO FILL
     * ============================================================
     */
    for (const [, remainingPlaceholders] of placeholderMap) {
      for (const placeholder of remainingPlaceholders) {
        if (updatedIds.has(placeholder.id)) continue;
        await admin
          .from("content_items")
          .update({
            status: "failed",
            title: "Content generation failed",
            summary: `The AI generator did not return content for this slot (${placeholder.type} on ${placeholder.scheduled_date}; asked again: ${askedAgain ? "yes" : "no"}${retryNote ? `; last error: ${retryNote}` : ""}; got ${generatedRows.filter((r) => String(r.scheduled_date) === placeholder.scheduled_date && String(r.type) === placeholder.type).length} of ${quotas[placeholder.scheduled_date]?.[placeholder.type as keyof DailyContentQuota] ?? 0}).`,
          })
          .eq("id", placeholder.id)
          .eq("user_id", job.user_id);
      }
    }

    // Subtract what this pass wrote; a date is finished once its remaining quota is empty.
    const newPlan: Record<string, DailyContentQuota> = { ...contentPlan };
    for (const date of batchDates) {
      const left = { ...(contentPlan[date] ?? emptyQuota()) } as DailyContentQuota;
      for (const type of Object.keys(left) as Array<keyof DailyContentQuota>) {
        left[type] = Math.max(0, (left[type] ?? 0) - (quotas[date]?.[type] ?? 0));
      }
      newPlan[date] = left;
    }
    const hasQuotaLeft = (date: string) =>
      Object.values(newPlan[date] ?? {}).some((n) => (n ?? 0) > 0);
    const stillOpen = pending.filter(hasQuotaLeft);
    const finished = pending.length - stillOpen.length;
    const remaining = [...stillOpen, ...(job.pending_dates ?? []).slice(pending.length)];

    await admin
      .from("content_generation_jobs")
      .update({
        pending_dates: remaining,
        days_done: job.days_done + finished,
        content_plan: newPlan as never,
        status: remaining.length ? "running" : "completed",
        error: null,
      })
      .eq("id", job.id);

    await notifyIfDone(admin, job, remaining.length ? "running" : "completed");
    return { job: job.id, generated: finished };
  } catch (error) {
    console.error("Generation queue error:", error);
    const message = error instanceof Error ? error.message : "Content generation failed.";
    await admin
      .from("content_generation_jobs")
      .update({ status: "running", error: message })
      .eq("id", job.id);
    return { job: job.id, generated: 0, error: message };
  }
}
