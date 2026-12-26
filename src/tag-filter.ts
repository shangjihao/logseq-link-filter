export type FilterMode = "all" | "journal-only" | "non-journal-only";

export interface RefBlockLike {
  content: string;
  properties?: Record<string, unknown>;
  children?: unknown[];
  "preBlock?"?: boolean;
  "pre-block?"?: boolean;
  [key: string]: unknown;
}

export interface RefPageLike {
  name: string;
  originalName?: string;
  "journal?"?: boolean;
  properties?: Record<string, unknown>;
  [key: string]: unknown;
}

const MD_PROP_LINE_RE = /^[a-zA-Z0-9_-]+::(?:\s|$)/;
const MD_TAGS_LINE_RE = /^tags::(.*)$/i;
const ORG_DRAWER_RE = /^:(?:PROPERTIES|END):$/i;
const ORG_PROP_LINE_RE = /^:[a-zA-Z0-9_-]+:(?:\s|$)/;
const ORG_TAGS_LINE_RE = /^:tags:(.*)$/i;

function normalizePageName(raw: string): string {
  let s = raw.trim();
  if (s.startsWith("#")) {
    s = s.slice(1).trim();
  }
  if (s.startsWith("[[") && s.endsWith("]]")) {
    s = s.slice(2, -2).trim();
  }
  return s.toLowerCase();
}

function parseValueList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === "string")
      .map(normalizePageName)
      .filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map(normalizePageName)
      .filter(Boolean);
  }
  return [];
}

export function getTargetPageNames(
  pageName: string,
  aliases?: unknown
): Set<string> {
  const names = new Set<string>();
  const primary = normalizePageName(pageName);
  if (primary) names.add(primary);

  for (const alias of parseValueList(aliases)) {
    names.add(alias);
  }

  return names;
}

function isPropertyOnlyContent(content: string): boolean {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) return false;

  return lines.every(
    (line) =>
      MD_PROP_LINE_RE.test(line) ||
      ORG_DRAWER_RE.test(line) ||
      ORG_PROP_LINE_RE.test(line)
  );
}

function extractTagsFromBlock(block: RefBlockLike): Set<string> {
  const tags = new Set<string>();

  if (block.properties && "tags" in block.properties) {
    for (const tag of parseValueList(block.properties.tags)) {
      tags.add(tag);
    }
  }

  const lines = (block.content || "").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const mdMatch = line.match(MD_TAGS_LINE_RE);
    const orgMatch = line.match(ORG_TAGS_LINE_RE);
    const tagText = mdMatch?.[1] ?? orgMatch?.[1];
    if (tagText !== undefined) {
      for (const tag of parseValueList(tagText)) {
        tags.add(tag);
      }
      const wikiLinkRe = /\[\[([^\]]+)\]\]/g;
      let match: RegExpExecArray | null;
      while ((match = wikiLinkRe.exec(tagText)) !== null) {
        const normalized = normalizePageName(match[1]);
        if (normalized) tags.add(normalized);
      }
      const hashTagRe = /(?:^|\s)#([^\s,[\]#]+)/g;
      while ((match = hashTagRe.exec(tagText)) !== null) {
        const normalized = normalizePageName(match[1]);
        if (normalized) tags.add(normalized);
      }
    }
  }

  return tags;
}

function lineReferencesTarget(line: string, targetNames: Set<string>): boolean {
  // Check [[Page Name]] and #[[Page Name]] references
  const wikiLinkRe = /\[\[([^\]]+)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = wikiLinkRe.exec(line)) !== null) {
    if (targetNames.has(normalizePageName(match[1]))) {
      return true;
    }
  }

  // Check #tag references
  const hashTagRe = /(?:^|\s)#([^\s,[\]#]+)/g;
  while ((match = hashTagRe.exec(line)) !== null) {
    if (targetNames.has(normalizePageName(match[1]))) {
      return true;
    }
  }

  // Check property value items (e.g. related:: Page A)
  const mdPropIdx = line.indexOf("::");
  if (mdPropIdx !== -1) {
    const val = line.slice(mdPropIdx + 2);
    for (const item of parseValueList(val)) {
      if (targetNames.has(item)) return true;
    }
  } else {
    const orgPropMatch = line.match(/^:[a-zA-Z0-9_-]+:(.*)$/);
    if (orgPropMatch) {
      for (const item of parseValueList(orgPropMatch[1])) {
        if (targetNames.has(item)) return true;
      }
    }
  }

  return false;
}

export function isPureTagBlock(
  block: RefBlockLike,
  targetNames: Set<string>
): boolean {
  if (targetNames.size === 0) return false;
  const isPreBlock =
    block["preBlock?"] === true || block["pre-block?"] === true;
  if (!isPreBlock) return false;
  if (Array.isArray(block.children) && block.children.length > 0) return false;
  if (!isPropertyOnlyContent(block.content || "")) return false;

  const tags = extractTagsFromBlock(block);
  let hasTargetTag = false;
  for (const tag of tags) {
    if (targetNames.has(tag)) {
      hasTargetTag = true;
      break;
    }
  }
  if (!hasTargetTag) return false;

  const lines = (block.content || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    if (
      MD_TAGS_LINE_RE.test(line) ||
      ORG_TAGS_LINE_RE.test(line) ||
      ORG_DRAWER_RE.test(line)
    ) {
      continue;
    }
    if (lineReferencesTarget(line, targetNames)) {
      return false;
    }
  }

  return true;
}

export function isPureTagReference(
  blocks: RefBlockLike[],
  targetNames: Set<string>
): boolean {
  if (!Array.isArray(blocks) || blocks.length === 0) return false;
  return blocks.every((block) => isPureTagBlock(block, targetNames));
}

export function buildPureTagPageSet(
  linkedRefs: Array<[RefPageLike, RefBlockLike[]]> | null | undefined,
  targetNames: Set<string>
): Set<string> {
  const pureTagPages = new Set<string>();
  if (!linkedRefs || targetNames.size === 0) return pureTagPages;

  for (const [page, blocks] of linkedRefs) {
    if (isPureTagReference(blocks, targetNames)) {
      if (page?.name) {
        pureTagPages.add(normalizePageName(page.name));
      }
      if (page?.originalName) {
        pureTagPages.add(normalizePageName(page.originalName));
      }
    }
  }

  return pureTagPages;
}

export function shouldShowReference(opts: {
  mode: FilterMode;
  hideTagged: boolean;
  isJournal: boolean;
  isPureTag: boolean;
}): boolean {
  if (opts.hideTagged && opts.isPureTag) {
    return false;
  }
  if (opts.mode === "journal-only") {
    return opts.isJournal;
  }
  if (opts.mode === "non-journal-only") {
    return !opts.isJournal;
  }
  return true;
}
