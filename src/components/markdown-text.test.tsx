import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownText } from "@/components/markdown-text";

describe("MarkdownText", () => {
  it("shows no raw # or ** marks", () => {
    const html = renderToStaticMarkup(<MarkdownText text={"### 5 Myths\n\n1. **AI Content is Generic**: Many think so.\n2. **Too Expensive**: No.\n\n### Get Started\nReach out!"} />);
    expect(html).not.toContain("###");
    expect(html).not.toContain("**");
    expect(html).toContain("<strong");
    expect(html).toContain("<ol");
  });
});
