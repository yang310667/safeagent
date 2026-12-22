import { strToU8, zipSync } from 'fflate';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRouter } from '@/router';
import { useKnowledgeStore } from '@/stores/knowledge';
import { useLearningStore } from '@/stores/learning';
import { useSystemStore } from '@/stores/system';
import {
  buildPhase1AnalysisFromText,
  classifyDateOrNumberInContext,
  classifyKnowledgeText,
  extractTextFromDocxBuffer,
  parseMarkdownOrTextContent,
} from '@/utils/document-parser';
import { buildLocalStudyGuide, renderOfflineFlowchartSvg } from '@/utils/study-guide-builder';
import { normalizeMermaidCode, validateMermaidSyntaxStructure } from '@safeagent/shared';
import mermaid from 'mermaid';
import MermaidDiagram from '@/components/MermaidDiagram.vue';
import KnowledgeView from '@/views/KnowledgeView.vue';
import LearningLogView from '@/views/LearningLogView.vue';

describe('Custom Knowledge Import & AI Learning Planner', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses Markdown file content into structured draft fields', () => {
    const draft = parseMarkdownOrTextContent(
      '# 廠區有機溶劑通風規範\n- 作業前應啟動局部排氣裝置\n- 確認 SDS 相容性與防毒面具濾毒罐效期',
      'solvent-guide.md',
    );
    expect(draft.title).toBe('廠區有機溶劑通風規範');
    expect(draft.suggestedCategory).toBe('化學品安全');
    expect(draft.keyPoints.length).toBe(2);
  });

  it('allows adding custom knowledge entries in KnowledgeView and stores them in Pinia', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ items: [], total: 0, categories: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const wrapper = mount(KnowledgeView);
    await flushPromises();

    await wrapper.get('[data-testid="toggle-add-knowledge-btn"]').trigger('click');
    await wrapper.get('[data-testid="kb-title-input"]').setValue('自訂堆高機作業指引');
    await wrapper.get('[data-testid="kb-summary-input"]').setValue('倉庫堆高機行駛速限與裝卸安全重點。');
    await wrapper.get('[data-testid="kb-publisher-input"]').setValue('勞動部職安署宣導手冊');
    await wrapper.get('[data-testid="kb-url-input"]').setValue('https://www.osha.gov.tw/');
    await wrapper.get('[data-testid="add-knowledge-panel"] form').trigger('submit');
    await flushPromises();

    const kbStore = useKnowledgeStore();
    expect(kbStore.customArticles).toHaveLength(1);
    expect(wrapper.get('[data-testid="knowledge-article-list"]').text()).toContain('自訂堆高機作業指引');
    expect(wrapper.get('[data-testid="knowledge-article-list"]').text()).toContain('使用者擴充');
  });

  it('generates AI study plan and records manual completed learning log in LearningLogView', async () => {
    const systemStore = useSystemStore();
    systemStore.config = {
      agentEnabled: true,
      demoEnabled: false,
      knowledgeBaseEnabled: true,
      version: '0.1.0',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            planTitle: '職安管理員預習 4 週計畫',
            model: 'gpt-4.1-mini',
            generatedAt: '2026-11-26T11:30:00.000Z',
            weeklySchedule: [
              {
                weekLabel: '第 1 週',
                topic: '職業安全衛生法基本義務',
                category: '職業安全衛生法規',
                objectives: ['理解第6條與承攬管理第26、27條'],
                recommendedSources: ['全國法規資料庫 N0060001'],
                practicePrompt: '分析承攬商進廠維修風車之危害告知重點',
                estimatedHours: 5,
              },
            ],
            studyAdvice: '每週結合案例分析加深理解。',
            disclaimer: '此為 AI 建議待執行計畫，非已完成紀錄。',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    const wrapper = mount(LearningLogView, {
      global: { plugins: [createAppRouter()] },
    });

    await wrapper.get('[data-testid="plan-goal-input"]').setValue('準備職安管理員法規與危害辨識');
    await wrapper.get('[data-testid="ai-planner-section"] form').trigger('submit');
    await flushPromises();

    expect(wrapper.get('[data-testid="ai-plan-output"]').text()).toContain('職安管理員預習 4 週計畫');
    expect(wrapper.get('[data-testid="ai-plan-output"]').text()).toContain('第 1 週｜職業安全衛生法基本義務');

    await wrapper.get('[data-testid="log-topic-input"]').setValue('研讀高架作業勞工保護措施標準');
    await wrapper.get('[data-testid="log-reflection-input"]').setValue('整理 2 公尺與 5 公尺定義及休息時間規定。');
    await wrapper.get('[data-testid="save-learning-log-btn"]').trigger('submit');
    await flushPromises();

    expect(wrapper.get('[data-testid="learning-log-list"]').text()).toContain('研讀高架作業勞工保護措施標準');

    await wrapper.get('[data-testid="reset-learning-cache-btn"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="ai-plan-output"]').exists()).toBe(false);
    expect((wrapper.get('[data-testid="plan-goal-input"]').element as HTMLInputElement).value).toBe('');
  });

  it('extracts text from .docx Word archive and builds interactive memorizable HTML study guide', async () => {
    const sampleDocXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>職業安全衛生設施規則重點講義</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>第281條規定，高度在2公尺以上之高處作業應架設工作台或使用安全帶。</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>第57條規定，清潔、檢查機械設備時應停止運轉並執行LOTO上鎖掛牌。</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;

    const zipped = zipSync({
      'word/document.xml': strToU8(sampleDocXml),
    });
    const docxArrayBuffer = zipped.buffer.slice(
      zipped.byteOffset,
      zipped.byteOffset + zipped.byteLength,
    );

    const extractedText = extractTextFromDocxBuffer(docxArrayBuffer);
    expect(extractedText).toContain('# 職業安全衛生設施規則重點講義');
    expect(extractedText).toContain('高度在2公尺以上之高處作業');
    expect(extractedText).toContain('LOTO上鎖掛牌');

    const guide = buildLocalStudyGuide({
      title: '職安管理員重點複習',
      sourceFileName: 'safety-notes.docx',
      sourceType: 'docx',
      rawText: extractedText,
    });
    expect(guide.sections.length).toBeGreaterThan(0);
    expect(guide.knowledgeUnits && guide.knowledgeUnits.length > 0).toBe(true);
    expect(guide.comparisonTables && guide.comparisonTables.length > 0).toBe(true);
    expect(guide.diagrams && guide.diagrams.length > 0).toBe(true);
    expect(guide.flashcards.length).toBeGreaterThan(0);
    expect(renderOfflineFlowchartSvg(guide.diagrams![0].mermaidCode)).toContain('<svg');
    expect(guide.htmlContent).toContain('recall-token');
    expect(guide.htmlContent).toContain('studylab-data');
    expect(guide.htmlContent).not.toContain('cdn.jsdelivr.net');
    expect(guide.htmlContent).toContain('class="cmp-table"');
    expect(guide.htmlContent).toContain('<!DOCTYPE html>');

    const learningStore = useLearningStore();
    learningStore.addStudyGuide(guide);

    const wrapper = mount(LearningLogView, {
      global: { plugins: [createAppRouter()] },
    });

    await wrapper.get('[data-testid="study-guide-card"]').trigger('click');
    expect(wrapper.find('[data-testid="study-guide-reader"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="study-diagrams-section"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="study-tables-section"]').exists()).toBe(true);

    // Toggle recall mask mode and expand flashcard answer
    await wrapper.get('[data-testid="toggle-recall-mask-btn"]').trigger('click');
    expect(wrapper.get('[data-testid="toggle-recall-mask-btn"]').text()).toContain('關閉遮罩');

    // Study Tutor Agent panel interacts with live mocked backend and renders table + diagram
    const systemStore = useSystemStore();
    systemStore.config = {
      agentEnabled: true,
      demoEnabled: false,
      knowledgeBaseEnabled: true,
      version: '0.1.0',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            conversationId: 'resp_tutor_ui_1',
            model: 'gpt-4.1-mini',
            reply: '記住口訣：清潔機械必先停機並執行 LOTO 上鎖掛牌！',
            memoryHook: '清檢修機械，停機上鎖再動手。',
            practiceQuestion: '清潔輸送帶前應執行哪兩項動作？',
            comparisonTable: {
              title: 'LOTO 與一般開關差異',
              headers: ['項目', '作法'],
              rows: [['上鎖掛牌', '個人專用鎖頭與標示牌']],
            },
            mermaidCode: 'flowchart TD\n  A["停機"] --> B["上鎖掛牌"]',
            disclaimer: '僅供學習輔助。',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    await flushPromises();

    expect(wrapper.find('[data-testid="study-tutor-panel"]').exists()).toBe(true);
    await wrapper.get('[data-testid="study-tutor-input"]').setValue('第57條怎麼記？');
    await wrapper.get('[data-testid="study-tutor-panel"] form').trigger('submit');
    await flushPromises();

    expect(wrapper.get('[data-testid="study-tutor-messages"]').text()).toContain('LOTO 上鎖掛牌');
    expect(wrapper.get('[data-testid="study-tutor-messages"]').text()).toContain('速記口訣');
    expect(wrapper.find('[data-testid="tutor-comparison-table"]').exists()).toBe(true);
  });

  it('separates historical enactment/amendment years from substantive exam numbers and requires 3-prototype confirmation before full build', async () => {
    // 1. 3-Tier Date Discrimination unit check
    expect(
      classifyDateOrNumberInContext('本法於民國 63 年制定公布，民國 102 年修正。', '民國 63 年'),
    ).toBe('historical_background_date');
    expect(
      classifyDateOrNumberInContext('部分新增條文自民國 116 年 1 月 1 日施行。', '民國 116 年 1 月 1 日'),
    ).toBe('legal_applicability_date');
    expect(
      classifyDateOrNumberInContext('第 37 條死亡災害雇主應於 8 小時內通報勞動檢查機構。', '8 小時'),
    ).toBe('substantive_exam_number');

    // 2. Knowledge classification separates BACKGROUND/METADATA from CORE_CONCEPT/EXCEPTION
    expect(classifyKnowledgeText('歷史沿革：本法於民國63年制定，歷次修法後更名。').category).toBe(
      'BACKGROUND',
    );
    expect(
      classifyKnowledgeText('第 2 條定義比較：工作者與勞工之範圍有何不同？').category,
    ).toBe('COMPARISON');

    // 3. Build Phase 1 Analysis with real structural sample
    const rawSample = `[PDF 第 1 頁]
# 第一章 職業安全衛生法歷史沿革與公布日期
本法最初於民國 63 年制定公布，最近於民國 114 年修正發布。

[PDF 第 2 頁]
# 第二章 工作者與勞工定義比較
第 2 條定義比較：工作者包含勞工、自營作業者及其他受工作場所負責人指揮監督從事勞動之人員，與單純受僱領薪之勞工不同。

[PDF 第 3 頁]
# 第三章 災害通報時限與高處防護例外
第 37 條規定發生死亡災害應於 8 小時內通報勞動檢查機構。
高度在 2 公尺以上處所作業應設護欄或安全帶，但已設置安全網等防護措施者除外。

[PDF 第 4 頁]
# 第四章 跨頁重複講義測試
第 37 條規定發生死亡災害應於 8 小時內通報勞動檢查機構。
高度在 2 公尺以上處所作業應設護欄或安全帶，但已設置安全網等防護措施者除外。

[PDF 第 5 頁]
[警告：本頁未擷取到可讀文字，疑似掃描圖片頁，請人工複查原檔第 5 頁]`;

    const analysis = buildPhase1AnalysisFromText({
      fileName: 'osh-law-sample.pdf',
      sourceType: 'pdf',
      totalPages: 5,
      readablePagesCount: 4,
      unreadableOrScannedPages: [5],
      rawTextWithPageMarkers: rawSample,
    });

    expect(analysis.unreadableOrScannedPages).toEqual([5]);
    expect(analysis.substantiveNumbersFound).toContain('8 小時');
    expect(analysis.substantiveNumbersFound).toContain('2 公尺');
    expect(analysis.historicalBackgroundDatesFiltered.some((d) => d.includes('63 年'))).toBe(true);
    expect(analysis.historicalBackgroundDatesFiltered.some((d) => d.includes('114 年'))).toBe(true);
    expect(analysis.duplicateGroupsDetected).toBeGreaterThanOrEqual(0);

    // 4. Local builder merges cross-page duplicate units (Page 3 & Page 4 -> MERGE) and populates V4 3-layer fields
    const guide = buildLocalStudyGuide({
      title: '職安法規 V4 驗證',
      sourceFileName: 'osh-law-sample.pdf',
      sourceType: 'pdf',
      rawText: rawSample,
    });
    expect(guide.backgroundAndMetadata && guide.backgroundAndMetadata.length).toBeGreaterThan(0);
    expect(
      guide.knowledgeUnits?.every(
        (u) => u.category !== 'BACKGROUND' && u.category !== 'METADATA' && Boolean(u.oneLineSummary),
      ),
    ).toBe(true);
    expect(guide.paragraphAnalyses?.some((p) => p.decision === 'MERGE')).toBe(true);
    expect(guide.chapterQuickReview?.thirtySecondCramNotes.length).toBeGreaterThan(0);
    expect(guide.mandatoryNumbers?.some((n) => n.numberValue.includes('63'))).toBe(false);
    expect(guide.mandatoryNumbers?.some((n) => n.numberValue === '8' && n.unit === '小時')).toBe(true);
    expect(guide.qualityReport?.passed).toBe(true);

    // 5. UI Flow: Interview -> 3 Prototype Units Preview -> Full Generation -> 3-Layer Reader
    const wrapper = mount(LearningLogView, {
      global: { plugins: [createAppRouter()] },
    });

    const pasteToggle = wrapper.findAll('button').find((b) => b.text().includes('貼上文字啟動流程'));
    await pasteToggle!.trigger('click');
    await wrapper.find('input[placeholder*="教材標題"]').setValue('職安法規測試');
    await wrapper.find('textarea[placeholder*="貼上原始講義文字"]').setValue(rawSample);
    await wrapper.findAll('button').find((b) => b.text().includes('開始 V2 解析'))!.trigger('click');

    const learningStore = useLearningStore();
    expect(learningStore.studyGuides).toHaveLength(0);
    expect(wrapper.find('[data-testid="studylab-phase1-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="studylab-simplification-select"]').exists()).toBe(true);

    // Step 2 -> Generate 3 Prototype Units first (must NOT save full guide yet)
    await wrapper.get('[data-testid="studylab-generate-prototypes-btn"]').trigger('click');
    await flushPromises();
    expect(learningStore.studyGuides).toHaveLength(0);
    expect(wrapper.find('[data-testid="studylab-prototype-review"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid="study-knowledge-unit-card"]').length).toBeLessThanOrEqual(3);

    // Confirm prototypes -> triggers Full Build with V4 3-layer cards + Quick Review
    await wrapper.get('[data-testid="studylab-confirm-full-btn"]').trigger('click');
    await flushPromises();
    expect(learningStore.studyGuides).toHaveLength(1);
    expect(wrapper.find('[data-testid="study-quick-review-card"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="study-layer3-original"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="study-background-appendix"]').exists()).toBe(true);
  });

  it('normalizes broken Mermaid v12 syntax, validates via mermaid.parse() before render, and isolates errors cleanly', async () => {
    const brokenCases = [
      'flowchart TD\\n  使用者["雇主（含代理人）"] -> 義務[管理措施 (PPE) & [檢查]]',
      'flowchart TD\n  步驟 1["第 1 項："雇主"義務"] →|符合 (且 >= 3 人)| end["通報 8 小時"]',
      '```mermaid\nflowchart TD A["起點"] -> B["終點"];\n```',
    ];

    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
    for (const raw of brokenCases) {
      const normalized = normalizeMermaidCode(raw);
      expect(validateMermaidSyntaxStructure(normalized).valid).toBe(true);
      await expect(mermaid.parse(normalized)).resolves.toBeTruthy();
    }

    // Store auto-repairs previously saved broken guides upon initialization
    localStorage.setItem(
      'safeagent.studyGuides.v2',
      JSON.stringify([
        {
          id: 'legacy-broken-1',
          title: '舊版測試教材',
          category: '職業安全衛生法規',
          overview: '測試',
          sourceFileName: 'test.pdf',
          sourceType: 'pdf',
          generatedBy: 'local_parser',
          createdAt: new Date().toISOString(),
          htmlContent: '<html></html>',
          diagrams: [
            {
              id: 'diag-legacy',
              title: '舊圖',
              diagramType: 'flowchart',
              caption: '',
              mermaidCode: brokenCases[0],
            },
          ],
          sections: [],
          flashcards: [],
          mnemonics: [],
          lawVersionNotice: '測試提醒',
        },
      ]),
    );
    setActivePinia(createPinia());
    const reloadedStore = useLearningStore();
    expect(reloadedStore.studyGuides[0].diagrams?.[0].mermaidCode).toContain('-->');
    expect(reloadedStore.studyGuides[0].diagrams?.[0].mermaidCode).not.toContain(' -> ');
    expect(reloadedStore.studyGuides[0].diagrams?.[0].mermaidCode).not.toContain('\\n');
    expect(validateMermaidSyntaxStructure(reloadedStore.studyGuides[0].diagrams![0].mermaidCode).valid).toBe(true);

    // Unrecoverable diagram shows explicit error banner via mermaid.parse() without throwing
    const wrapper = mount(MermaidDiagram, {
      props: {
        title: '損壞圖表測試',
        code: 'sequenceDiagram\n  A ->> ??? INVALID_MERMAID_SYNTAX',
      },
    });
    await new Promise((r) => setTimeout(r, 80));
    await flushPromises();
    expect(wrapper.find('[data-testid="mermaid-error-banner"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="mermaid-raw-fallback"]').exists()).toBe(true);
  });
});
