import { createMiddleware } from "@tanstack/react-start";
import { requireSupabaseAuth } from "./auth-middleware";

/**
 * Signed in AND allowed in. On the test site a new account is refused here until the admin approves it;
 * on production this check passes for everyone. (auth-middleware.ts is generated, so this wraps it.)
 */
export const requireApproved = createMiddleware({ type: "function" })
  .middleware([requireSupabaseAuth])
  .server(async ({ next, context }) => {
    const { isUserApproved, isUserDisabled } = await import("@/lib/approval.server");
    if (await isUserDisabled(context.userId)) {
      throw new Error("Your account has been suspended. Please contact support.");
    }
    if (!(await isUserApproved(context.userId))) {
      throw new Error("Your access is waiting for approval.");
    }
    return next();
  });
