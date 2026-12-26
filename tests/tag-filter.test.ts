import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  getTargetPageNames,
  isPureTagBlock,
  isPureTagReference,
  buildPureTagPageSet,
  shouldShowReference,
} from "../src/tag-filter.ts";

describe("getTargetPageNames", () => {
  it("normalizes page name and array aliases to lowercase", () => {
    const names = getTargetPageNames("Project Alpha", ["PA", "alpha-alias"]);
    assert.deepEqual(names, new Set(["project alpha", "pa", "alpha-alias"]));
  });

  it("handles comma-separated string aliases and bracketed aliases", () => {
    const names = getTargetPageNames("Logseq", "[[LS]], log-seq");
    assert.deepEqual(names, new Set(["logseq", "ls", "log-seq"]));
  });

  it("handles missing aliases", () => {
    const names = getTargetPageNames("Notes");
    assert.deepEqual(names, new Set(["notes"]));
  });
});

describe("isPureTagBlock", () => {
  const target = getTargetPageNames("Page A", ["PA"]);

  it("returns true for markdown tags:: [[Page A]] property block", () => {
    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: [[Page A]]",
          properties: { tags: ["Page A"] },
          "preBlock?": true,
        },
        target
      ),
      true
    );
  });

  it("returns true for multiple tags, case-insensitive, bracketless, and #tag", () => {
    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: [[other]], [[page a]]\nauthor:: Alice",
          properties: { tags: ["other", "page a"], author: "Alice" },
          "preBlock?": true,
        },
        target
      ),
      true
    );

    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: Page A, Other",
          "preBlock?": true,
        },
        target
      ),
      true
    );

    const hashTarget = getTargetPageNames("Page-A");
    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: #Page-A",
          "preBlock?": true,
        },
        hashTarget
      ),
      true
    );

    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: [[Other]] [[Page A]]",
          "preBlock?": true,
        },
        target
      ),
      true
    );

    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: #Other #Page-A",
          "preBlock?": true,
        },
        hashTarget
      ),
      true
    );
  });

  it("returns false for block-level tags:: (non-pre-block or block with children)", () => {
    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: [[Page A]]",
          properties: { tags: ["Page A"] },
          "preBlock?": false,
        },
        target
      ),
      false
    );

    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: [[Page A]]",
          properties: { tags: ["Page A"] },
        },
        target
      ),
      false
    );

    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: [[Page A]]",
          properties: { tags: ["Page A"] },
          "preBlock?": true,
          children: [{ content: "child note" }],
        },
        target
      ),
      false
    );
  });

  it("returns true when tag matches an alias of the target page", () => {
    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: [[PA]]",
          properties: { tags: ["PA"] },
          "preBlock?": true,
        },
        target
      ),
      true
    );
  });

  it("returns true for org-mode :PROPERTIES: drawer with :tags:", () => {
    assert.equal(
      isPureTagBlock(
        {
          content: ":PROPERTIES:\n:tags: [[Page A]]\n:author: Bob\n:END:",
          properties: { tags: ["Page A"], author: "Bob" },
          "pre-block?": true,
        },
        target
      ),
      true
    );
  });

  it("returns false when another property in the same block also references the target", () => {
    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: [[Page A]]\nrelated:: [[Page A]]",
          properties: { tags: ["Page A"], related: ["Page A"] },
          "preBlock?": true,
        },
        target
      ),
      false
    );
  });

  it("returns false when prose is mixed with tags:: in a non-property block", () => {
    assert.equal(
      isPureTagBlock(
        {
          content: "Some discussion about [[Page A]]\ntags:: [[Page A]]",
          properties: { tags: ["Page A"] },
        },
        target
      ),
      false
    );
  });

  it("returns false when block does not tag the target page", () => {
    assert.equal(
      isPureTagBlock(
        {
          content: "tags:: [[Other Page]]",
          properties: { tags: ["Other Page"] },
          "preBlock?": true,
        },
        target
      ),
      false
    );
  });
});

describe("isPureTagReference", () => {
  const target = getTargetPageNames("Page A");

  it("returns true when all referencing blocks are pure tag blocks", () => {
    assert.equal(
      isPureTagReference(
        [
          {
            content: "tags:: [[Page A]]",
            properties: { tags: ["Page A"] },
            "preBlock?": true,
          },
        ],
        target
      ),
      true
    );
  });

  it("returns false when page has both tags:: and a body reference block", () => {
    assert.equal(
      isPureTagReference(
        [
          {
            content: "tags:: [[Page A]]",
            properties: { tags: ["Page A"] },
            "preBlock?": true,
          },
          {
            content: "See details in [[Page A]]",
          },
        ],
        target
      ),
      false
    );
  });

  it("returns false when blocks array is empty", () => {
    assert.equal(isPureTagReference([], target), false);
  });
});

describe("buildPureTagPageSet", () => {
  const target = getTargetPageNames("Page A");

  it("collects lowercased name and originalName for pure-tag pages only", () => {
    const result = buildPureTagPageSet(
      [
        [
          { name: "page b", originalName: "Page B" },
          [
            {
              content: "tags:: [[Page A]]",
              properties: { tags: ["Page A"] },
              "preBlock?": true,
            },
          ],
        ],
        [
          { name: "page c", originalName: "Page C" },
          [
            {
              content: "tags:: [[Page A]]",
              properties: { tags: ["Page A"] },
              "preBlock?": true,
            },
            {
              content: "Mentioning [[Page A]] in body",
            },
          ],
        ],
      ],
      target
    );

    assert.equal(result.has("page b"), true);
    assert.equal(result.has("page c"), false);
  });

  it("returns empty set for null or undefined linkedRefs", () => {
    assert.equal(buildPureTagPageSet(null, target).size, 0);
    assert.equal(buildPureTagPageSet(undefined, target).size, 0);
  });
});

describe("shouldShowReference", () => {
  it("hides pure-tag items across modes when hideTagged is true", () => {
    assert.equal(
      shouldShowReference({
        mode: "all",
        hideTagged: true,
        isJournal: false,
        isPureTag: true,
      }),
      false
    );
    assert.equal(
      shouldShowReference({
        mode: "non-journal-only",
        hideTagged: true,
        isJournal: false,
        isPureTag: true,
      }),
      false
    );
    assert.equal(
      shouldShowReference({
        mode: "journal-only",
        hideTagged: true,
        isJournal: true,
        isPureTag: true,
      }),
      false
    );
  });

  it("shows pure-tag items according to mode when hideTagged is false", () => {
    assert.equal(
      shouldShowReference({
        mode: "all",
        hideTagged: false,
        isJournal: false,
        isPureTag: true,
      }),
      true
    );
    assert.equal(
      shouldShowReference({
        mode: "non-journal-only",
        hideTagged: false,
        isJournal: false,
        isPureTag: true,
      }),
      true
    );
    assert.equal(
      shouldShowReference({
        mode: "journal-only",
        hideTagged: false,
        isJournal: false,
        isPureTag: true,
      }),
      false
    );
  });

  it("preserves normal journal/page filtering for non-pure-tag items", () => {
    assert.equal(
      shouldShowReference({
        mode: "all",
        hideTagged: true,
        isJournal: true,
        isPureTag: false,
      }),
      true
    );
    assert.equal(
      shouldShowReference({
        mode: "journal-only",
        hideTagged: true,
        isJournal: true,
        isPureTag: false,
      }),
      true
    );
    assert.equal(
      shouldShowReference({
        mode: "journal-only",
        hideTagged: true,
        isJournal: false,
        isPureTag: false,
      }),
      false
    );
    assert.equal(
      shouldShowReference({
        mode: "non-journal-only",
        hideTagged: true,
        isJournal: false,
        isPureTag: false,
      }),
      true
    );
  });
});
