import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  formatComposerContextReference,
  toComposerContextId,
} from "@t3tools/shared/composerContextReferences";

import {
  deriveTimelineMinimapItems,
  resolveTimelineMinimapPreview,
  resolveTimelineMinimapPromptLength,
  resolveTimelineMinimapRestScale,
  TIMELINE_MINIMAP_REST_SCALE_MAX,
  TIMELINE_MINIMAP_REST_SCALE_MIN,
} from "./timelineMinimapItems";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import type { TimelineEntry } from "~/session-logic";

describe("resolveTimelineMinimapPreview", () => {
  it("previews a quote, a context chip and a file link in the user's message as their text", () => {
    const quote = serializeAssistantCitation({
      version: 1,
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("assistant-1"),
      text: "Array[int](0) misses on a cold start.",
      start: 0,
      end: 37,
      prefix: "",
      suffix: "",
      comment: "why *twice*?",
    });
    const file = formatComposerContextReference({
      kind: "file",
      contextId: toComposerContextId("init"),
      label: "__init__.py",
    });
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: `${quote}\nWhere do ${file} and [math.ts](src/math.ts) cover this **now**?`,
      assistantText: null,
    });
    expect(preview?.userText).toBe(
      "Array[int](0) misses on a cold start. Comment: why *twice*? Where do __init__.py and math.ts cover this now?",
    );
  });
  it("keeps single tildes as the user message bubble shows them", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: "Deploy takes 2~3 days, review 4~5 days",
      assistantText: null,
    });
    expect(preview?.userText).toBe("Deploy takes 2~3 days, review 4~5 days");
  });
  it("leaves out a GitHub alert marker the message shows as the callout's label", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: "> [!NOTE]\n> Run the tests first.",
      assistantText: "Done.\n\n> [!warning]\n> The cache is cold.\n\n> [!TIP] Keep this.",
    });
    expect(preview?.userText).toBe("Run the tests first.");
    expect(preview?.assistantText).toBe("Done. The cache is cold. [!TIP] Keep this.");
  });
  it("runs the text inside inline HTML together, as the reply shows it", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText: "Press <kbd><kbd>Ctrl</kbd>+<kbd>C</kbd></kbd>, then <b>`vp test`.</b>",
    });
    expect(preview?.assistantText).toBe("Press Ctrl+C, then vp test.");
  });
  it("previews Codex citations, follow-ups and templates as the chip and label they show", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText:
        'Is <div class="x"> in :codex-file-citation{path="/repo/src/app.ts" line_range_start="12"} or `:codex-file-citation{path="/a.ts"}`?',
      assistantText:
        'See :codex-file-citation{path="/repo/src/app.ts" line_range_start="12"} and :codex-followup[**run** `vp test`]{prompt="Run the tests"}.\n\n::artifact-template{skill_name="artifact-template-hello-world" skill_directory="/skills/hello" display_name="Hello World" artifact_kind="document"}',
    });
    expect(preview?.userText).toBe(
      'Is <div class="x"> in app.ts or :codex-file-citation{path="/a.ts"}?',
    );
    expect(preview?.assistantText).toBe(
      "See app.ts and run vp test. Hello World (Document template)",
    );
  });
});

describe("timeline minimap landmarks", () => {
  it("measures prompt length using plain labels rather than serialized citation or chip markup", () => {
    const fileChip = formatComposerContextReference({
      kind: "file",
      contextId: toComposerContextId("readme"),
      label: "README.md",
    });
    const length = resolveTimelineMinimapPromptLength(`Check ${fileChip}`);
    expect(length).toBe("Check README.md".length);
  });

  it("scales resting width monotonically with prompt length and elevates PR milestones", () => {
    const shortScale = resolveTimelineMinimapRestScale({
      promptLength: 2,
      hasPullRequestMilestone: false,
    });
    const mediumScale = resolveTimelineMinimapRestScale({
      promptLength: 40,
      hasPullRequestMilestone: false,
    });
    const longScale = resolveTimelineMinimapRestScale({
      promptLength: 400,
      hasPullRequestMilestone: false,
    });
    const prScale = resolveTimelineMinimapRestScale({
      promptLength: 2,
      hasPullRequestMilestone: true,
    });

    expect(shortScale).toBe(TIMELINE_MINIMAP_REST_SCALE_MIN);
    expect(mediumScale).toBeGreaterThan(shortScale);
    expect(longScale).toBeGreaterThan(mediumScale);
    expect(longScale).toBeLessThanOrEqual(TIMELINE_MINIMAP_REST_SCALE_MAX);
    expect(prScale).toBe(TIMELINE_MINIMAP_REST_SCALE_MAX);
  });

  it("flags PR creation/linking milestones from timelineEntries even when work rows are folded", () => {
    const userMessage1 = {
      id: MessageId.make("user-1"),
      role: "user" as const,
      text: "check PR",
      runId: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      streaming: false,
    };
    const userMessage2 = {
      id: MessageId.make("user-2"),
      role: "user" as const,
      text: "go",
      runId: null,
      createdAt: "2026-01-01T00:01:00.000Z",
      updatedAt: "2026-01-01T00:01:00.000Z",
      streaming: false,
    };
    const rows: MessagesTimelineRow[] = [
      {
        kind: "message",
        id: "user-1",
        createdAt: "2026-01-01T00:00:00.000Z",
        message: userMessage1,
        showAssistantMeta: false,
        showAssistantCopyButton: false,
        assistantCopyStreaming: false,
      },
      {
        kind: "message",
        id: "user-2",
        createdAt: "2026-01-01T00:01:00.000Z",
        message: userMessage2,
        showAssistantMeta: false,
        showAssistantCopyButton: false,
        assistantCopyStreaming: false,
      },
    ];
    const timelineEntries: TimelineEntry[] = [
      {
        kind: "message",
        id: "user-1",
        createdAt: "2026-01-01T00:00:00.000Z",
        message: userMessage1,
      },
      {
        kind: "work",
        id: "work-read",
        createdAt: "2026-01-01T00:00:05.000Z",
        entry: {
          id: "work-read",
          createdAt: "2026-01-01T00:00:05.000Z",
          label: "pull_request_read",
          toolTitle: "pull_request_read",
          tone: "tool",
          toolLifecycleStatus: "completed",
        },
      },
      {
        kind: "message",
        id: "user-2",
        createdAt: "2026-01-01T00:01:00.000Z",
        message: userMessage2,
      },
      {
        kind: "work",
        id: "work-create",
        createdAt: "2026-01-01T00:01:05.000Z",
        entry: {
          id: "work-create",
          createdAt: "2026-01-01T00:01:05.000Z",
          label: "link_pull_request",
          toolTitle: "link_pull_request",
          tone: "tool",
          toolLifecycleStatus: "completed",
        },
      },
    ];

    const items = deriveTimelineMinimapItems(rows, timelineEntries);
    expect(items).toHaveLength(2);
    expect(items[0]?.hasPullRequestMilestone).toBe(false);
    expect(items[0]?.promptLength).toBe("check PR".length);
    expect(items[1]?.hasPullRequestMilestone).toBe(true);
    expect(items[1]?.promptLength).toBe(2);
  });
});
