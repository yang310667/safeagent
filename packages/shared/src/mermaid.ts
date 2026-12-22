const MERMAID_RESERVED_IDS = new Set([
  'end',
  'subgraph',
  'graph',
  'flowchart',
  'mindmap',
  'direction',
  'style',
  'class',
  'classdef',
  'click',
  'linkstyle',
  'call',
]);

const UNICODE_ARROWS_REGEX = /[→➜➔⇒⟶]/g;

export interface MermaidStaticValidationResult {
  valid: boolean;
  errors: string[];
}

export function sanitizeMermaidLabelText(raw: string): string {
  return raw
    .replace(/&quot;/gi, '＂')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '＜')
    .replace(/&gt;/gi, '＞')
    .replace(/\\r\\n|\\n|\\r/g, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/"/g, '＂')
    .replace(/`/g, "'")
    .replace(/\\+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Splits text by delimiter characters only when outside double quotes and brackets.
 */
function splitTopLevelStatements(input: string): string[] {
  const out: string[] = [];
  let buf = '';
  let inQuotes = false;
  let squareDepth = 0;
  let braceDepth = 0;
  let parenDepth = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '\n') {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      inQuotes = false;
      squareDepth = 0;
      braceDepth = 0;
      parenDepth = 0;
      continue;
    }

    if (ch === '"' && squareDepth + braceDepth + parenDepth === 0) {
      inQuotes = !inQuotes;
      buf += ch;
      continue;
    }

    if (!inQuotes) {
      if (ch === '[') squareDepth++;
      else if (ch === ']' && squareDepth > 0) squareDepth--;
      else if (ch === '{') braceDepth++;
      else if (ch === '}' && braceDepth > 0) braceDepth--;
      else if (ch === '(') parenDepth++;
      else if (ch === ')' && parenDepth > 0) parenDepth--;

      if (ch === ';' && squareDepth + braceDepth + parenDepth === 0) {
        if (buf.trim()) out.push(buf.trim());
        buf = '';
        continue;
      }
    }

    buf += ch;
  }

  if (buf.trim()) out.push(buf.trim());
  return out;
}

/**
 * Converts escaped `\n` / `\r\n` sequences that sit outside quoted node labels into real newlines
 * so LLM JSON-escaped diagrams parse cleanly in Mermaid v12.4.1.
 */
function decodeEscapedNewlines(raw: string): string {
  if (!raw.includes('\\n') && !raw.includes('\\r')) return raw;
  let result = '';
  let squareDepth = 0;
  let braceDepth = 0;
  let parenDepth = 0;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (ch === '[' || ch === '{' || ch === '(') {
      if (ch === '[') squareDepth++;
      else if (ch === '{') braceDepth++;
      else parenDepth++;
      result += ch;
      continue;
    }
    if (ch === ']' || ch === '}' || ch === ')') {
      if (ch === ']' && squareDepth > 0) squareDepth--;
      else if (ch === '}' && braceDepth > 0) braceDepth--;
      else if (ch === ')' && parenDepth > 0) parenDepth--;
      result += ch;
      continue;
    }

    if (ch === '\\' && next === 'r' && raw[i + 2] === '\\' && raw[i + 3] === 'n') {
      result += squareDepth + braceDepth + parenDepth === 0 ? '\n' : ' ';
      i += 3;
      continue;
    }
    if (ch === '\\' && next === 'n') {
      result += squareDepth + braceDepth + parenDepth === 0 ? '\n' : ' ';
      i += 1;
      continue;
    }
    if (ch === '\\' && next === 't') {
      result += '  ';
      i += 1;
      continue;
    }

    result += ch;
  }

  return result;
}

interface ParsedNodeShape {
  opener: string;
  closer: string;
  bodyStart: number;
}

const SHAPE_PAIRS: Array<[string, string]> = [
  ['(["', '"])'],
  ['[["', '"]]'],
  ['(("', '"))'],
  ['[("', '")]'],
  ['{{"', '"}}'],
  ['["', '"]'],
  ['{"', '"}'],
  ['("', '")'],
  ['([', '])'],
  ['[[', ']]'],
  ['((', '))'],
  ['[(', ')]'],
  ['{{', '}}'],
  ['[', ']'],
  ['{', '}'],
  ['(', ')'],
];

const SHAPE_CANONICAL_OPEN_CLOSE: Record<string, [string, string]> = {
  '(["': ['(["', '"])'],
  '([': ['(["', '"])'],
  '[["': ['[["', '"]]'],
  '[[': ['[["', '"]]'],
  '(("': ['(("', '"))'],
  '((': ['(("', '"))'],
  '[("': ['[("', '")]'],
  '[(': ['[("', '")]'],
  '{{"': ['{{"', '"}}'],
  '{{': ['{{"', '"}}'],
  '["': ['["', '"]'],
  '[': ['["', '"]'],
  '{"': ['{"', '"}'],
  '{': ['{"', '"}'],
  '("': ['("', '")'],
  '(': ['("', '")'],
};

function detectShapeStart(segment: string, idx: number): ParsedNodeShape | null {
  for (const [opener, closer] of SHAPE_PAIRS) {
    if (segment.startsWith(opener, idx)) {
      return { opener, closer, bodyStart: idx + opener.length };
    }
  }
  return null;
}

/**
 * Finds the end index of a node shape body starting at `shape.bodyStart`.
 */
function findShapeCloseIndex(segment: string, shape: ParsedNodeShape): number {
  const { opener, closer } = shape;

  // Quoted shape (`["..." ]`, `{"..." }`, etc.): look for closing token followed by separator or end
  if (opener.endsWith('"')) {
    let searchFrom = shape.bodyStart;
    while (searchFrom < segment.length) {
      const candidate = segment.indexOf(closer, searchFrom);
      if (candidate === -1) break;
      const after = segment.slice(candidate + closer.length);
      if (
        after.length === 0 ||
        /^\s*(?:$|&|-->|-.->|==>|---|->|--\s)/.test(after)
      ) {
        return candidate;
      }
      searchFrom = candidate + 1;
    }
    const lastIdx = segment.lastIndexOf(closer);
    return lastIdx >= shape.bodyStart ? lastIdx : -1;
  }

  // Unquoted shape (`[...]`, `{...}`, `(...)`): count balanced brackets
  const openChar = opener[opener.length - 1];
  const closeChar = closer[0];
  let depth = opener.length;
  for (let i = shape.bodyStart; i < segment.length; i++) {
    const ch = segment[i];
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        // For double delimiters like `))`, consume matching remainder if needed
        const matchEnd = i - (closer.length - 1);
        return matchEnd >= shape.bodyStart ? matchEnd : i;
      }
    }
  }
  return -1;
}

interface IdAllocator {
  map: Map<string, string>;
  used: Set<string>;
  counter: number;
}

function allocateSafeNodeId(rawId: string, allocator: IdAllocator): string {
  const trimmed = rawId.trim();
  const existing = allocator.map.get(trimmed);
  if (existing) return existing;

  const isCleanAsciiId =
    /^[A-Za-z][A-Za-z0-9_]*$/.test(trimmed) && !MERMAID_RESERVED_IDS.has(trimmed.toLowerCase());

  if (isCleanAsciiId && !allocator.used.has(trimmed)) {
    allocator.map.set(trimmed, trimmed);
    allocator.used.add(trimmed);
    return trimmed;
  }

  let candidate = '';
  do {
    allocator.counter += 1;
    candidate = `N${allocator.counter}`;
  } while (allocator.used.has(candidate));

  allocator.map.set(trimmed, candidate);
  allocator.used.add(candidate);
  return candidate;
}

function normalizeNodeGroup(groupExpr: string, allocator: IdAllocator): string {
  const tokens: string[] = [];
  let cursor = 0;

  while (cursor < groupExpr.length) {
    while (cursor < groupExpr.length && (groupExpr[cursor] === ' ' || groupExpr[cursor] === '&')) {
      cursor++;
    }
    if (cursor >= groupExpr.length) break;

    // Extract raw node ID up to shape opener, whitespace, `&`, or end
    let idEnd = cursor;
    while (
      idEnd < groupExpr.length &&
      groupExpr[idEnd] !== '[' &&
      groupExpr[idEnd] !== '{' &&
      groupExpr[idEnd] !== '(' &&
      groupExpr[idEnd] !== '&'
    ) {
      idEnd++;
    }

    const rawIdPart = groupExpr.slice(cursor, idEnd).trim();
    const afterIdSpaceTrimmed = groupExpr.slice(idEnd);
    const shape = detectShapeStart(afterIdSpaceTrimmed, 0);

    if (!rawIdPart && !shape) {
      break;
    }

    const safeId = allocateSafeNodeId(rawIdPart || `node_${allocator.counter + 1}`, allocator);

    if (shape) {
      const closeRel = findShapeCloseIndex(afterIdSpaceTrimmed, shape);
      if (closeRel !== -1) {
        const innerRaw = afterIdSpaceTrimmed.slice(shape.bodyStart, closeRel);
        const cleanLabel = sanitizeMermaidLabelText(innerRaw) || safeId;
        const [canonOpen, canonClose] = SHAPE_CANONICAL_OPEN_CLOSE[shape.opener] ?? ['["', '"]'];
        tokens.push(`${safeId}${canonOpen}${cleanLabel}${canonClose}`);
        cursor = idEnd + closeRel + shape.closer.length;
        continue;
      }
    }

    tokens.push(safeId);
    cursor = idEnd;
  }

  return tokens.join(' & ');
}

interface EdgeSegmentSplit {
  parts: string[];
  connectors: string[];
}

/**
 * Splits a flowchart statement line by arrow connectors outside quotes and node brackets,
 * normalizing `->`, `→`, `➜`, edge pipes `|...|`, and `-- label -->` connectors.
 */
function splitStatementByArrows(line: string): EdgeSegmentSplit {
  const parts: string[] = [];
  const connectors: string[] = [];

  let buf = '';
  let inQuotes = false;
  let squareDepth = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  let i = 0;

  while (i < line.length) {
    const ch = line[i];

    if (ch === '"' && squareDepth + braceDepth + parenDepth === 0) {
      inQuotes = !inQuotes;
      buf += ch;
      i++;
      continue;
    }

    if (!inQuotes) {
      if (ch === '[') squareDepth++;
      else if (ch === ']' && squareDepth > 0) squareDepth--;
      else if (ch === '{') braceDepth++;
      else if (ch === '}' && braceDepth > 0) braceDepth--;
      else if (ch === '(') parenDepth++;
      else if (ch === ')' && parenDepth > 0) parenDepth--;
    }

    const atTopLevel = !inQuotes && squareDepth + braceDepth + parenDepth === 0;
    if (atTopLevel) {
      const rest = line.slice(i);

      // 1) Unicode arrows (e.g. `→`, `➜`, `➔`) optionally followed by `|label|`
      const uniMatch = rest.match(/^(?:[→➜➔⇒⟶])\s*(?:[|｜]([^|｜\n]+)[|｜])?/);
      if (uniMatch) {
        parts.push(buf.trim());
        buf = '';
        const edgeLabel = uniMatch[1] ? sanitizeMermaidLabelText(uniMatch[1].replace(/^"|"$/g, '')) : '';
        connectors.push(edgeLabel ? `-->|"${edgeLabel}"|` : '-->');
        i += uniMatch[0].length;
        continue;
      }

      // 2) Standard / dotted / thick Mermaid arrows (`-->`, `-.->`, `==>`, `---`, or single `->`)
      // with optional `|edge label|`
      const arrowPipeMatch = rest.match(
        /^(\.->|-.->|==>|---|-->|->)\s*(?:[|｜]([^|｜\n]+)[|｜])?/,
      );
      if (arrowPipeMatch) {
        parts.push(buf.trim());
        buf = '';
        const rawArrow = arrowPipeMatch[1] === '->' ? '-->' : arrowPipeMatch[1];
        const edgeLabel = arrowPipeMatch[2]
          ? sanitizeMermaidLabelText(arrowPipeMatch[2].replace(/^"|"$/g, ''))
          : '';
        connectors.push(edgeLabel ? `${rawArrow}|"${edgeLabel}"|` : rawArrow);
        i += arrowPipeMatch[0].length;
        continue;
      }

      // 3) Inline text arrow form: `-- "label" -->` or `-- label -->`
      const inlineLabelArrow = rest.match(/^--\s+([^->\n]{1,60}?)\s+-->/);
      if (inlineLabelArrow) {
        parts.push(buf.trim());
        buf = '';
        const edgeLabel = sanitizeMermaidLabelText(inlineLabelArrow[1].replace(/^"|"$/g, ''));
        connectors.push(edgeLabel ? `-->|"${edgeLabel}"|` : '-->');
        i += inlineLabelArrow[0].length;
        continue;
      }
    }

    buf += ch;
    i++;
  }

  parts.push(buf.trim());
  return { parts, connectors };
}

/**
 * Normalizes raw Mermaid strings from local generators, LLM responses, or persisted JSON
 * into clean, Mermaid v12.4.1 compatible syntax with alphanumeric node IDs and double-quoted labels.
 */
export function normalizeMermaidCode(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';

  const strippedFences = raw
    .split('')
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
    })
    .join('')
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(/^```(?:mermaid)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  if (!strippedFences) return '';

  const withRealNewlines = decodeEscapedNewlines(strippedFences);
  const firstWord = withRealNewlines.match(/^(mindmap|sequenceDiagram|stateDiagram(?:-v2)?)\b/i);

  // Preserve indentation-sensitive diagram types cleanly
  if (firstWord) {
    const headerMatch = withRealNewlines.match(
      /^(mindmap|sequenceDiagram|stateDiagram(?:-v2)?)(?:[ \t]+([^\n]+))?/i,
    );
    const lines = withRealNewlines.split('\n').map((l) => l.replace(/\t/g, '  ').trimEnd());
    if (headerMatch && headerMatch[2]?.trim() && /^mindmap$/i.test(headerMatch[1])) {
      lines[0] = headerMatch[1];
      lines.splice(1, 0, `  ${headerMatch[2].trim()}`);
    }
    return lines.filter((l) => l.trim().length > 0).join('\n');
  }

  // Extract or enforce `flowchart` / `graph` header onto line 1
  const headerInlineMatch = withRealNewlines.match(
    /^(flowchart|graph)\s+(TD|TB|LR|RL|BT)(?:\s+([\s\S]+))?$/i,
  );
  const headerLine = headerInlineMatch
    ? `${headerInlineMatch[1].toLowerCase() === 'graph' ? 'graph' : 'flowchart'} ${headerInlineMatch[2].toUpperCase()}`
    : 'flowchart TD';
  const bodyRaw = headerInlineMatch
    ? (headerInlineMatch[3] ?? '')
    : withRealNewlines.replace(/^(?:flowchart|graph)\b[^\n]*/i, '').trim();

  const allocator: IdAllocator = {
    map: new Map<string, string>(),
    used: new Set<string>(),
    counter: 0,
  };

  const statements = splitTopLevelStatements(bodyRaw);
  const normalizedLines: string[] = [headerLine];

  for (const stmt of statements) {
    if (!stmt) continue;

    if (
      stmt.startsWith('%%') ||
      /^(?:subgraph|end|direction|classDef|class|style|linkStyle|click)\b/i.test(stmt)
    ) {
      normalizedLines.push(stmt.startsWith('%%') || /^(?:subgraph|end)\b/i.test(stmt) ? stmt : `  ${stmt}`);
      continue;
    }

    const { parts, connectors } = splitStatementByArrows(stmt);
    if (parts.length === 0 || !parts[0]) continue;

    const normalizedParts = parts.map((p) => normalizeNodeGroup(p, allocator));
    if (connectors.length === 0) {
      if (normalizedParts[0]) normalizedLines.push(`  ${normalizedParts[0]}`);
      continue;
    }

    let rebuilt = normalizedParts[0];
    for (let idx = 0; idx < connectors.length; idx++) {
      const nextPart = normalizedParts[idx + 1] ?? '';
      if (!nextPart) continue;
      rebuilt += ` ${connectors[idx]} ${nextPart}`;
    }
    normalizedLines.push(`  ${rebuilt}`);
  }

  return normalizedLines.join('\n').trim();
}

export interface MermaidRepairableGuide {
  diagrams?: Array<{ mermaidCode: string }>;
  knowledgeUnits?: Array<{ visualData?: { mermaidCode?: string } }>;
}

/**
 * Normalizes every Mermaid diagram in a StudyGuide document/payload in-place-safe copy.
 */
export function repairStudyGuideMermaidDiagrams<T extends MermaidRepairableGuide>(guide: T): T {
  const repairedDiagrams = Array.isArray(guide.diagrams)
    ? guide.diagrams.map((diag) => ({
        ...diag,
        mermaidCode: normalizeMermaidCode(diag.mermaidCode),
      }))
    : guide.diagrams;

  const repairedUnits = Array.isArray(guide.knowledgeUnits)
    ? guide.knowledgeUnits.map((unit) => {
        if (!unit.visualData?.mermaidCode) return unit;
        return {
          ...unit,
          visualData: {
            ...unit.visualData,
            mermaidCode: normalizeMermaidCode(unit.visualData.mermaidCode),
          },
        };
      })
    : guide.knowledgeUnits;

  return {
    ...guide,
    ...(repairedDiagrams !== undefined ? { diagrams: repairedDiagrams } : {}),
    ...(repairedUnits !== undefined ? { knowledgeUnits: repairedUnits } : {}),
  };
}

function splitTopLevelAmpersands(expr: string): string[] {
  const result: string[] = [];
  let buf = '';
  let inQuotes = false;
  let depth = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '"' && depth === 0) {
      inQuotes = !inQuotes;
      buf += ch;
      continue;
    }
    if (!inQuotes) {
      if (ch === '[' || ch === '{' || ch === '(') depth++;
      else if ((ch === ']' || ch === '}' || ch === ')') && depth > 0) depth--;
      else if (ch === '&' && depth === 0) {
        if (buf.trim()) result.push(buf.trim());
        buf = '';
        continue;
      }
    }
    buf += ch;
  }
  if (buf.trim()) result.push(buf.trim());
  return result;
}

/**
 * Lightweight static syntax check usable inside Node, Cloudflare Workers, and Quality Reviewer
 * even where DOMPurify / SVG layout APIs are unavailable.
 */
export function validateMermaidSyntaxStructure(raw: string): MermaidStaticValidationResult {
  const errors: string[] = [];
  const trimmed = raw.trim();

  if (!trimmed) {
    return { valid: false, errors: ['Mermaid 圖表內容為空。'] };
  }

  if (/\\n/.test(trimmed)) {
    errors.push('包含未轉換之字面跳脫換行 \\n。');
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    return { valid: false, errors: ['Mermaid 圖表沒有任何有效語法行。'] };
  }

  const headerValid = /^(?:flowchart\s+(?:TD|TB|LR|RL|BT)|graph\s+(?:TD|TB|LR|RL|BT)|mindmap|sequenceDiagram|stateDiagram(?:-v2)?)$/i.test(
    lines[0],
  );
  if (!headerValid) {
    errors.push(`第 1 行圖表宣告格式不正確：「${lines[0]}」。`);
  }

  if (/^mindmap$/i.test(lines[0])) {
    if (lines.length < 2) errors.push('mindmap 缺少根節點內容。');
    return { valid: errors.length === 0, errors };
  }

  if (lines.length < 2) {
    errors.push('流程圖至少需要 1 行節點或連線定義。');
  }

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('%%') || /^(?:subgraph|end|direction|classDef|class|style|linkStyle|click)\b/i.test(line)) {
      continue;
    }

    if (UNICODE_ARROWS_REGEX.test(line)) {
      UNICODE_ARROWS_REGEX.lastIndex = 0;
      const outsideQuotedArrow = splitStatementByArrows(line).connectors.some((c) => !c.startsWith('--'));
      if (outsideQuotedArrow) {
        errors.push(`第 ${i + 1} 行包含非法箭頭符號，應使用 -->。`);
      }
    }

    // Verify balanced double quotes per line
    let quoteCount = 0;
    for (const ch of line) {
      if (ch === '"') quoteCount++;
    }
    if (quoteCount % 2 !== 0) {
      errors.push(`第 ${i + 1} 行雙引號未成對閉合。`);
    }

    // Ensure every node token on the line uses valid English/alphanumeric IDs
    const { parts } = splitStatementByArrows(line);
    for (const part of parts) {
      const idSegments = splitTopLevelAmpersands(part);
      for (const seg of idSegments) {
        const idMatch = seg.match(/^([^\s[{(]+)/);
        const nodeId = idMatch?.[1] ?? '';
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(nodeId) || MERMAID_RESERVED_IDS.has(nodeId.toLowerCase())) {
          errors.push(`第 ${i + 1} 行節點 ID「${nodeId || seg}」必須為英文或英數字且不得為保留字。`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
