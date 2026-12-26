# Hide Pure-Tag Linked References Design

## Intent & Why
Logseq's `Linked References` section includes pages whose only connection to the current page is `tags:: [[page-name]]`. Because Logseq already renders a dedicated `Pages tagged with page-name` section below, showing these pure-tag pages in `Linked References` is redundant and clutters actual content links.

## Scope & Goals
- **Goals**:
  - Add an independent toggle button next to `All | Journals | Pages` to hide/show pure-tag linked references.
  - Classify a referencing page as a **pure-tag reference** only when *all* of its referencing blocks to the target page are `tags::` property references (pages that have both `tags:: [[page]]` and body references remain visible as normal pages).
  - Default to hiding pure-tag references, and keep the toggle state across page navigation.
- **Non-goals**:
  - Do not modify Logseq's native `Pages tagged with ...` section.
  - Do not reorder or mutate Logseq's React-managed DOM nodes.
- **Anti-goals**:
  - Never accidentally hide pages that have real body-block references to the current page.

## Approaches Considered
1. **Approach A — Dedicated `Tagged` tab + push to bottom in `All`**: Adds a 4th mutually exclusive filter (`Tagged`) and uses CSS flex `order` to push tagged items to the bottom in `All`.
2. **Approach B — Independent `Hide Tagged` toggle in filter bar**: Keeps `All | Journals | Pages` and adds a prominent `Hide Tagged` button in the filter bar. Gives too much visual prominence to a rarely toggled control.
3. **Approach C — Collapsed `▸ Tagged Pages (N)` footer at the bottom (Chosen)**: Keeps the top filter bar clean (`All | Journals | Pages`) and moves pure-tag linked references to the bottom via CSS flex `order`, collapsed by default under a subtle `▸ Tagged Pages (N)` toggle.

## Design Decisions
- **UI layout**:
  - Top filter bar stays clean: `[ All ] [ Journals ] [ Pages ]`.
  - When pure-tag references exist in the active filter mode, a subtle collapsible button `▸ Tagged Pages (N)` is rendered at the bottom of the list (collapsed by default per section; clicking toggles to `▾ Tagged Pages (N)` and reveals the pure-tag items directly below it via CSS flex `order`).
  - If no pure-tag references match the active mode (e.g., `Journals` mode), the footer is not shown.
- **Pure-tag detection** (via Logseq Plugin API):
  - Query `logseq.Editor.getPageLinkedReferences(targetPageName)` to get `[refPage, blocks][]`.
  - A referencing page is a pure-tag reference iff `blocks.length > 0` and every block `b` in `blocks`:
    1. Is a property block (`preBlock?` / `pre-block?` or contains only `key:: value` lines / org `:PROPERTIES:` drawer) with `tags` referencing the target page (case-insensitive, including target page aliases if present).
    2. Does not reference the target page in any line outside `tags::`.
  - Using `getPageLinkedReferences` works even when `.references-blocks-item` is collapsed in the DOM, and fails safe (if API returns null/error, nothing is hidden as tagged).
- **Filtering integration**:
  - Keep the existing CSS-level hide/show mechanism (`.link-filter-show`).
  - Only bypass the hide stylesheet when `currentMode === "all" && !hideTagged`.
  - Resolve each `.references.page-linked` section's target page from its enclosing page container in the DOM (falling back to `logseq.Editor.getCurrentPage()`), so right-sidebar pages also filter accurately.

## Left to the Builder
- Extract pure-tag classification into pure helper functions (e.g. in `src/filter.ts` or `src/utils.ts`) so edge cases (markdown `tags::`, org `:tags:`, multiple tags, aliases, body + tag mix) are easy to unit-test.
- Cache per-page linked-reference classification with invalidation on route change / DOM mutation.
