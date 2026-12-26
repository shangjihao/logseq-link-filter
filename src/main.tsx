import "@logseq/libs";
import { logseq as PL } from "../package.json";
import {
  FilterMode,
  RefBlockLike,
  RefPageLike,
  buildPureTagPageSet,
  getTargetPageNames,
  shouldShowReference,
} from "./tag-filter";

const pluginId = PL.id;

let currentMode: FilterMode = "all";
let observer: MutationObserver | null = null;
const journalCache = new Map<string, boolean>();
const pureTagCache = new Map<string, { pages: Set<string>; ts: number }>();
const PURE_TAG_CACHE_TTL_MS = 3000;
let hideStyleEl: HTMLStyleElement | null = null;
let clickHandler: ((e: Event) => void) | null = null;
let markRunId = 0;
let routeTimer: ReturnType<typeof setTimeout> | null = null;
let initTimer: ReturnType<typeof setTimeout> | null = null;

const SHOW_CLASS = "link-filter-show";
const HIDE_CLASS = "link-filter-hide";
const FILTER_BAR_CLASS = `${pluginId}-filter-bar`;
const BTN_CLASS = "link-filter-btn";
const TAGGED_CONTAINER_CLASS = "link-filter-tagged-container";
const TAGGED_ITEM_CLASS = "link-filter-tagged-item";
const TAGGED_HEADER_CLASS = "link-filter-tagged-header";

function getDoc(): Document {
  return top?.document ?? parent.document;
}

async function isJournalPage(pageName: string): Promise<boolean> {
  const key = pageName.toLowerCase();
  const cached = journalCache.get(key);
  if (cached !== undefined) return cached;

  try {
    const page = await logseq.Editor.getPage(pageName);
    const result = page?.["journal?"] === true;
    journalCache.set(key, result);
    return result;
  } catch {
    return false;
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

function getRefGroupPageName(group: Element): string | null {
  const dataRefEl = group.querySelector("[data-ref]");
  if (dataRefEl) {
    const ref = dataRefEl.getAttribute("data-ref");
    if (ref?.trim()) return ref.trim();
  }

  const pageRef = group.querySelector(".page-ref");
  if (pageRef?.textContent) {
    return pageRef.textContent.trim();
  }

  const anchor = group.querySelector("a[data-page-name]");
  if (anchor) {
    const name = anchor.getAttribute("data-page-name");
    if (name?.trim()) return name.trim();
  }

  return null;
}

/**
 * Find the lowest common list container for `.references-blocks-item` elements
 * inside a reference section, so CSS flex ordering works even if each item is
 * wrapped in an intermediate container (e.g. `.lazy-visibility`).
 */
function findItemsListContainer(
  refSection: Element,
  items: HTMLElement[]
): HTMLElement | null {
  if (items.length === 0) return null;
  if (items.length === 1) {
    const refsBlocks = items[0].closest(".references-blocks");
    if (refsBlocks && refSection.contains(refsBlocks)) {
      return refsBlocks as HTMLElement;
    }
    return items[0].parentElement;
  }

  let ancestor: HTMLElement | null = items[0].parentElement;
  while (ancestor && refSection.contains(ancestor)) {
    if (items.every((item) => ancestor!.contains(item))) {
      return ancestor;
    }
    ancestor = ancestor.parentElement;
  }

  return items[0].parentElement;
}

function getDirectChildOf(
  container: HTMLElement,
  descendant: HTMLElement
): HTMLElement {
  let curr: HTMLElement = descendant;
  while (curr.parentElement && curr.parentElement !== container) {
    curr = curr.parentElement;
  }
  return curr;
}

function isTaggedExpanded(refSection: Element): boolean {
  return (refSection as HTMLElement).dataset.taggedExpanded === "true";
}

function setTaggedExpanded(refSection: Element, expanded: boolean): void {
  (refSection as HTMLElement).dataset.taggedExpanded = expanded
    ? "true"
    : "false";
}

/**
 * CSS-level filtering:
 * - In "all" mode, only hide items explicitly marked with HIDE_CLASS (collapsed
 *   pure-tag items), so normal items never flicker on load/expand.
 * - In "journal-only" / "non-journal-only" mode, hide all items up front and
 *   only reveal items marked with SHOW_CLASS.
 */
function updateHideStyle(): void {
  const doc = getDoc();

  // Reuse or deduplicate any existing style elements from prior plugin loads
  const existingStyles = Array.from(
    doc.querySelectorAll(`style[data-injected-by="${pluginId}"]`)
  ) as HTMLStyleElement[];
  if (!hideStyleEl || !hideStyleEl.isConnected) {
    hideStyleEl = existingStyles[0] ?? null;
  }
  existingStyles.forEach((el) => {
    if (el !== hideStyleEl) el.remove();
  });

  if (!hideStyleEl) {
    hideStyleEl = doc.createElement("style");
    hideStyleEl.setAttribute("data-injected-by", pluginId);
    doc.head.appendChild(hideStyleEl);
  }

  if (currentMode === "all") {
    doc.querySelectorAll(`.${SHOW_CLASS}`).forEach((el) => {
      el.classList.remove(SHOW_CLASS);
    });
    hideStyleEl.textContent = `
      .references.page-linked .references-blocks-item.${HIDE_CLASS} {
        display: none !important;
      }
    `;
  } else {
    hideStyleEl.textContent = `
      .references.page-linked .references-blocks-item {
        display: none !important;
      }
      .references.page-linked .references-blocks-item.${SHOW_CLASS} {
        display: block !important;
      }
      .references.page-linked .references-blocks-item.${HIDE_CLASS} {
        display: none !important;
      }
    `;
  }
}

async function markVisibleGroups(): Promise<void> {
  const runId = ++markRunId;
  const doc = getDoc();
  const refSections = doc.querySelectorAll(".references.page-linked");
  if (refSections.length === 0) return;

  const modeSnapshot = currentMode;

  for (const refSection of refSections) {
    const groups = Array.from(
      refSection.querySelectorAll(".references-blocks-item")
    ) as HTMLElement[];

    if (groups.length === 0) {
      const staleHeader = refSection.querySelector(`.${TAGGED_HEADER_CLASS}`);
      if (staleHeader) staleHeader.remove();
      continue;
    }

    const entries = groups.map((el) => ({
      el,
      pageName: getRefGroupPageName(el),
    }));

    const targetPageName = await getSectionTargetPageName(refSection);
    if (runId !== markRunId) return;

    const pureTagPages = targetPageName
      ? await getPureTagPagesForTarget(targetPageName)
      : new Set<string>();
    if (runId !== markRunId) return;

    const journalResults =
      modeSnapshot !== "all"
        ? await Promise.all(
            entries.map(({ pageName }) =>
              pageName ? isJournalPage(pageName) : Promise.resolve(false)
            )
          )
        : entries.map(() => false);
    if (runId !== markRunId) return;

    const listContainer = findItemsListContainer(refSection, groups);
    const expanded = isTaggedExpanded(refSection);
    let taggedInModeCount = 0;

    entries.forEach(({ el, pageName }, i) => {
      const isJournal = journalResults[i];
      const isPureTag = pageName
        ? pureTagPages.has(pageName.toLowerCase())
        : false;
      const itemRoot = listContainer ? getDirectChildOf(listContainer, el) : el;
      const isDedicatedRoot =
        itemRoot === el ||
        itemRoot.querySelectorAll(".references-blocks-item").length === 1;

      const belongsToMode = shouldShowReference({
        mode: modeSnapshot,
        hideTagged: false,
        isJournal,
        isPureTag,
      });

      if (isPureTag && belongsToMode) {
        taggedInModeCount += 1;
      }

      if (isDedicatedRoot) {
        itemRoot.classList.toggle(TAGGED_ITEM_CLASS, isPureTag);
      }

      const shouldShow = shouldShowReference({
        mode: modeSnapshot,
        hideTagged: !expanded,
        isJournal,
        isPureTag,
      });

      if (modeSnapshot === "all") {
        el.classList.remove(SHOW_CLASS);
        el.classList.toggle(HIDE_CLASS, !shouldShow);
      } else {
        el.classList.toggle(HIDE_CLASS, isPureTag && !expanded);
        el.classList.toggle(SHOW_CLASS, shouldShow);
      }
    });

    if (listContainer) {
      if (taggedInModeCount > 0) {
        listContainer.classList.add(TAGGED_CONTAINER_CLASS);
        let header = listContainer.querySelector(
          `:scope > .${TAGGED_HEADER_CLASS}`
        ) as HTMLButtonElement | null;
        if (!header) {
          header = doc.createElement("button");
          header.type = "button";
          header.className = TAGGED_HEADER_CLASS;
          header.title = "点击展开或折叠仅通过 tags:: 关联当前页面的引用";
          listContainer.appendChild(header);
        }
        const arrow = expanded ? "▾" : "▸";
        const nextLabel = `${arrow} Tagged Pages (${taggedInModeCount})`;
        if (header.textContent !== nextLabel) {
          header.textContent = nextLabel;
        }
      } else {
        const existingHeader = listContainer.querySelector(
          `:scope > .${TAGGED_HEADER_CLASS}`
        );
        if (existingHeader) existingHeader.remove();
        listContainer.classList.remove(TAGGED_CONTAINER_CLASS);
      }
    }
  }
}

async function applyFilter(mode: FilterMode): Promise<void> {
  currentMode = mode;
  updateHideStyle();

  const doc = getDoc();
  doc.querySelectorAll(`.${BTN_CLASS}`).forEach((b) => {
    const bEl = b as HTMLElement;
    bEl.classList.toggle("active", bEl.dataset.filterMode === mode);
  });

  await markVisibleGroups();
}

/**
 * Attach a single delegated click handler on a stable ancestor.
 * This survives DOM re-renders of the reference section.
 */
function attachDelegate(): void {
  if (clickHandler) return;

  const doc = getDoc();
  clickHandler = (e: Event) => {
    const target = e.target as HTMLElement;

    const taggedHeader = target.closest(`.${TAGGED_HEADER_CLASS}`);
    if (taggedHeader) {
      e.stopPropagation();
      e.preventDefault();
      const refSection = taggedHeader.closest(".references.page-linked");
      if (refSection) {
        setTaggedExpanded(refSection, !isTaggedExpanded(refSection));
        markVisibleGroups();
      }
      return;
    }

    const btn = target.closest(`.${BTN_CLASS}`);
    if (!btn) return;

    e.stopPropagation();
    e.preventDefault();

    const mode = (btn as HTMLElement).dataset.filterMode as
      | FilterMode
      | undefined;
    if (mode) {
      applyFilter(mode);
    }
  };
  doc.addEventListener("click", clickHandler, true);
}

function cleanupInjectedDom(): void {
  const doc = getDoc();
  doc
    .querySelectorAll(`style[data-injected-by="${pluginId}"]`)
    .forEach((el) => el.remove());
  hideStyleEl = null;

  doc.querySelectorAll(`.${FILTER_BAR_CLASS}`).forEach((el) => el.remove());
  doc.querySelectorAll(`.${TAGGED_HEADER_CLASS}`).forEach((el) => el.remove());
  doc
    .querySelectorAll(
      `.${SHOW_CLASS}, .${HIDE_CLASS}, .${TAGGED_CONTAINER_CLASS}, .${TAGGED_ITEM_CLASS}`
    )
    .forEach((el) => {
      el.classList.remove(
        SHOW_CLASS,
        HIDE_CLASS,
        TAGGED_CONTAINER_CLASS,
        TAGGED_ITEM_CLASS
      );
    });
}

function injectFilterBar(): void {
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

    const bar = doc.createElement("div");
    bar.className = FILTER_BAR_CLASS;

    const modes: { mode: FilterMode; label: string; title: string }[] = [
      { mode: "all", label: "All", title: "显示全部 linked references" },
      {
        mode: "journal-only",
        label: "Journals",
        title: "仅显示 Journal 页面的引用",
      },
      {
        mode: "non-journal-only",
        label: "Pages",
        title: "仅显示非 Journal 页面的引用",
      },
    ];

    modes.forEach(({ mode, label, title }) => {
      const btn = doc.createElement("button");
      btn.textContent = label;
      btn.title = title;
      btn.dataset.filterMode = mode;
      btn.className = `${BTN_CLASS}${mode === currentMode ? " active" : ""}`;
      bar.appendChild(btn);
    });

    // Insert AFTER .foldable-title as a sibling, so clicks on our bar
    // never bubble through the fold/unfold handler.
    if (foldableTitle) {
      foldableTitle.insertAdjacentElement("afterend", bar);
    } else {
      refSection.insertBefore(bar, refSection.firstChild);
    }
  });

  updateHideStyle();
  if (refSections.length > 0) {
    markVisibleGroups();
  }
}

function setupObserver(): void {
  if (observer) {
    observer.disconnect();
    observer = null;
  }

  const doc = getDoc();
  // Observe #main-container (or #app-container) so both #main-content-container
  // and #right-sidebar are covered.
  const root =
    doc.querySelector("#main-container") ||
    doc.getElementById("app-container") ||
    doc.getElementById("main-content-container");
  if (!root) return;

  let timer: ReturnType<typeof setTimeout> | null = null;
  observer = new MutationObserver((mutations) => {
    const hasRelevantMutation = mutations.some((m) => {
      const target = m.target as Element | null;
      if (
        target?.closest?.(`.${FILTER_BAR_CLASS}`) ||
        target?.closest?.(`.${TAGGED_HEADER_CLASS}`)
      ) {
        return false;
      }
      // Ignore adding/removing our own tagged header node
      const onlyOwnNodes = (nodes: NodeList) =>
        nodes.length > 0 &&
        Array.from(nodes).every(
          (n) =>
            n.nodeType === 1 &&
            ((n as Element).classList.contains(TAGGED_HEADER_CLASS) ||
              (n as Element).classList.contains(FILTER_BAR_CLASS))
        );
      if (
        (m.addedNodes.length === 0 || onlyOwnNodes(m.addedNodes)) &&
        (m.removedNodes.length === 0 || onlyOwnNodes(m.removedNodes))
      ) {
        return false;
      }
      return true;
    });
    if (!hasRelevantMutation) return;

    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const refSections = getDoc().querySelectorAll(".references.page-linked");
      if (refSections.length > 0) {
        let needsInject = false;
        refSections.forEach((section) => {
          if (!section.querySelector(`.${FILTER_BAR_CLASS}`)) {
            needsInject = true;
          }
        });
        if (needsInject) {
          injectFilterBar();
        } else {
          markVisibleGroups();
        }
      }
    }, 200);
  });

  observer.observe(root, {
    childList: true,
    subtree: true,
  });
}

function main() {
  console.info(`#${pluginId}: MAIN`);

  logseq.provideStyle(`
    .${FILTER_BAR_CLASS} {
      display: flex;
      align-items: center;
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
    .${TAGGED_CONTAINER_CLASS} {
      display: flex !important;
      flex-direction: column !important;
    }
    .${TAGGED_HEADER_CLASS} {
      order: 9998;
      align-self: flex-start;
      margin-top: 8px;
      padding: 2px 6px;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: var(--ls-secondary-text-color, #6b7280);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      line-height: 1.6;
      opacity: 0.8;
      transition: background 0.15s ease, opacity 0.15s ease;
    }
    .${TAGGED_HEADER_CLASS}:hover {
      background: var(--ls-quaternary-background-color, #f3f4f6);
      opacity: 1;
    }
    .${TAGGED_ITEM_CLASS} {
      order: 9999;
    }
  `);

  // Clean up any leftover style/DOM from a previous plugin load before starting
  cleanupInjectedDom();

  // Single delegated click handler — never lost to DOM re-renders
  attachDelegate();

  logseq.beforeunload(async () => {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (routeTimer) {
      clearTimeout(routeTimer);
      routeTimer = null;
    }
    if (initTimer) {
      clearTimeout(initTimer);
      initTimer = null;
    }
    if (clickHandler) {
      getDoc().removeEventListener("click", clickHandler, true);
      clickHandler = null;
    }
    cleanupInjectedDom();
  });

  logseq.App.onRouteChanged(() => {
    if (routeTimer) clearTimeout(routeTimer);
    if (initTimer) {
      clearTimeout(initTimer);
      initTimer = null;
    }
    currentMode = "all";
    pureTagCache.clear();
    updateHideStyle();
    routeTimer = setTimeout(() => {
      routeTimer = null;
      injectFilterBar();
      setupObserver();
    }, 800);
  });

  initTimer = setTimeout(() => {
    initTimer = null;
    injectFilterBar();
    setupObserver();
  }, 1500);
}

logseq.ready(main).catch(console.error);
