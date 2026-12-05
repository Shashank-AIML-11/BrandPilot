import { createFileRoute, redirect } from "@tanstack/react-router";

// Brand Strength now lives at the top of Brand Analytics. Old links and bookmarks land there.
export const Route = createFileRoute("/_authenticated/brand-strength")({
  beforeLoad: () => {
    throw redirect({ to: "/analytics", replace: true });
  },
});
