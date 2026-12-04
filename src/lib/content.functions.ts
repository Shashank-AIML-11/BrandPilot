import { createServerFn } from "@tanstack/react-start";
import { requireApproved as requireSupabaseAuth } from "@/integrations/supabase/approved-middleware";
import { z } from "zod";
import { NOT_CAMPAIGN, isCampaignPlan } from "@/lib/campaign";

const weekInput = z.object({
  brandId: z.string().uuid().optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dates: z
    .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .min(1)
    .max(8),
});

const monthInput = z.object({
  brandId: z.string().uuid().optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  // Monday of the week to generate (Generate Content works one Monday-Sunday week at a time).
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dates: z
    .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .min(1)
    .max(31),
});

/**
 * Generate a week of content.
 */
export const generateWeek = createServerFn({
  method: "POST",
})
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    weekInput.parse(input),
  )
  .handler(async ({ data, context }) => {
    const { chatJSON } =
      await import("@/lib/ai.server");
    const helpers =
      await import("@/lib/content.server");
    const {
      getGenerationEntitlement,
    } =
      await import(
        "@/lib/generation-entitlements"
      );

    const entitlement =
      await getGenerationEntitlement(
        context.supabase,
        context.userId,
      );

    const { loadBrand, isPrimaryBrand } = await import("@/lib/brand.server");
    const brand = await loadBrand(context.supabase, context.userId, data.brandId);
    const primary = brand ? await isPrimaryBrand(context.supabase, context.userId, brand.id) : false;

    if (
      !brand ||
      !brand.business_name
    ) {
      throw new Error(
        "Complete your Brand Profile before generating content.",
      );
    }

    const platforms =
      helpers
        .activePlatforms(
          brand as never,
        )
        .slice(
          0,
          entitlement.plan
            .channelLimit ??
            undefined,
        );

    const quotaSchedule =
      helpers.distributeMonthlyContent(
        data.dates,
        entitlement.plan
          .monthlyContent,
      );

    const {
      supabaseAdmin,
    } =
      await import(
        "@/integrations/supabase/client.server"
      );

    const {
      latestStrategy,
    } =
      await import(
        "@/lib/strategy-queue.server"
      );

    const strategy =
      await latestStrategy(
        supabaseAdmin,
        context.userId,
        brand.id,
      );

    // Brand brain: the brand's playbook plus a per-piece plan (pillar, hook, template).
    // Both fail soft, so generation works exactly as before if they are unavailable.
    const { ensurePlaybook, playbookContext } = await import("@/lib/playbook.server");
    const { planVariety, varietyContext, slotsFromQuotas } = await import("@/lib/variety.server");
    await (await import("@/lib/spend-guard.server")).setSpendContext((brand as { id?: string | null }).id ?? null, context.userId);
    const playbook = await ensurePlaybook(supabaseAdmin, brand as never);
    const brainTypes = helpers.activeTypesForBatch(data.dates, quotaSchedule);
    const brainSlots = slotsFromQuotas(data.dates, quotaSchedule, brainTypes);
    const brainPlan = await planVariety(supabaseAdmin, {
      userId: context.userId,
      brandId: brand.id,
      slots: brainSlots,
      playbook,
    });
    // What the brand uploaded (strategy documents, product photos) and the Brand Brain has read.
    const { knowledgeContext } = await import("@/lib/brand-knowledge.server");
    const knowledge = await knowledgeContext(supabaseAdmin, brand.id);
    const { ensureGrowthPlan, growthContext, annotateStyles } = await import("@/lib/growth-plan.server");
    const growth = await ensureGrowthPlan(supabaseAdmin, brand as never);
    annotateStyles(brainPlan, growth, brainSlots);
    const brainContext = playbookContext(playbook) + knowledge + varietyContext(playbook, brainPlan, brainSlots) + growthContext(growth, brainSlots);

    const result =
      await chatJSON<{
        days?: Array<
          Record<string, unknown>
        >;
      }>(
        helpers.SYSTEM_PROMPT,
        helpers.weekPrompt(
          brand as never,
          data.dates,
          strategy,
          quotaSchedule,
          helpers.activeTypesForBatch(data.dates, quotaSchedule),
          brainContext,
        ),
        helpers.buildWeekResponseSchema(
          helpers.activeTypesForBatch(data.dates, quotaSchedule),
        ),
      );

    const days =
      (result.days ?? []) as Array<{
        date?: string;
      }>;

    const rows =
      data.dates.flatMap(
        (date, index) => {
          const day =
            days.find(
              (d) =>
                d.date === date,
            ) ??
            days[index] ??
            {};
          return helpers.rowsForDay(
            day,
            {
              userId:
                context.userId,
              brandId: brand.id,
              date,
              platforms,
              // Each brand has its own connected channels.
              autopost:
                entitlement.plan
                  .autoPost,
              styles: brainPlan,
            },
            quotaSchedule[
              date
            ]!,
          );
        },
      );

    if (!rows.length) {
      throw new Error(
        "The generator returned no content. Please try again.",
      );
    }

    await context.supabase
      .from("content_items")
      .delete()
      .eq(
        "user_id",
        context.userId,
      )
      .eq("brand_id", brand.id)
      .or(NOT_CAMPAIGN)
      .in(
        "scheduled_date",
        data.dates,
      );

    const { error } =
      await context.supabase
        .from("content_items")
        .insert(
          rows as never,
        );

    if (error) {
      throw new Error(
        error.message,
      );
    }

    return {
      created: rows.length,
    };
  });

/**
 * Generates the visuals for a batch of items
 * in one round-trip.
 */
export const generateMediaBatch =
  createServerFn({
    method: "POST",
  })
    .middleware([
      requireSupabaseAuth,
    ])
    .inputValidator(
      (input: unknown) =>
        z
          .object({
            ids: z
              .array(
                z.string().uuid(),
              )
              .min(1)
              .max(4),
          })
          .parse(input),
    )
    .handler(
      async ({
        data,
        context,
      }) => {
        const {
          generateImageBytes,
        } =
          await import(
            "@/lib/ai.server"
          );

        const {
          imagePromptFor,
          carouselSlideImagePromptFor,
          aspectForType,
        } =
          await import(
            "@/lib/content.server"
          );

        const { data: items } =
          await context.supabase
            .from("content_items")
            .select(
              "id, brand_id, type, title, summary, image_prompt, image_url, carousel_slides, carousel_image_urls",
            )
            .eq(
              "user_id",
              context.userId,
            )
            .in(
              "id",
              data.ids,
            );

        // A user can own several brands: load them once and use each item's own brand.
        const { data: brandRows } = await context.supabase
          .from("brand_profiles")
          .select("id, business_name, description, products_services, tone, propositions, icp")
          .eq("user_id", context.userId)
          .order("created_at", { ascending: true });
        const brandById = new Map((brandRows ?? []).map((b) => [b.id, b]));
        const brandFor = (itemBrandId: string | null | undefined) =>
          (itemBrandId ? brandById.get(itemBrandId) : undefined) ?? brandRows?.[0] ?? null;

        // Blog never has an image. Carousel needs one image per slide
        // instead of a single image_url — handled separately below.
        const singleImageItems = (items ?? []).filter(
          (item) => item.type !== "blog" && item.type !== "carousel" && !item.image_url,
        );
        const carouselItems = (items ?? []).filter(
          (item) =>
            item.type === "carousel" &&
            (item.carousel_slides as unknown[] | null)?.length,
        );

        const singleResults =
          await Promise.allSettled(
            singleImageItems.map(
                async (item) => {
                  // Reuse a stored photo from the brand media library when one fits (no fal cost).
                  // Only when the picture carries no baked-in text, so a reused one never shows an old headline.
                  const { posterComposerEnabled, isVideoType } = await import("@/lib/content.server");
                  const itemPrompt = imagePromptFor(item as never, brandFor(item.brand_id) as never);
                  const itemAspect = aspectForType(item.type);
                  let bytes: Uint8Array;
                  if (posterComposerEnabled() || isVideoType(item.type)) {
                    const { reuseOrGenerate } = await import("@/lib/media-library.server");
                    const { supabaseAdmin: libAdmin } = await import("@/integrations/supabase/client.server");
                    bytes = (
                      await reuseOrGenerate(
                        libAdmin as never,
                        {
                          userId: context.userId,
                          brandId: item.brand_id ?? null,
                          kind: "photo",
                          aspect: itemAspect,
                          text: `${item.title ?? ""} ${item.image_prompt ?? ""} ${item.summary ?? ""}`,
                        },
                        async () => {
                          // Free, relevant stock photo first (only when it clearly fits); otherwise a branded fal image.
                          if (!isVideoType(item.type)) {
                            const { stockPostPhoto } = await import("@/lib/stock-media.server");
                            const b = brandFor(item.brand_id) as { business_name?: string | null; products_services?: string | null; description?: string | null } | null;
                            const free = await stockPostPhoto(`${item.title ?? ""} ${item.image_prompt ?? ""}`, b);
                            if (free) return free;
                          }
                          try {
                            return await generateImageBytes(itemPrompt, itemAspect);
                          } catch (falError) {
                            // fal switched off or over its daily limit: a plain brand-colour background, text is designed on top.
                            if (!/limit reached|not configured|switched off/i.test(String(falError instanceof Error ? falError.message : falError))) throw falError;
                            // First choice: a photo already generated and stored for THIS brand.
                            const { bestStoredPhoto } = await import("@/lib/media-library.server");
                            const stored = await bestStoredPhoto(libAdmin as never, { userId: context.userId, brandId: item.brand_id ?? null, kind: "photo", aspect: itemAspect, text: `${item.title ?? ""} ${item.image_prompt ?? ""} ${item.summary ?? ""}` });
                            if (stored) return stored;
                            const { solidPng } = await import("@/lib/solid-png");
                            const colors = (brandFor(item.brand_id) as { brand_colors?: { primary?: string; secondary?: string } | null } | null)?.brand_colors;
                            return solidPng(colors?.secondary || colors?.primary || "#0f172a", 1080, 1350);
                          }
                        },
                      )
                    ).bytes;
                  } else {
                    bytes = await generateImageBytes(itemPrompt, itemAspect);
                    const { saveToLibrary } = await import("@/lib/media-library.server");
                    const { supabaseAdmin: keepAdmin } = await import("@/integrations/supabase/client.server");
                    await saveToLibrary(keepAdmin as never, { userId: context.userId, brandId: item.brand_id ?? null, kind: "photo", aspect: itemAspect, text: `${item.title ?? ""} ${item.image_prompt ?? ""} ${item.summary ?? ""}` }, bytes);
                  }

                  const path = `${context.userId}/${item.id}.png`;

                  const {
                    error:
                      uploadError,
                  } =
                    await context.supabase.storage
                      .from(
                        "content-media",
                      )
                      .upload(
                        path,
                        bytes,
                        {
                          contentType:
                            "image/png",
                          upsert:
                            true,
                        },
                      );

                  if (
                    uploadError
                  ) {
                    throw new Error(
                      uploadError.message,
                    );
                  }

                  await context.supabase
                    .from(
                      "content_items",
                    )
                    .update({
                      image_url:
                        path,
                    })
                    .eq(
                      "id",
                      item.id,
                    )
                    .eq(
                      "user_id",
                      context.userId,
                    );
                },
              ),
          );

        // One image per carousel slide, skipping slides that already
        // have a rendered image (so a partial batch can resume cleanly).
        const carouselResults = await Promise.allSettled(
          carouselItems.map(async (item) => {
            const slides = (item.carousel_slides ?? []) as Array<{
              headline?: string;
              subtext?: string;
              image_prompt?: string;
            }>;
            const existingUrls = [...((item.carousel_image_urls as string[] | null) ?? [])];

            for (let i = 0; i < slides.length; i += 1) {
              if (existingUrls[i]) continue; // already rendered
              // Slides are drawn by the app (cover photo from the library first); see video-queue.server.
              const { renderCarouselSlideBytes } = await import("@/lib/video-queue.server");
              const { supabaseAdmin: slideAdmin } = await import("@/integrations/supabase/client.server");
              const bytes = await renderCarouselSlideBytes(
                slideAdmin as never,
                { id: item.id, user_id: context.userId, brand_id: item.brand_id ?? null },
                brandFor(item.brand_id) as never,
                slides,
                i,
              );
              const path = `${context.userId}/${item.id}-slide-${i}-${Date.now().toString(36)}.png`;
              const { error: uploadError } = await context.supabase.storage
                .from("content-media")
                .upload(path, bytes, { contentType: "image/png", upsert: true });
              if (uploadError) throw new Error(uploadError.message);
              existingUrls[i] = path;
            }

            await context.supabase
              .from("content_items")
              .update({ carousel_image_urls: existingUrls } as never)
              .eq("id", item.id)
              .eq("user_id", context.userId);
          }),
        );

        return {
          done:
            singleResults.filter((r) => r.status === "fulfilled").length +
            carouselResults.filter((r) => r.status === "fulfilled").length,
        };
      },
    );

/**
 * Generate an image for one item.
 */
export const generateItemImage =
  createServerFn({
    method: "POST",
  })
    .middleware([
      requireSupabaseAuth,
    ])
    .inputValidator(
      (input: unknown) =>
        z
          .object({
            id: z.string().uuid(),
          })
          .parse(input),
    )
    .handler(
      async ({
        data,
        context,
      }) => {
        const {
          generateImageBytes,
        } =
          await import(
            "@/lib/ai.server"
          );

        const {
          imagePromptFor,
          aspectForType,
        } =
          await import(
            "@/lib/content.server"
          );

        const {
          data: item,
          error: readError,
        } =
          await context.supabase
            .from("content_items")
            .select(
              "id, brand_id, type, title, summary, image_prompt",
            )
            .eq(
              "id",
              data.id,
            )
            .eq(
              "user_id",
              context.userId,
            )
            .single();

        if (
          readError ||
          !item
        ) {
          throw new Error(
            "Content item not found.",
          );
        }

        if (item.type === "carousel") {
          throw new Error(
            "Carousels render one image per slide — use the carousel slide regenerate action instead.",
          );
        }

        const { loadBrand } = await import("@/lib/brand.server");
        const brand = await loadBrand(context.supabase, context.userId, item.brand_id);

        const bytes =
          await generateImageBytes(
            imagePromptFor(
              item as never,
              brand as never,
            ),
            aspectForType(item.type),
          );
        {
          const { saveToLibrary } = await import("@/lib/media-library.server");
          const { supabaseAdmin: keepAdmin } = await import("@/integrations/supabase/client.server");
          await saveToLibrary(keepAdmin as never, { userId: context.userId, brandId: item.brand_id ?? null, kind: "photo", aspect: aspectForType(item.type), text: `${item.title ?? ""} ${item.image_prompt ?? ""} ${item.summary ?? ""}` }, bytes);
        }

        const path = `${context.userId}/${item.id}.png`;

        const {
          error: uploadError,
        } =
          await context.supabase.storage
            .from(
              "content-media",
            )
            .upload(
              path,
              bytes,
              {
                contentType:
                  "image/png",
                upsert: true,
              },
            );

        if (uploadError) {
          throw new Error(
            uploadError.message,
          );
        }

        const {
          error: updateError,
        } =
          await context.supabase
            .from("content_items")
            .update({
              image_url:
                path,
            })
            .eq(
              "id",
              item.id,
            )
            .eq(
              "user_id",
              context.userId,
            );

        if (updateError) {
          throw new Error(
            updateError.message,
          );
        }

        return {
          path,
        };
      },
    );

/**
 * Starts/resumes a video generation job.
 */
export const startItemVideo =
  createServerFn({
    method: "POST",
  })
    .middleware([
      requireSupabaseAuth,
    ])
    .inputValidator(
      (input: unknown) =>
        z
          .object({
            id: z.string().uuid(),
          })
          .parse(input),
    )
    .handler(
      async ({
        data,
        context,
      }) => {
        if (
          process.env[
            "VIDEO_GENERATION_ENABLED"
          ] !== "true"
        ) {
          throw new Error(
            "Video generation is temporarily paused.",
          );
        }

        const {
          createVideoJob,
        } =
          await import(
            "@/lib/ai.server"
          );

        const {
          videoPromptFor,
        } =
          await import(
            "@/lib/content.server"
          );

        const {
          data: item,
          error: readError,
        } =
          await context.supabase
            .from(
              "content_items",
            )
            .select(
              "id, type, title, summary, video_script, image_prompt, video_url, video_job_id, video_status",
            )
            .eq(
              "id",
              data.id,
            )
            .eq(
              "user_id",
              context.userId,
            )
            .single();

        if (
          readError ||
          !item
        ) {
          throw new Error(
            "Content item not found.",
          );
        }

        if (
          item.video_url
        ) {
          return {
            status:
              "completed" as const,
            jobId:
              item.video_job_id,
          };
        }

        if (
          item.video_status ===
            "generating" &&
          item.video_job_id
        ) {
          return {
            status:
              "generating" as const,
            jobId:
              item.video_job_id,
          };
        }

        const {
          data: brand,
        } =
          await context.supabase
            .from(
              "brand_profiles",
            )
            .select(
              "business_name, description, products_services, icp, tone",
            )
            .eq(
              "user_id",
              context.userId,
            )
            .maybeSingle();

        const job =
          await createVideoJob(
            videoPromptFor(
              item as never,
              brand as never,
            ),
          );

        await context.supabase
          .from(
            "content_items",
          )
          .update({
            video_job_id:
              job.id,
            video_status:
              "generating",
            video_error:
              null,
          })
          .eq(
            "id",
            item.id,
          )
          .eq(
            "user_id",
            context.userId,
          );

        return {
          status:
            "generating" as const,
          jobId: job.id,
        };
      },
    );

/**
 * Polls a video generation job.
 */
export const pollItemVideo =
  createServerFn({
    method: "POST",
  })
    .middleware([
      requireSupabaseAuth,
    ])
    .inputValidator(
      (input: unknown) =>
        z
          .object({
            id: z.string().uuid(),
          })
          .parse(input),
    )
    .handler(
      async ({
        data,
        context,
      }) => {
        if (
          process.env[
            "VIDEO_GENERATION_ENABLED"
          ] !== "true"
        ) {
          return {
            status:
              "paused" as const,
            path: null,
            progress: 0,
          };
        }

        const {
          getVideoJob,
          downloadVideoBytes,
        } =
          await import(
            "@/lib/ai.server"
          );

        const {
          data: item,
          error: readError,
        } =
          await context.supabase
            .from(
              "content_items",
            )
            .select(
              "id, video_url, video_job_id, video_status",
            )
            .eq(
              "id",
              data.id,
            )
            .eq(
              "user_id",
              context.userId,
            )
            .single();

        if (
          readError ||
          !item
        ) {
          throw new Error(
            "Content item not found.",
          );
        }

        if (
          item.video_url
        ) {
          return {
            status:
              "completed" as const,
            path:
              item.video_url,
            progress: 100,
          };
        }

        if (
          !item.video_job_id
        ) {
          return {
            status:
              "none" as const,
            path: null,
            progress: 0,
          };
        }

        const job =
          await getVideoJob(
            item.video_job_id,
          );

        if (
          job.status ===
          "failed"
        ) {
          const message =
            job.error?.message ??
            "Video generation failed.";

          await context.supabase
            .from(
              "content_items",
            )
            .update({
              video_status:
                "failed",
              video_error:
                message,
            })
            .eq(
              "id",
              item.id,
            )
            .eq(
              "user_id",
              context.userId,
            );

          return {
            status:
              "failed" as const,
            path: null,
            progress: 0,
            error: message,
          };
        }

        if (
          job.status !==
          "completed"
        ) {
          return {
            status:
              "generating" as const,
            path: null,
            progress:
              job.progress ??
              0,
          };
        }

        const bytes =
          await downloadVideoBytes(
            item.video_job_id,
          );

        const path = `${context.userId}/${item.id}.mp4`;

        const {
          error: uploadError,
        } =
          await context.supabase.storage
            .from(
              "content-media",
            )
            .upload(
              path,
              bytes,
              {
                contentType:
                  "video/mp4",
                upsert: true,
              },
            );

        if (uploadError) {
          throw new Error(
            uploadError.message,
          );
        }

        const {
          error: updateError,
        } =
          await context.supabase
            .from(
              "content_items",
            )
            .update({
              video_url:
                path,
              video_status:
                "completed",
              video_error:
                null,
            })
            .eq(
              "id",
              item.id,
            )
            .eq(
              "user_id",
              context.userId,
            );

        if (updateError) {
          throw new Error(
            updateError.message,
          );
        }

        return {
          status:
            "completed" as const,
          path,
          progress: 100,
        };
      },
    );

/**
 * Generate a voiceover.
 */
export const generateItemVoiceover =
  createServerFn({
    method: "POST",
  })
    .middleware([
      requireSupabaseAuth,
    ])
    .inputValidator(
      (input: unknown) =>
        z
          .object({
            id: z.string().uuid(),
          })
          .parse(input),
    )
    .handler(
      async ({
        data,
        context,
      }) => {
        const {
          generateSpeechBytes,
        } =
          await import(
            "@/lib/ai.server"
          );

        const {
          narrationFromScript,
        } =
          await import(
            "@/lib/content.server"
          );

        const {
          data: item,
          error: readError,
        } =
          await context.supabase
            .from(
              "content_items",
            )
            .select(
              "id, title, summary, video_script, voiceover_url",
            )
            .eq(
              "id",
              data.id,
            )
            .eq(
              "user_id",
              context.userId,
            )
            .single();

        if (
          readError ||
          !item
        ) {
          throw new Error(
            "Content item not found.",
          );
        }

        if (
          item.voiceover_url
        ) {
          return {
            path:
              item.voiceover_url,
          };
        }

        const narration =
          narrationFromScript(
            item.video_script ??
              "",
            `${item.title}. ${
              item.summary ?? ""
            }`,
          );

        const bytes =
          await generateSpeechBytes(
            narration,
          );

        const path = `${context.userId}/${item.id}-voiceover.mp3`;

        const {
          error: uploadError,
        } =
          await context.supabase.storage
            .from(
              "content-media",
            )
            .upload(
              path,
              bytes,
              {
                contentType:
                  "audio/mpeg",
                upsert: true,
              },
            );

        if (uploadError) {
          throw new Error(
            uploadError.message,
          );
        }

        const {
          error: updateError,
        } =
          await context.supabase
            .from(
              "content_items",
            )
            .update({
              voiceover_url:
                path,
            })
            .eq(
              "id",
              item.id,
            )
            .eq(
              "user_id",
              context.userId,
            );

        if (updateError) {
          throw new Error(
            updateError.message,
          );
        }

        return {
          path,
        };
      },
    );

/**
 * Starts/resumes the durable video worker.
 */
export const processVideoQueueNow =
  createServerFn({
    method: "POST",
  })
    .middleware([
      requireSupabaseAuth,
    ])
    .handler(
      async ({ context }) => {
        const {
          supabaseAdmin,
        } =
          await import(
            "@/integrations/supabase/client.server"
          );

        const {
          processVideoQueue,
        } =
          await import(
            "@/lib/video-queue.server"
          );

        const result = await processVideoQueue(
          supabaseAdmin,
          context.userId,
        );
        // Repeat posts copy their original's media as soon as it is ready.
        try {
          const { syncRepeats } = await import("@/lib/weekly-repeats.server");
          await syncRepeats(supabaseAdmin as never, context.userId);
        } catch (error) {
          console.error("[repeats] sync failed", error);
        }
        return result;
      },
    );

/**
 * Queue TODAY ONLY for durable server-side generation.
 *
 * IMPORTANT:
 * This function ONLY creates the database job.
 *
 * It does NOT execute the AI generation.
 *
 * This prevents the Generate Content button
 * from waiting several minutes.
 *
 * NOTE: previously this queued every remaining day in the current
 * month in one go (today -> end of month), which meant a single
 * Groq call in generateWeek()/processGenerationQueue() had to
 * produce valid JSON for many days of content at once — the more
 * days requested, the larger and more failure-prone that single
 * JSON response became. Restricting this to today only keeps each
 * generation batch small and reliable. Re-run "Generate Content"
 * daily (or wire up a daily cron hitting this + processGenerationQueueNow)
 * to fill in the rest of the month day by day.
 */
export const queueMonthGeneration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => monthInput.parse(input))

  .handler(async ({ data, context }) => {
    const { getGenerationEntitlement } = await import("@/lib/generation-entitlements");

    const entitlement = await getGenerationEntitlement(context.supabase, context.userId);

    // One-time pass: exactly one generation (the 7 days starting today).
    if (entitlement.oneTimePass?.usedAt) {
      const { ONE_TIME_USED_MESSAGE } = await import("@/lib/one-time-pass");
      throw new Error(ONE_TIME_USED_MESSAGE);
    }

    /*
     * Verify Brand Profile.
     */
    const { loadBrand, isPrimaryBrand } = await import("@/lib/brand.server");
    const brand = await loadBrand(context.supabase, context.userId, data.brandId);
    const primary = brand ? await isPrimaryBrand(context.supabase, context.userId, brand.id) : false;

    if (!brand || !brand.business_name) {
      throw new Error("Complete your Brand Profile before generating content.");
    }

    /*
     * Only current month is allowed.
     */
    const today = new Date().toISOString().slice(0, 10);
    const currentMonth = today.slice(0, 7);

    const dayMs = 86_400_000;
    const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

    // Week-based generation: one Monday-Sunday week per click (never the same week twice).
    let weekDates: string[] | null = null;
    let jobMonth = data.month;
    if (data.weekStart) {
      const startMs = Date.parse(`${data.weekStart}T00:00:00Z`);
      if (new Date(startMs).getUTCDay() !== 1) throw new Error("A week must start on a Monday.");
      const endMs = startMs + 6 * dayMs;
      // Root can generate any week, including one that is already over.
      if (!entitlement.isRoot && isoOf(endMs) < today) throw new Error("That week is already over.");
      const first = entitlement.isRoot ? startMs : Math.max(startMs, Date.parse(`${today}T00:00:00Z`));
      weekDates = [];
      for (let ms = first; ms <= endMs; ms += dayMs) weekDates.push(isoOf(ms));
      jobMonth = data.weekStart.slice(0, 7);

      const { count: existing } = await context.supabase
        .from("content_items")
        .select("id", { count: "exact", head: true })
        .eq("user_id", context.userId)
        .eq("brand_id", brand.id)
        .eq("calendar_hidden", false)
        .or(NOT_CAMPAIGN)
        .gte("scheduled_date", data.weekStart)
        .lte("scheduled_date", isoOf(endMs));
      // Root may generate a week again; the old unposted cards of that week are replaced below.
      if (existing && !entitlement.isRoot) throw new Error("Content for this week is already generated.");
    } else if (!entitlement.isRoot && data.month !== currentMonth) {
      throw new Error("Content can only be generated from today through the end of the current month.");
    }

    /*
     * ============================================================
     * ACTIVE-DAY SCHEDULE
     * ============================================================
     * TESTING_MODE=true: generate for TODAY only, all other days in
     * the month stay paused/untouched. This is the current setting.
     *
     * TESTING_MODE=false (production behaviour, once enabled): 4
     * active days per month, spaced 6 days apart, starting from the
     * day the user's subscription was purchased. NOT YET IMPLEMENTED
     * below — this needs the subscription start-date column/table
     * name to compute correctly (e.g. a `subscriptions.created_at` or
     * `current_period_start` field via getGenerationEntitlement) and
     * is left as a clear TODO rather than guessed at, to avoid the
     * same kind of mismatch bug we hit earlier with an assumed schema.
     * Flip TESTING_MODE to false only once that logic is filled in.
     */
    const TESTING_MODE = true;

    // One generation = 7 consecutive days starting today (11 types spread across them).
    const futureDates =
      weekDates ??
      Array.from({ length: 7 }, (_, i) =>
        new Date(Date.parse(`${today}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10),
      );
    void TESTING_MODE;

    /*
     * Do not regenerate already posted days.
     */
    const { data: posted } = await context.supabase
      .from("content_items")
      .select("scheduled_date")
      .eq("user_id", context.userId)
      .eq("brand_id", brand.id)
      .eq("status", "posted")
      .or(NOT_CAMPAIGN)
      .in("scheduled_date", futureDates);

    const postedDates = new Set((posted ?? []).map((row) => row.scheduled_date as string));
    const dates = futureDates.filter((date) => !postedDates.has(date));

    if (!dates.length) {
      throw new Error("No upcoming days left to generate in this month.");
    }

    const { weeklyContentPlan, renderingRowsForDay, activePlatforms, CONTENT_TYPES, withoutCarousels, withoutUnavailableChannels } =
      await import("@/lib/content.server");

    /*
     * QUOTA: exactly 1 piece of EVERY content type (all 11), for each
     * active date — fixed, independent of plan tier ("1 of every type
     * per day, 4 of every type per month" per product decision). This
     * replaces the previous plan-based distributeMonthlyContent() call
     * and the ALLOWED_TYPES_FOR_NOW 2-type restriction that used to sit
     * here. Sized so a single active day (11 items) comfortably fits
     * one Groq call under the 8,000 TPM free-tier limit — see the
     * max_completion_tokens comment in ai.server.ts for the token math.
     */
    const contentPlan = weeklyContentPlan(dates);

    /*
     * Carousels need 3-6 AI images each, so they are the costliest format.
     * They stay off until CAROUSEL_ENABLED=true is set (same switch as the
     * automatic weekly generation).
     */
    withoutCarousels(contentPlan);
    withoutUnavailableChannels(contentPlan, brand as never);

    const scheduledDates = dates.filter((date) => {
      const quota = contentPlan[date];
      if (!quota) return false;
      return CONTENT_TYPES.some((t) => quota[t] > 0);
    });

    /*
     * Remove previous pending/running job for this user's current month.
     */
    {
      // A campaign's job is not this routine job's to remove.
      const { data: oldJobs } = await context.supabase
        .from("content_generation_jobs")
        .select("id, content_plan")
        .eq("user_id", context.userId)
        .eq("brand_id", brand.id)
        .eq("month", jobMonth);
      const ids = ((oldJobs ?? []) as unknown as Array<{ id: string; content_plan: unknown }>).filter((j) => !isCampaignPlan(j.content_plan)).map((j) => j.id);
      if (ids.length) await context.supabase.from("content_generation_jobs").delete().in("id", ids);
    }

    /*
     * CREATE JOB ONLY.
     *
     * CRITICAL:
     * DO NOT call processGenerationQueue() here.
     * DO NOT call processVideoQueue() here.
     * This function must return immediately.
     */

    /*
     * ============================================================
     * ARCHIVE PREVIOUS NON-POSTED CONTENT
     * ============================================================
     * Prevents duplicate calendar entries when Generate runs again on the
     * same dates. The old cards are archived, not deleted: hidden from the
     * calendar, never posted, and kept in the Content Library.
     */
    const { archiveContent } = await import("@/lib/archive-content.server");
    await archiveContent(context.supabase, (q) =>
      q
        .eq("user_id", context.userId)
        .eq("brand_id", brand.id)
        .in("scheduled_date", dates)
        .eq("calendar_hidden", false)
        .or(NOT_CAMPAIGN)
        .neq("status", "posted"),
    );

    /*
     * ============================================================
     * CREATE DURABLE GENERATION JOB
     * ============================================================
     */
    const { data: generationJob, error: jobError } = await context.supabase
      .from("content_generation_jobs")
      .insert({
        user_id: context.userId,
        brand_id: brand.id,
        month: jobMonth,
        pending_dates: scheduledDates,
        week_start: dates[0] ?? null,
        days_total: scheduledDates.length,
        days_done: 0,
        status: "pending",
        content_plan: contentPlan,
        error: null,
      } as never)
      .select("id")
      .single();

    if (jobError || !generationJob) {
      throw new Error(jobError?.message ?? "Could not create generation job.");
    }

    /*
     * ============================================================
     * CREATE IMMEDIATE "RENDERING" CALENDAR ENTRIES
     * ============================================================
     */
    const activeChannelList = activePlatforms(brand as never).slice(
      0,
      entitlement.plan.channelLimit ?? undefined,
    );

    const renderingRows = scheduledDates.flatMap((date) => {
      const quota = contentPlan[date];
      if (!quota) return [];
      return renderingRowsForDay(
        {
          userId: context.userId,
          brandId: brand.id,
          date,
          platforms: activeChannelList,
          // Each brand has its own connected channels.
          autopost: entitlement.plan.autoPost,
        },
        quota,
      );
    });

    if (renderingRows.length === 0) {
      // Clean up the job if we couldn't create any calendar entries.
      await context.supabase.from("content_generation_jobs").delete().eq("id", generationJob.id);
      throw new Error("No calendar content could be scheduled.");
    }

    const { error: renderingInsertError } = await context.supabase
      .from("content_items")
      .insert(renderingRows as never);

    if (renderingInsertError) {
      // Remove the orphan generation job.
      await context.supabase.from("content_generation_jobs").delete().eq("id", generationJob.id);
      throw new Error(`Could not create Rendering calendar entries: ${renderingInsertError.message}`);
    }

    // One-time pass: this was its single generation.
    if (entitlement.oneTimePass) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { untyped } = await import("@/lib/untyped-db.server");
      await untyped(supabaseAdmin)
        .from("one_time_passes")
        .update({ used_at: new Date().toISOString() })
        .eq("id", entitlement.oneTimePass.id)
        .is("used_at", null);
    }

    /*
     * Return immediately.
     */
    return {
      queued: scheduledDates.length,
      skipped: futureDates.length - dates.length,
      from: scheduledDates[0],
      plan: entitlement.plan.name,
      content: entitlement.plan.monthlyContent,
      generated: 0,
      imagesStored: 0,
    };
  });



/**
 * Process ONE generation batch for the
 * authenticated user.
 *
 * This is deliberately separate from
 * queueMonthGeneration().
 */
export const processGenerationQueueNow =
  createServerFn({
    method: "POST",
  })
    .middleware([
      requireSupabaseAuth,
    ])
    .handler(
      async ({ context }) => {
        const {
          supabaseAdmin,
        } =
          await import(
            "@/integrations/supabase/client.server"
          );

        const {
          processGenerationQueue,
        } =
          await import(
            "@/lib/content-queue.server"
          );

        const result = await processGenerationQueue(
          supabaseAdmin,
          context.userId,
        );
        try {
          const { syncRepeats } = await import("@/lib/weekly-repeats.server");
          await syncRepeats(supabaseAdmin as never, context.userId);
        } catch (error) {
          console.error("[repeats] sync failed", error);
        }
        return result;
      },
    );

/**
 * ============================================================
 * CALENDAR REFRESH
 * ============================================================
 *
 * Deletes ALL generated content for the CURRENT MONTH
 * belonging to the authenticated user.
 *
 * It also removes:
 *
 * - Current month's generation job
 * - Generated image files
 * - Generated video files
 * - Generated voiceover files
 *
 * It does NOT affect:
 *
 * - Brand Profile
 * - Connected social accounts
 * - Previous months
 * - Future months
 * - Other users
 */
export const clearCurrentMonthContent =
  createServerFn({
    method: "POST",
  })
    .middleware([
      requireSupabaseAuth,
    ])
    .handler(
      async ({ context }) => {
        /*
         * Calculate current month on the SERVER.
         *
         * We intentionally do not accept a month
         * from the browser for this operation.
         */
        const today =
          new Date()
            .toISOString()
            .slice(0, 10);

        const currentMonth =
          today.slice(0, 7);

        const monthStart =
          `${currentMonth}-01`;

        /*
         * Calculate final day of current month.
         */
        const nextMonth =
          new Date(
            `${monthStart}T00:00:00.000Z`,
          );

        nextMonth.setUTCMonth(
          nextMonth.getUTCMonth() +
            1,
        );

        const monthEnd =
          new Date(
            nextMonth,
          );

        monthEnd.setUTCDate(0);

        const monthEndDate =
          monthEnd
            .toISOString()
            .slice(0, 10);

        /*
         * First read the content items so that
         * we know which generated media files
         * need to be removed.
         */
        const {
          data: items,
          error: readError,
        } =
          await context.supabase
            .from(
              "content_items",
            )
            .select(
              "id, image_url, video_url, voiceover_url, carousel_image_urls",
            )
            .eq(
              "user_id",
              context.userId,
            )
            .gte(
              "scheduled_date",
              monthStart,
            )
            .lte(
              "scheduled_date",
              monthEndDate,
            );

        if (readError) {
          throw new Error(
            readError.message,
          );
        }

        /*
         * Collect generated media paths.
         */
        const mediaPaths =
          (items ?? [])
            .flatMap(
              (item) => [
                item.image_url,
                item.video_url,
                item.voiceover_url,
                ...((item.carousel_image_urls as string[] | null) ?? []),
              ],
            )
            .filter(
              (
                path,
              ): path is string =>
                typeof path ===
                  "string" &&
                path.length > 0,
            );

        /*
         * ======================================================
         * STEP 1
         * Delete the durable generation job FIRST.
         *
         * This prevents an existing queued job from
         * recreating content after the calendar is cleared.
         * ======================================================
         */
        const {
          error: jobError,
        } =
          await context.supabase
            .from(
              "content_generation_jobs",
            )
            .delete()
            .eq(
              "user_id",
              context.userId,
            )
            .eq(
              "month",
              currentMonth,
            );

        if (jobError) {
          throw new Error(
            jobError.message,
          );
        }

        /*
         * ======================================================
         * STEP 2
         * Delete all current-month content.
         *
         * RLS still restricts this to the authenticated user.
         * ======================================================
         */
        const {
          error: contentError,
        } =
          await context.supabase
            .from(
              "content_items",
            )
            .delete()
            .eq(
              "user_id",
              context.userId,
            )
            .gte(
              "scheduled_date",
              monthStart,
            )
            .lte(
              "scheduled_date",
              monthEndDate,
            );

        if (contentError) {
          throw new Error(
            contentError.message,
          );
        }

        /*
         * ======================================================
         * STEP 3
         * Remove generated media from Supabase Storage.
         *
         * We do this AFTER database deletion so that a storage
         * problem does not leave the calendar populated.
         * ======================================================
         */
        if (
          mediaPaths.length > 0
        ) {
          const {
            error:
              storageError,
          } =
            await context.supabase.storage
              .from(
                "content-media",
              )
              .remove(
                mediaPaths,
              );

          /*
           * The calendar database deletion has already succeeded.
           * A storage cleanup problem should therefore not make
           * the user think the calendar deletion failed.
           */
          if (
            storageError
          ) {
            console.warn(
              "Calendar content deleted, but some generated media could not be removed:",
              storageError.message,
            );
          }
        }

        return {
          month:
            currentMonth,
          deleted:
            items?.length ?? 0,
          mediaDeleted:
            mediaPaths.length,
        };
      },
    );


const campaignInput = z.object({
  brandId: z.string().uuid().optional(),
  /** Post each card automatically at its time. Off: cards are made and reviewed, and posted by hand. */
  autopost: z.boolean(),
  entries: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        type: z.string(),
        time: z.string().regex(/^\d{2}:\d{2}$/),
        topic: z.string().min(5).max(300),
      }),
    )
    .min(1)
    .max(40),
});

/**
 * Campaign mode (root only). Queues one generation job for a plan of dated cards, each with its own
 * format, time and topic. Reuses the normal generation job, so the quality checks, images and videos
 * all work as usual. Returns immediately.
 */
export const queueCampaign = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => campaignInput.parse(input))
  .handler(async ({ data, context }) => {
    const { getGenerationEntitlement } = await import("@/lib/generation-entitlements");
    const entitlement = await getGenerationEntitlement(context.supabase, context.userId);
    if (!entitlement.isRoot) throw new Error("Campaign mode is only available to the owner account.");

    const { validateCampaign, groupByDate, campaignQuota, CAMPAIGN_KEY } = await import("@/lib/campaign");
    const checked = validateCampaign(data.entries);
    if (checked.problems.length) throw new Error(checked.problems[0]);

    const { loadBrand } = await import("@/lib/brand.server");
    const brand = await loadBrand(context.supabase, context.userId, data.brandId);
    if (!brand || !brand.business_name) throw new Error("Complete your Brand Profile before generating content.");

    const { count: active } = await context.supabase
      .from("content_generation_jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", context.userId)
      .eq("brand_id", brand.id)
      .in("status", ["pending", "running"]);
    if (active) throw new Error("A generation is already running. Wait for it to finish, then queue the campaign.");

    const { CONTENT_TYPES, renderingRowsForDay } = await import("@/lib/content.server");
    const { applyCampaign } = await import("@/lib/campaign");
    const grouped = groupByDate(checked.entries);
    const dates = Object.keys(grouped).sort();
    const quota = campaignQuota(checked.entries, CONTENT_TYPES);
    const contentPlan = { ...quota, [CAMPAIGN_KEY]: grouped, [`${CAMPAIGN_KEY}_autopost`]: data.autopost };

    // Replace this brand's unposted CAMPAIGN cards on those dates (archived to the Content Library, not deleted).
    // Routine calendar cards and posted cards are never touched.
    const { archiveContent } = await import("@/lib/archive-content.server");
    await archiveContent(context.supabase, (q) =>
      q
        .eq("user_id", context.userId)
        .eq("brand_id", brand.id)
        .in("scheduled_date", dates)
        .eq("calendar_hidden", false)
        .eq("style_meta->>campaign", "true")
        .neq("status", "posted"),
    );

    const { data: job, error: jobError } = await context.supabase
      .from("content_generation_jobs")
      .insert({
        user_id: context.userId,
        brand_id: brand.id,
        month: dates[0]!.slice(0, 7),
        pending_dates: dates,
        days_total: dates.length,
        days_done: 0,
        status: "pending",
        content_plan: contentPlan,
        error: null,
      } as never)
      .select("id")
      .single();
    if (jobError || !job) throw new Error(jobError?.message ?? "Could not create the campaign job.");

    const platforms = (await import("@/lib/content.server")).activePlatforms(brand as never);
    const rendering = applyCampaign(
      dates.flatMap((date) =>
        renderingRowsForDay(
          { userId: context.userId, brandId: brand.id, date, platforms, autopost: data.autopost },
          quota[date] as never,
        ),
      ),
      grouped,
      data.autopost,
    );
    const { error: insertError } = await context.supabase.from("content_items").insert(rendering as never);
    if (insertError) {
      await context.supabase.from("content_generation_jobs").delete().eq("id", job.id);
      throw new Error(`Could not create the campaign cards: ${insertError.message}`);
    }

    return { queued: checked.entries.length, days: dates.length, first: dates[0]!, last: dates[dates.length - 1]! };
  });
