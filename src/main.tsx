import "@logseq/libs";
import { logseq as PL } from "../package.json";
import {
  type FilterMode,
  type PageMeta,
  type PlannedRefItem,
  type RefItemInput,
  type SectionHeaderSpec,
  parseJournalDateFromName,
  parseJournalDay,
  planReferenceLayout,
} from "./grouping";
import {
  type RefBlockLike,
  type RefPageLike,
  buildPureTagPageSet,
  getTargetPageNames,
} from "./tag-filter";

const pluginId = PL.id;

const FILTER_BAR_CLASS = `${pluginId}-filter-bar`;
const BTN_CLASS = "link-filter-btn";

const HEADS_CLASS = "lf-heads";
const HEAD_CLASS = "lf-head";
const HEAD_SEC_CLASS = "lf-head-sec";
const HEAD_SEC_FIRST_CLASS = "lf-head-sec-first";
const HEAD_MONTH_CLASS = "lf-head-month";
const HEAD_YEAR_CLASS = "lf-head-year";
const HEAD_TAGGED_CLASS = "lf-head-tagged";
const FILTER_HIDDEN_CLASS = "lf-filter-hidden";
const YEAR_FOLD_CLASS = "lf-year-fold";
const YEAR_HIDDEN_CLASS = "lf-year-hidden";

let currentMode: FilterMode = "all";
let observer: MutationObserver | null = null;
let delegateHandler: ((e: MouseEvent) => void) | null = null;

const pageMetaCache = new Map<string, PageMeta>();
const pureTagCache = new Map<string, { pages: Set<string>; ts: number }>();
const PURE_TAG_CACHE_TTL_MS = 3000;
let expandedYearsBySection = new WeakMap<Element, Set<number>>();
let expandedTaggedSections = new WeakSet<Element>();
const sectionLayoutGen = new WeakMap<Element, number>();

function getDoc(): Document {
  return top?.document ?? parent.document;
}

function getExpandedYears(refSection: Element): Set<number> {
  let set = expandedYearsBySection.get(refSection);
  if (!set) {
    set = new Set<number>();
    expandedYearsBySection.set(refSection, set);
  }
  return set;
}

async function getPageMeta(pageName: string): Promise<PageMeta> {
  const key = pageName.toLowerCase();
  const cached = pageMetaCache.get(key);
  if (cached !== undefined) return cached;

  try {
    let page = await logseq.Editor.getPage(pageName);
    if (!page && pageName !== key) {
      page = await logseq.Editor.getPage(key);
    }
    const isJournal = page?.["journal?"] === true;
    const journalDate = isJournal
      ? parseJournalDay(page?.journalDay) ??
        parseJournalDateFromName(page?.originalName ?? pageName)
      : null;

    const meta: PageMeta = { isJournal, journalDate };
    if (page) {
      pageMetaCache.set(key, meta);
    }
    return meta;
  } catch {
    return { isJournal: false, journalDate: null };
  }
}

async function getSectionTargetPageName(
  refSection: Element
): Promise<string | null> {
  const sidebarItem = refSection.closest(".sidebar-item");
  const container = sidebarItem || refSection.closest(".page");

  if (container) {
    const dataPage = container.getAttribute("data-page");
    if (dataPage?.trim()) return dataPage.trim();

    const refSelectors = [
      ".ls-page-title [data-ref]",
      "h1.page-title [data-ref]",
      ".page-title [data-ref]",
      ".sidebar-item-header [data-ref]",
      "h1.page-title[data-ref]",
      ".page-title[data-ref]",
      "h1.title[data-ref]",
    ];
    for (const sel of refSelectors) {
      const el = container.querySelector(sel);
      const dataRef = el?.getAttribute("data-ref");
      if (dataRef?.trim()) return dataRef.trim();
    }

    const titleEl = container.querySelector(
      ".ls-page-title .title, .page-title .title, h1.page-title, .page-title, h1.title"
    );
    const text = titleEl?.textContent?.trim();
    if (text) return text;
  }

  // Never fall back to main pane's current page for a sidebar card
  if (sidebarItem) {
    return null;
  }

  try {
    const currentPage = await logseq.Editor.getCurrentPage();
    if (currentPage) {
      if (
        typeof currentPage.originalName === "string" &&
        currentPage.originalName
      ) {
        return currentPage.originalName;
      }
      if (typeof currentPage.name === "string" && currentPage.name) {
        return currentPage.name;
      }
    }
  } catch {
    // ignore and fall through
  }

  return null;
}

async function getPureTagPagesForTarget(
  targetPageName: string
): Promise<Set<string>> {
  const key = targetPageName.toLowerCase();
  const cached = pureTagCache.get(key);
  if (cached && Date.now() - cached.ts < PURE_TAG_CACHE_TTL_MS) {
    return cached.pages;
  }

  try {
    const [targetPage, linkedRefs] = await Promise.all([
      logseq.Editor.getPage(targetPageName),
      logseq.Editor.getPageLinkedReferences(targetPageName),
    ]);

    const targetNames = getTargetPageNames(
      targetPage?.originalName || targetPage?.name || targetPageName,
      targetPage?.properties?.alias
    );
    const pages = buildPureTagPageSet(
      linkedRefs as Array<[RefPageLike, RefBlockLike[]]> | null,
      targetNames
    );
    pureTagCache.set(key, { pages, ts: Date.now() });
    return pages;
  } catch {
    return new Set<string>();
  }
}

function extractPageNameFromScope(scope: Element): string | null {
  const dataRefEl = scope.querySelector("[data-ref]");
  if (dataRefEl) {
    const ref = dataRefEl.getAttribute("data-ref");
    if (ref?.trim()) return ref.trim();
  }

  const pageRef = scope.querySelector(".page-ref");
  if (pageRef?.textContent) {
    return pageRef.textContent.trim();
  }

  const anchor = scope.querySelector("a[data-page-name]");
  if (anchor) {
    const name = anchor.getAttribute("data-page-name");
    if (name?.trim()) return name.trim();
  }

  return null;
}

function getRefGroupPageName(group: Element): string | null {
  const foldableTitle = group.querySelector(".foldable-title");
  if (foldableTitle) {
    const fromTitle = extractPageNameFromScope(foldableTitle);
    if (fromTitle) return fromTitle;
  }
  return extractPageNameFromScope(group);
}

/**
 * Resolve the direct child of `.references-blocks-wrap` (usually `.lazy-visibility`)
 * that owns this `.references-blocks-item`, so we can set flex `order`, toggle
 * visibility, and prepend headers without touching `.references-blocks-item` or
 * any block inside it.
 */
function getItemSlot(item: HTMLElement, wrap: HTMLElement | null): HTMLElement {
  if (!wrap) return item;
  let cur: HTMLElement | null = item;
  while (cur && cur.parentElement && cur.parentElement !== wrap) {
    cur = cur.parentElement;
  }
  return cur && cur.parentElement === wrap ? cur : item;
}

function headerSignature(
  headers: readonly SectionHeaderSpec[],
  isFirstVisible: boolean
): string {
  if (headers.length === 0) return "";
  return headers
    .map(
      (h, idx) =>
        `${h.kind}:${h.text}:${h.year ?? ""}:${h.open ? "1" : "0"}:${
          isFirstVisible && idx === 0 ? "first" : ""
        }`
    )
    .join("|");
}

function renderSlotHeaders(
  doc: Document,
  slot: HTMLElement,
  headers: readonly SectionHeaderSpec[],
  isFirstVisible: boolean
): void {
  const sig = headerSignature(headers, isFirstVisible);
  const existing = slot.querySelector<HTMLElement>(`:scope > .${HEADS_CLASS}`);

  if (headers.length === 0) {
    if (existing) existing.remove();
    delete slot.dataset.lfHeadSig;
    return;
  }

  if (existing && slot.dataset.lfHeadSig === sig && slot.firstElementChild === existing) {
    return;
  }

  if (existing) existing.remove();

  const box = doc.createElement("div");
  box.className = HEADS_CLASS;

  headers.forEach((h, idx) => {
    const el = doc.createElement("div");
    let cls = HEAD_CLASS;
    if (h.kind === "section") {
      cls += ` ${HEAD_SEC_CLASS}`;
      if (isFirstVisible && idx === 0) {
        cls += ` ${HEAD_SEC_FIRST_CLASS}`;
      }
    } else if (h.kind === "tagged") {
      cls += ` ${HEAD_SEC_CLASS} ${HEAD_TAGGED_CLASS}${h.open ? " is-open" : ""}`;
      if (isFirstVisible && idx === 0) {
        cls += ` ${HEAD_SEC_FIRST_CLASS}`;
      }
      el.title = h.open
        ? "点击折叠仅通过 tags:: 关联当前页面的引用"
        : "点击展开仅通过 tags:: 关联当前页面的引用";
      el.setAttribute("role", "button");
      el.setAttribute("aria-expanded", h.open ? "true" : "false");
    } else if (h.kind === "month") {
      cls += ` ${HEAD_MONTH_CLASS}`;
    } else if (h.kind === "year") {
      cls += ` ${HEAD_YEAR_CLASS}${h.open ? " is-open" : ""}`;
      if (h.year !== undefined) {
        el.dataset.lfYear = String(h.year);
        el.title = h.open
          ? `Click to collapse ${h.year}`
          : `Click to expand ${h.year}`;
        el.setAttribute("role", "button");
        el.setAttribute("aria-expanded", h.open ? "true" : "false");
      }
    }
    el.className = cls;
    el.textContent = h.text;
    box.appendChild(el);
  });

  slot.insertBefore(box, slot.firstChild);
  slot.dataset.lfHeadSig = sig;
}

function applyPlannedSlot(
  doc: Document,
  slot: HTMLElement,
  plan: PlannedRefItem
): void {
  slot.classList.toggle(FILTER_HIDDEN_CLASS, plan.filterHidden);
  slot.classList.toggle(YEAR_FOLD_CLASS, plan.yearFold);
  slot.classList.toggle(YEAR_HIDDEN_CLASS, plan.yearHidden);

  if (plan.order !== null) {
    const orderStr = String(plan.order);
    if (slot.style.order !== orderStr) {
      slot.style.order = orderStr;
    }
  } else if (slot.style.order !== "") {
    slot.style.order = "";
  }

  renderSlotHeaders(doc, slot, plan.headers, plan.order === 1);
}

async function layoutRefSection(refSection: Element): Promise<void> {
  const gen = (sectionLayoutGen.get(refSection) ?? 0) + 1;
  sectionLayoutGen.set(refSection, gen);

  const items = Array.from(
    refSection.querySelectorAll<HTMLElement>(".references-blocks-item")
  );
  const activeSlots = new Set<HTMLElement>();

  const entries = items.map((item, idx) => {
    const wrap = item.closest<HTMLElement>(".references-blocks-wrap");
    const slot = getItemSlot(item, wrap);
    activeSlots.add(slot);
    return {
      id: idx,
      item,
      slot,
      pageName: getRefGroupPageName(item),
    };
  });

  // Clean up any stale plugin state on unmounted placeholder slots
  refSection
    .querySelectorAll<HTMLElement>(".references-blocks-wrap > *")
    .forEach((slot) => {
      if (activeSlots.has(slot)) return;
      slot.classList.remove(FILTER_HIDDEN_CLASS, YEAR_FOLD_CLASS, YEAR_HIDDEN_CLASS);
      if (slot.style.order !== "") slot.style.order = "";
      const staleHeads = slot.querySelector(`:scope > .${HEADS_CLASS}`);
      if (staleHeads) staleHeads.remove();
      delete slot.dataset.lfHeadSig;
    });

  if (entries.length === 0) {
    observer?.takeRecords();
    return;
  }

  const [metas, targetPageName] = await Promise.all([
    Promise.all(
      entries.map(({ pageName }) =>
        pageName
          ? getPageMeta(pageName)
          : Promise.resolve<PageMeta>({ isJournal: false, journalDate: null })
      )
    ),
    getSectionTargetPageName(refSection),
  ]);

  if (sectionLayoutGen.get(refSection) !== gen) return;

  const pureTagPages = targetPageName
    ? await getPureTagPagesForTarget(targetPageName)
    : new Set<string>();

  // Abort if a newer layout pass started while awaiting metadata
  if (sectionLayoutGen.get(refSection) !== gen) return;

  const inputs: RefItemInput[] = entries.map((entry, idx) => ({
    id: entry.id,
    meta: metas[idx],
    isPureTag: entry.pageName
      ? pureTagPages.has(entry.pageName.toLowerCase())
      : false,
  }));

  const planned = planReferenceLayout(inputs, {
    mode: currentMode,
    expandedYears: getExpandedYears(refSection),
    taggedExpanded: expandedTaggedSections.has(refSection),
  });

  const doc = getDoc();
  entries.forEach((entry, idx) => {
    if (!entry.slot.isConnected) return;
    applyPlannedSlot(doc, entry.slot, planned[idx]);
  });

  // Flush mutations generated by our own header insertions so the observer
  // does not immediately re-trigger a redundant pass.
  observer?.takeRecords();
}

async function layoutAllRefSections(): Promise<void> {
  const doc = getDoc();
  const refSections = Array.from(doc.querySelectorAll(".references.page-linked"));
  if (refSections.length === 0) return;
  await Promise.all(refSections.map((section) => layoutRefSection(section)));
}

function updateFilterButtons(): void {
  const doc = getDoc();
  doc.querySelectorAll(`.${BTN_CLASS}`).forEach((b) => {
    const bEl = b as HTMLElement;
    bEl.classList.toggle("active", bEl.dataset.filterMode === currentMode);
  });
}

async function applyFilter(mode: FilterMode): Promise<void> {
  currentMode = mode;
  updateFilterButtons();
  await layoutAllRefSections();
}

/**
 * Attach a single delegated click handler on a stable ancestor.
 * Handles filter buttons, collapsible year headers, and collapsible Tagged Pages headers,
 * surviving DOM re-renders of the reference section.
 */
function attachDelegate(): void {
  if (delegateHandler) return;

  const doc = getDoc();
  delegateHandler = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const btn = target.closest<HTMLElement>(`.${BTN_CLASS}`);
    if (btn) {
      e.stopPropagation();
      e.preventDefault();
      const mode = btn.dataset.filterMode as FilterMode | undefined;
      if (mode) {
        void applyFilter(mode);
      }
      return;
    }

    const taggedHead = target.closest<HTMLElement>(`.${HEAD_TAGGED_CLASS}`);
    if (taggedHead) {
      e.stopPropagation();
      e.preventDefault();
      const refSection = taggedHead.closest(".references.page-linked");
      if (refSection) {
        if (expandedTaggedSections.has(refSection)) {
          expandedTaggedSections.delete(refSection);
        } else {
          expandedTaggedSections.add(refSection);
        }
        void layoutRefSection(refSection);
      }
      return;
    }

    const yearHead = target.closest<HTMLElement>(`.${HEAD_YEAR_CLASS}`);
    if (yearHead) {
      e.stopPropagation();
      e.preventDefault();
      const year = Number(yearHead.dataset.lfYear);
      const refSection = yearHead.closest(".references.page-linked");
      if (!Number.isNaN(year) && refSection) {
        const set = getExpandedYears(refSection);
        if (set.has(year)) {
          set.delete(year);
        } else {
          set.add(year);
        }
        void layoutRefSection(refSection);
      }
    }
  };

  doc.addEventListener("click", delegateHandler, true);
}

function createFilterBar(doc: Document): HTMLDivElement {
  const bar = doc.createElement("div");
  bar.className = FILTER_BAR_CLASS;

  const modes: { mode: FilterMode; label: string; title: string }[] = [
    { mode: "all", label: "All", title: "显示全部 linked references" },
    { mode: "journal-only", label: "Journals", title: "仅显示 Journal 页面的引用" },
    { mode: "non-journal-only", label: "Pages", title: "仅显示非 Journal 页面的引用" },
  ];

  modes.forEach(({ mode, label, title }) => {
    const btn = doc.createElement("button");
    btn.textContent = label;
    btn.title = title;
    btn.dataset.filterMode = mode;
    btn.className = `${BTN_CLASS}${mode === currentMode ? " active" : ""}`;
    bar.appendChild(btn);
  });

  return bar;
}

function injectFilterBars(): void {
  const doc = getDoc();
  const refSections = doc.querySelectorAll(".references.page-linked");

  refSections.forEach((refSection) => {
    if (refSection.querySelector(`.${FILTER_BAR_CLASS}`)) return;

    // The DOM structure is:
    //   .references.page-linked > .content > .flex.flex-col > .content
    //     > .foldable-title.cursor   <-- clicking this folds/unfolds
    //       > .flex.flex-row.items-center
    //         > h2 "N Linked References"
    //     > .hidden (the collapsed content)
    // We must insert OUTSIDE .foldable-title to avoid its click handler.
    const foldableTitle = refSection.querySelector(".foldable-title");
    const bar = createFilterBar(doc);

    if (foldableTitle) {
      foldableTitle.insertAdjacentElement("afterend", bar);
    } else {
      refSection.insertBefore(bar, refSection.firstChild);
    }
  });

  observer?.takeRecords();
}

function isPluginOnlyNode(node: Node): boolean {
  // Cross-frame safe check (elements live in top/parent document, not plugin iframe)
  if (node.nodeType !== 1) return false;
  const el = node as Element;
  return (
    el.classList.contains(HEADS_CLASS) ||
    el.classList.contains(FILTER_BAR_CLASS)
  );
}

function hasRelevantMutations(records: MutationRecord[]): boolean {
  for (const record of records) {
    for (const node of Array.from(record.addedNodes)) {
      if (!isPluginOnlyNode(node)) return true;
    }
    for (const node of Array.from(record.removedNodes)) {
      if (!isPluginOnlyNode(node)) return true;
    }
  }
  return false;
}

function setupObserver(): void {
  if (observer) {
    observer.disconnect();
    observer = null;
  }

  const doc = getDoc();
  const targets = [
    doc.getElementById("main-content-container"),
    doc.getElementById("right-sidebar"),
  ].filter((el): el is HTMLElement => el !== null);

  if (targets.length === 0) {
    const fallback =
      doc.getElementById("app-container") ||
      doc.querySelector<HTMLElement>("#main-container");
    if (fallback) targets.push(fallback);
  }
  if (targets.length === 0) return;

  let timer: ReturnType<typeof setTimeout> | null = null;
  observer = new MutationObserver((records) => {
    if (!hasRelevantMutations(records)) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const refSections = getDoc().querySelectorAll(".references.page-linked");
      if (refSections.length > 0) {
        injectFilterBars();
        void layoutAllRefSections();
      }
    }, 150);
  });

  for (const target of targets) {
    observer.observe(target, {
      childList: true,
      subtree: true,
    });
  }
}

function cleanupDom(): void {
  const doc = getDoc();
  doc
    .querySelectorAll(`style[data-injected-by="${pluginId}"]`)
    .forEach((el) => el.remove());
  doc.querySelectorAll(`.${FILTER_BAR_CLASS}`).forEach((el) => el.remove());
  doc.querySelectorAll(`.${HEADS_CLASS}`).forEach((el) => el.remove());
  doc
    .querySelectorAll<HTMLElement>(
      `.${FILTER_HIDDEN_CLASS}, .${YEAR_FOLD_CLASS}, .${YEAR_HIDDEN_CLASS}`
    )
    .forEach((el) => {
      el.classList.remove(FILTER_HIDDEN_CLASS, YEAR_FOLD_CLASS, YEAR_HIDDEN_CLASS);
      el.style.order = "";
      delete el.dataset.lfHeadSig;
    });
  doc
    .querySelectorAll<HTMLElement>(".references.page-linked .references-blocks-wrap > *")
    .forEach((el) => {
      if (el.style.order) el.style.order = "";
      delete el.dataset.lfHeadSig;
    });
}

function refreshAll(): void {
  injectFilterBars();
  updateFilterButtons();
  void layoutAllRefSections();
}

function main() {
  console.info(`#${pluginId}: MAIN`);

  // Clean up any leftover style/DOM from a previous plugin load before starting
  cleanupDom();

  logseq.provideStyle(`
    .${FILTER_BAR_CLASS} {
      display: flex;
      gap: 4px;
      padding: 4px 0;
    }
    .${BTN_CLASS} {
      padding: 1px 8px;
      border-radius: 4px;
      border: 1px solid var(--ls-border-color, #d1d5db);
      background: transparent;
      color: var(--ls-primary-text-color, #374151);
      font-size: 12px;
      cursor: pointer;
      line-height: 1.5;
      transition: all 0.15s ease;
      white-space: nowrap;
    }
    .${BTN_CLASS}:hover {
      background: var(--ls-quaternary-background-color, #f3f4f6);
    }
    .${BTN_CLASS}.active {
      background: var(--ls-active-primary-color, #4f46e5);
      color: #fff;
      border-color: var(--ls-active-primary-color, #4f46e5);
    }

    /* Keep unmounted lazy-visibility placeholders below ordered items */
    .references.page-linked .references-blocks-wrap > * {
      order: 1000000;
    }

    /* Filter / collapsed-year / collapsed-tagged visibility (never touches block styles) */
    .references.page-linked .${FILTER_HIDDEN_CLASS},
    .references.page-linked .${YEAR_HIDDEN_CLASS} {
      display: none !important;
    }
    .references.page-linked .${YEAR_FOLD_CLASS} > :not(.${HEADS_CLASS}) {
      display: none !important;
    }

    /* Section / month / collapsible year & tagged headers */
    .references.page-linked .${HEADS_CLASS} {
      padding: 2px 0;
    }
    .references.page-linked .${HEAD_CLASS} {
      color: var(--ls-secondary-text-color, #6b7280);
      font-size: 12px;
      line-height: 1.6;
    }
    .references.page-linked .${HEAD_SEC_CLASS} {
      font-weight: 600;
      font-size: 13px;
      color: var(--ls-primary-text-color, inherit);
      margin-top: 14px;
      margin-bottom: 4px;
      padding-bottom: 3px;
      border-bottom: 1px solid var(--ls-border-color, rgba(128, 128, 128, 0.25));
    }
    .references.page-linked .${HEAD_SEC_CLASS}.${HEAD_SEC_FIRST_CLASS} {
      margin-top: 4px;
    }
    .references.page-linked .${HEAD_MONTH_CLASS} {
      margin-top: 8px;
      font-weight: 600;
    }
    .references.page-linked .${HEAD_YEAR_CLASS},
    .references.page-linked .${HEAD_TAGGED_CLASS} {
      cursor: pointer;
      user-select: none;
    }
    .references.page-linked .${HEAD_YEAR_CLASS} {
      margin-top: 6px;
      font-weight: 600;
    }
    .references.page-linked .${HEAD_TAGGED_CLASS} {
      color: var(--ls-secondary-text-color, #6b7280);
    }
    .references.page-linked .${HEAD_YEAR_CLASS}::before,
    .references.page-linked .${HEAD_TAGGED_CLASS}::before {
      content: "▸ ";
    }
    .references.page-linked .${HEAD_YEAR_CLASS}.is-open::before,
    .references.page-linked .${HEAD_TAGGED_CLASS}.is-open::before {
      content: "▾ ";
    }
    .references.page-linked .${HEAD_YEAR_CLASS}:hover,
    .references.page-linked .${HEAD_TAGGED_CLASS}:hover {
      color: var(--ls-link-text-color, var(--ls-active-primary-color, #4f46e5));
    }
  `);

  // Single delegated click handler — never lost to DOM re-renders
  attachDelegate();

  logseq.App.onRouteChanged(() => {
    currentMode = "all";
    pureTagCache.clear();
    expandedYearsBySection = new WeakMap<Element, Set<number>>();
    expandedTaggedSections = new WeakSet<Element>();
    setTimeout(() => {
      refreshAll();
      setupObserver();
    }, 300);
    setTimeout(() => {
      refreshAll();
    }, 900);
  });

  logseq.beforeunload(async () => {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (delegateHandler) {
      getDoc().removeEventListener("click", delegateHandler, true);
      delegateHandler = null;
    }
    cleanupDom();
  });

  setTimeout(() => {
    refreshAll();
    setupObserver();
  }, 500);
  setTimeout(() => {
    refreshAll();
  }, 1500);
}

logseq.ready(main).catch(console.error);
