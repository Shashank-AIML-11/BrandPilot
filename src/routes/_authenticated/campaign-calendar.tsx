import { createFileRoute } from "@tanstack/react-router";
import { CalendarView } from "./calendar";

/**
 * My Campaign Calendar (owner account only). The campaign cards live here and nowhere else: the routine
 * Content Calendar never shows them, and a campaign never changes the routine calendar.
 */
export const Route = createFileRoute("/_authenticated/campaign-calendar")({
  head: () => ({ meta: [{ title: "My Campaign Calendar — LOVIZA" }] }),
  component: CampaignCalendarPage,
});

function CampaignCalendarPage() {
  return <CalendarView campaign />;
}
