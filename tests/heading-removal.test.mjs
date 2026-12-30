import assert from "node:assert/strict";
import test from "node:test";
import { findTitleRemoval } from "../src/heading-removal.ts";

function remove(source, title = "A page", prefix = "") {
  const range = findTitleRemoval(source, prefix.length, title);
  return range ? source.slice(0, range.from) + source.slice(range.to) : source;
}

test("preserves frontmatter, BOM, line endings, and body bytes", () => {
  const prefix = "\uFEFF---\r\ntitle: Something else\r\n---\r\n";
  const body = "    indented code\r\n\r\n# A page\r\n\r\nLast line  ";
  assert.equal(remove(prefix + "\r\n \t\r\n# A page\r\n\r\n\t\r\n" + body, "A page", prefix), prefix + body);
});

test("removes a top H1 with or without a trailing newline", () => {
  assert.equal(remove("# A page"), "");
  assert.equal(remove("# A page\n## Another heading"), "## Another heading");
  assert.equal(remove("\n\n# A page\n \t"), "");
  assert.equal(remove("\n# A page\r\rBody"), "Body");
});

test("matches a Setext title and ordinary inline formatting", () => {
  assert.equal(remove("**A** page\n======\n\nBody"), "Body");
  assert.equal(remove("# A `page` ###\n\nBody"), "Body");
  assert.equal(remove("# A &amp; B\nBody", "A & B"), "Body");
  assert.equal(remove("# A [page](https://example.com)\nBody"), "Body");
});

test("keeps mismatched, nested, or lower headings and their whitespace", () => {
  for (const source of [
    "\n# a page\n\nBody",
    "# A page!\n\nBody",
    "## A page\n\n# A page\nBody",
    "Body\n\n# A page\n\nMore",
    "%% note %%\n# A page\n\nBody",
    "<!-- comment -->\n# A page\n\nBody",
    "[reference]: /target\n\n# A page\nBody",
    "> # A page\nBody",
    "    # A page\n\nBody",
    "```md\n# A page\n```\n",
    "# A page ^title\nBody",
    "# <span>A page</span>\nBody",
  ]) {
    assert.equal(remove(source), source);
  }
});

test("keeps a matching heading when the inline title is unavailable", () => {
  const source = "# A page\n\nBody";
  assert.equal(remove(source, ""), source);
});
