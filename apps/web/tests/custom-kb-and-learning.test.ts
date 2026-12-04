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
  extractTextFromDocxBuffer,
  parseMarkdownOrTextContent,
} from '@/utils/document-parser';
import { buildLocalStudyGuide, renderOfflineFlowchartSvg } from '@/utils/study-guide-builder';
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

    await wrapper.get('[data-testid="ai-planner-section"] form').trigger('submit');
    await flushPromises();

    expect(wrapper.get('[data-testid="ai-plan-output"]').text()).toContain('職安管理員預習 4 週計畫');
    expect(wrapper.get('[data-testid="ai-plan-output"]').text()).toContain('第 1 週｜職業安全衛生法基本義務');

    await wrapper.get('[data-testid="log-topic-input"]').setValue('研讀高架作業勞工保護措施標準');
    await wrapper.get('[data-testid="log-reflection-input"]').setValue('整理 2 公尺與 5 公尺定義及休息時間規定。');
    await wrapper.get('[data-testid="save-learning-log-btn"]').trigger('submit');
    await flushPromises();

    expect(wrapper.get('[data-testid="learning-log-list"]').text()).toContain('研讀高架作業勞工保護措施標準');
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
    expect(guide.comparisonTables && guide.comparisonTables.length > 0).toBe(true);
    expect(guide.diagrams && guide.diagrams.length > 0).toBe(true);
    expect(guide.flashcards.length).toBeGreaterThan(0);
    expect(guide.examModules && guide.examModules.length).toBeGreaterThan(0);
    expect(guide.mandatoryNumbers && guide.mandatoryNumbers.length).toBeGreaterThan(0);
    expect(guide.quizQuestions && guide.quizQuestions.length).toBeGreaterThan(0);
    const svgPreview = renderOfflineFlowchartSvg(guide.diagrams![0].mermaidCode);
    expect(svgPreview).toContain('<svg');
    expect(guide.htmlContent).toContain('recall-token');
    expect(guide.htmlContent).toContain('studylab-arrow');
    expect(guide.htmlContent).toContain('studylab-data');
    expect(guide.htmlContent).toContain('quiz-submit-btn');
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

  it('enforces StudyLab Phase 1 analysis -> Phase 2 preferences -> Phase 5 proposal confirmation before Phase 6 HTML build', async () => {
    const analysis = buildPhase1AnalysisFromText({
      fileName: '1202職業安全衛生法規.pdf',
      sourceType: 'pdf',
      totalPages: 3,
      readablePagesCount: 2,
      unreadableOrScannedPages: [2],
      rawTextWithPageMarkers: `[PDF 第 1 頁]
第一章 職業安全衛生法總則與定義
第 2 條 名詞定義與適用範圍，事業單位人數達 100 人以上應設管理單位。
第 18 條 立即發生危險之虞時得退避。

[PDF 第 2 頁]
[警告：本頁未擷取到可讀文字，疑似掃描圖片頁，請人工複查原檔第 2 頁]

[PDF 第 3 頁]
第二章 教育訓練時數與通報期限
第 37 條 發生死亡災害應於 8 小時內通報勞動檢查機構。
在職教育訓練每 3 年至少 6 小時。`,
    });

    expect(analysis.totalPages).toBe(3);
    expect(analysis.unreadableOrScannedPages).toEqual([2]);
    expect(analysis.detectedTopics.some((t) => t.includes('職業安全衛生法總則與定義'))).toBe(true);
    expect(analysis.numericRuleCandidates.some((n) => n.includes('8') && n.includes('小時'))).toBe(true);
    expect(analysis.numericRuleCandidates.some((n) => n.includes('3') && n.includes('年'))).toBe(true);

    const wrapper = mount(LearningLogView, {
      global: { plugins: [createAppRouter()] },
    });

    // Open paste panel and start Phase 1 analysis (must NOT generate HTML yet)
    const pasteToggle = wrapper.findAll('button').find((b) => b.text().includes('貼上文字啟動流程'));
    expect(pasteToggle).toBeTruthy();
    await pasteToggle!.trigger('click');

    const titleInput = wrapper.find('input[placeholder*="教材標題"]');
    const textarea = wrapper.find('textarea[placeholder*="貼上講義或法規條文"]');
    await titleInput.setValue('1202職安法規複習');
    await textarea.setValue('第 37 條 發生死亡災害應於 8 小時內通報勞動檢查機構。第 2 條 事業單位滿 100 人應設專責管理單位。');

    const startPhase1Btn = wrapper.findAll('button').find((b) => b.text().includes('開始 Phase 1 教材分析'));
    expect(startPhase1Btn).toBeTruthy();
    await startPhase1Btn!.trigger('click');

    // Phase 1 & 2 interview panel must appear, and study guides store must still be empty
    const learningStore = useLearningStore();
    expect(learningStore.studyGuides).toHaveLength(0);
    expect(wrapper.find('[data-testid="studylab-phase1-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="studylab-phase5-proposal"]').exists()).toBe(false);

    // Advance to Phase 5 proposal confirmation
    await wrapper.get('[data-testid="studylab-to-proposal-btn"]').trigger('click');
    expect(wrapper.find('[data-testid="studylab-phase5-proposal"]').exists()).toBe(true);
    expect(learningStore.studyGuides).toHaveLength(0);

    // Confirm Phase 5 proposal -> triggers Phase 6 offline HTML learning website generation
    await wrapper.get('[data-testid="studylab-confirm-generate-btn"]').trigger('click');
    await flushPromises();

    expect(learningStore.studyGuides).toHaveLength(1);
    expect(learningStore.studyGuides[0].htmlContent).toContain('studylab-data');
    expect(learningStore.studyGuides[0].htmlContent).not.toContain('cdn.jsdelivr.net');
    expect(wrapper.find('[data-testid="study-guide-reader"]').exists()).toBe(true);
  });
});
