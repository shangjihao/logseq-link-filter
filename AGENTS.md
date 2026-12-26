# AGENTS.md

Logseq plugin that filters and groups **Linked References** (Pages first, then Journals grouped by the recent 12 months and collapsible older years).

## Verification

- Run `node --test tests/grouping.test.ts` and `pnpm build` (`tsc && vite build`) until both pass.
- `package.json` has no `test` script and `tsconfig.json` only includes `./src`; unit tests run directly via Node 24+ native TypeScript execution.

## Architecture

- **Direct DOM injection, not React UI**: `src/App.tsx`, `src/utils.ts`, and `src/index.css` are unused template boilerplate (`App` returns `null` and `index.css` is not imported). Put all runtime UI, styles (`logseq.provideStyle`), and DOM logic in `src/main.tsx`, targeting the host document (`top?.document ?? parent.document`).
- **Pure layout seam**: Keep filtering, sorting, date parsing, and header/folding decisions in `src/grouping.ts` (`planReferenceLayout`) as pure TypeScript with zero DOM or Logseq dependencies so every layout rule is unit-tested in `tests/grouping.test.ts`. `src/main.tsx` fetches page metadata, resolves slots, and applies the planned layout.

## Host DOM Invariants

- **Slot-only mutation**: Mutate only each `.references-blocks-item`'s direct-child slot under `.references-blocks-wrap` (typically `.lazy-visibility`) — set flex `order`, toggle `lf-filter-hidden` / `lf-year-fold` / `lf-year-hidden`, and prepend `.lf-heads` — keeping `.references-blocks-item` and its block descendants untouched so native Logseq styles stay intact.
- **Lazy placeholders**: Unmounted `.references-blocks-wrap > *` placeholders stay below ordered items via CSS `order: 1000000`; strip stale plugin classes, inline `order`, `.lf-heads`, and `data-lf-head-sig` from slots without an active `.references-blocks-item`.
- **Filter bar & delegated clicks**: Insert `.logseq-link-filter-filter-bar` as an `afterend` sibling of `.foldable-title` so clicks stay outside Logseq's fold/unfold handler. Handle all plugin clicks through the single capture-phase listener on `getDoc()` so they survive DOM re-renders.
- **Cross-frame & observer safety**: Plugin code runs in an iframe while injected elements live in the parent document — check `node.nodeType === 1` rather than `instanceof Element` (which fails across realms). Flush plugin DOM writes with `observer?.takeRecords()` and recognize every plugin-owned root element in `isPluginOnlyNode` to prevent `MutationObserver` loops.
- **Async layout races**: `layoutRefSection` awaits `logseq.Editor.getPage`; guard DOM writes with the per-section `sectionLayoutGen` counter and `slot.isConnected`.
- **Teardown**: Remove every injected element, listener, observer, plugin class, inline `order`, and `data-lf-*` attribute in `logseq.beforeunload` (`cleanupDom`).

## Releases & Git Workflow

- **No direct pushes to `main`**: Always create a feature branch, push it, and open a Pull Request targeting `main` (do not push directly to `main`).
- Merging to `main` runs `semantic-release` (`conventionalcommits` preset) via `.github/workflows/main.yml`, building `dist/` and publishing a GitHub Release zip (`npmPublish: false`). Use Conventional Commit messages (`feat:`, `fix:`, etc.) for commits / PR squash titles on `main`.
