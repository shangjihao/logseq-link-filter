# Logseq Link Filter

A Logseq plugin that organizes and filters the **Linked References** section without altering any original block styles:

- **Filter Bar**: Quickly toggle between **All**, **Journals**, and **Pages**
- **Pages, Journals & Tagged Pages Sections**:
  - Lists **Pages** first (`Pages · N`) and **Journals** below (`Journals · N`), newest first
  - Groups pages linked solely via `tags::` page properties at the bottom under a collapsed **▸ Tagged Pages · N** section (pages that also reference the current page in body blocks stay in `Pages`)
- **Month & Year Grouping for Journals**:
  - Recent 12 months (inclusive of the current month) are expanded and grouped by month (e.g. `December 2026 · 1`)
  - Older journals are collapsed by year (e.g. `▸ 2025 · 4`) — click a year header to expand it with month subheaders

<img width="328" height="77" alt="image" src="https://github.com/user-attachments/assets/9776cff1-93ec-4169-bc1b-2df6dfbd323a" />
