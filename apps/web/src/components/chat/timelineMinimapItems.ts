import {
  assistantCitationsToPlainText,
  collectAssistantCitations,
  splitsSurrogatePair,
} from "@t3tools/shared/assistantCitations";
import { GITHUB_ALERT_MARKER } from "@t3tools/shared/markdownGithubAlerts";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import type { Nodes } from "hast";

import { resolveT3McpToolDefinition } from "@t3tools/shared/t3McpToolPresentation";
import { renderCodexDirectivesForCopy } from "~/markdown/markdownText";
import { markdownTree } from "~/markdown/wordsHast";
import type { TimelineEntry, WorkLogEntry } from "~/session-logic";

import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

/** Resting scaleX bounds on the 24px (w-6) minimap strip: 6px to 13px, inside the 14px minimum hit strip. */
export const TIMELINE_MINIMAP_REST_SCALE_MIN = 0.25;
export const TIMELINE_MINIMAP_REST_SCALE_MAX = 0.542;

const PROMPT_LENGTH_SAMPLE_CHARS = 2_048;
const PR_MILESTONE_ACTIONS = new Set(["link-pr", "create-pr", "update-pr", "merge-pr"]);

export interface TimelineMinimapItem {
  readonly id: string;
  readonly rowIndex: number;
  readonly userText: string | null;
  readonly assistantText: string | null;
  readonly promptLength?: number;
  readonly hasPullRequestMilestone?: boolean;
}

export function resolveTimelineMinimapPromptLength(userText: string | null): number {
  if (userText === null || userText.length === 0) return 0;
  const sample =
    userText.length <= PROMPT_LENGTH_SAMPLE_CHARS
      ? userText
      : userText.slice(
          0,
          splitsSurrogatePair(userText, PROMPT_LENGTH_SAMPLE_CHARS)
            ? PROMPT_LENGTH_SAMPLE_CHARS - 1
            : PROMPT_LENGTH_SAMPLE_CHARS,
        );
  const plain = assistantCitationsToPlainText(
    replaceComposerContextReferences(sample, (reference) => reference.label),
  )
    .replace(/\s+/g, " ")
    .trim();
  return plain.length;
}

export function resolveTimelineMinimapRestScale(input: {
  readonly promptLength: number;
  readonly hasPullRequestMilestone: boolean;
}): number {
  if (input.hasPullRequestMilestone) {
    return TIMELINE_MINIMAP_REST_SCALE_MAX;
  }
  if (input.promptLength <= 0) {
    return TIMELINE_MINIMAP_REST_SCALE_MIN;
  }
  const normalized = Math.max(0, Math.min(1, (Math.log2(Math.max(2, input.promptLength)) - 1) / 7));
  return (
    TIMELINE_MINIMAP_REST_SCALE_MIN +
    normalized * (TIMELINE_MINIMAP_REST_SCALE_MAX - TIMELINE_MINIMAP_REST_SCALE_MIN)
  );
}

function isPullRequestMilestoneWorkEntry(entry: WorkLogEntry): boolean {
  if (entry.toolLifecycleStatus === "failed" || entry.toolLifecycleStatus === "declined") {
    return false;
  }
  const candidates: Array<string | null | undefined> = [entry.toolTitle, entry.label];
  if (entry.structuredPayload?.type === "dynamic_tool") {
    candidates.push(entry.structuredPayload.toolName);
  }
  for (const name of candidates) {
    const action = resolveT3McpToolDefinition(name)?.summaryAction ?? null;
    if (action !== null && PR_MILESTONE_ACTIONS.has(action)) {
      return true;
    }
  }
  return false;
}

function collectPullRequestMilestoneMessageIds(
  timelineEntries: ReadonlyArray<TimelineEntry> | undefined,
): ReadonlySet<string> | null {
  if (timelineEntries === undefined) return null;
  const ids = new Set<string>();
  let currentUserEntryId: string | null = null;
  for (const entry of timelineEntries) {
    if (entry.kind === "message" && entry.message.role === "user") {
      currentUserEntryId = entry.id;
      continue;
    }
    if (
      currentUserEntryId !== null &&
      entry.kind === "work" &&
      isPullRequestMilestoneWorkEntry(entry.entry)
    ) {
      ids.add(currentUserEntryId);
    }
  }
  return ids;
}

function resolveTurnHasPullRequestMilestoneInRows(
  rows: ReadonlyArray<MessagesTimelineRow>,
  userRowIndex: number,
): boolean {
  for (let index = userRowIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind === "message" && row.message.role === "user") {
      break;
    }
    if (row?.kind === "work") {
      if (row.groupedEntries.some(isPullRequestMilestoneWorkEntry)) return true;
    } else if (row?.kind === "work-live") {
      if (
        isPullRequestMilestoneWorkEntry(row.entry) ||
        row.groupedEntries.some(isPullRequestMilestoneWorkEntry)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function deriveTimelineMinimapItems(
  rows: ReadonlyArray<MessagesTimelineRow>,
  timelineEntries?: ReadonlyArray<TimelineEntry>,
): TimelineMinimapItem[] {
  const milestoneMessageIds = collectPullRequestMilestoneMessageIds(timelineEntries);
  const items: TimelineMinimapItem[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind !== "message" || row.message.role !== "user") {
      continue;
    }
    const userText = isAttachmentOnlyBootstrapPrompt(row.message.text) ? "" : row.message.text;
    items.push({
      id: row.id,
      rowIndex: index,
      userText,
      assistantText: resolveFinalAssistantTextForTurn(rows, index),
      promptLength: resolveTimelineMinimapPromptLength(userText),
      hasPullRequestMilestone:
        milestoneMessageIds !== null
          ? milestoneMessageIds.has(row.id)
          : resolveTurnHasPullRequestMilestoneInRows(rows, index),
    });
  }
  return items;
}

function resolveFinalAssistantTextForTurn(
  rows: ReadonlyArray<MessagesTimelineRow>,
  userRowIndex: number,
) {
  let finalAssistantText: string | null = null;
  for (let index = userRowIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind !== "message") {
      continue;
    }
    if (row.message.role === "user") {
      break;
    }
    if (row.message.role === "assistant" && /\S/.test(row.message.text)) {
      finalAssistantText = row.message.text;
    }
  }
  return finalAssistantText;
}

// Elements whose children run together; every other element is separated by a space.
// A tight list item holds its text bare, without the paragraph a loose one wraps it in.
const INLINE_PARENTS = new Set([
  "p",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "td",
  "th",
  "em",
  "strong",
  "del",
  "a",
  "code",
  "span",
  "sup",
  "sub",
  // Inline raw HTML the chat keeps.
  "b",
  "i",
  "s",
  "strike",
  "ins",
  "kbd",
  "q",
  "samp",
  "tt",
  "var",
]);

function markdownNodeText(node: Nodes): string {
  if (node.type === "text") return node.value;
  if (node.type === "element" && node.tagName === "br") return " ";
  if (node.type === "element" && node.tagName === "img") return String(node.properties.alt ?? "");
  if (node.type !== "element" && node.type !== "root") return "";
  // Footnote markers and the footnote list are not part of the message's prose.
  if (
    node.type === "element" &&
    (node.properties.dataFootnotes !== undefined || node.properties.dataFootnoteRef !== undefined)
  )
    return "";
  if (node.type === "element" && node.tagName === "blockquote") {
    // A GitHub alert's marker shows as the callout's label, as wordsHast reads it, not as text.
    const paragraph = node.children.find((child) => child.type === "element");
    const first = paragraph?.type === "element" && paragraph.tagName === "p" ? paragraph : null;
    const opening = first?.children[0];
    const alert = opening?.type === "text" ? GITHUB_ALERT_MARKER.exec(opening.value) : null;
    if (
      opening?.type === "text" &&
      alert &&
      (alert[0].endsWith("\n") || first?.children.length === 1)
    ) {
      opening.value = opening.value.slice(alert[0].length);
    }
  }
  const separator = node.type === "element" && INLINE_PARENTS.has(node.tagName) ? "" : " ";
  const text = node.children.map(markdownNodeText).join(separator);
  // A thread autolink's only text is its URL.
  return node.type === "element" && node.tagName === "a" && parseThreadLinkHref(text) !== null
    ? "a thread"
    : text;
}

/** Markdown as one line of the text it renders, without markup or link targets. */
export function markdownPlainText(
  markdown: string,
  options?: { escapeHtml?: boolean; singleTilde?: boolean },
): string {
  return markdownNodeText(markdownTree(renderCodexDirectivesForCopy(markdown), options))
    .replace(/\s+/g, " ")
    .trim();
}

// The tooltip shows a few lines; bound parsing work for long messages and streaming responses.
function markdownMinimapPreview(
  markdown: string | null,
  options?: { escapeHtml?: boolean; singleTilde?: boolean },
) {
  if (markdown === null) return null;
  const compact = markdownPlainText(
    markdown.slice(0, splitsSurrogatePair(markdown, 1_500) ? 1_499 : 1_500),
    options,
  );
  return compact.length > 0 ? compact : null;
}

// Quote and chip text is literal, so Markdown sees each as a character the message lacks.
function userMessagePreview(text: string) {
  const hidden = new Map<string, string>();
  let code = 0xe000;
  const hide = (literal: string) => {
    while (text.includes(String.fromCharCode(code))) code += 1;
    hidden.set(String.fromCharCode(code), literal.replace(/\s+/g, " ").trim());
    return String.fromCharCode(code++);
  };
  let markdown = replaceComposerContextReferences(text, (reference) => hide(reference.label));
  for (const { source } of collectAssistantCitations(markdown))
    markdown = markdown.replace(source, () => hide(assistantCitationsToPlainText(source)));
  const preview = markdownMinimapPreview(markdown, { escapeHtml: true, singleTilde: false });
  const line = preview?.replace(/[\uE000-\uF8FF]/g, (token) => hidden.get(token) ?? token);
  return line ? line.slice(0, splitsSurrogatePair(line, 1_500) ? 1_499 : 1_500) : null;
}

export function resolveTimelineMinimapPreview(
  item: TimelineMinimapItem | null,
): TimelineMinimapItem | null {
  return item === null
    ? null
    : {
        ...item,
        userText: item.userText === null ? null : userMessagePreview(item.userText),
        assistantText: markdownMinimapPreview(item.assistantText),
      };
}
