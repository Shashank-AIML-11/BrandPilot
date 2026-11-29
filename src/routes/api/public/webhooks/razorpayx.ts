import { createFileRoute } from "@tanstack/react-router";

// RazorpayX payout updates. In the RazorpayX dashboard (Developer Controls > Webhooks) add:
//   https://<your-domain>/api/public/webhooks/razorpayx
// with the events payout.processed, payout.failed, payout.rejected, payout.reversed, payout.cancelled
// and a secret; put the same secret in RAZORPAYX_WEBHOOK_SECRET.
export const Route = createFileRoute("/api/public/webhooks/razorpayx")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rawBody = await request.text();
        const { verifyPayoutWebhook, handlePayoutEvent } =
          await import("@/lib/payments/affiliate-payouts.server");
        if (!verifyPayoutWebhook(rawBody, request.headers.get("x-razorpay-signature"))) {
          return new Response("Invalid signature", { status: 400 });
        }
        try {
          await handlePayoutEvent(JSON.parse(rawBody));
          return new Response("ok");
        } catch (error) {
          console.error("[webhook:razorpayx]", error);
          return new Response("error", { status: 500 });
        }
      },
    },
  },
});
