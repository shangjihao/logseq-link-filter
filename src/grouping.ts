export type FilterMode = "all" | "journal-only" | "non-journal-only";

export const DEFAULT_RECENT_MONTHS = 12;

export interface JournalDate {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  key: number; // YYYYMMDD
}

export interface PageMeta {
  isJournal: boolean;
  journalDate: JournalDate | null;
}

export interface RefItemInput {
  id: number;
  meta: PageMeta;
  isPureTag?: boolean;
}

export type HeaderKind = "section" | "month" | "year" | "tagged";

export interface SectionHeaderSpec {
  kind: HeaderKind;
  text: string;
  year?: number;
  open?: boolean;
}

export interface PlannedRefItem {
  id: number;
  filterHidden: boolean;
  order: number | null;
  headers: SectionHeaderSpec[];
  yearFold: boolean;
  yearHidden: boolean;
}

export interface LayoutOptions {
  mode: FilterMode;
  expandedYears: ReadonlySet<number>;
  taggedExpanded?: boolean;
  now?: Date;
  recentMonths?: number;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export function parseJournalDay(
  journalDay: number | undefined | null
): JournalDate | null {
  if (typeof journalDay !== "number" || !Number.isInteger(journalDay)) {
    return null;
  }
  const year = Math.floor(journalDay / 10000);
  const month = Math.floor((journalDay % 10000) / 100);
  const day = journalDay % 100;
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return { year, month, day, key: journalDay };
}

export function parseJournalDateFromName(pageName: string): JournalDate | null {
  const match = pageName.trim().match(/^(\d{4})[-_/.](\d{1,2})[-_/.](\d{1,2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return { year, month, day, key: year * 10000 + month * 100 + day };
}

export function isRecentJournal(
  date: JournalDate,
  now: Date,
  recentMonths: number = DEFAULT_RECENT_MONTHS
): boolean {
  const months = Math.max(1, Math.floor(recentMonths));
  const cutoff = now.getFullYear() * 12 + now.getMonth() - (months - 1);
  return date.year * 12 + (date.month - 1) >= cutoff;
}

export function formatSectionPages(count: number): string {
  return `Pages · ${count}`;
}

export function formatSectionJournals(count: number): string {
  return `Journals · ${count}`;
}

export function formatSectionTagged(count: number): string {
  return `Tagged Pages · ${count}`;
}

export function formatMonthHead(
  year: number,
  month: number,
  count: number
): string {
  return `${MONTH_NAMES[month - 1]} ${year} · ${count}`;
}

export function formatMonthOnly(month: number): string {
  return MONTH_NAMES[month - 1];
}

export function formatYearHead(year: number, count: number): string {
  return `${year} · ${count}`;
}

interface VisibleEntry {
  input: RefItemInput;
  kind: "page" | "journal" | "tagged";
  date: JournalDate | null;
  recent: boolean;
  bucket: string | null;
}

const KIND_ORDER: Record<VisibleEntry["kind"], number> = {
  page: 0,
  journal: 1,
  tagged: 2,
};

export function planReferenceLayout(
  inputs: readonly RefItemInput[],
  options: LayoutOptions
): PlannedRefItem[] {
  const {
    mode,
    expandedYears,
    taggedExpanded = false,
    now = new Date(),
    recentMonths = DEFAULT_RECENT_MONTHS,
  } = options;

  const resultById = new Map<number, PlannedRefItem>();
  const visible: VisibleEntry[] = [];

  for (const input of inputs) {
    const isJournal = input.meta.isJournal;
    const isPureTag = input.isPureTag === true;
    const allowed =
      mode === "all" ||
      (mode === "journal-only" ? isJournal : !isJournal);

    if (!allowed) {
      resultById.set(input.id, {
        id: input.id,
        filterHidden: true,
        order: null,
        headers: [],
        yearFold: false,
        yearHidden: false,
      });
      continue;
    }

    if (isPureTag) {
      visible.push({
        input,
        kind: "tagged",
        date: null,
        recent: false,
        bucket: null,
      });
    } else if (!isJournal) {
      visible.push({
        input,
        kind: "page",
        date: null,
        recent: false,
        bucket: null,
      });
    } else {
      const date = input.meta.journalDate;
      if (date) {
        const recent = isRecentJournal(date, now, recentMonths);
        visible.push({
          input,
          kind: "journal",
          date,
          recent,
          bucket: recent ? `m${date.year}-${date.month}` : `y${date.year}`,
        });
      } else {
        visible.push({
          input,
          kind: "journal",
          date: null,
          recent: true,
          bucket: null,
        });
      }
    }
  }

  // Sort: Pages first (native order), Journals next (newest first), Tagged Pages last (native order).
  visible.sort((a, b) => {
    if (a.kind !== b.kind) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (a.kind === "page" || a.kind === "tagged") {
      return a.input.id - b.input.id;
    }
    if (a.date && b.date) {
      return b.date.key - a.date.key || a.input.id - b.input.id;
    }
    if (a.date !== b.date) return a.date ? -1 : 1;
    return a.input.id - b.input.id;
  });

  let pageCount = 0;
  let journalCount = 0;
  let taggedCount = 0;
  const bucketCounts = new Map<string, number>();

  for (const entry of visible) {
    if (entry.kind === "page") {
      pageCount += 1;
    } else if (entry.kind === "tagged") {
      taggedCount += 1;
    } else {
      journalCount += 1;
      if (entry.bucket) {
        bucketCounts.set(entry.bucket, (bucketCounts.get(entry.bucket) ?? 0) + 1);
      }
    }
  }

  let prevKind: VisibleEntry["kind"] | null = null;
  let prevBucket: string | null = null;

  for (let i = 0; i < visible.length; i += 1) {
    const entry = visible[i];
    const headers: SectionHeaderSpec[] = [];

    let yearFold = false;
    let yearHidden = false;

    if (entry.kind === "tagged") {
      if (entry.kind !== prevKind) {
        headers.push({
          kind: "tagged",
          text: formatSectionTagged(taggedCount),
          open: taggedExpanded,
        });
        if (!taggedExpanded) {
          yearFold = true;
        }
      } else if (!taggedExpanded) {
        yearHidden = true;
      }
    } else if (entry.kind !== prevKind) {
      headers.push({
        kind: "section",
        text:
          entry.kind === "page"
            ? formatSectionPages(pageCount)
            : formatSectionJournals(journalCount),
      });
    }

    if (entry.kind === "journal" && entry.date && entry.bucket) {
      const yearOpen = expandedYears.has(entry.date.year);

      if (entry.bucket !== prevBucket) {
        const count = bucketCounts.get(entry.bucket) ?? 0;
        if (entry.recent) {
          headers.push({
            kind: "month",
            text: formatMonthHead(entry.date.year, entry.date.month, count),
          });
        } else {
          headers.push({
            kind: "year",
            text: formatYearHead(entry.date.year, count),
            year: entry.date.year,
            open: yearOpen,
          });
          if (!yearOpen) {
            yearFold = true;
          }
        }
      } else if (!entry.recent && !yearOpen) {
        yearHidden = true;
      }

      if (!entry.recent && yearOpen) {
        const prev = i > 0 ? visible[i - 1] : null;
        const sameExpandedMonth =
          prev !== null &&
          prev.kind === "journal" &&
          !prev.recent &&
          prev.date !== null &&
          prev.date.year === entry.date.year &&
          prev.date.month === entry.date.month;

        if (!sameExpandedMonth) {
          headers.push({
            kind: "month",
            text: formatMonthOnly(entry.date.month),
          });
        }
      }
    }

    resultById.set(entry.input.id, {
      id: entry.input.id,
      filterHidden: false,
      order: yearHidden ? null : i + 1,
      headers,
      yearFold,
      yearHidden,
    });

    prevKind = entry.kind;
    prevBucket = entry.bucket;
  }

  return inputs.map((input) => resultById.get(input.id)!);
}
