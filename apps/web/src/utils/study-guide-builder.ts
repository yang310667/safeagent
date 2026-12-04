import type {
  KnowledgeCategory,
  StudyComparisonTable,
  StudyExamModuleItem,
  StudyFlashcard,
  StudyGuideDocument,
  StudyGuideSection,
  StudyGuideStructurePayload,
  StudyLabPreferences,
  StudyMandatoryNumberRow,
  StudyMaterialSourceType,
  StudyQuizQuestion,
  StudyVisualDiagram,
} from '@safeagent/shared';
import { detectSuggestedCategory } from './document-parser';

const KEY_TERM_PATTERN =
  /(第\s*\d+(?:\s*之\s*\d+)?\s*條(?:\s*之\s*\d+)?|(?<![\d.])\d+\s*(?:小時|年)|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|日|天|分鐘|秒|歲|%|％|ppm|dB|分貝|伏特|V|度|公斤|kg|分)|LOTO|SDS|FR|SR|PPE|上鎖掛牌|局限空間|局部排氣|防墜|漏電斷路器)/g;

const HEADING_LINE_REGEX =
  /^(?:#{1,3}\s+.+|第\s*[一二三四五六七八九十\d]+\s*[篇編章節條單元].*|【[^】]{2,40}】|[壹貳參肆伍陸柒捌玖拾一二三四五六七八九十]+、.+)$/;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJsonForScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

function extractKeyTerms(text: string): string[] {
  const matches = text.match(KEY_TERM_PATTERN) ?? [];
  return Array.from(new Set(matches.map((m) => m.trim()))).slice(0, 8);
}

function cleanLinePrefix(line: string): string {
  return line
    .replace(/^#{1,3}\s+/, '')
    .replace(/^[-*•●◆▪]\s+/, '')
    .trim();
}

function splitParagraphSentences(rawBlock: string): string[] {
  return rawBlock
    .split(/(?<=[。！？；])\s+|\r?\n/)
    .map((line) => cleanLinePrefix(line))
    .filter((line) => line.length >= 6 && !/^\[PDF 第 \d+ 頁\]$/.test(line));
}

function sanitizeMermaidLabel(text: string): string {
  return text.replace(/"/g, '＂').replace(/\n/g, ' ').trim().slice(0, 36);
}

/**
 * Pure offline SVG diagram renderer for simple flowchart TD/LR statements.
 * Requires zero external CDN or runtime libraries inside standalone exported HTML files.
 */
export function renderOfflineFlowchartSvg(mermaidCode: string): string {
  const rawLines = mermaidCode
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(flowchart|graph|mindmap)\b/i.test(l));

  const nodeLabels = new Map<string, string>();
  const edges: Array<{ from: string; to: string; label?: string }> = [];

  function parseNodeToken(token: string): string {
    const trimmed = token.trim();
    const match = trimmed.match(/^([A-Za-z0-9_]+)\s*(?:\["([^"]+)"\]|\{"([^"]+)"\}|\("([^"]+)"\)|\[([^\]]+)\])?/);
    if (!match) return '';
    const id = match[1];
    const lbl = match[2] || match[3] || match[4] || match[5];
    if (lbl) {
      nodeLabels.set(id, lbl.trim());
    } else if (!nodeLabels.has(id)) {
      nodeLabels.set(id, id);
    }
    return id;
  }

  for (const line of rawLines) {
    const edgeMatch = line.match(/^(.+?)\s*-->\s*(?:\|"([^"]*)"\|\s*|--\s*"([^"]*)"\s*-->\s*)?(.+)$/);
    if (edgeMatch) {
      const leftPart = edgeMatch[1];
      const edgeLabel = (edgeMatch[2] || edgeMatch[3] || '').trim();
      const rightPart = edgeMatch[4];
      const fromIds = leftPart.split('&').map(parseNodeToken).filter(Boolean);
      const toIds = rightPart.split('&').map(parseNodeToken).filter(Boolean);
      for (const fId of fromIds) {
        for (const tId of toIds) {
          edges.push({ from: fId, to: tId, ...(edgeLabel ? { label: edgeLabel } : {}) });
        }
      }
    } else {
      parseNodeToken(line);
    }
  }

  const orderedIds = Array.from(nodeLabels.keys()).slice(0, 12);
  if (orderedIds.length === 0) return '';

  const nodeW = 280;
  const nodeH = 44;
  const gapY = 34;
  const padX = 40;
  const padY = 20;
  const totalW = nodeW + padX * 2 + 160;
  const totalH = padY * 2 + orderedIds.length * nodeH + Math.max(0, orderedIds.length - 1) * gapY;

  const posMap = new Map<string, { x: number; y: number }>();
  orderedIds.forEach((id, idx) => {
    posMap.set(id, { x: padX, y: padY + idx * (nodeH + gapY) });
  });

  const edgeSvgs = edges
    .map((edge, idx) => {
      const from = posMap.get(edge.from);
      const to = posMap.get(edge.to);
      if (!from || !to) return '';
      const x1 = from.x + nodeW / 2;
      const y1 = from.y + nodeH;
      const x2 = to.x + nodeW / 2;
      const y2 = to.y;
      const isDirectStep = Math.abs(y2 - from.y - nodeH - gapY) < 4;
      const curveOffset = isDirectStep ? 0 : 120 + (idx % 3) * 32;
      const pathD =
        curveOffset === 0
          ? `M ${x1} ${y1} L ${x2} ${y2}`
          : `M ${from.x + nodeW} ${from.y + nodeH / 2} C ${from.x + nodeW + curveOffset} ${from.y + nodeH / 2}, ${to.x + nodeW + curveOffset} ${to.y + nodeH / 2}, ${to.x + nodeW} ${to.y + nodeH / 2}`;
      const labelX = curveOffset === 0 ? x1 + 8 : from.x + nodeW + curveOffset * 0.65;
      const labelY = curveOffset === 0 ? (y1 + y2) / 2 + 4 : (from.y + to.y) / 2 + nodeH / 2;
      return `<path d="${pathD}" fill="none" stroke="#0f766e" stroke-width="1.8" marker-end="url(#studylab-arrow)" />${
        edge.label
          ? `<text x="${labelX}" y="${labelY}" font-size="11" font-weight="600" fill="#0f766e">${escapeHtml(edge.label)}</text>`
          : ''
      }`;
    })
    .join('');

  const nodeSvgs = orderedIds
    .map((id, idx) => {
      const pos = posMap.get(id)!;
      const label = nodeLabels.get(id) ?? id;
      const fill = idx === 0 ? '#eff6ff' : '#f8fafc';
      const stroke = idx === 0 ? '#1d4ed8' : '#0f766e';
      return `<g>
        <rect x="${pos.x}" y="${pos.y}" width="${nodeW}" height="${nodeH}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.6" />
        <text x="${pos.x + nodeW / 2}" y="${pos.y + 26}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b">${escapeHtml(label.slice(0, 26))}</text>
      </g>`;
    })
    .join('');

  return `<svg viewBox="0 0 ${totalW} ${totalH}" style="max-width:100%;height:auto;" role="img" aria-label="流程架構視覺圖">
    <defs>
      <marker id="studylab-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#0f766e" />
      </marker>
    </defs>
    ${edgeSvgs}
    ${nodeSvgs}
  </svg>`;
}

function buildLocalComparisonTables(sections: StudyGuideSection[]): StudyComparisonTable[] {
  const rows: string[][] = [];

  for (const sec of sections) {
    for (const pt of sec.bulletPoints) {
      const ruleMatch = pt.match(/^(.{3,28}?)(應|不得|須|規定|為)(.{6,})$/);
      if (ruleMatch && rows.length < 6) {
        const subject = ruleMatch[1].trim();
        const duty = `${ruleMatch[2]}${ruleMatch[3].trim()}`;
        const terms = sec.keyTerms.slice(0, 3).join('、') || '核心規範';
        rows.push([sec.title, subject, terms, duty]);
      }
      if (rows.length >= 6) break;
    }
    if (rows.length >= 6) break;
  }

  if (rows.length === 0 && sections.length > 0) {
    sections.slice(0, 5).forEach((sec) => {
      rows.push([
        sec.title,
        sec.keyTerms[0] || '重點概念',
        sec.keyTerms.slice(1, 3).join('、') || '—',
        sec.summary,
      ]);
    });
  }

  if (rows.length === 0) return [];

  return [
    {
      id: 'local-tbl-1',
      title: '法規要件與重點對照整理表',
      headers: ['學習單元', '適用對象／條件', '關鍵門檻', '應採取或注意規範'],
      rows,
      takeaway: '建議對照各列條件與「應／不得」關鍵義務，取代逐字硬背條文。',
    },
  ];
}

function buildLocalDiagrams(title: string, sections: StudyGuideSection[]): StudyVisualDiagram[] {
  if (sections.length === 0) return [];

  const rootLabel = sanitizeMermaidLabel(title);
  const lines: string[] = ['flowchart TD', `  ROOT["${rootLabel}"]`];

  sections.slice(0, 6).forEach((sec, idx) => {
    const secId = `S${idx + 1}`;
    const secLabel = sanitizeMermaidLabel(sec.title);
    lines.push(`  ROOT --> ${secId}["${secLabel}"]`);
    if (sec.keyTerms.length > 0) {
      const termId = `K${idx + 1}`;
      const termLabel = sanitizeMermaidLabel(sec.keyTerms.slice(0, 3).join(' / '));
      lines.push(`  ${secId} --> ${termId}["關鍵點: ${termLabel}"]`);
    }
  });

  return [
    {
      id: 'local-diag-1',
      title: '教材概念架構關聯圖',
      diagramType: 'flowchart',
      caption: '將各單元與對應核心條件連結成架構圖（使用 AI 模式可自動產出判定流程圖）。',
      mermaidCode: lines.join('\n'),
    },
  ];
}

function buildLocalMandatoryNumbers(sections: StudyGuideSection[]): StudyMandatoryNumberRow[] {
  const seen = new Set<string>();
  const rows: StudyMandatoryNumberRow[] = [];

  for (const sec of sections) {
    for (const pt of sec.bulletPoints) {
      const matches = pt.match(
        /((?<![\d.])\d+\s*(?:小時|年)|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|日|天|分鐘|歲|%|％|ppm|dB|元|萬|人))/,
      );
      if (matches?.[1]) {
        const token = matches[1].trim();
        const key = `${token}::${sec.title}`;
        if (!seen.has(key) && rows.length < 10) {
          seen.add(key);
          const numMatch = token.match(/^([\d.]+)\s*(.+)$/);
          rows.push({
            numberValue: numMatch?.[1] ?? token,
            unit: numMatch?.[2]?.trim() ?? '',
            context: sec.title,
            regulationOrCondition: pt.slice(0, 110),
            pdfPage: '依教材頁碼標註',
          });
        }
      }
    }
  }
  return rows;
}

function buildLocalExamModules(
  sections: StudyGuideSection[],
  preferences?: StudyLabPreferences,
): StudyExamModuleItem[] {
  const isExamMode = !preferences || preferences.purpose === '證照考試準備';
  const defaultCodes = [
    ['01', '觀念理解篇'],
    ['02', '法規重點篇'],
    ['03', '數字必背篇'],
    ['04', '易混淆比較篇'],
    ['05', '實務案例篇'],
  ] as const;

  return sections.slice(0, 6).map((sec, idx) => {
    const pair = defaultCodes[idx % defaultCodes.length];
    return {
      id: `mod-${idx + 1}`,
      moduleCode: isExamMode ? pair[0] : `U${idx + 1}`,
      moduleName: isExamMode ? pair[1] : '知識單元',
      title: sec.title,
      priorityStars: sec.keyTerms.length >= 2 ? 3 : 2,
      summary: sec.summary,
      keyPoints: sec.bulletPoints.slice(0, 5),
      ...(sec.memoryTip ? { memoryHook: sec.memoryTip } : {}),
      pdfPage: '原上傳檔案整理',
      sourceTag: '教材原文',
    };
  });
}

function buildFlashcardsFromSections(sections: StudyGuideSection[], title: string): StudyFlashcard[] {
  const cards: StudyFlashcard[] = [];

  for (const sec of sections) {
    for (const point of sec.bulletPoints) {
      const ruleMatch = point.match(/^(.{4,32}?(?:應|不得|須|規定|定義|計算|標準))(.{6,})$/);
      if (ruleMatch && cards.length < 8) {
        const subject = ruleMatch[1].trim();
        cards.push({
          id: `fc-${cards.length + 1}`,
          question: `【${sec.title}】關於「${subject}」的規範或核心重點為何？`,
          answer: point,
          hint: sec.keyTerms[0] ? `關鍵記憶點：${sec.keyTerms[0]}` : undefined,
        });
      }
      if (cards.length >= 8) break;
    }
    if (cards.length >= 8) break;
  }

  if (cards.length === 0 && sections[0]) {
    cards.push({
      id: 'fc-1',
      question: `「${title}」最重要需記住的核心安全管理要點為何？`,
      answer: sections[0].bulletPoints.slice(0, 3).join('；') || sections[0].summary,
      hint: sections[0].keyTerms[0],
    });
  }

  return cards;
}

function buildLocalQuizQuestions(
  flashcards: StudyFlashcard[],
  sections: StudyGuideSection[],
): StudyQuizQuestion[] {
  const quizzes: StudyQuizQuestion[] = [];
  flashcards.slice(0, 4).forEach((fc, idx) => {
    const distractorSec = sections[(idx + 1) % Math.max(1, sections.length)];
    const distractorAns =
      distractorSec?.bulletPoints[0]?.slice(0, 60) || '僅屬於一般行政參考建議，無特別條件限制。';
    quizzes.push({
      id: `local-q-${idx + 1}`,
      questionType: 'single_choice',
      question: fc.question,
      options: [
        fc.answer.slice(0, 100),
        distractorAns === fc.answer.slice(0, 60)
          ? '不受作業高度或危險性條件限制，可直接免除防護設施。'
          : distractorAns,
        '由作業現場人員口頭約定即可，無須依規定設置或辦理。',
      ],
      correctIndex: 0,
      explanation: `正解依據教材重點：${fc.answer}`,
      wrongOptionNotes: '其餘選項忽略了教材規定之「應／不得」義務或適用前提。',
      difficulty: idx === 0 ? '基礎' : '中等',
      category: distractorSec?.title ?? '重點觀念',
      pdfPage: '原上傳檔案整理',
    });
  });
  return quizzes;
}

/**
 * Generates an interactive, offline-capable HTML5 + CSS3 + Vanilla JS + SVG + LocalStorage learning website.
 */
export function renderStudyGuideHtml(
  doc: StudyGuideStructurePayload & {
    sourceFileName: string;
    sourceType: StudyMaterialSourceType;
    generatedBy: 'local_parser' | 'ai_enhanced';
    createdAt: string;
  },
): string {
  const inlineDiagrams = (doc.diagrams ?? []).map((diag) => ({
    ...diag,
    svgHtml: renderOfflineFlowchartSvg(diag.mermaidCode),
  }));

  const payload = {
    title: doc.title,
    category: doc.category,
    overview: doc.overview,
    sourceFileName: doc.sourceFileName,
    sourceType: doc.sourceType,
    generatedBy: doc.generatedBy,
    createdAt: doc.createdAt,
    lawVersionNotice:
      doc.lawVersionNotice ||
      '本教材依據上傳之原始 PDF／文件整理，尚未進行現行法規查證，實際規定仍以最新官方公告為準。',
    unreadablePages: doc.unreadablePages ?? [],
    preferences: doc.preferences ?? null,
    comparisonTables: doc.comparisonTables ?? [],
    diagrams: inlineDiagrams,
    mandatoryNumbers: doc.mandatoryNumbers ?? [],
    examModules: doc.examModules ?? [],
    sections: doc.sections,
    flashcards: doc.flashcards,
    quizQuestions: doc.quizQuestions ?? [],
    mnemonics: doc.mnemonics,
  };

  const storageKey = `studylab.state.${doc.sourceFileName.replace(/[^a-zA-Z0-9]/g, '_')}`;

  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(doc.title)}｜StudyLab AI 互動學習網站</title>
  <style>
    :root {
      --bg: #f4f7f6; --surface: #ffffff; --surface-alt: #f8fafc; --ink: #1e293b; --muted: #475569;
      --border: #dbe4e2; --blue: #1d4ed8; --blue-bg: #eff6ff; --orange: #c2410c; --orange-bg: #fff7ed;
      --red: #b91c1c; --red-bg: #fef2f2; --green: #15803d; --green-bg: #f0fdf4;
      --purple: #6d28d9; --purple-bg: #f5f3ff; --accent: #0f766e; --mark: #fef08a;
    }
    body.dark {
      --bg: #0f172a; --surface: #1e293b; --surface-alt: #0f172a; --ink: #f1f5f9; --muted: #94a3b8;
      --border: #334155; --blue: #93c5fd; --blue-bg: #172554; --orange: #fdba74; --orange-bg: #431407;
      --red: #fca5a5; --red-bg: #450a0a; --green: #86efac; --green-bg: #052e16;
      --purple: #d8b4fe; --purple-bg: #2e1065; --accent: #14b8a6; --mark: #ca8a04;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif; background: var(--bg); color: var(--ink); line-height: 1.78; }
    .app { display: grid; grid-template-columns: 260px 1fr; min-height: 100vh; }
    aside { background: var(--surface); border-right: 1px solid var(--border); padding: 20px 14px; display: flex; flex-direction: column; gap: 10px; position: sticky; top: 0; height: 100vh; overflow-y: auto; }
    .brand { font-size: 16px; font-weight: 800; color: var(--accent); padding: 0 8px 6px; border-bottom: 1px solid var(--border); }
    .nav-btn { width: 100%; text-align: left; background: transparent; border: 1px solid transparent; color: var(--ink); padding: 9px 10px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; display: flex; justify-content: space-between; align-items: center; }
    .nav-btn:hover { background: var(--surface-alt); }
    .nav-btn.active { background: var(--accent); color: #fff; }
    main { padding: 22px 28px 64px; max-width: 1060px; width: 100%; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .topbar { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 12px 16px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .search-box { flex: 1; min-width: 220px; padding: 8px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-alt); color: var(--ink); font-size: 13px; }
    .btn { padding: 7px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--ink); font-size: 12px; font-weight: 600; cursor: pointer; }
    .btn-primary { background: var(--accent); color: #fff; border-color: var(--accent); }
    .btn.active-toggle { background: var(--orange-bg); color: var(--orange); border-color: var(--orange); }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px; margin-bottom: 14px; }
    .tag { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; margin-right: 6px; }
    .tag-blue { background: var(--blue-bg); color: var(--blue); }
    .tag-orange { background: var(--orange-bg); color: var(--orange); }
    .tag-red { background: var(--red-bg); color: var(--red); }
    .tag-green { background: var(--green-bg); color: var(--green); }
    .tag-purple { background: var(--purple-bg); color: var(--purple); }
    .cmp-table { width: 100%; border-collapse: collapse; font-size: 13.5px; margin: 10px 0; }
    .cmp-table th, .cmp-table td { border: 1px solid var(--border); padding: 9px 11px; text-align: left; vertical-align: top; }
    .cmp-table th { background: var(--surface-alt); color: var(--accent); font-weight: 700; }
    .diagram-box { background: var(--surface-alt); border: 1px solid var(--border); border-radius: 8px; padding: 14px; overflow-x: auto; text-align: center; }
    .progress-bar { height: 8px; background: var(--surface-alt); border-radius: 999px; overflow: hidden; border: 1px solid var(--border); }
    .progress-fill { height: 100%; background: var(--green); width: 0%; transition: width 0.25s ease; }
    mark.recall-token { background: var(--mark); color: #1e293b; padding: 1px 4px; border-radius: 4px; font-weight: 600; cursor: pointer; }
    body.recall-masked mark.recall-token:not(.revealed) { color: transparent; background: #cbd5e1; user-select: none; }
    .flashcard { border: 1px solid var(--border); border-radius: 10px; padding: 14px; background: var(--surface-alt); }
    .quiz-opt { display: block; width: 100%; text-align: left; padding: 9px 12px; margin: 6px 0; border-radius: 8px; border: 1px solid var(--border); background: var(--surface-alt); color: var(--ink); cursor: pointer; font-size: 13px; }
    .quiz-opt.selected { border-color: var(--accent); outline: 2px solid var(--accent); }
    .quiz-opt.correct { background: var(--green-bg); border-color: var(--green); }
    .quiz-opt.wrong { background: var(--red-bg); border-color: var(--red); }
    .hidden { display: none !important; }
    @media (max-width: 900px) { .app { grid-template-columns: 1fr; } aside { position: static; height: auto; } }
    @media print { aside, .topbar, .no-print { display: none !important; } main { max-width: 100%; padding: 0; } }
  </style>
</head>
<body>
  <div class="app">
    <aside>
      <div class="brand">StudyLab AI</div>
      <div style="font-size:12px; color:var(--muted); padding:0 8px;">${escapeHtml(doc.title)}</div>
      <div id="nav-list"></div>
      <div style="margin-top:auto; font-size:12px; color:var(--muted); padding:8px; border-top:1px solid var(--border);">
        <div>單元完成進度：<span id="progress-label">0%</span></div>
        <div class="progress-bar" style="margin-top:6px;"><div class="progress-fill" id="progress-fill"></div></div>
        <div style="margin-top:8px;">收藏：<span id="fav-count">0</span> ｜ 錯題：<span id="wrong-count">0</span></div>
      </div>
    </aside>
    <main>
      <div class="topbar">
        <input id="search-input" class="search-box" type="search" placeholder="搜尋法條、數字、關鍵觀念或測驗題..." />
        <button type="button" class="btn" id="mask-btn">考點遮罩背誦</button>
        <button type="button" class="btn" id="fav-filter-btn">只看收藏</button>
        <button type="button" class="btn" id="theme-btn">深色／淺色</button>
        <button type="button" class="btn no-print" onclick="window.print()">列印講義</button>
      </div>
      <div id="content-root"></div>
      <footer style="font-size:12px; color:var(--muted); text-align:center; padding-top:8px;">
        由 StudyLab AI / SafeAgent 產出（${escapeHtml(doc.createdAt.slice(0, 10))}）｜本網頁離線運作、無外部付費依賴
      </footer>
    </main>
  </div>
  <script id="studylab-data" type="application/json">${escapeJsonForScript(payload)}</script>
  <script>
    (function () {
      var data = JSON.parse(document.getElementById('studylab-data').textContent || '{}');
      var STORAGE_KEY = ${JSON.stringify(storageKey)};
      var state = { tab: 'overview', search: '', favOnly: false, dark: false, mask: false, doneIds: [], favIds: [], wrongIds: [], quizMode: 'all', quizSeed: 0, answers: {}, submitted: false };
      try {
        var saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        if (saved) Object.assign(state, saved, { submitted: false });
      } catch (e) {}

      function save() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ doneIds: state.doneIds, favIds: state.favIds, wrongIds: state.wrongIds, dark: state.dark })); } catch (e) {}
      }
      function esc(s) { return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
      function hi(s) {
        return esc(s).replace(/(第\\s*\\d+(?:\\s*之\\s*\\d+)?\\s*條(?:\\s*之\\s*\\d+)?|\\d+(?:\\.\\d+)?\\s*(?:公尺|公分|日|天|小時|分鐘|年|%|ppm|dB))/g, '<mark class="recall-token">$1</mark>');
      }
      function toggleId(arr, id) {
        var idx = arr.indexOf(id);
        if (idx >= 0) arr.splice(idx, 1); else arr.push(id);
        save(); render();
      }
      function matches(text) {
        if (!state.search.trim()) return true;
        return String(text || '').toLowerCase().indexOf(state.search.trim().toLowerCase()) >= 0;
      }

      var tabs = [
        { id: 'overview', label: '01 總覽與視覺圖表' },
        { id: 'tables', label: '02 比較對照與數字必背' },
        { id: 'modules', label: '03 考照／概念重點單元' },
        { id: 'flashcards', label: '04 翻面記憶閃卡' },
        { id: 'quiz', label: '05 模擬測驗與錯題本' }
      ];

      function render() {
        document.body.classList.toggle('dark', !!state.dark);
        document.body.classList.toggle('recall-masked', !!state.mask);
        document.getElementById('mask-btn').classList.toggle('active-toggle', !!state.mask);
        document.getElementById('fav-filter-btn').classList.toggle('active-toggle', !!state.favOnly);

        var totalUnits = (data.examModules && data.examModules.length) ? data.examModules.length : (data.sections || []).length;
        var pct = totalUnits > 0 ? Math.min(100, Math.round((state.doneIds.length / totalUnits) * 100)) : 0;
        document.getElementById('progress-label').textContent = pct + '%';
        document.getElementById('progress-fill').style.width = pct + '%';
        document.getElementById('fav-count').textContent = state.favIds.length;
        document.getElementById('wrong-count').textContent = state.wrongIds.length;

        var navHtml = tabs.map(function (t) {
          return '<button type="button" class="nav-btn ' + (state.tab === t.id ? 'active' : '') + '" data-tab="' + t.id + '">' + esc(t.label) + '</button>';
        }).join('');
        document.getElementById('nav-list').innerHTML = navHtml;

        var root = document.getElementById('content-root');
        var html = '';

        if (state.tab === 'overview') {
          html += '<div class="card"><span class="tag tag-blue">教材總覽</span><span class="tag tag-green">' + esc(data.category) + '</span>' +
            '<h1 style="margin:8px 0 6px;font-size:22px;">' + esc(data.title) + '</h1>' +
            '<p style="margin:0 0 10px;color:var(--muted);">' + hi(data.overview) + '</p>' +
            '<div class="tag tag-orange">法規版本聲明</div><span style="font-size:12px;">' + esc(data.lawVersionNotice) + '</span>' +
            (data.unreadablePages && data.unreadablePages.length ? '<div style="margin-top:8px;color:var(--red);font-size:12px;">注意：PDF 第 ' + esc(data.unreadablePages.join(', ')) + ' 頁疑似無可擷取文字層。</div>' : '') +
            '</div>';

          if (data.diagrams && data.diagrams.length) {
            data.diagrams.forEach(function (d) {
              html += '<div class="card"><span class="tag tag-purple">視覺化圖解</span><h3 style="margin:6px 0;">' + esc(d.title) + '</h3>' +
                '<p style="font-size:12px;color:var(--muted);margin-top:0;">' + esc(d.caption) + '</p>' +
                '<div class="diagram-box">' + (d.svgHtml || '<pre>' + esc(d.mermaidCode) + '</pre>') + '</div></div>';
            });
          }

          if (data.mnemonics && data.mnemonics.length) {
            html += '<div class="card"><span class="tag tag-purple">Agent 自編口訣與速記</span><ul>' +
              data.mnemonics.map(function (m) { return '<li>' + hi(m) + '</li>'; }).join('') + '</ul></div>';
          }
        }

        if (state.tab === 'tables') {
          (data.comparisonTables || []).forEach(function (t) {
            var rows = (t.rows || []).filter(function (r) { return matches(r.join(' ')) || matches(t.title); });
            if (!rows.length && state.search) return;
            html += '<div class="card"><span class="tag tag-blue">比較對照表</span><h3 style="margin:6px 0;">' + esc(t.title) + '</h3>' +
              '<table class="cmp-table"><thead><tr>' + (t.headers || []).map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
              rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + hi(c) + '</td>'; }).join('') + '</tr>'; }).join('') +
              '</tbody></table>' + (t.takeaway ? '<p style="font-size:13px;color:var(--accent);"><strong>比較關鍵：</strong>' + hi(t.takeaway) + '</p>' : '') + '</div>';
          });

          var numRows = (data.mandatoryNumbers || []).filter(function (n) { return matches(JSON.stringify(n)); });
          if (numRows.length) {
            html += '<div class="card"><span class="tag tag-orange">數字必背總表</span><h3 style="margin:6px 0;">重要數字・期限・門檻</h3>' +
              '<table class="cmp-table"><thead><tr><th>數值與單位</th><th>適用情境</th><th>規定或條件</th><th>PDF頁碼</th></tr></thead><tbody>' +
              numRows.map(function (n) {
                return '<tr><td><strong>' + hi(n.numberValue + ' ' + n.unit) + '</strong></td><td>' + esc(n.context) + '</td><td>' + hi(n.regulationOrCondition) + '</td><td>' + esc(n.pdfPage) + '</td></tr>';
              }).join('') + '</tbody></table></div>';
          }
          if (!html) html = '<div class="card">目前沒有符合搜尋條件的表格資料。</div>';
        }

        if (state.tab === 'modules') {
          var units = (data.examModules && data.examModules.length) ? data.examModules : (data.sections || []).map(function (s, i) {
            return { id: s.id, moduleCode: '0' + (i + 1), moduleName: '單元', title: s.title, priorityStars: 2, summary: s.summary, keyPoints: s.bulletPoints, memoryHook: s.memoryTip, pdfPage: '原檔', sourceTag: '教材原文' };
          });
          units.forEach(function (u) {
            var isFav = state.favIds.indexOf(u.id) >= 0;
            var isDone = state.doneIds.indexOf(u.id) >= 0;
            if (state.favOnly && !isFav) return;
            if (!matches(u.title + ' ' + u.summary + ' ' + (u.keyPoints || []).join(' '))) return;
            html += '<details class="card" open><summary>' + esc(u.moduleCode + ' ' + u.moduleName + '｜' + u.title) + ' <span class="tag tag-orange">Agent 建議優先度 ' + '★'.repeat(u.priorityStars || 1) + '</span> <span class="tag tag-blue">' + esc(u.pdfPage) + '</span></summary>' +
              '<div style="margin-top:10px;"><span class="tag tag-purple">' + esc(u.sourceTag || '教材原文') + '</span>' +
              '<p>' + hi(u.summary) + '</p><ul>' + (u.keyPoints || []).map(function (k) { return '<li>' + hi(k) + '</li>'; }).join('') + '</ul>' +
              (u.conditionOrException ? '<p><span class="tag tag-orange">條件與例外</span>' + hi(u.conditionOrException) + '</p>' : '') +
              (u.commonConfusion ? '<p><span class="tag tag-red">易混淆提醒</span>' + hi(u.commonConfusion) + '</p>' : '') +
              (u.memoryHook ? '<p><span class="tag tag-purple">記憶方法</span>' + hi(u.memoryHook) + '</p>' : '') +
              '<div class="no-print" style="display:flex;gap:8px;margin-top:10px;">' +
              '<button type="button" class="btn ' + (isDone ? 'btn-primary' : '') + '" data-done="' + esc(u.id) + '">' + (isDone ? '✓ 已完成學習' : '標記已完成') + '</button>' +
              '<button type="button" class="btn ' + (isFav ? 'active-toggle' : '') + '" data-fav="' + esc(u.id) + '">' + (isFav ? '★ 已收藏' : '☆ 收藏重點') + '</button>' +
              '</div></div></details>';
          });
          if (!html) html = '<div class="card">沒有符合目前篩選條件的單元。</div>';
        }

        if (state.tab === 'flashcards') {
          var cards = (data.flashcards || []).filter(function (c) {
            if (state.favOnly && state.favIds.indexOf(c.id) < 0) return false;
            return matches(c.question + ' ' + c.answer);
          });
          html += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;">' +
            cards.map(function (c, i) {
              var isFav = state.favIds.indexOf(c.id) >= 0;
              return '<div class="card flashcard"><span class="tag tag-blue">閃卡 #' + (i + 1) + '</span><p style="font-weight:700;">' + esc(c.question) + '</p>' +
                (c.hint ? '<p style="font-size:12px;color:var(--muted);">提示：' + esc(c.hint) + '</p>' : '') +
                '<div style="display:flex;gap:8px;"><button type="button" class="btn btn-primary" onclick="this.parentNode.nextElementSibling.classList.toggle(\\'hidden\\')">翻面看答案</button>' +
                '<button type="button" class="btn ' + (isFav ? 'active-toggle' : '') + '" data-fav="' + esc(c.id) + '">' + (isFav ? '★ 已收藏' : '☆ 收藏') + '</button></div>' +
                '<div class="hidden" style="margin-top:10px;padding:10px;background:var(--surface);border-radius:8px;border:1px solid var(--border);">' + hi(c.answer) + '</div></div>';
            }).join('') + '</div>';
          if (!cards.length) html = '<div class="card">目前沒有符合條件的記憶閃卡。</div>';
        }

        if (state.tab === 'quiz') {
          var allQ = (data.quizQuestions || []).slice();
          if (state.quizMode === 'wrong') {
            allQ = allQ.filter(function (q) { return state.wrongIds.indexOf(q.id) >= 0; });
          } else if (state.quizMode === 'random') {
            allQ.sort(function () { return 0.5 - Math.sin((state.quizSeed || 1) * 999); });
          }
          allQ = allQ.filter(function (q) { return matches(q.question + ' ' + q.explanation); });

          html += '<div class="card"><div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;">' +
            '<div><span class="tag tag-orange">Agent 自編模擬練習題（非官方歷屆考題）</span></div>' +
            '<div style="display:flex;gap:6px;">' +
            '<button type="button" class="btn ' + (state.quizMode === 'all' ? 'btn-primary' : '') + '" data-qmode="all">全部題目</button>' +
            '<button type="button" class="btn ' + (state.quizMode === 'random' ? 'btn-primary' : '') + '" data-qmode="random">隨機出題</button>' +
            '<button type="button" class="btn ' + (state.quizMode === 'wrong' ? 'btn-primary' : '') + '" data-qmode="wrong">錯題本 (' + state.wrongIds.length + ')</button>' +
            '<button type="button" class="btn" id="quiz-reset-btn">重新測驗</button></div></div></div>';

          if (!allQ.length) {
            html += '<div class="card">目前沒有符合條件的測驗題（錯題本為空時可先作答全部題目）。</div>';
          } else {
            var score = 0;
            allQ.forEach(function (q, qIdx) {
              var chosen = state.answers[q.id];
              var isRight = chosen === q.correctIndex;
              if (state.submitted && isRight) score++;
              html += '<div class="card"><span class="tag tag-blue">' + esc(q.category) + '</span><span class="tag tag-orange">' + esc(q.difficulty) + '</span><span class="tag tag-green">' + esc(q.pdfPage) + '</span>' +
                '<p style="font-weight:700;">' + (qIdx + 1) + '. ' + esc(q.question) + '</p>' +
                q.options.map(function (opt, oIdx) {
                  var cls = 'quiz-opt';
                  if (chosen === oIdx) cls += ' selected';
                  if (state.submitted) {
                    if (oIdx === q.correctIndex) cls += ' correct';
                    else if (chosen === oIdx) cls += ' wrong';
                  }
                  return '<button type="button" class="' + cls + '" data-qid="' + esc(q.id) + '" data-oidx="' + oIdx + '">' + esc(opt) + '</button>';
                }).join('') +
                (state.submitted ? '<div style="margin-top:8px;padding:10px;border-radius:8px;background:var(--surface-alt);border:1px solid var(--border);font-size:13px;">' +
                  '<strong style="color:' + (isRight ? 'var(--green)' : 'var(--red)') + ';">' + (isRight ? '答對！' : '答錯（已加入錯題本）') + '</strong> ' + hi(q.explanation) +
                  (q.wrongOptionNotes ? '<div style="color:var(--muted);margin-top:4px;">易錯提示：' + esc(q.wrongOptionNotes) + '</div>' : '') + '</div>' : '') +
                '</div>';
            });
            html += '<div class="card" style="display:flex;justify-content:space-between;align-items:center;">' +
              '<div>' + (state.submitted ? '<strong>本次測驗成績：' + score + ' / ' + allQ.length + '（' + Math.round((score / allQ.length) * 100) + '%）</strong>' : '作答完成後點擊右側交卷計分') + '</div>' +
              '<button type="button" class="btn btn-primary" id="quiz-submit-btn">交卷計分與解析</button></div>';
          }
        }

        root.innerHTML = html;
      }

      document.getElementById('search-input').addEventListener('input', function (e) { state.search = e.target.value; render(); });
      document.getElementById('theme-btn').addEventListener('click', function () { state.dark = !state.dark; save(); render(); });
      document.getElementById('mask-btn').addEventListener('click', function () { state.mask = !state.mask; render(); });
      document.getElementById('fav-filter-btn').addEventListener('click', function () { state.favOnly = !state.favOnly; render(); });

      document.addEventListener('click', function (e) {
        var el = e.target;
        if (!el || !el.closest) return;
        if (el.classList && el.classList.contains('recall-token')) { el.classList.toggle('revealed'); return; }
        var tabBtn = el.closest('[data-tab]');
        if (tabBtn) { state.tab = tabBtn.getAttribute('data-tab'); render(); return; }
        var doneBtn = el.closest('[data-done]');
        if (doneBtn) { toggleId(state.doneIds, doneBtn.getAttribute('data-done')); return; }
        var favBtn = el.closest('[data-fav]');
        if (favBtn) { toggleId(state.favIds, favBtn.getAttribute('data-fav')); return; }
        var optBtn = el.closest('[data-qid]');
        if (optBtn && !state.submitted) { state.answers[optBtn.getAttribute('data-qid')] = Number(optBtn.getAttribute('data-oidx')); render(); return; }
        var qModeBtn = el.closest('[data-qmode]');
        if (qModeBtn) { state.quizMode = qModeBtn.getAttribute('data-qmode'); state.quizSeed = Date.now(); state.submitted = false; state.answers = {}; render(); return; }
        if (el.id === 'quiz-reset-btn') { state.answers = {}; state.submitted = false; render(); return; }
        if (el.id === 'quiz-submit-btn') {
          state.submitted = true;
          (data.quizQuestions || []).forEach(function (q) {
            if (state.answers[q.id] !== undefined && state.answers[q.id] !== q.correctIndex && state.wrongIds.indexOf(q.id) < 0) {
              state.wrongIds.push(q.id);
            }
          });
          save(); render(); return;
        }
      });

      render();
    })();
  </script>
</body>
</html>`;
}

export function buildLocalStudyGuide(params: {
  title: string;
  sourceFileName: string;
  sourceType: StudyMaterialSourceType;
  category?: KnowledgeCategory;
  rawText: string;
  preferences?: StudyLabPreferences;
  unreadablePages?: number[];
}): StudyGuideDocument {
  const normalized = params.rawText.trim();
  const detectedCategory = params.category ?? detectSuggestedCategory(normalized);
  const rawLines = normalized
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const grouped: Array<{ title: string; lines: string[] }> = [];
  let currentGroup: { title: string; lines: string[] } | null = null;

  for (const line of rawLines) {
    if (/^\[PDF 第 \d+ 頁\]$/.test(line)) {
      continue;
    }
    if (HEADING_LINE_REGEX.test(line) && line.length <= 72) {
      if (currentGroup && currentGroup.lines.length > 0) {
        grouped.push(currentGroup);
      }
      currentGroup = { title: cleanLinePrefix(line), lines: [] };
    } else {
      if (!currentGroup) {
        currentGroup = { title: '核心條文與觀念整理', lines: [] };
      }
      currentGroup.lines.push(...splitParagraphSentences(line));
    }
  }

  if (currentGroup && currentGroup.lines.length > 0) {
    grouped.push(currentGroup);
  }

  const finalGroups: Array<{ title: string; lines: string[] }> = [];
  if (grouped.length <= 1) {
    const allLines = (grouped[0]?.lines ?? splitParagraphSentences(normalized)).slice(0, 40);
    const chunkSize = 5;
    for (let i = 0; i < allLines.length; i += chunkSize) {
      const slice = allLines.slice(i, i + chunkSize);
      if (slice.length > 0) {
        finalGroups.push({
          title: `概念單元 ${Math.floor(i / chunkSize) + 1}`,
          lines: slice,
        });
      }
    }
  } else {
    finalGroups.push(...grouped.slice(0, 12));
  }

  const sections: StudyGuideSection[] = finalGroups.map((group, idx) => {
    const bulletPoints = group.lines.slice(0, 8);
    const joined = bulletPoints.join(' ');
    const keyTerms = extractKeyTerms(`${group.title} ${joined}`);
    return {
      id: `part-${idx + 1}`,
      title: group.title,
      summary: bulletPoints[0]?.slice(0, 140) || `整理「${group.title}」之關鍵條文與考點。`,
      bulletPoints,
      keyTerms,
      ...(keyTerms.length > 0
        ? { memoryTip: `先記概念與因果，再對應關鍵門檻：${keyTerms.slice(0, 4).join('、')}` }
        : {}),
    };
  });

  const comparisonTables = buildLocalComparisonTables(sections);
  const diagrams = buildLocalDiagrams(params.title.trim() || params.sourceFileName, sections);
  const mandatoryNumbers = buildLocalMandatoryNumbers(sections);
  const examModules = buildLocalExamModules(sections, params.preferences);
  const flashcards = buildFlashcardsFromSections(sections, params.title);
  const quizQuestions = buildLocalQuizQuestions(flashcards, sections);

  const allKeyTerms = Array.from(new Set(sections.flatMap((s) => s.keyTerms))).slice(0, 6);
  const mnemonics: string[] = [
    allKeyTerms.length > 0
      ? `建議先看上方「架構圖」與「比較對照表」建立整體脈絡，再搭配關鍵字「${allKeyTerms.join('、')}」複習。`
      : '先瀏覽架構圖與比較對照表理解適用條件，再展開各單元與模擬題庫主動回憶。',
  ];

  const overview =
    sections[0]?.summary ||
    `自 ${params.sourceFileName} 轉換之 StudyLab AI 互動學習網站，包含 ${diagrams.length} 張架構圖、${comparisonTables.length} 份對照表、${mandatoryNumbers.length} 項數字考點與 ${quizQuestions.length} 題練習題。`;

  const createdAt = new Date().toISOString();
  const structure: StudyGuideStructurePayload = {
    title: params.title.trim() || params.sourceFileName,
    category: detectedCategory,
    overview,
    comparisonTables,
    diagrams,
    examModules,
    mandatoryNumbers,
    quizQuestions,
    sections,
    flashcards,
    mnemonics,
    lawVersionNotice:
      '本教材依據上傳之原始 PDF／文件整理，尚未進行現行法規查證，實際規定仍以最新官方公告為準。',
    ...(params.unreadablePages?.length ? { unreadablePages: params.unreadablePages } : {}),
    ...(params.preferences ? { preferences: params.preferences } : {}),
  };

  return {
    ...structure,
    id: `guide-${Date.now()}`,
    sourceFileName: params.sourceFileName,
    sourceType: params.sourceType,
    generatedBy: 'local_parser',
    createdAt,
    htmlContent: renderStudyGuideHtml({
      ...structure,
      sourceFileName: params.sourceFileName,
      sourceType: params.sourceType,
      generatedBy: 'local_parser',
      createdAt,
    }),
  };
}
