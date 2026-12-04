import { Globe } from "lucide-react";

/** Which network a content type is published on. Round logos live in /public/platforms. */
const BY_TYPE: Record<string, { name: string; img?: string }> = {
  linkedin_post: { name: "LinkedIn", img: "linkedin" },
  instagram_post: { name: "Instagram", img: "instagram" },
  instagram_reel: { name: "Instagram Reel", img: "instagram" },
  facebook_post: { name: "Facebook", img: "facebook" },
  twitter_post: { name: "X (Twitter)", img: "twitter" },
  youtube_short: { name: "YouTube Short", img: "youtube" },
  product_service_video: { name: "YouTube video", img: "youtube" },
  tiktok_video: { name: "TikTok", img: "tiktok" },
  pinterest: { name: "Pinterest", img: "pinterest" },
  blog: { name: "Blog" },
  carousel: { name: "Carousel", img: "instagram" },
};

/** The logo of the network a piece goes to. Hover shows its name and posting time. */
export function PlatformIcon({ type, time, size = 20 }: { type: string; time?: string | null; size?: number }) {
  const p = BY_TYPE[type];
  if (!p) return <span className="text-[11px] text-muted-foreground">{time ?? ""}</span>;
  const label = `${p.name}${time ? ` · ${time}` : ""}`;
  return (
    <span title={label} aria-label={label} role="img" className="inline-flex flex-none items-center">
      {p.img ? (
        <img src={`/platforms/${p.img}.png`} alt="" width={size} height={size} className="rounded-full" style={{ width: size, height: size }} />
      ) : (
        <span className="inline-flex items-center justify-center rounded-full bg-slate-500" style={{ width: size, height: size }}>
          <Globe className="text-white" style={{ width: size * 0.62, height: size * 0.62 }} />
        </span>
      )}
    </span>
  );
}

/** Logo from a platform name as stored on a card (e.g. "LinkedIn", "x", "instagram_reel"). */
export function PlatformLogo({ name, size = 20 }: { name: string; size?: number }) {
  const n = name.toLowerCase();
  if (BY_TYPE[n]) return <PlatformIcon type={n} size={size} />;
  const key = n.includes("linkedin") ? "linkedin_post"
    : n.includes("instagram") ? "instagram_post"
    : n.includes("facebook") ? "facebook_post"
    : n.includes("twitter") || n === "x" ? "twitter_post"
    : n.includes("youtube") ? "youtube_short"
    : n.includes("tiktok") ? "tiktok_video"
    : n.includes("pinterest") ? "pinterest"
    : "blog";
  return <PlatformIcon type={key} size={size} />;
}
