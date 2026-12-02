import { useMemo } from "react";
import type { ReactNode } from "react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import { toMarkdownNoteRefLinks } from "../lib/noteRefs";
import { NoteRefBadge } from "./NoteRefBadge";

// Intercepts the fake "noteref:" links toMarkdownNoteRefLinks produces and
// renders a NoteRefBadge instead of a real anchor; anything else (a normal
// markdown link) renders as usual. Defined once at module scope so the
// `components` prop identity stays stable across renders.
function NoteRefAwareLink({ href, children }: { href?: string; children?: ReactNode }) {
  if (href?.startsWith("noteref:")) {
    return <NoteRefBadge shortRef={href.slice("noteref:".length)} />;
  }
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

const noteMarkdownComponents = { a: NoteRefAwareLink };

// For print: note refs become plain "@REF" text (no interactive badge) and
// links keep their text without needing a click target.
function PlainRefLink({ href, children }: { href?: string; children?: ReactNode }) {
  if (href?.startsWith("noteref:")) return <span>@{href.slice("noteref:".length)}</span>;
  return <a href={href}>{children}</a>;
}

const plainMarkdownComponents = { a: PlainRefLink };

// react-markdown's default URL sanitizer strips any protocol it doesn't
// recognize (http/https/mailto/tel), which silently rewrites our "noteref:"
// links to an empty href -- pass those through untouched and sanitize
// everything else as usual.
function noteMarkdownUrlTransform(url: string): string {
  return url.startsWith("noteref:") ? url : defaultUrlTransform(url);
}

// Minimal slice of the hast tree react-markdown hands to rehype plugins.
interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

// A rehype plugin that wraps every case-insensitive occurrence of any term in
// a <mark>, by splitting the Markdown's text nodes.
function rehypeHighlight(terms: string[]) {
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(${escaped.join("|")})`, "gi");

  function highlightChildren(node: HastNode) {
    if (!node.children) return;
    node.children = node.children.flatMap((child): HastNode[] => {
      if (child.type === "element") {
        highlightChildren(child);
        return [child];
      }
      if (child.type !== "text" || !child.value) return [child];
      const parts = child.value.split(pattern);
      if (parts.length === 1) return [child];
      // split() with one capture group puts the matches at the odd indexes.
      return parts
        .map((part, i): HastNode | null =>
          part === ""
            ? null
            : i % 2 === 1
              ? {
                  type: "element",
                  tagName: "mark",
                  properties: { className: ["rounded-sm", "bg-yellow-200", "text-slate-900"] },
                  children: [{ type: "text", value: part }],
                }
              : { type: "text", value: part },
        )
        .filter((n): n is HastNode => n !== null);
    });
  }

  return () => (tree: HastNode) => highlightChildren(tree);
}

export function NoteMarkdown({
  text,
  plainRefs = false,
  highlight,
}: {
  text: string;
  plainRefs?: boolean;
  // Search terms to mark in the rendered text (case-insensitive).
  highlight?: string[];
}) {
  const highlightKey = highlight?.join("\u0000") ?? "";
  const rehypePlugins = useMemo(
    () => (highlightKey ? [rehypeHighlight(highlightKey.split("\u0000"))] : []),
    [highlightKey],
  );
  return (
    <Markdown
      rehypePlugins={rehypePlugins}
      components={plainRefs ? plainMarkdownComponents : noteMarkdownComponents}
      urlTransform={noteMarkdownUrlTransform}
    >
      {toMarkdownNoteRefLinks(text)}
    </Markdown>
  );
}
