/**
 * Archive instead of delete. Generated content is never thrown away when the calendar is regenerated,
 * a campaign replaces cards, or a card is rejected: it is hidden from the calendar, switched off for
 * posting, and stays in the Content Library (the library lists every content_items row).
 *
 * Placeholders that are still rendering (status "draft") hold nothing worth keeping, so they are removed.
 * Raw media (generated images, Veo clips, stock photos and clips) already lives in brand_media and is not
 * touched here.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any;

export async function archiveContent(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: { from: (table: string) => any },
  scope: (q: Query) => Query,
): Promise<void> {
  const removed = await scope(db.from("content_items").delete()).eq("status", "draft");
  if (removed.error) throw new Error(removed.error.message);
  const archived = await scope(
    db.from("content_items").update({ calendar_hidden: true, enabled: false, autopost: false }),
  ).neq("status", "draft");
  if (archived.error) throw new Error(archived.error.message);
}
