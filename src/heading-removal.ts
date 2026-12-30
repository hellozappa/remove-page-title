import MarkdownIt from "markdown-it";

const markdown = new MarkdownIt({ html: true });
const blankLine = /^[\t ]*(?:\r\n|\n|\r)?$/;

export interface RemovalRange {
  from: number;
  to: number;
  headingFrom: number;
  headingTo: number;
}

export function findTitleRemoval(
  source: string,
  bodyStart: number,
  inlineTitle: string,
): RemovalRange | null {
  if (!inlineTitle.trim()) return null;

  const body = source.slice(bodyStart);
  const lines = body.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g) ?? [];
  const first = lines.findIndex((line) => !blankLine.test(line));
  if (first < 0) return null;

  const [heading, inline] = markdown.parse(lines.slice(first).join(""), {});
  if (heading?.type !== "heading_open" || heading.tag !== "h1" || heading.map?.[0] !== 0) {
    return null;
  }
  if (!inline?.children) return null;

  // Obsidian can interpret these differently from CommonMark. Leave them intact.
  if (/\[\[|\[\^|%%|==|\$[^$]+\$|(?:^|\s)\^[-\w]+\s*$/.test(inline.content)) return null;

  const text: string[] = [];
  for (const child of inline.children) {
    switch (child.type) {
      case "text":
      case "code_inline":
        text.push(child.content);
        break;
      case "softbreak":
      case "hardbreak":
        text.push(" ");
        break;
      case "em_open":
      case "em_close":
      case "strong_open":
      case "strong_close":
      case "s_open":
      case "s_close":
      case "link_open":
      case "link_close":
        break;
      default:
        return null;
    }
  }
  if (text.join("") !== inlineTitle) return null;

  const headingEnd = first + heading.map[1];
  let end = headingEnd;
  while (end < lines.length && blankLine.test(lines[end])) end++;

  return {
    from: bodyStart,
    to: bodyStart + lines.slice(0, end).join("").length,
    headingFrom: bodyStart + lines.slice(0, first).join("").length,
    headingTo: bodyStart + lines.slice(0, headingEnd).join("").replace(/(?:\r\n|\r|\n)$/, "").length,
  };
}
