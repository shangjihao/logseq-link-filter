import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isRecentJournal,
  parseJournalDateFromName,
  parseJournalDay,
  planReferenceLayout,
  type RefItemInput,
} from "../src/grouping.ts";

function page(id: number): RefItemInput {
  return { id, meta: { isJournal: false, journalDate: null } };
}

function journal(id: number, journalDay: number): RefItemInput {
  return {
    id,
    meta: { isJournal: true, journalDate: parseJournalDay(journalDay) },
  };
}

describe("parseJournalDay & parseJournalDateFromName", () => {
  it("parses valid YYYYMMDD integers", () => {
    assert.deepEqual(parseJournalDay(20261224), {
      year: 2026,
      month: 12,
      day: 24,
      key: 20261224,
    });
  });

  it("rejects invalid journalDay values", () => {
    assert.equal(parseJournalDay(undefined), null);
    assert.equal(parseJournalDay(null), null);
    assert.equal(parseJournalDay(20261301), null);
    assert.equal(parseJournalDay(20260010), null);
    assert.equal(parseJournalDay(9990101), null);
  });

  it("parses common date-formatted page names as fallback", () => {
    assert.deepEqual(parseJournalDateFromName("2026_12_24"), {
      year: 2026,
      month: 12,
      day: 24,
      key: 20261224,
    });
    assert.deepEqual(parseJournalDateFromName("2025-04-05"), {
      year: 2025,
      month: 4,
      day: 5,
      key: 20250405,
    });
    assert.equal(parseJournalDateFromName("History of China"), null);
  });
});

describe("isRecentJournal", () => {
  it("treats the last 12 months inclusive of current month as recent", () => {
    const dec2026 = new Date(2026, 11, 24); // Dec 2026 -> cutoff Jan 2026
    assert.equal(isRecentJournal(parseJournalDay(20261224)!, dec2026), true);
    assert.equal(isRecentJournal(parseJournalDay(20260101)!, dec2026), true);
    assert.equal(isRecentJournal(parseJournalDay(20251231)!, dec2026), false);

    const apr2026 = new Date(2026, 3, 23); // Apr 2026 -> cutoff May 2025
    assert.equal(isRecentJournal(parseJournalDay(20260423)!, apr2026), true);
    assert.equal(isRecentJournal(parseJournalDay(20250501)!, apr2026), true);
    assert.equal(isRecentJournal(parseJournalDay(20250430)!, apr2026), false);
  });
});

describe("planReferenceLayout", () => {
  it("puts Pages first (preserving native order) and Journals after (newest first)", () => {
    const now = new Date(2026, 11, 24); // Dec 2026
    // Logseq typically renders journals before pages
    const inputs: RefItemInput[] = [
      journal(0, 20261201),
      journal(1, 20261224),
      page(2),
      page(3),
    ];

    const planned = planReferenceLayout(inputs, {
      mode: "all",
      expandedYears: new Set(),
      now,
    });

    // Display order: page(2) -> 1, page(3) -> 2, journal(1: Dec 24) -> 3, journal(0: Dec 1) -> 4
    assert.equal(planned[2].order, 1);
    assert.deepEqual(planned[2].headers, [{ kind: "section", text: "Pages · 2" }]);

    assert.equal(planned[3].order, 2);
    assert.deepEqual(planned[3].headers, []);

    assert.equal(planned[1].order, 3);
    assert.deepEqual(planned[1].headers, [
      { kind: "section", text: "Journals · 2" },
      { kind: "month", text: "December 2026 · 2" },
    ]);

    assert.equal(planned[0].order, 4);
    assert.deepEqual(planned[0].headers, []);
  });

  it("folds journals older than 12 months by year and expands them with month subheaders on toggle", () => {
    const now = new Date(2026, 11, 24); // Dec 2026 -> 2026 recent, 2025 & 2024 folded
    const inputs: RefItemInput[] = [
      journal(0, 20261224),
      journal(1, 20251120),
      journal(2, 20251103),
      journal(3, 20250615),
      journal(4, 20240901),
    ];

    // Collapsed by default
    const collapsed = planReferenceLayout(inputs, {
      mode: "all",
      expandedYears: new Set(),
      now,
    });

    // 2026 recent item expanded
    assert.equal(collapsed[0].yearFold, false);
    assert.equal(collapsed[0].yearHidden, false);
    assert.deepEqual(collapsed[0].headers, [
      { kind: "section", text: "Journals · 5" },
      { kind: "month", text: "December 2026 · 1" },
    ]);

    // First 2025 item holds folded year header
    assert.equal(collapsed[1].yearFold, true);
    assert.equal(collapsed[1].yearHidden, false);
    assert.deepEqual(collapsed[1].headers, [
      { kind: "year", text: "2025 · 3", year: 2025, open: false },
    ]);

    // Remaining 2025 items hidden
    assert.equal(collapsed[2].yearFold, false);
    assert.equal(collapsed[2].yearHidden, true);
    assert.equal(collapsed[2].order, null);
    assert.equal(collapsed[3].yearFold, false);
    assert.equal(collapsed[3].yearHidden, true);

    // 2024 folded independently
    assert.equal(collapsed[4].yearFold, true);
    assert.equal(collapsed[4].yearHidden, false);
    assert.deepEqual(collapsed[4].headers, [
      { kind: "year", text: "2024 · 1", year: 2024, open: false },
    ]);

    // Expand 2025 only
    const expanded2025 = planReferenceLayout(inputs, {
      mode: "all",
      expandedYears: new Set([2025]),
      now,
    });

    assert.equal(expanded2025[1].yearFold, false);
    assert.equal(expanded2025[1].yearHidden, false);
    assert.deepEqual(expanded2025[1].headers, [
      { kind: "year", text: "2025 · 3", year: 2025, open: true },
      { kind: "month", text: "November" },
    ]);

    // Same month (Nov 2025) does not repeat month header
    assert.equal(expanded2025[2].yearFold, false);
    assert.equal(expanded2025[2].yearHidden, false);
    assert.deepEqual(expanded2025[2].headers, []);

    // Different month (Jun 2025) gets month subheader
    assert.equal(expanded2025[3].yearFold, false);
    assert.equal(expanded2025[3].yearHidden, false);
    assert.deepEqual(expanded2025[3].headers, [{ kind: "month", text: "June" }]);

    // 2024 stays collapsed
    assert.equal(expanded2025[4].yearFold, true);
  });

  it("handles a split year cleanly when rolling 12 months crosses a calendar year boundary", () => {
    const apr2026 = new Date(2026, 3, 23); // cutoff May 2025
    const inputs: RefItemInput[] = [
      journal(0, 20250510), // recent (May 2025)
      journal(1, 20250420), // older (Apr 2025 -> y2025)
      journal(2, 20250115), // older (Jan 2025 -> y2025)
    ];

    const collapsed = planReferenceLayout(inputs, {
      mode: "all",
      expandedYears: new Set(),
      now: apr2026,
    });

    assert.deepEqual(collapsed[0].headers, [
      { kind: "section", text: "Journals · 3" },
      { kind: "month", text: "May 2025 · 1" },
    ]);
    assert.equal(collapsed[1].yearFold, true);
    assert.deepEqual(collapsed[1].headers, [
      { kind: "year", text: "2025 · 2", year: 2025, open: false },
    ]);
    assert.equal(collapsed[2].yearHidden, true);

    const expanded = planReferenceLayout(inputs, {
      mode: "all",
      expandedYears: new Set([2025]),
      now: apr2026,
    });
    assert.deepEqual(expanded[1].headers, [
      { kind: "year", text: "2025 · 2", year: 2025, open: true },
      { kind: "month", text: "April" },
    ]);
    assert.deepEqual(expanded[2].headers, [{ kind: "month", text: "January" }]);
  });

  it("keeps section header visible when the very first journal is in a collapsed year", () => {
    const now = new Date(2026, 11, 24);
    const inputs: RefItemInput[] = [
      journal(0, 20240801),
      journal(1, 20240501),
    ];

    const planned = planReferenceLayout(inputs, {
      mode: "all",
      expandedYears: new Set(),
      now,
    });

    assert.equal(planned[0].yearFold, true);
    assert.equal(planned[0].yearHidden, false);
    assert.deepEqual(planned[0].headers, [
      { kind: "section", text: "Journals · 2" },
      { kind: "year", text: "2024 · 2", year: 2024, open: false },
    ]);
    assert.equal(planned[1].yearHidden, true);
  });

  it("integrates with journal-only and non-journal-only filter modes", () => {
    const now = new Date(2026, 11, 24);
    const inputs: RefItemInput[] = [
      page(0),
      journal(1, 20261220),
      journal(2, 20240301),
    ];

    const journalsOnly = planReferenceLayout(inputs, {
      mode: "journal-only",
      expandedYears: new Set(),
      now,
    });
    assert.equal(journalsOnly[0].filterHidden, true);
    assert.equal(journalsOnly[1].filterHidden, false);
    assert.equal(journalsOnly[1].order, 1);
    assert.deepEqual(journalsOnly[1].headers, [
      { kind: "section", text: "Journals · 2" },
      { kind: "month", text: "December 2026 · 1" },
    ]);
    assert.equal(journalsOnly[2].yearFold, true);

    const pagesOnly = planReferenceLayout(inputs, {
      mode: "non-journal-only",
      expandedYears: new Set(),
      now,
    });
    assert.equal(pagesOnly[0].filterHidden, false);
    assert.equal(pagesOnly[0].order, 1);
    assert.deepEqual(pagesOnly[0].headers, [{ kind: "section", text: "Pages · 1" }]);
    assert.equal(pagesOnly[1].filterHidden, true);
    assert.equal(pagesOnly[2].filterHidden, true);
  });

  it("places pure-tag pages at the bottom under a collapsed Tagged Pages section and expands on toggle", () => {
    const now = new Date(2026, 11, 24);
    const inputs: RefItemInput[] = [
      { id: 0, meta: { isJournal: false, journalDate: null }, isPureTag: true },
      journal(1, 20261224),
      page(2),
      { id: 3, meta: { isJournal: false, journalDate: null }, isPureTag: true },
    ];

    const collapsed = planReferenceLayout(inputs, {
      mode: "all",
      expandedYears: new Set(),
      now,
    });

    // Order: page(2) -> 1, journal(1) -> 2, tagged(0) -> 3 (folded), tagged(3) -> hidden
    assert.equal(collapsed[2].order, 1);
    assert.deepEqual(collapsed[2].headers, [{ kind: "section", text: "Pages · 1" }]);

    assert.equal(collapsed[1].order, 2);
    assert.deepEqual(collapsed[1].headers, [
      { kind: "section", text: "Journals · 1" },
      { kind: "month", text: "December 2026 · 1" },
    ]);

    assert.equal(collapsed[0].order, 3);
    assert.equal(collapsed[0].yearFold, true);
    assert.equal(collapsed[0].yearHidden, false);
    assert.deepEqual(collapsed[0].headers, [
      { kind: "tagged", text: "Tagged Pages · 2", open: false },
    ]);

    assert.equal(collapsed[3].order, null);
    assert.equal(collapsed[3].yearFold, false);
    assert.equal(collapsed[3].yearHidden, true);

    const expanded = planReferenceLayout(inputs, {
      mode: "all",
      expandedYears: new Set(),
      taggedExpanded: true,
      now,
    });

    assert.equal(expanded[0].order, 3);
    assert.equal(expanded[0].yearFold, false);
    assert.equal(expanded[0].yearHidden, false);
    assert.deepEqual(expanded[0].headers, [
      { kind: "tagged", text: "Tagged Pages · 2", open: true },
    ]);
    assert.equal(expanded[3].order, 4);
    assert.equal(expanded[3].yearHidden, false);

    // In journal-only mode, non-journal pure-tag pages are filtered out
    const journalsOnly = planReferenceLayout(inputs, {
      mode: "journal-only",
      expandedYears: new Set(),
      now,
    });
    assert.equal(journalsOnly[0].filterHidden, true);
    assert.equal(journalsOnly[3].filterHidden, true);
  });
});
