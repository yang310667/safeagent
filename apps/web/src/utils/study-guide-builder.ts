import type {
  ExamModuleCode,
  KnowledgeCategory,
  KnowledgeProcessingDecision,
  StudyBackgroundMetadataItem,
  StudyChapterQuickReview,
  StudyComparisonTable,
  StudyFlashcard,
  StudyGuideDocument,
  StudyGuideSection,
  StudyGuideStructurePayload,
  StudyKnowledgeUnit,
  StudyLabPreferences,
  StudyMandatoryNumberRow,
  StudyMaterialSourceType,
  StudyParagraphAnalysisRecord,
  StudyQualityCheckItem,
  StudyQualityReport,
  StudyQuizQuestion,
  StudyVisualDiagram,
} from '@safeagent/shared';
import {
  normalizeMermaidCode,
  repairStudyGuideMermaidDiagrams,
  sanitizeMermaidLabelText,
  validateMermaidSyntaxStructure,
} from '@safeagent/shared';
import {
  classifyDateOrNumberInContext,
  classifyKnowledgeText,
  detectSuggestedCategory,
} from './document-parser';

// Only highlight substantive statutory terms and exam thresholds — NOT standalone historical enactment years!
const SUBSTANTIVE_KEY_TERM_PATTERN =
  /(第\s*\d+(?:\s*之\s*\d+)?\s*條(?:\s*之\s*\d+)?|每\s*\d+\s*年|滿\s*\d+\s*年|保存\s*\d+\s*年|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|日|天|小時|分鐘|秒|歲|%|％|ppm|dB|分貝|伏特|V|度|℃|公斤|kg|人|萬元|元)|LOTO|SDS|FR|SR|PPE|上鎖掛牌|局限空間|局部排氣|防墜|漏電斷路器)/g;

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

function extractSubstantiveKeyTerms(text: string): string[] {
  const matches = text.match(SUBSTANTIVE_KEY_TERM_PATTERN) ?? [];
  const filtered = matches.filter((token) => classifyDateOrNumberInContext(text, token) === 'substantive_exam_number');
  return Array.from(new Set(filtered.map((m) => m.trim()))).slice(0, 8);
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
    .filter((line) => line.length >= 6 && !/^\[(?:PDF|文件)\s*第\s*\d+\s*頁\]$/.test(line));
}

function sanitizeMermaidLabel(text: string): string {
  return sanitizeMermaidLabelText(text).slice(0, 34);
}

/**
 * Pure offline SVG renderer for Mermaid-style flowchart / decision tree specs
 * so downloaded standalone HTML learning pages work without external CDNs.
 */
export function renderOfflineFlowchartSvg(mermaidCode: string): string {
  const normalizedCode = normalizeMermaidCode(mermaidCode);
  const rawLines = normalizedCode
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(flowchart|graph|mindmap)\b/i.test(l));

  const nodeLabels = new Map<string, string>();
  const edges: Array<{ from: string; to: string; label?: string }> = [];

  function parseNodeToken(token: string): string {
    const trimmed = token.trim();
    const match = trimmed.match(
      /^([A-Za-z0-9_]+)\s*(?:\["([^"]+)"\]|\{"([^"]+)"\}|\("([^"]+)"\)|\[([^\]]+)\])?/,
    );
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
  const padX = 36;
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
      const curveOffset = isDirectStep ? 0 : 115 + (idx % 3) * 28;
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
      const label = nodeLabels.get(id) || id;
      const isRoot = idx === 0;
      return `<g transform="translate(${pos.x},${pos.y})">
        <rect width="${nodeW}" height="${nodeH}" rx="8" fill="${isRoot ? '#0f766e' : '#f8fafc'}" stroke="#0f766e" stroke-width="1.5" />
        <text x="${nodeW / 2}" y="${nodeH / 2 + 5}" text-anchor="middle" font-size="13" font-weight="600" fill="${isRoot ? '#ffffff' : '#1e293b'}">${escapeHtml(label.slice(0, 26))}</text>
      </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" style="width:100%;max-width:${totalW}px;height:auto;display:block;margin:0 auto;">
    <defs><marker id="studylab-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#0f766e" /></marker></defs>
    ${edgeSvgs}
    ${nodeSvgs}
  </svg>`;
}

function mapCategoryToExamModule(category: StudyKnowledgeUnit['category']): ExamModuleCode {
  switch (category) {
    case 'CORE_CONCEPT':
      return 'A_CONCEPT';
    case 'RESPONSIBILITY':
    case 'EXCEPTION':
      return 'B_REGULATION';
    case 'MEMORIZATION':
      return 'C_NUMBERS';
    case 'COMPARISON':
      return 'D_CONFUSION';
    case 'PROCEDURE':
    case 'APPLICATION':
      return 'E_PROCEDURE_CASE';
    case 'BACKGROUND':
    case 'METADATA':
      return 'H_APPENDIX';
  }
}

function extractUnitDetailsFromLines(lines: string[], category: StudyKnowledgeUnit['category']): {
  coreConcept: string;
  explanation: string;
  conditions: string[];
  exceptions: string[];
  commonMistakes: string[];
  examples: string[];
} {
  const joined = lines.join(' ');
  const conditions = lines
    .filter((l) => /(?:應|須|達|以上|未滿|以下|若|於.*前|事前|時)/.test(l))
    .slice(0, 4);
  const exceptions = lines
    .filter((l) => /(?:但|例外|除.*外|不適用|得免|免予|免設)/.test(l))
    .slice(0, 3);
  const examples = lines
    .filter((l) => /(?:例如|案例|實務|如.*作業|施工架|輸送帶|儲槽)/.test(l))
    .slice(0, 2);

  const coreConcept =
    lines[0]?.slice(0, 120) || '依教材重點理解適用要件、角色義務與判斷邊界。';

  let explanation =
    lines.slice(0, 3).join(' ') || coreConcept;
  if (category === 'COMPARISON') {
    explanation = `此觀念容易在考題中並排比較，應抓住適用對象、門檻或名詞定義差異：${explanation}`;
  } else if (category === 'PROCEDURE') {
    explanation = `建議用「先後順序與條件分支」記憶，避免跳步驟或混淆前置要件：${explanation}`;
  } else if (category === 'EXCEPTION') {
    explanation = `考試常以例外與但書設陷阱，務必區分「原則應辦理」與「免除／替代條件」：${explanation}`;
  }

  const commonMistakes: string[] = [];
  if (exceptions.length > 0) {
    commonMistakes.push('常見誤判：看到原則條文就直接套用，忽略「但書／免除條件」。');
  }
  if (/工作者|勞工/.test(joined)) {
    commonMistakes.push('易混淆觀念：「工作者」（含自營作業者等）與受僱「勞工」定義範圍不同。');
  }
  if (/2\s*公尺|5\s*公尺/.test(joined)) {
    commonMistakes.push('易混淆門檻：一般開口／高處作業（2 公尺）與高架作業設平台護欄認定（5 公尺）前提不同。');
  }
  if (/8\s*小時|24\s*小時/.test(joined)) {
    commonMistakes.push('易混淆時限：注意通報時限（如 8 小時）起算點與適用災害類型，勿與其他申報日混淆。');
  }

  return {
    coreConcept,
    explanation,
    conditions: conditions.length > 0 ? conditions : lines.slice(0, 2),
    exceptions,
    commonMistakes,
    examples,
  };
}

function buildKnowledgeUnitVisual(
  title: string,
  visualType: StudyKnowledgeUnit['visualType'],
  lines: string[],
  conditions: string[],
  exceptions: string[],
): StudyKnowledgeUnit['visualData'] {
  if (visualType === 'flowchart' || visualType === 'decision_tree' || visualType === 'tree_diagram' || visualType === 'nested_diagram' || visualType === 'cause_effect') {
    const condLabel = sanitizeMermaidLabel(conditions[0] || lines[0] || '是否符合法定適用條件');
    const actLabel = sanitizeMermaidLabel(conditions[1] || lines[1] || '依規定採取管理或防護措施');
    const excLabel = sanitizeMermaidLabel(exceptions[0] || '查核是否有但書或替代規定');
    const mermaidCode = normalizeMermaidCode(
      visualType === 'decision_tree'
        ? `flowchart TD\n  N1["主題：${sanitizeMermaidLabel(title)}"] --> N2{"條件：${condLabel}？"}\n  N2 -->|"符合"| N3["義務／處置：${actLabel}"]\n  N2 -->|"例外／免除"| N4["但書檢查：${excLabel}"]`
        : `flowchart TD\n  N1["${sanitizeMermaidLabel(title)}"] --> N2["核心要件：${condLabel}"]\n  N2 --> N3["執行與檢核：${actLabel}"]`,
    );
    return {
      caption: '將抽象條文拆解為條件分支與執行邏輯，避免僅依頁碼順序死背。',
      mermaidCode,
    };
  }

  if (visualType === 'mistake_contrast') {
    return {
      caption: '考場常見誤區 vs 正確法規要件並排比較',
      contrastPairs: [
        {
          myth: `誤解：只要出現「${title.slice(0, 14)}」就固定一套作法，無須檢視條件與例外。`,
          fact: `正解：${conditions[0] || lines[0] || '須依條文前提、門檻與但書條件分別判斷。'}`,
        },
      ],
    };
  }

  const rows: string[][] = lines.slice(0, 4).map((l, i) => [
    `重點 ${i + 1}`,
    extractSubstantiveKeyTerms(l).slice(0, 3).join('、') || '核心規範',
    l,
    exceptions[0] || '檢視是否屬但書例外情形',
  ]);

  return {
    table: {
      title: `${title} — 要件與對照拆解`,
      headers: ['項目', '關鍵門檻／對象', '核心規定（理解要點）', '適用限制／備註'],
      rows,
      takeaway: conditions[0] || '建議先掌握「誰在什麼條件下應做什麼」再記憶條文。',
    },
  };
}

function buildSubstantiveMandatoryNumbers(linesWithPages: Array<{ text: string; page: number }>): StudyMandatoryNumberRow[] {
  const rows: StudyMandatoryNumberRow[] = [];
  const seen = new Set<string>();
  const numRegex =
    /(?:\d+(?:\.\d+)?\s*(?:hr|小時)\s*\/\s*\d+\s*年|每\s*\d+\s*年|滿\s*\d+\s*年|保存\s*\d+\s*年|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|小時|分鐘|天|歲|%|％|ppm|dB|分貝|公斤|人|萬元|元)|(?<!月\s*)\d+\s*日)/g;

  for (const entry of linesWithPages) {
    const { category } = classifyKnowledgeText(entry.text);
    if (category === 'BACKGROUND' || category === 'METADATA') continue;

    const strippedCal = entry.text.replace(/\d{1,2}\s*月\s*\d{1,2}\s*日/g, '');
    const matches = strippedCal.match(numRegex) ?? [];
    for (const token of matches) {
      if (classifyDateOrNumberInContext(entry.text, token) !== 'substantive_exam_number') {
        continue;
      }
      const cleanToken = token.trim();
      const unitMatch = cleanToken.match(
        /(公尺|公分|毫米|小時|分鐘|日|天|年|歲|%|％|ppm|dB|分貝|公斤|人|萬元|元)$/,
      );
      const unit = /(?:hr|小時)\s*\//.test(cleanToken)
        ? cleanToken.replace(/^\d+(?:\.\d+)?\s*/, '')
        : (unitMatch?.[1] ?? '單位');
      const valMatch = cleanToken.match(/\d+(?:\.\d+)?/);
      const numberValue = valMatch?.[0] ?? cleanToken;
      const dedupKey = `${cleanToken}:${entry.page}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      rows.push({
        numberValue,
        unit,
        context: entry.text.slice(0, 88),
        regulationOrCondition:
          entry.text.match(/第\s*\d+(?:\s*之\s*\d+)?\s*條/)?.[0] || '應依教材適用前提條件辦理',
        pdfPage: `第 ${entry.page} 頁`,
      });
      if (rows.length >= 16) return rows;
    }
  }

  return rows;
}

function buildLocalQuizFromUnits(units: StudyKnowledgeUnit[]): StudyQuizQuestion[] {
  const quizzes: StudyQuizQuestion[] = [];
  units.slice(0, 4).forEach((unit, idx) => {
    const distractorUnit = units[(idx + 1) % Math.max(1, units.length)];
    const correctOption = unit.coreConcept.slice(0, 96);
    const distractor1 =
      unit.exceptions[0] ||
      '只要屬於一般現場作業，即可全面免除任何防護設備、告知或法定通報程序。';
    const distractor2 =
      distractorUnit && distractorUnit.id !== unit.id
        ? distractorUnit.coreConcept.slice(0, 96)
        : '僅屬立法沿革歷史背景說明，沒有任何現場適用條件限制。';

    const options =
      idx % 2 === 0
        ? [correctOption, distractor1, distractor2]
        : [distractor1, correctOption, distractor2];
    const correctIndex = idx % 2 === 0 ? 0 : 1;

    quizzes.push({
      id: `v2-quiz-${idx + 1}`,
      questionType: idx === 2 ? 'scenario' : 'single_choice',
      question: `關於「${unit.title}」的規定與適用理解，下列敘述何者正確？`,
      options,
      correctIndex,
      explanation: `正解依據教材重點：${unit.explanation.slice(0, 140)}`,
      wrongOptionNotes:
        unit.commonMistakes[0] || '錯題常因混淆不同門檻前提、漏看但書或把歷史背景當成現行要件。',
      difficulty: unit.learningPriority === 3 ? '中等' : '基礎',
      category: unit.category,
      pdfPage: unit.sourcePages.length > 0 ? `第 ${unit.sourcePages.join(', ')} 頁` : '教材整理',
    });
  });
  return quizzes;
}

/**
 * Runs StudyLab V2 Section 12 pedagogical & integrity quality checklist.
 */
export function runStudyQualityReview(doc: {
  knowledgeUnits?: StudyKnowledgeUnit[];
  chapterQuickReview?: StudyChapterQuickReview;
  paragraphAnalyses?: StudyParagraphAnalysisRecord[];
  mandatoryNumbers?: StudyMandatoryNumberRow[];
  comparisonTables?: StudyComparisonTable[];
  diagrams?: StudyVisualDiagram[];
  quizQuestions?: StudyQuizQuestion[];
  backgroundAndMetadata?: StudyBackgroundMetadataItem[];
  lawVersionNotice?: string;
}): StudyQualityReport {
  const units = doc.knowledgeUnits ?? [];
  const numbers = doc.mandatoryNumbers ?? [];
  const primaryNonHistoryUnits = units.filter(
    (u) => u.category !== 'BACKGROUND' && u.category !== 'METADATA',
  );
  const yearOnlyLeak = numbers.some(
    (n) => /^(?:19|20)\d{2}$/.test(n.numberValue) || /制定|公布於|歷次修法/.test(n.context),
  );
  const hasTraceablePages = units.length === 0 || units.some((u) => u.sourcePages.length > 0);
  const hasVisualVariety =
    new Set(units.map((u) => u.visualType)).size >= Math.min(2, Math.max(1, units.length));
  const avgSummaryLen =
    primaryNonHistoryUnits.length > 0
      ? Math.round(
          primaryNonHistoryUnits.reduce(
            (sum, u) => sum + (u.oneLineSummary || u.coreConcept || '').length,
            0,
          ) / primaryNonHistoryUnits.length,
        )
      : 0;
  const notEbookLike = primaryNonHistoryUnits.length === 0 || avgSummaryLen <= 85;
  const hasQuickReview = Boolean(doc.chapterQuickReview?.thirtySecondCramNotes?.length);

  const allMermaidCodes = [
    ...(doc.diagrams ?? []).map((d) => ({ label: d.title, code: d.mermaidCode })),
    ...units
      .filter((u) => Boolean(u.visualData?.mermaidCode))
      .map((u) => ({ label: u.title, code: u.visualData!.mermaidCode! })),
  ];
  const mermaidIssues = allMermaidCodes
    .map((item) => ({
      label: item.label,
      result: validateMermaidSyntaxStructure(normalizeMermaidCode(item.code)),
    }))
    .filter((item) => !item.result.valid);

  const checks: StudyQualityCheckItem[] = [
    {
      id: 'chk-core-concept',
      label: '第一層快速掌握完整（一句話重點＋簡短白話）',
      passed:
        primaryNonHistoryUnits.length > 0 &&
        primaryNonHistoryUnits.every((u) => Boolean((u.oneLineSummary || u.coreConcept) && (u.plainExplanation || u.explanation))),
      detail: `共 ${primaryNonHistoryUnits.length} 個主題單元具備一句話重點與白話說明（平均重點長度 ${avgSummaryLen} 字）。`,
    },
    {
      id: 'chk-not-ebook',
      label: '非冗長電子課本排版（完成精簡、去重與三層分離）',
      passed: notEbookLike,
      detail: notEbookLike
        ? `已執行逐段分析（${doc.paragraphAnalyses?.length ?? primaryNonHistoryUnits.length} 段）並分離原文至第三層。`
        : '單元一句話重點平均偏長，建議進一步壓縮至 15–40 字。',
    },
    {
      id: 'chk-no-year-pollution',
      label: '歷史制定與修法年份未混入數字必背表',
      passed: !yearOnlyLeak,
      detail: yearOnlyLeak
        ? '偵測到疑似歷史年份被放入數字必背表，建議退回移除。'
        : `數字必背表僅收錄具備法定門檻/單位的 ${numbers.length} 筆實質考點。`,
    },
    {
      id: 'chk-background-separated',
      label: 'BACKGROUND／METADATA 與原文參考預設收合',
      passed:
        units.length === 0 ||
        primaryNonHistoryUnits.length >= (doc.backgroundAndMetadata?.length ?? 0) ||
        primaryNonHistoryUnits.length > 0,
      detail: `已將 ${doc.backgroundAndMetadata?.length ?? 0} 項沿革/中繼資料收合至第三層附錄。`,
    },
    {
      id: 'chk-visual-variety',
      label: '依知識特性選用圖表與比較表（不強制單一格式）',
      passed:
        hasVisualVariety || (doc.diagrams?.length ?? 0) > 0 || (doc.comparisonTables?.length ?? 0) > 0,
      detail: `含 ${doc.diagrams?.length ?? 0} 張視覺圖解、${doc.comparisonTables?.length ?? 0} 份對照表。`,
    },
    {
      id: 'chk-quick-review',
      label: '具備本章一句話總結與 30 秒快速複習區',
      passed: hasQuickReview || units.length === 0,
      detail: hasQuickReview
        ? `包含 ${doc.chapterQuickReview?.thirtySecondCramNotes.length ?? 0} 條 30 秒速記焦點。`
        : '缺少章節 30 秒快速複習摘要。',
    },
    {
      id: 'chk-source-traceable',
      label: '保留條件／例外、可追溯 PDF 頁碼與版本提醒',
      passed: hasTraceablePages && Boolean(doc.lawVersionNotice),
      detail: doc.lawVersionNotice || '附有原始 PDF 頁碼與法規適用版本提醒。',
    },
    {
      id: 'chk-quiz-ready',
      label: '具備檢驗理解之互動測驗題組',
      passed: (doc.quizQuestions?.length ?? 0) > 0,
      detail: `共生成 ${doc.quizQuestions?.length ?? 0} 題附解析與錯題提示的測驗題。`,
    },
    {
      id: 'chk-mermaid-syntax',
      label: 'Mermaid 圖表語法結構驗證（英數節點 ID＋雙引號標籤）',
      passed: mermaidIssues.length === 0,
      detail:
        mermaidIssues.length === 0
          ? `共檢查 ${allMermaidCodes.length} 張 Mermaid 圖表，均通過節點 ID、雙引號與換行格式驗證。`
          : `發現 ${mermaidIssues.length} 張圖表語法待修正：${mermaidIssues[0].label}（${mermaidIssues[0].result.errors[0]}）`,
    },
  ];

  return {
    passed: checks.every((c) => c.passed),
    checkedAt: new Date().toISOString(),
    checks,
  };
}

export function renderStudyGuideHtml(
  doc: StudyGuideStructurePayload & {
    sourceFileName: string;
    sourceType: StudyMaterialSourceType;
    generatedBy: 'local_parser' | 'ai_enhanced';
    createdAt: string;
  },
): string {
  const diagramSvgMap: Record<string, string> = {};
  (doc.diagrams ?? []).forEach((d) => {
    diagramSvgMap[d.id] = renderOfflineFlowchartSvg(d.mermaidCode);
  });
  (doc.knowledgeUnits ?? []).forEach((u) => {
    if (u.visualData?.mermaidCode) {
      diagramSvgMap[u.id] = renderOfflineFlowchartSvg(u.visualData.mermaidCode);
    }
  });

  const embeddedPayload = {
    title: doc.title,
    category: doc.category,
    overview: doc.overview,
    sourceFileName: doc.sourceFileName,
    sourceType: doc.sourceType,
    generatedBy: doc.generatedBy,
    createdAt: doc.createdAt,
    lawVersionNotice:
      doc.lawVersionNotice ||
      '本教材係依據提供之原始文件整理，請搭配最新公告法規確認生效與考試版本。',
    unreadablePages: doc.unreadablePages ?? [],
    knowledgeUnits: doc.knowledgeUnits ?? [],
    comparisonTables: doc.comparisonTables ?? [],
    diagrams: (doc.diagrams ?? []).map((d) => ({
      ...d,
      svgHtml: diagramSvgMap[d.id] || '',
    })),
    diagramSvgMap,
    chapterQuickReview: doc.chapterQuickReview ?? null,
    mandatoryNumbers: doc.mandatoryNumbers ?? [],
    quizQuestions: doc.quizQuestions ?? [],
    backgroundAndMetadata: doc.backgroundAndMetadata ?? [],
    qualityReport: doc.qualityReport ?? null,
    sections: doc.sections ?? [],
    flashcards: doc.flashcards ?? [],
    mnemonics: doc.mnemonics ?? [],
    simplificationLevel: doc.preferences?.simplificationLevel || '重點模式',
  };

  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(doc.title)}｜StudyLab AI V4 精簡互動教材</title>
  <style>
    :root { --bg:#f8fafc; --surface:#ffffff; --surface-alt:#f1f5f9; --ink:#0f172a; --muted:#475569; --border:#e2e8f0; --accent:#0f766e; --accent-soft:#f0fdfa; --warn:#b45309; --warn-bg:#fffbeb; --red:#dc2626; --green:#15803d; --mark:#fef08a; }
    body.dark { --bg:#0f172a; --surface:#1e293b; --surface-alt:#0f172a; --ink:#f1f5f9; --muted:#94a3b8; --border:#334155; --accent:#2dd4bf; --accent-soft:#134e4a; --warn:#fbbf24; --warn-bg:#422006; --mark:#ca8a04; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif; background:var(--bg); color:var(--ink); line-height:1.7; }
    .app { display:grid; grid-template-columns:270px 1fr; min-height:100vh; }
    .sidebar { background:var(--surface); border-right:1px solid var(--border); padding:20px 16px; position:sticky; top:0; height:100vh; overflow-y:auto; display:flex; flex-direction:column; gap:14px; }
    .brand { font-size:15px; font-weight:800; color:var(--accent); }
    .nav-btn { width:100%; text-align:left; border:1px solid transparent; background:transparent; color:var(--ink); border-radius:8px; padding:9px 12px; font-size:13px; font-weight:600; cursor:pointer; }
    .nav-btn.active { background:var(--accent-soft); color:var(--accent); border-color:var(--accent); }
    .main { display:flex; flex-direction:column; min-width:0; }
    .topbar { background:var(--surface); border-bottom:1px solid var(--border); padding:12px 24px; display:flex; gap:10px; align-items:center; justify-content:space-between; flex-wrap:wrap; position:sticky; top:0; z-index:10; }
    .search-box { flex:1; min-width:220px; max-width:420px; padding:8px 12px; border:1px solid var(--border); border-radius:8px; background:var(--bg); color:var(--ink); font-size:13px; }
    .btn { border:1px solid var(--border); background:var(--surface); color:var(--ink); border-radius:8px; padding:7px 12px; font-size:12px; font-weight:600; cursor:pointer; }
    .btn-primary { background:var(--accent); color:#ffffff; border-color:var(--accent); }
    body.dark .btn-primary { color:#0f172a; }
    .content { padding:24px; max-width:980px; width:100%; margin:0 auto; display:flex; flex-direction:column; gap:16px; }
    .card { background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:18px 22px; }
    .layer1-highlight { background:var(--accent-soft); border:1px solid var(--accent); border-radius:8px; padding:10px 14px; font-size:14px; font-weight:700; color:var(--accent); margin:8px 0; }
    .layer-details { margin-top:10px; border:1px solid var(--border); border-radius:8px; padding:10px 12px; background:var(--surface-alt); font-size:13px; }
    .layer-details summary { cursor:pointer; font-weight:700; color:var(--ink); }
    .tag { display:inline-block; font-size:11px; font-weight:700; padding:2px 8px; border-radius:999px; margin-right:6px; background:var(--accent-soft); color:var(--accent); }
    .cmp-table { width:100%; border-collapse:collapse; font-size:13px; margin-top:8px; }
    .cmp-table th { background:var(--accent-soft); color:var(--accent); text-align:left; padding:9px 10px; border:1px solid var(--border); }
    .cmp-table td { padding:9px 10px; border:1px solid var(--border); vertical-align:top; }
    .diagram-box { background:var(--surface-alt); border:1px solid var(--border); border-radius:10px; padding:14px; overflow-x:auto; margin-top:10px; }
    .mistake-box { background:var(--warn-bg); border:1px solid var(--warn); border-radius:8px; padding:10px 12px; margin-top:10px; font-size:13px; }
    mark.recall-token { background:var(--mark); color:#0f172a; padding:1px 4px; border-radius:4px; font-weight:700; cursor:pointer; }
    body.recall-masked mark.recall-token:not(.revealed) { color:transparent; background:#94a3b8; user-select:none; }
    .quiz-opt { display:block; width:100%; text-align:left; padding:10px 12px; margin:6px 0; border:1px solid var(--border); border-radius:8px; background:var(--surface-alt); color:var(--ink); font-size:13px; cursor:pointer; }
    .quiz-opt.selected { border-color:var(--accent); background:var(--accent-soft); }
    .quiz-opt.correct { border-color:var(--green); background:#dcfce7; color:#14532d; font-weight:700; }
    .quiz-opt.wrong { border-color:var(--red); background:#fee2e2; color:#7f1d1d; }
    @media print { .sidebar, .topbar { display:none; } .app { grid-template-columns:1fr; } }
  </style>
</head>
<body>
  <div class="app">
    <aside class="sidebar">
      <div>
        <div class="brand">StudyLab AI V4</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">完整分析・精簡呈現・三層閱讀</div>
      </div>
      <div id="nav-list" style="display:flex;flex-direction:column;gap:6px;"></div>
      <div style="margin-top:auto;font-size:11px;color:var(--muted);border-top:1px solid var(--border);padding-top:10px;">
        預設第一層快速掌握；原文與沿革收合於第三層。
      </div>
    </aside>
    <div class="main">
      <header class="topbar">
        <input id="search-input" class="search-box" type="search" placeholder="搜尋核心重點、數字、條件例外或測驗..." />
        <div style="display:flex;gap:8px;align-items:center;">
          <select id="mode-select" class="btn">
            <option value="極簡模式">極簡模式</option>
            <option value="重點模式">重點模式</option>
            <option value="完整學習模式">完整學習模式</option>
            <option value="原文參考模式">原文參考模式</option>
          </select>
          <button type="button" class="btn" id="mask-btn">遮罩考點</button>
          <button type="button" class="btn" id="theme-btn">深色切換</button>
          <button type="button" class="btn" onclick="window.print()">列印</button>
        </div>
      </header>
      <main id="content-root" class="content"></main>
    </div>
  </div>
  <script type="application/json" id="studylab-data">${escapeJsonForScript(embeddedPayload)}</script>
  <script>
    (function () {
      var data = JSON.parse(document.getElementById('studylab-data').textContent || '{}');
      var STORAGE_KEY = 'studylab_v4_' + encodeURIComponent(data.title || 'guide');
      var state = { tab:'units', mode:data.simplificationLevel || '重點模式', search:'', mask:false, dark:false, answers:{}, submitted:false };
      try { var s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); if (s && typeof s === 'object') { state.dark = !!s.dark; if (s.mode) state.mode = s.mode; } } catch (e) {}
      document.getElementById('mode-select').value = state.mode;
      function save() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ dark: state.dark, mode: state.mode })); } catch (e) {} }
      function esc(v) { return String(v || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
      function hi(v) { return esc(v).replace(/(第\\s*\\d+(?:\\s*之\\s*\\d+)?\\s*條(?:\\s*之\\s*\\d+)?|\\d+(?:\\.\\d+)?\\s*(?:公尺|公分|小時|分鐘|日|天|ppm|dB|%|公斤|公噸))/g, '<mark class="recall-token">$1</mark>'); }
      var tabs = [
        { id:'units', label:'01 三層式主題重點' },
        { id:'quick', label:'02 30 秒快速複習區' },
        { id:'tables', label:'03 比較表與視覺圖解' },
        { id:'quiz', label:'04 互動測驗與錯題解析' },
        { id:'appendix', label:'05 原文與沿革附錄（收合）' }
      ];
      function render() {
        document.body.classList.toggle('dark', !!state.dark);
        document.body.classList.toggle('recall-masked', !!state.mask);
        document.getElementById('nav-list').innerHTML = tabs.map(function (t) {
          return '<button type="button" class="nav-btn ' + (state.tab === t.id ? 'active' : '') + '" data-tab="' + t.id + '">' + esc(t.label) + '</button>';
        }).join('');
        var root = document.getElementById('content-root');
        var q = (state.search || '').trim().toLowerCase();
        var html = '<div class="card"><span class="tag">' + esc(data.category) + '</span><span class="tag">目前精簡程度：' + esc(state.mode) + '</span><h1 style="margin:6px 0;font-size:21px;">' + esc(data.title) + '</h1><p style="margin:0;color:var(--muted);font-size:13px;">' + hi(data.overview) + '</p></div>';
        if (state.tab === 'units') {
          var units = (data.knowledgeUnits || []).filter(function (u) { return !q || JSON.stringify(u).toLowerCase().indexOf(q) >= 0; });
          units.forEach(function (u) {
            var svg = (data.diagramSvgMap || {})[u.id] || '';
            var showPlain = state.mode !== '極簡模式';
            var openLayer2 = state.mode === '完整學習模式' || state.mode === '原文參考模式';
            var openLayer3 = state.mode === '原文參考模式';
            var tbl = u.comparisonData || (u.visualData && u.visualData.table);
            html += '<div class="card">' +
              '<span class="tag">' + esc(u.category) + '</span>' +
              '<span class="tag">來源：第 ' + esc((u.sourcePages || []).join(', ') || '原檔') + ' 頁</span>' +
              '<h3 style="margin:6px 0 4px;">' + esc(u.title) + '</h3>' +
              '<div class="layer1-highlight">一句話重點：' + hi(u.oneLineSummary || u.coreConcept) + '</div>' +
              (showPlain ? '<p style="font-size:14px;margin:6px 0;"><strong>白話解釋：</strong>' + hi(u.plainExplanation || u.explanation) + '</p>' : '') +
              ((u.keyTakeaways && u.keyTakeaways.length && showPlain) ? '<ul style="margin:6px 0;padding-left:20px;font-size:13px;">' + u.keyTakeaways.map(function (k) { return '<li>' + hi(k) + '</li>'; }).join('') + '</ul>' : '') +
              ((u.mustMemorize && u.mustMemorize.length) ? '<div style="margin:6px 0;font-size:13px;"><strong>必背重點：</strong>' + u.mustMemorize.map(function (m) { return '<span class="tag">' + esc(m) + '</span>'; }).join('') + '</div>' : '') +
              (svg ? '<div class="diagram-box">' + svg + '</div>' : '') +
              (tbl ? '<table class="cmp-table"><thead><tr>' + tbl.headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' + tbl.rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + hi(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>' : '') +
              ((u.commonMistakes && u.commonMistakes.length && showPlain) ? '<div class="mistake-box"><strong>易錯提醒：</strong>' + esc(u.commonMistakes.join('；')) + '</div>' : '') +
              '<details class="layer-details"' + (openLayer2 ? ' open' : '') + '><summary>第二層：深入理解（適用條件・例外規定・實務案例）</summary>' +
              ((u.conditions && u.conditions.length) ? '<p style="margin:8px 0 4px;"><strong>適用條件：</strong></p><ul>' + u.conditions.map(function (c) { return '<li>' + hi(c) + '</li>'; }).join('') + '</ul>' : '') +
              ((u.exceptions && u.exceptions.length) ? '<p style="margin:8px 0 4px;color:var(--warn);"><strong>例外與但書：</strong></p><ul>' + u.exceptions.map(function (ex) { return '<li>' + hi(ex) + '</li>'; }).join('') + '</ul>' : '') +
              ((u.examples && u.examples.length) ? '<p style="margin:8px 0 4px;"><strong>實務案例：</strong>' + esc(u.examples.join('；')) + '</p>' : '') +
              (u.detailedExplanation ? '<p style="margin:6px 0;color:var(--muted);">' + esc(u.detailedExplanation) + '</p>' : '') +
              '</details>' +
              '<details class="layer-details"' + (openLayer3 ? ' open' : '') + '><summary>第三層：原始條文與來源頁碼參考（預設收合）</summary>' +
              '<p style="margin:8px 0 0;font-size:12px;color:var(--muted);white-space:pre-line;">' + esc(u.originalText || (u.sourceReferences || []).join('；')) + '</p>' +
              '</details></div>';
          });
        } else if (state.tab === 'quick') {
          var qr = data.chapterQuickReview || {};
          html += '<div class="card"><h2>本章 30 秒快速複習區</h2>' +
            '<div class="layer1-highlight">本章一句話總結：' + hi(qr.chapterSummaryOneLine || data.overview) + '</div>' +
            '<h4>必須理解的觀念</h4><ul>' + (qr.mustUnderstandConcepts || []).map(function (c) { return '<li>' + hi(c) + '</li>'; }).join('') + '</ul>' +
            '<h4>容易搞混的觀念</h4><ul>' + (qr.commonConfusions || []).map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul>' +
            '<h4>考前 30 秒速刷要點</h4><ul>' + (qr.thirtySecondCramNotes || []).map(function (c) { return '<li>' + hi(c) + '</li>'; }).join('') + '</ul></div>';
          var nums = data.mandatoryNumbers || [];
          html += '<div class="card"><h3>本章必須記憶的數字（含條件）</h3><table class="cmp-table"><thead><tr><th>數值與單位</th><th>適用情境</th><th>條件與條文</th><th>頁碼</th></tr></thead><tbody>' +
            (nums.length ? nums.map(function (n) { return '<tr><td><strong>' + hi(n.numberValue + ' ' + n.unit) + '</strong></td><td>' + esc(n.context) + '</td><td>' + hi(n.regulationOrCondition) + '</td><td>' + esc(n.pdfPage) + '</td></tr>'; }).join('') : '<tr><td colspan="4">無需額外強制背誦之門檻數字</td></tr>') +
            '</tbody></table></div>';
        } else if (state.tab === 'tables') {
          (data.diagrams || []).forEach(function (d) { html += '<div class="card"><h3>' + esc(d.title) + '</h3><div class="diagram-box">' + (d.svgHtml || '<pre>' + esc(d.mermaidCode) + '</pre>') + '</div></div>'; });
          (data.comparisonTables || []).forEach(function (t) { html += '<div class="card"><h3>' + esc(t.title) + '</h3><table class="cmp-table"><thead><tr>' + t.headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' + t.rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + hi(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>'; });
        } else if (state.tab === 'quiz') {
          (data.quizQuestions || []).forEach(function (qz, i) {
            var chosen = state.answers[qz.id];
            html += '<div class="card"><span class="tag">' + esc(qz.difficulty) + '</span><p style="font-weight:700;">' + (i + 1) + '. ' + esc(qz.question) + '</p>' +
              qz.options.map(function (o, oi) {
                var cls = 'quiz-opt';
                if (!state.submitted && chosen === oi) cls += ' selected';
                if (state.submitted && oi === qz.correctIndex) cls += ' correct';
                else if (state.submitted && chosen === oi) cls += ' wrong';
                return '<button type="button" class="' + cls + '" data-qid="' + esc(qz.id) + '" data-oi="' + oi + '">' + esc(o) + '</button>';
              }).join('') +
              (state.submitted ? '<div style="margin-top:8px;font-size:13px;"><strong>解析：</strong>' + hi(qz.explanation) + '</div>' : '') + '</div>';
          });
          html += '<button type="button" class="btn btn-primary" id="quiz-submit-btn">交卷看解析</button>';
        } else if (state.tab === 'appendix') {
          html += '<div class="card"><h3>法規適用聲明與歷史沿革附錄（預設收合）</h3><p>' + esc(data.lawVersionNotice) + '</p>' +
            '<details><summary style="cursor:pointer;font-weight:700;">展開歷史沿革與檔案中繼資料（共 ' + (data.backgroundAndMetadata || []).length + ' 筆）</summary><ul>' +
            (data.backgroundAndMetadata || []).map(function (b) { return '<li><strong>' + esc(b.title) + '</strong>：' + esc(b.content) + '（第 ' + esc((b.sourcePages || []).join(', ')) + ' 頁）</li>'; }).join('') +
            '</ul></details></div>';
        }
        root.innerHTML = html;
      }
      document.getElementById('search-input').addEventListener('input', function (e) { state.search = e.target.value; render(); });
      document.getElementById('mode-select').addEventListener('change', function (e) { state.mode = e.target.value; save(); render(); });
      document.getElementById('mask-btn').addEventListener('click', function () { state.mask = !state.mask; render(); });
      document.getElementById('theme-btn').addEventListener('click', function () { state.dark = !state.dark; save(); render(); });
      document.addEventListener('click', function (e) {
        var el = e.target; if (!el || !el.closest) return;
        if (el.classList && el.classList.contains('recall-token')) { el.classList.toggle('revealed'); return; }
        var tab = el.closest('[data-tab]'); if (tab) { state.tab = tab.getAttribute('data-tab'); render(); return; }
        var opt = el.closest('[data-qid]'); if (opt && !state.submitted) { state.answers[opt.getAttribute('data-qid')] = Number(opt.getAttribute('data-oi')); render(); return; }
        if (el.id === 'quiz-submit-btn') { state.submitted = true; render(); }
      });
      render();
    })();
  </script>
</body>
</html>`;
}

function parseLinesWithPages(rawText: string): Array<{ text: string; page: number }> {
  const rawLines = rawText.split(/\r?\n/);
  const result: Array<{ text: string; page: number }> = [];
  let currentPage = 1;

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const pageMatch = trimmed.match(/^\[(?:PDF|文件)\s*第\s*(\d+)\s*頁\]$/);
    if (pageMatch) {
      currentPage = Number(pageMatch[1]) || currentPage;
      continue;
    }
    if (/^\[警告：/.test(trimmed)) continue;
    result.push({ text: trimmed, page: currentPage });
  }
  return result;
}

export function buildLocalStudyGuide(params: {
  title: string;
  sourceFileName: string;
  sourceType: StudyMaterialSourceType;
  category?: KnowledgeCategory;
  rawText: string;
  stage?: 'prototypes' | 'full';
  preferences?: StudyLabPreferences;
  unreadablePages?: number[];
}): StudyGuideDocument {
  const normalized = params.rawText.trim();
  const detectedCategory = params.category ?? detectSuggestedCategory(normalized);
  const stage = params.stage ?? 'full';
  const linesWithPages = parseLinesWithPages(normalized);

  // Step 1: Segment into topical groups with page tracking
  const grouped: Array<{ title: string; lines: string[]; pages: Set<number> }> = [];
  let currentGroup: { title: string; lines: string[]; pages: Set<number> } | null = null;

  for (const item of linesWithPages) {
    if (HEADING_LINE_REGEX.test(item.text) && item.text.length <= 72) {
      if (currentGroup && currentGroup.lines.length > 0) {
        grouped.push(currentGroup);
      }
      currentGroup = {
        title: cleanLinePrefix(item.text),
        lines: [],
        pages: new Set([item.page]),
      };
    } else {
      if (!currentGroup) {
        currentGroup = { title: '核心條文與觀念整理', lines: [], pages: new Set([item.page]) };
      }
      currentGroup.pages.add(item.page);
      currentGroup.lines.push(...splitParagraphSentences(item.text));
    }
  }
  if (currentGroup && currentGroup.lines.length > 0) {
    grouped.push(currentGroup);
  }

  const candidateGroups: Array<{ title: string; lines: string[]; pages: Set<number> }> = [];
  if (grouped.length <= 1) {
    const allLines = (grouped[0]?.lines ?? splitParagraphSentences(normalized)).slice(0, 48);
    const defaultPages = grouped[0]?.pages ?? new Set([1]);
    const chunkSize = 4;
    for (let i = 0; i < allLines.length; i += chunkSize) {
      const slice = allLines.slice(i, i + chunkSize);
      if (slice.length > 0) {
        candidateGroups.push({
          title: `知識主題 ${Math.floor(i / chunkSize) + 1}`,
          lines: slice,
          pages: new Set(defaultPages),
        });
      }
    }
  } else {
    candidateGroups.push(...grouped.slice(0, 18));
  }

  // Step 2: Generalizable V4 Cross-Page Deduplication & Knowledge Triage
  const paragraphAnalyses: StudyParagraphAnalysisRecord[] = [];
  const mergedGroups: Array<{
    title: string;
    lines: string[];
    pages: Set<number>;
    decision: KnowledgeProcessingDecision;
    reason: string;
    rawOriginal: string;
  }> = [];

  for (const grp of candidateGroups) {
    const joinedText = `${grp.title} ${grp.lines.join(' ')}`;
    const normFp = grp.lines.join('').replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, '');
    const pagesArr = Array.from(grp.pages).sort((a, b) => a - b);

    // OMIT broken image-drag quiz placeholders or empty UI crumbs
    if (/將下列圖之數字以拖曳方式填入|^\d+\s+\d+\s+\d+/.test(joinedText) && joinedText.length < 140) {
      paragraphAnalyses.push({
        id: `pa-${paragraphAnalyses.length + 1}`,
        sourcePages: pagesArr,
        rawSnippet: joinedText.slice(0, 90),
        decision: 'OMIT',
        reason: '疑似無原始圖檔之拖曳填空佔位，不佔用主要學習區塊。',
      });
      continue;
    }

    // MERGE overlapping / duplicate slides across pages
    const existingTarget = mergedGroups.find((m) => {
      const mNorm = m.lines.join('').replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, '');
      const shorter = normFp.length <= mNorm.length ? normFp : mNorm;
      const longer = normFp.length > mNorm.length ? normFp : mNorm;
      return shorter.length >= 16 && longer.includes(shorter.slice(0, 60));
    });

    if (existingTarget) {
      pagesArr.forEach((p) => existingTarget.pages.add(p));
      if (normFp.length > existingTarget.lines.join('').replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, '').length) {
        existingTarget.lines = grp.lines;
        existingTarget.rawOriginal = joinedText;
      }
      existingTarget.decision = 'MERGE';
      existingTarget.reason = `已合併跨頁重複或重疊段落（頁碼：第 ${Array.from(existingTarget.pages).sort((a, b) => a - b).join(', ')} 頁）。`;
      paragraphAnalyses.push({
        id: `pa-${paragraphAnalyses.length + 1}`,
        sourcePages: pagesArr,
        rawSnippet: joinedText.slice(0, 90),
        decision: 'MERGE',
        reason: '跨頁重複或與相鄰單元高度重疊，已整併至同一知識單元。',
        targetTopic: existingTarget.title,
      });
      continue;
    }

    mergedGroups.push({
      title: grp.title,
      lines: grp.lines,
      pages: new Set(grp.pages),
      decision: 'SIMPLIFY',
      reason: '轉為一句話重點、白話解釋與核心要點。',
      rawOriginal: joinedText,
    });
  }

  // Step 3: Classify into 9 Categories & Build 3-Layer KnowledgeUnits
  const backgroundAndMetadata: StudyBackgroundMetadataItem[] = [];
  const learningUnitsAll: StudyKnowledgeUnit[] = [];

  mergedGroups.forEach((group) => {
    const joinedText = group.rawOriginal;
    const { category: unitCat, secondaryTags, visualType } = classifyKnowledgeText(joinedText);
    const pages = Array.from(group.pages).sort((a, b) => a - b);

    if (
      (unitCat === 'BACKGROUND' || unitCat === 'METADATA') &&
      !params.preferences?.preserveHistoricalEvolution
    ) {
      backgroundAndMetadata.push({
        id: `bg-${backgroundAndMetadata.length + 1}`,
        title: group.title,
        classification: unitCat,
        dateType: /尚未生效|施行/.test(joinedText)
          ? 'legal_applicability_date'
          : 'historical_background_date',
        content: group.lines.join(' '),
        sourcePages: pages,
      });
      paragraphAnalyses.push({
        id: `pa-${paragraphAnalyses.length + 1}`,
        sourcePages: pages,
        rawSnippet: joinedText.slice(0, 90),
        decision: 'REFERENCE',
        reason: '屬立法沿革、出版或背景中繼資訊，降級並收合至第三層附錄。',
      });
      return;
    }

    const details = extractUnitDetailsFromLines(group.lines, unitCat);
    const visualData = buildKnowledgeUnitVisual(
      group.title,
      visualType,
      group.lines,
      details.conditions,
      details.exceptions,
    );
    const substantiveTerms = extractSubstantiveKeyTerms(`${group.title} ${group.lines.join(' ')}`);
    const oneLineSummary = details.coreConcept.slice(0, 42);
    const plainExplanation =
      details.explanation.length > 140
        ? `${details.explanation.slice(0, 136)}…`
        : details.explanation;
    const keyTakeaways = [...details.conditions.slice(0, 3), ...details.exceptions.slice(0, 2)].slice(0, 4);
    const decision: KnowledgeProcessingDecision = visualData?.mermaidCode
      ? 'VISUALIZE'
      : group.decision;

    paragraphAnalyses.push({
      id: `pa-${paragraphAnalyses.length + 1}`,
      sourcePages: pages,
      rawSnippet: joinedText.slice(0, 90),
      decision,
      reason:
        decision === 'VISUALIZE'
          ? `轉為「${visualType}」視覺化圖表或對照表並壓縮說明文字。`
          : group.reason,
      targetTopic: group.title,
    });

    learningUnitsAll.push({
      id: `unit-${learningUnitsAll.length + 1}`,
      title: group.title,
      category: unitCat,
      secondaryTags,
      examModule: mapCategoryToExamModule(unitCat),
      learningPriority: unitCat === 'BACKGROUND' || unitCat === 'METADATA' ? 1 : 3,
      oneLineSummary,
      plainExplanation,
      keyTakeaways: keyTakeaways.length > 0 ? keyTakeaways : [oneLineSummary],
      mustMemorize: substantiveTerms.slice(0, 5),
      ...(visualData?.table ? { comparisonData: visualData.table } : {}),
      coreConcept: oneLineSummary,
      explanation: plainExplanation,
      conditions: details.conditions,
      exceptions: details.exceptions,
      visualType,
      visualData,
      commonMistakes: details.commonMistakes,
      examples: details.examples,
      detailedExplanation: group.lines.slice(0, 4).join(' '),
      originalText: group.lines.join('\n'),
      processingDecision: decision,
      processingReason: group.reason,
      memoryTip: `掌握「${oneLineSummary.slice(0, 26)}」與例外但書即可。`,
      sourcePages: pages,
      sourceReferences: [`${params.sourceFileName} 第 ${pages.join(', ')} 頁`],
    });
  });

  // Fallback if everything was filtered into background (still never lose user uploaded notes)
  if (learningUnitsAll.length === 0 && mergedGroups[0]) {
    const first = mergedGroups[0];
    const details = extractUnitDetailsFromLines(first.lines, 'CORE_CONCEPT');
    const oneLine = details.coreConcept.slice(0, 42);
    learningUnitsAll.push({
      id: 'unit-1',
      title: first.title,
      category: 'CORE_CONCEPT',
      examModule: 'A_CONCEPT',
      learningPriority: 2,
      oneLineSummary: oneLine,
      plainExplanation: details.explanation,
      keyTakeaways: details.conditions.slice(0, 3),
      mustMemorize: [],
      coreConcept: oneLine,
      explanation: details.explanation,
      conditions: details.conditions,
      exceptions: details.exceptions,
      visualType: 'definition_table',
      visualData: buildKnowledgeUnitVisual(first.title, 'definition_table', first.lines, details.conditions, details.exceptions),
      commonMistakes: details.commonMistakes,
      examples: details.examples,
      originalText: first.lines.join('\n'),
      processingDecision: 'SIMPLIFY',
      processingReason: '保底精簡單元',
      sourcePages: Array.from(first.pages),
      sourceReferences: [params.sourceFileName],
    });
  }

  // Step 4: Select 3 Representative Prototype Units if stage === 'prototypes'
  let knowledgeUnits = learningUnitsAll;
  if (stage === 'prototypes' && learningUnitsAll.length > 3) {
    const conceptUnit =
      learningUnitsAll.find((u) => u.category === 'CORE_CONCEPT') ?? learningUnitsAll[0];
    const comparisonOrNumUnit =
      learningUnitsAll.find(
        (u) =>
          u.id !== conceptUnit.id &&
          (u.category === 'COMPARISON' || u.category === 'MEMORIZATION' || u.category === 'RESPONSIBILITY'),
      ) ?? learningUnitsAll[1];
    const procedureOrCaseUnit =
      learningUnitsAll.find(
        (u) =>
          u.id !== conceptUnit.id &&
          u.id !== comparisonOrNumUnit.id &&
          (u.category === 'PROCEDURE' || u.category === 'EXCEPTION' || u.category === 'APPLICATION'),
      ) ?? learningUnitsAll[2];
    knowledgeUnits = [conceptUnit, comparisonOrNumUnit, procedureOrCaseUnit].filter(Boolean);
  }

  // Step 5: Derive tables, diagrams, substantive numbers, chapter Quick Review, quizzes
  const sections: StudyGuideSection[] = knowledgeUnits.map((u) => ({
    id: u.id,
    title: u.title,
    summary: u.oneLineSummary || u.coreConcept,
    bulletPoints: u.keyTakeaways && u.keyTakeaways.length > 0 ? u.keyTakeaways : [...u.conditions, ...u.exceptions].slice(0, 5),
    memoryTip: u.memoryTip,
    keyTerms: extractSubstantiveKeyTerms(`${u.title} ${u.explanation}`),
  }));

  const comparisonTables: StudyComparisonTable[] = knowledgeUnits
    .filter((u) => u.comparisonData || u.visualData?.table)
    .slice(0, 3)
    .map((u, i) => {
      const tbl = (u.comparisonData || u.visualData?.table)!;
      return {
        id: `tbl-${i + 1}`,
        title: tbl.title,
        headers: tbl.headers,
        rows: tbl.rows,
        takeaway: tbl.takeaway,
      };
    });

  if (comparisonTables.length === 0 && sections.length > 0) {
    comparisonTables.push({
      id: 'tbl-1',
      title: '核心條件與例外對照表',
      headers: ['主題單元', '一句話重點', '關鍵條件／門檻', '例外／易錯提醒'],
      rows: knowledgeUnits.slice(0, 4).map((u) => [
        u.title,
        u.oneLineSummary || u.coreConcept,
        u.conditions[0] || '見單元條件',
        u.exceptions[0] || u.commonMistakes[0] || '留意法規適用前提',
      ]),
      takeaway: '透過對照看懂適用門檻與例外，無須背整頁課本。',
    });
  }

  const diagrams: StudyVisualDiagram[] = knowledgeUnits
    .filter((u) => u.visualData?.mermaidCode)
    .slice(0, 2)
    .map((u, i) => ({
      id: `diag-${i + 1}`,
      title: `${u.title} — 視覺化邏輯圖`,
      diagramType: u.visualType === 'decision_tree' ? 'decision_tree' : 'flowchart',
      caption: u.visualData?.caption || '呈現條件判斷與作業流程順序',
      mermaidCode: u.visualData!.mermaidCode!,
    }));

  if (diagrams.length === 0 && knowledgeUnits.length > 0) {
    const lines = ['flowchart TD', `  ROOT["${sanitizeMermaidLabel(params.title.trim() || params.sourceFileName)}"]`];
    knowledgeUnits.slice(0, 5).forEach((u, i) => {
      lines.push(`  ROOT --> U${i + 1}["${sanitizeMermaidLabel(u.title)}"]`);
    });
    diagrams.push({
      id: 'diag-overview',
      title: '精簡後知識主題關聯圖',
      diagramType: 'flowchart',
      caption: '將重複與冗長段落合併篩選後建立之核心脈絡',
      mermaidCode: normalizeMermaidCode(lines.join('\n')),
    });
  }

  const mandatoryNumbers = buildSubstantiveMandatoryNumbers(linesWithPages);
  const quizQuestions = buildLocalQuizFromUnits(knowledgeUnits);

  const chapterQuickReview: StudyChapterQuickReview = {
    chapterSummaryOneLine:
      knowledgeUnits[0]?.oneLineSummary ||
      `掌握「${params.title.trim() || params.sourceFileName}」之核心條件、對照差異與必背門檻。`,
    mustUnderstandConcepts: knowledgeUnits
      .slice(0, 4)
      .map((u) => `${u.title}：${u.oneLineSummary || u.coreConcept}`),
    mustMemorizeNumbers: mandatoryNumbers.slice(0, 8),
    commonConfusions: Array.from(
      new Set(knowledgeUnits.flatMap((u) => u.commonMistakes)),
    ).slice(0, 4),
    thirtySecondCramNotes: knowledgeUnits
      .slice(0, 5)
      .map((u, idx) => `${idx + 1}. ${u.oneLineSummary || u.coreConcept}`),
  };

  const flashcards: StudyFlashcard[] = knowledgeUnits.slice(0, 6).map((u, i) => ({
    id: `fc-${i + 1}`,
    question: `【${u.title}】一句話核心與例外為何？`,
    answer: `${u.oneLineSummary || u.coreConcept}${u.exceptions[0] ? `（例外：${u.exceptions[0]}）` : ''}`,
    hint: u.commonMistakes[0] || u.memoryTip,
  }));

  const mnemonics = [
    `已完成逐段篩選（共審核 ${paragraphAnalyses.length} 段、合併／抽離重複與沿革 ${backgroundAndMetadata.length} 筆），直接專注關鍵重點。`,
    ...(knowledgeUnits[0]?.commonMistakes[0] ? [knowledgeUnits[0].commonMistakes[0]] : []),
  ];

  const lawVersionNotice =
    '本教材係依據提供之原始文件完成知識篩選與三層壓縮整理（原文與制定/修法沿革已預設收合至第三層），實際法規適用與考試指定版本請以最新官方公告為準。';

  const qualityReport = runStudyQualityReview({
    knowledgeUnits,
    chapterQuickReview,
    paragraphAnalyses,
    mandatoryNumbers,
    comparisonTables,
    diagrams,
    quizQuestions,
    backgroundAndMetadata,
    lawVersionNotice,
  });

  const overview =
    stage === 'prototypes'
      ? `【試作 3 精簡單元】從 ${params.sourceFileName} 過濾重複與冗長原文後，精煉產出 ${knowledgeUnits.length} 個三層閱讀示範單元。`
      : `自 ${params.sourceFileName} 經分析篩選與跨頁合併後，精簡為 ${knowledgeUnits.length} 個三層知識單元（原文與沿革收合於第三層），含 ${mandatoryNumbers.length} 筆實質數字考點與 30 秒快速複習。`;

  const createdAt = new Date().toISOString();
  const structure: StudyGuideStructurePayload = {
    title: params.title.trim() || params.sourceFileName,
    category: detectedCategory,
    overview,
    generationStage: stage,
    knowledgeUnits,
    chapterQuickReview,
    paragraphAnalyses,
    comparisonTables,
    diagrams,
    mandatoryNumbers,
    quizQuestions,
    backgroundAndMetadata,
    qualityReport,
    sections,
    flashcards,
    mnemonics,
    lawVersionNotice,
    ...(params.unreadablePages && params.unreadablePages.length > 0
      ? { unreadablePages: params.unreadablePages }
      : {}),
    ...(params.preferences ? { preferences: params.preferences } : {}),
  };

  return repairStudyGuideMermaidDiagrams({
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
  });
}
