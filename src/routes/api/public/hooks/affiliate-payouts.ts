import { createFileRoute } from "@tanstack/react-router";

// Daily automatic affiliate payouts (RazorpayX). Scheduled in vercel.json; Vercel's cron sends
// "Authorization: Bearer <CRON_SECRET>".
async function run(request: Request) {
  const { isCronRequest } = await import("@/lib/cron-auth.server");
  if (!isCronRequest(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { runAutomaticPayouts } = await import("@/lib/payments/affiliate-payouts.server");
    const result = await runAutomaticPayouts();
    return Response.json({ success: true, ...result });
  } catch (error) {
    console.error("[affiliate-payouts]", error);
    return Response.json(
      { success: false, error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}

export const Route = createFileRoute("/api/public/hooks/affiliate-payouts")({
  server: {
    handlers: {
      GET: ({ request }) => run(request),
      POST: ({ request }) => run(request),
    },
  },
});
