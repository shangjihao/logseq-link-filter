# Hide Pure-Tag Linked References Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an independent `Hide Tagged` toggle to the Linked References filter bar that hides referencing pages whose only link to the target page is via `tags::` page properties.

**Architecture:** Extract pure-tag classification and visibility rules into a dependency-free module `src/tag-filter.ts` tested with Node 24's built-in `node:test`. Wire `src/main.tsx` to query `logseq.Editor.getPageLinkedReferences`, render the `Hide Tagged` toggle (with hidden count) beside `All / Journals / Pages`, and filter `.references-blocks-item` via the existing CSS show/hide mechanism.

**Tech Stack:** TypeScript, Vite, `@logseq/libs`, Node.js 24 built-in `node:test` + `node:assert/strict`.

**Spec:** `docs/superpowers/specs/2026-12-27-hide-tagged-pages-design.md`

## Global Constraints
- Keep `All | Journals | Pages` mutually exclusive; add `Hide Tagged` as an independent toggle separated by a divider on the right.
- `Hide Tagged` defaults to `true` (hiding pure-tag references) and persists across route changes; `currentMode` still resets to `"all"` on route change.
- Classify a referencing page as pure-tag only when *all* its referencing blocks to the target page are property blocks referencing the target solely via `tags::` (or org `:tags:`).
- Never mutate or reorder Logseq's React-managed DOM nodes; use CSS class toggling (`.link-filter-show`).
- Fail safe: if `getPageLinkedReferences` fails or returns null, hide nothing as tagged.
- No new npm dependencies required.

## Review Focus
1. **Mixed tag + body reference:** Page B has `tags:: [[Page A]]` in properties AND mentions `[[Page A]]` in a body block — must NOT be hidden.
2. **Same property block, multiple properties:** Page B's property block has both `tags:: [[Page A]]` and `related:: [[Page A]]` — must NOT be hidden.
3. **Target page aliases:** Page A has `alias:: PA` and Page B has `tags:: [[PA]]` — must be recognized as pure-tag reference.
4. **Org-mode and bracketless / `#tag` syntax:** `tags:: Page A`, `tags:: #Page-A`, `tags:: [[Page A]], [[Other]]`, and `:PROPERTIES:\n:tags: [[Page A]]\n:END:` — must be recognized as pure-tag references.
5. **Prose block with inline `tags::` or empty/null API results:** A body block containing prose plus `tags:: [[Page A]]` must NOT be classified as pure-tag; `null`/empty `getPageLinkedReferences` must safely return an empty set.

---

### Task 1: Pure-Tag Classification & Visibility Logic

**Files:**
- Create: `src/tag-filter.ts`
- Test: `tests/tag-filter.test.ts`

**Interfaces:**
- Produces:
  - `export type FilterMode = "all" | "journal-only" | "non-journal-only";`
  - `export interface RefBlockLike { content: string; properties?: Record<string, unknown>; "preBlock?"?: boolean; "pre-block?"?: boolean; [key: string]: unknown; }`
  - `export interface RefPageLike { name: string; originalName?: string; "journal?"?: boolean; properties?: Record<string, unknown>; [key: string]: unknown; }`
  - `export function getTargetPageNames(pageName: string, aliases?: unknown): Set<string>`
  - `export function isPureTagBlock(block: RefBlockLike, targetNames: Set<string>): boolean`
  - `export function isPureTagReference(blocks: RefBlockLike[], targetNames: Set<string>): boolean`
  - `export function buildPureTagPageSet(linkedRefs: Array<[RefPageLike, RefBlockLike[]]> | null | undefined, targetNames: Set<string>): Set<string>`
  - `export function shouldShowReference(opts: { mode: FilterMode; hideTagged: boolean; isJournal: boolean; isPureTag: boolean }): boolean`

- [ ] **Step 1: Write failing tests in `tests/tag-filter.test.ts`**

Cover:
- `getTargetPageNames` normalizes page name and array/string aliases to lowercase.
- `isPureTagBlock` returns `true` for markdown `tags:: [[Page A]]`, `tags:: Page A`, `tags:: #Page-A`, `tags:: [[Page A]], [[Other]]`, case-insensitive match, alias match, and org `:PROPERTIES:\n:tags: [[Page A]]\n:END:`.
- `isPureTagBlock` returns `false` when another property in the same block references target (`related:: [[Page A]]`), when prose lines exist in the block, or when `tags` does not contain the target.
- `isPureTagReference` returns `true` when all referencing blocks are pure tag blocks, `false` when mixed with a body block or when `blocks` is empty.
- `buildPureTagPageSet` collects lowercased `name` and `originalName` of pure-tag pages and returns an empty set for `null` / `undefined`.
- `shouldShowReference` checks all combinations of `mode` (`all`, `journal-only`, `non-journal-only`), `hideTagged`, `isJournal`, and `isPureTag`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/tag-filter.test.ts`
Expected: FAIL with module not found (`../src/tag-filter.ts`)

- [ ] **Step 3: Implement `src/tag-filter.ts`**

Implement the five exported functions and types matching the Interfaces block.
- Property-only block detection: either `block["preBlock?"] === true || block["pre-block?"] === true` OR all non-empty lines match markdown `^[a-zA-Z0-9_-]+::` or org `:PROPERTIES:` / `:key: value` / `:END:`.
- Tag matching: check `block.properties?.tags` (array or string, stripping `#` and `[[...]]`, lowercased) AND parse `tags::` / `:tags:` lines in `block.content` as fallback when `properties` is absent.
- Non-tag reference check: strip `tags:: ...` / `:tags: ...` lines from `block.content` and check whether any remaining line contains `[[name]]`, `#name`, `#[[name]]`, or a property value referencing `name` (case-insensitive) for any `name` in `targetNames`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/tag-filter.test.ts`
Expected: PASS (all tests green)

- [ ] **Step 5: Commit**

```bash
git add src/tag-filter.ts tests/tag-filter.test.ts
git commit -m "feat: add pure-tag linked reference classification logic"
```

---

### Task 2: Integrate `Hide Tagged` Toggle in `src/main.tsx` and Update Docs

**Files:**
- Modify: `src/main.tsx`
- Modify: `README.md`

**Interfaces:**
- Consumes from `src/tag-filter.ts`:
  - `FilterMode`, `getTargetPageNames`, `buildPureTagPageSet`, `shouldShowReference`

- [ ] **Step 1: Update `src/main.tsx` to integrate `Hide Tagged` toggle and pure-tag filtering**

Details:
- State: `let hideTagged = true;` (persists across `onRouteChanged`); `const pureTagCache = new Map<string, Set<string>>();` (cleared on `onRouteChanged` and invalidated when DOM mutates).
- Classes: `TOGGLE_BTN_CLASS = "link-filter-toggle-btn"`, `DIVIDER_CLASS = "link-filter-divider"`.
- Styles: add `.${DIVIDER_CLASS}` (1px vertical hairline divider) and `.${TOGGLE_BTN_CLASS}` (matching `.${BTN_CLASS}` with `.active` state).
- `getSectionTargetPageName(refSection: Element): Promise<string | null>`: inspect closest `.page` / `.sidebar-item` / `[data-page]` title element (`.page-title`, `h1.title`, `[data-ref]`) to support right sidebar, falling back to `logseq.Editor.getCurrentPage()`.
- `getPureTagPagesForTarget(targetPageName: string): Promise<Set<string>>`: fetch `logseq.Editor.getPage(targetPageName)` (for aliases) and `logseq.Editor.getPageLinkedReferences(targetPageName)`, return `buildPureTagPageSet(...)`, cached in `pureTagCache`, catching errors and returning empty `Set`.
- `updateHideStyle()`: only remove `hideStyleEl` when `currentMode === "all" && !hideTagged`; otherwise inject the CSS hide/show rules.
- `markVisibleGroups()`: for each `.references.page-linked`, resolve target page -> `pureTagPages`, check `isJournal` and `isPureTag`, apply `SHOW_CLASS` via `shouldShowReference`, and update that section's `Hide Tagged` button label (`Hide Tagged` or `Hide Tagged (N)` when `N > 0`) and `.active` class.
- `injectFilterBar()`: render `All`, `Journals`, `Pages`, divider, and `Hide Tagged` toggle button; call `updateHideStyle()` and `markVisibleGroups()` immediately after injection.
- `attachDelegate()`: handle clicks on `.${TOGGLE_BTN_CLASS}` to toggle `hideTagged`, update styles, mark visible groups, and sync active state on all toggle buttons.
- `setupObserver()` & `onRouteChanged()`: clear `pureTagCache` on route change; keep `hideTagged` value across route changes; re-run `markVisibleGroups()` on DOM mutations whenever `currentMode !== "all" || hideTagged`.

- [ ] **Step 2: Update `README.md` to document `Hide Tagged`**

Add a bullet for **Hide Tagged** explaining that it hides pages linked solely via `tags::` properties (on by default) and keeps pages with body references visible.

- [ ] **Step 3: Run unit tests and production build**

Run: `node --test tests/tag-filter.test.ts && pnpm run build`
Expected: All tests PASS and `tsc && vite build` exits with code 0.

- [ ] **Step 4: Commit**

```bash
git add src/main.tsx README.md
git commit -m "feat: add Hide Tagged toggle for pure-tag linked references"
```
