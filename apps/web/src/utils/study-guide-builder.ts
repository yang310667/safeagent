import type {
  KnowledgeCategory,
  StudyFlashcard,
  StudyGuideDocument,
  StudyGuideSection,
  StudyGuideStructurePayload,
  StudyMaterialSourceType,
} from '@safeagent/shared';
import { detectSuggestedCategory } from './document-parser';

const KEY_TERM_PATTERN =
  /(第\s*\d+(?:\s*之\s*\d+)?\s*條(?:\s*之\s*\d+)?|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|日|天|小時|分鐘|秒|年|歲|%|％|ppm|dB|分貝|伏特|V|度|公斤|kg|分)|LOTO|SDS|FR|SR|PPE|上鎖掛牌|局限空間|局部排氣|防墜|漏電斷路器)/g;

const HEADING_LINE_REGEX =
  /^(?:#{1,3}\s+.+|第\s*[一二三四五六七八九十\d]+\s*[章節條單元].*|【[^】]{2,40}】|[壹貳參肆伍陸柒捌玖拾一二三四五六七八九十]+、.+)$/;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function highlightRecallTokensHtml(text: string): string {
  const escaped = escapeHtml(text);
  return escaped.replace(
    KEY_TERM_PATTERN,
    '<mark class="recall-token" tabindex="0" title="點擊揭示或遮罩此考點">$1</mark>',
  );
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
    .filter((line) => line.length >= 6);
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

export function renderStudyGuideHtml(doc: StudyGuideStructurePayload & {
  sourceFileName: string;
  sourceType: StudyMaterialSourceType;
  generatedBy: 'local_parser' | 'ai_enhanced';
  createdAt: string;
}): string {
  const tocLinks = doc.sections
    .map(
      (sec, idx) =>
        `<a class="toc-pill" href="#sec-${escapeHtml(sec.id)}">${idx + 1}. ${escapeHtml(sec.title)}</a>`,
    )
    .join('');

  const mnemonicsHtml =
    doc.mnemonics.length > 0
      ? `<section class="card mnemonic-card">
          <h2>記憶口訣與速記關鍵</h2>
          <ul>${doc.mnemonics.map((m) => `<li>${highlightRecallTokensHtml(m)}</li>`).join('')}</ul>
        </section>`
      : '';

  const sectionsHtml = doc.sections
    .map(
      (sec, idx) => `
      <details class="card section-card" id="sec-${escapeHtml(sec.id)}" open>
        <summary>
          <span class="sec-num">${idx + 1}</span>
          <span class="sec-title">${escapeHtml(sec.title)}</span>
        </summary>
        <div class="sec-body">
          <p class="sec-summary">${highlightRecallTokensHtml(sec.summary)}</p>
          <ul class="bullet-list">
            ${sec.bulletPoints.map((pt) => `<li>${highlightRecallTokensHtml(pt)}</li>`).join('')}
          </ul>
          ${
            sec.memoryTip
              ? `<div class="memory-tip"><strong>記憶提示：</strong>${highlightRecallTokensHtml(sec.memoryTip)}</div>`
              : ''
          }
          ${
            sec.keyTerms.length > 0
              ? `<div class="terms">${sec.keyTerms.map((t) => `<span class="term-tag">${escapeHtml(t)}</span>`).join('')}</div>`
              : ''
          }
        </div>
      </details>`,
    )
    .join('\n');

  const flashcardsHtml =
    doc.flashcards.length > 0
      ? `<section class="card flashcard-section">
          <h2>自我記憶檢測閃卡（Active Recall）</h2>
          <p class="muted">先試著口頭回答問題，再點擊「顯示答案」核對是否記憶正確。</p>
          <div class="flashcard-grid">
            ${doc.flashcards
              .map(
                (fc, idx) => `
                <article class="flashcard">
                  <div class="fc-q">Q${idx + 1}. ${escapeHtml(fc.question)}</div>
                  ${fc.hint ? `<div class="fc-hint">提示：${escapeHtml(fc.hint)}</div>` : ''}
                  <button type="button" class="fc-btn" onclick="this.nextElementSibling.classList.toggle('hidden'); this.textContent = this.nextElementSibling.classList.contains('hidden') ? '顯示答案' : '隱藏答案';">顯示答案</button>
                  <div class="fc-a hidden">${highlightRecallTokensHtml(fc.answer)}</div>
                </article>`,
              )
              .join('')}
          </div>
        </section>`
      : '';

  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(doc.title)}｜SafeAgent 好讀記憶 HTML 教材</title>
  <style>
    :root { --bg: #f6faf9; --card: #ffffff; --ink: #1e293b; --muted: #475569; --accent: #0f766e; --border: #dbe4e2; --mark: #fef08a; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif; background: var(--bg); color: var(--ink); line-height: 1.85; padding: 28px 18px 60px; }
    .container { max-width: 900px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
    .hero { background: var(--card); border: 1px solid var(--border); border-left: 5px solid var(--accent); border-radius: 12px; padding: 22px 24px; }
    .badges { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; font-size: 12px; }
    .badge { background: #e6f4f1; color: var(--accent); padding: 2px 10px; border-radius: 999px; font-weight: 600; }
    h1 { margin: 0 0 8px; font-size: 24px; line-height: 1.35; }
    h2 { margin: 0 0 12px; font-size: 17px; color: var(--accent); }
    .overview { margin: 0; color: var(--muted); font-size: 15px; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border); }
    .btn { background: var(--accent); color: #fff; border: none; border-radius: 8px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
    .btn-outline { background: #fff; color: var(--ink); border: 1px solid var(--border); }
    .toc { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .toc-pill { font-size: 12px; text-decoration: none; color: var(--accent); background: #f0fdfa; border: 1px solid #ccebe6; padding: 4px 10px; border-radius: 999px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 18px 22px; }
    .mnemonic-card { background: #fffbeb; border-color: #fde68a; }
    .mnemonic-card h2 { color: #92400e; }
    details.section-card summary { cursor: pointer; display: flex; align-items: center; gap: 10px; font-size: 17px; font-weight: 700; list-style: none; }
    .sec-num { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 999px; background: var(--accent); color: #fff; font-size: 13px; flex-shrink: 0; }
    .sec-body { margin-top: 12px; padding-top: 12px; border-top: 1px dashed var(--border); }
    .sec-summary { margin: 0 0 10px; color: var(--muted); font-size: 14px; }
    .bullet-list { margin: 0; padding-left: 20px; display: grid; gap: 8px; }
    .memory-tip { margin-top: 12px; background: #f0fdfa; border: 1px solid #99f6e4; border-radius: 8px; padding: 10px 12px; font-size: 14px; color: #115e59; }
    .terms { margin-top: 12px; display: flex; flex-wrap: wrap; gap: 6px; }
    .term-tag { font-size: 12px; background: #f1f5f9; color: #334155; padding: 2px 8px; border-radius: 6px; }
    mark.recall-token { background: var(--mark); color: #1e293b; padding: 1px 4px; border-radius: 4px; font-weight: 600; cursor: pointer; transition: filter 0.15s ease; }
    body.recall-masked mark.recall-token:not(.revealed) { color: transparent; background: #cbd5e1; user-select: none; }
    .flashcard-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
    .flashcard { border: 1px solid var(--border); border-radius: 10px; padding: 14px; background: #f8fafc; display: flex; flex-direction: column; gap: 8px; }
    .fc-q { font-weight: 700; font-size: 14px; }
    .fc-hint { font-size: 12px; color: var(--muted); }
    .fc-btn { align-self: flex-start; background: #fff; border: 1px solid var(--accent); color: var(--accent); border-radius: 6px; padding: 4px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
    .fc-a { background: #fff; border: 1px solid var(--border); border-radius: 6px; padding: 10px; font-size: 13px; }
    .hidden { display: none; }
    .muted { font-size: 13px; color: var(--muted); margin-top: 0; }
    .footer { text-align: center; font-size: 12px; color: #64748b; margin-top: 8px; }
  </style>
</head>
<body>
  <main class="container">
    <header class="hero">
      <div class="badges">
        <span class="badge">${escapeHtml(doc.category)}</span>
        <span class="badge">來源：${escapeHtml(doc.sourceFileName)}（${escapeHtml(doc.sourceType.toUpperCase())}）</span>
        <span class="badge">${doc.generatedBy === 'ai_enhanced' ? 'AI 結構化記憶重整' : '本地智慧拆章轉檔'}</span>
      </div>
      <h1>${escapeHtml(doc.title)}</h1>
      <p class="overview">${highlightRecallTokensHtml(doc.overview)}</p>
      <div class="toolbar">
        <button type="button" class="btn" id="toggle-mask-btn" onclick="document.body.classList.toggle('recall-masked'); this.textContent = document.body.classList.contains('recall-masked') ? '解除考點遮罩（恢復顯示）' : '開啟考點遮罩背誦模式';">開啟考點遮罩背誦模式</button>
        <button type="button" class="btn btn-outline" onclick="document.querySelectorAll('details.section-card').forEach(d => d.open = true)">展開全部章節</button>
        <button type="button" class="btn btn-outline" onclick="document.querySelectorAll('details.section-card').forEach(d => d.open = false)">收合全部章節</button>
      </div>
      <nav class="toc">${tocLinks}</nav>
    </header>
    ${mnemonicsHtml}
    ${sectionsHtml}
    ${flashcardsHtml}
    <footer class="footer">由 SafeAgent 學習工具產出（${escapeHtml(doc.createdAt.slice(0, 10))}）｜僅供個人自主學習與記憶輔助，實際作業規定仍以最新公告法規為準。</footer>
  </main>
  <script>
    document.addEventListener('click', function (e) {
      if (e.target && e.target.classList && e.target.classList.contains('recall-token')) {
        e.target.classList.toggle('revealed');
      }
    });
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

  // Fallback chunking if document had no clear heading structure and lines > 8
  const finalGroups: Array<{ title: string; lines: string[] }> = [];
  if (grouped.length <= 1) {
    const allLines = (grouped[0]?.lines ?? splitParagraphSentences(normalized)).slice(0, 40);
    const chunkSize = 5;
    for (let i = 0; i < allLines.length; i += chunkSize) {
      const slice = allLines.slice(i, i + chunkSize);
      if (slice.length > 0) {
        finalGroups.push({
          title: `學習單元 ${Math.floor(i / chunkSize) + 1}`,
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
        ? { memoryTip: `優先背誦關鍵數字／詞彙：${keyTerms.slice(0, 4).join('、')}` }
        : {}),
    };
  });

  const allKeyTerms = Array.from(new Set(sections.flatMap((s) => s.keyTerms))).slice(0, 6);
  const mnemonics: string[] = [
    allKeyTerms.length > 0
      ? `法條與數字考點快篩：重點記住「${allKeyTerms.join('、')}」，建議開啟遮罩模式反覆抽背。`
      : '先讀各單元第一句摘要建立架構，再展開條列細節並搭配下方閃卡複習。',
  ];

  const flashcards = buildFlashcardsFromSections(sections, params.title);
  const overview =
    sections[0]?.summary ||
    `自 ${params.sourceFileName} 轉換之好讀記憶 HTML 教材，已拆分為 ${sections.length} 個學習單元與 ${flashcards.length} 題記憶閃卡。`;

  const createdAt = new Date().toISOString();
  const structure: StudyGuideStructurePayload = {
    title: params.title.trim() || params.sourceFileName,
    category: detectedCategory,
    overview,
    sections,
    flashcards,
    mnemonics,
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
