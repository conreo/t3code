import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { TooltipProvider } from "../ui/tooltip";
import { TimelineMinimap } from "./TimelineMinimap";
import type { TimelineMinimapItem } from "./timelineMinimapItems";

function parseScaleX(element: Element): number {
  const inlineScale = (element as HTMLElement).style.scale;
  const parsed = Number.parseFloat(inlineScale);
  return Number.isFinite(parsed) ? parsed : 0;
}

describe("TimelineMinimap landmarks", () => {
  it("renders variable resting scales by prompt length, marks PR milestones, and never shrinks landmarks on hover", async () => {
    const items: TimelineMinimapItem[] = [
      {
        id: "t-1",
        rowIndex: 0,
        userText: "go",
        assistantText: "Done.",
        promptLength: 2,
        hasPullRequestMilestone: false,
      },
      {
        id: "t-2",
        rowIndex: 2,
        userText: "Check the startup SQLite queries and benchmark them on Linux",
        assistantText: "Profiled SQLite startup.",
        promptLength: 60,
        hasPullRequestMilestone: false,
      },
      {
        id: "t-3",
        rowIndex: 4,
        userText: "yes",
        assistantText: "Opened PR #53638.",
        promptLength: 3,
        hasPullRequestMilestone: true,
      },
      {
        id: "t-4",
        rowIndex: 6,
        userText:
          "Design a comprehensive plan for lazy loading heavy provider SDKs without breaking typechecking, error handling, or cold boot latency across all adapters.",
        assistantText: "Implemented lazy loader.",
        promptLength: 155,
        hasPullRequestMilestone: false,
      },
      {
        id: "t-5",
        rowIndex: 8,
        userText: "ok",
        assistantText: "Verified.",
        promptLength: 2,
        hasPullRequestMilestone: false,
      },
    ];
    const stripMap = new Map<string, HTMLSpanElement>();
    await page.viewport(800, 480);

    await using screen = await render(
      <TooltipProvider>
        <div className="relative h-[420px] w-[720px] bg-background">
          <TimelineMinimap
            atEnd
            currentIndex={4}
            hasPersistentGutter
            hitStrip={{ left: 12, width: 24 }}
            items={items}
            onSelect={vi.fn()}
            onWheel={vi.fn()}
            stripMap={stripMap}
          />
        </div>
      </TooltipProvider>,
    );

    const strips = Array.from(screen.container.querySelectorAll("[data-minimap-strip]"));
    expect(strips).toHaveLength(5);

    const shortScale = parseScaleX(strips[0]!);
    const mediumScale = parseScaleX(strips[1]!);
    const prScale = parseScaleX(strips[2]!);
    const longScale = parseScaleX(strips[3]!);

    expect(shortScale).toBeCloseTo(0.25, 2);
    expect(mediumScale).toBeGreaterThan(shortScale);
    expect(longScale).toBeGreaterThan(mediumScale);
    expect(prScale).toBeCloseTo(0.542, 2);
    expect(strips[2]?.getAttribute("data-has-pr")).toBe("true");
    expect(strips[0]?.getAttribute("data-has-pr")).toBeNull();

    // Hover the first strip (distance 2 from PR strip at index 2): PR strip must not shrink below its resting scale.
    const button = screen.container.querySelector("button[aria-label^='Jump to message']")!;
    const rect = button.getBoundingClientRect();
    button.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        clientX: rect.left + 8,
        clientY: rect.top,
      }),
    );

    await expect.poll(() => parseScaleX(strips[0]!)).toBeCloseTo(1, 2);
    expect(parseScaleX(strips[2]!)).toBeGreaterThanOrEqual(prScale);
  });

  it("preserves PR milestones when long threads collapse turns into grouped buckets", async () => {
    const items: TimelineMinimapItem[] = Array.from({ length: 80 }, (_, index) => ({
      id: `turn-${index}`,
      rowIndex: index * 2,
      userText: index === 30 ? "go" : "short prompt",
      assistantText: "reply",
      promptLength: index === 30 ? 2 : 12,
      hasPullRequestMilestone: index === 30,
    }));
    const stripMap = new Map<string, HTMLSpanElement>();
    await page.viewport(800, 320);

    await using screen = await render(
      <TooltipProvider>
        <div className="relative h-[280px] w-[720px] bg-background">
          <TimelineMinimap
            atEnd
            currentIndex={79}
            hasPersistentGutter
            hitStrip={{ left: 12, width: 24 }}
            items={items}
            onSelect={vi.fn()}
            onWheel={vi.fn()}
            stripMap={stripMap}
          />
        </div>
      </TooltipProvider>,
    );

    const strips = Array.from(screen.container.querySelectorAll("[data-minimap-strip]"));
    expect(strips.length).toBeLessThan(80);
    const prStrips = strips.filter((strip) => strip.getAttribute("data-has-pr") === "true");
    expect(prStrips).toHaveLength(1);
    expect(parseScaleX(prStrips[0]!)).toBeCloseTo(0.542, 2);
  });
});
