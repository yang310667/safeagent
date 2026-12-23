import {
  calculateRiskGrade,
  formatPreliminaryReportMarkdown,
  isValidRiskScale,
  STANDARD_HAZARDS,
  STANDARD_WORK_TYPES,
  type AgentToolName,
  type AgentToolTraceItem,
  type KnowledgeArticle,
  type ReferenceSourceItem,
  type WorkspacePdfReferencePayload,
} from '@safeagent/shared';
import { defaultKnowledgeRepositories } from '../repositories/json-knowledge.repository';
import { requestMlHazardPrediction } from '../services/ml-client';
import {
  searchAccidentCases,
  searchHazards,
  searchKnowledgeArticles,
  searchReferencePdfChunks,
} from '../services/knowledge.service';

export interface OpenAIResponsesToolDefinition {
  type: 'function';
  name: AgentToolName;
  description: string;
  parameters: Record<string, unknown>;
}

const RISK_GUIDELINE_SOURCE: ReferenceSourceItem = {
  title: '勞動部職業安全衛生署－風險評估指引（5×5 風險矩陣規則）',
  publisher: '勞動部職業安全衛生署',
  officialUrl: 'https://www.osha.gov.tw/',
  updatedAt: '2026-11-26',
  citationSummary:
    '依據職安署《風險評估指引》之可能性 (1-5) × 嚴重度 (1-5) 計算原則，於 PoC 系統採用 1-5 低風險、6-14 中風險、15-25 高風險（不可接受）明確規則。',
};

export const DAY3_AGENT_TOOLS: OpenAIResponsesToolDefinition[] = [
  {
    type: 'function',
    name: 'search_safety_knowledge',
    description:
      '檢索 SafeAgent 官方職業安全衛生、勞動法令、半導體安全、無人機法規與風險評估知識庫（含全國法規資料庫條文重點與官方／國際實務指引）。引用任何法條或指引前必須先呼叫此工具查證。',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            '搜尋關鍵字，例如：第57條、LOTO、高架作業、2公尺、局限空間、SDS、半導體、SEMI S2、特氣、無人機、400呎、勞基法、職災保險、CCB、HAZOP、ISO 45001',
        },
        category: {
          type: 'string',
          description:
            '知識分類（選填）：職安基礎、職業安全衛生法規、勞動法令、危害辨識、風險評估、製程安全、半導體安全、機械安全、電氣安全、高處作業、化學品安全、智慧工安、無人機作業',
        },
        type: {
          type: 'string',
          enum: ['regulation', 'guideline'],
          description: '資料類型（選填）：regulation 或 guideline',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'lookup_law_article',
    description:
      '依官方法規代碼（pcode，如 N0060001 職業安全衛生法）與精確條號（如 第6條、6、15-1、26）查詢自政府開放 XML 匯入之完整條文原文、修正日期與生效狀態。引用《職業安全衛生法》具體條號前必須先呼叫此工具確認條文存在與生效狀態。',
    parameters: {
      type: 'object',
      properties: {
        pcode: {
          type: 'string',
          description: '全國法規資料庫代碼（預設 N0060001 職業安全衛生法）',
        },
        lawName: {
          type: 'string',
          description: '法規名稱關鍵字（選填，如：職業安全衛生法）',
        },
        articleNo: {
          type: 'string',
          description: '欲精確查詢之條號（如：第6條、6、15-1、第22條之1、26、27、37）',
        },
        versionId: {
          type: 'string',
          description: '指定法規版本編號（選填，未填則查詢最新版本）',
        },
      },
      required: ['articleNo'],
    },
  },
  {
    type: 'function',
    name: 'predict_hazards_ml',
    description:
      '呼叫 SafeAgent 2.0 多標籤危害分類機器學習模型（TF-IDF 中文 char n-gram + OneVsRest LogisticRegression）對作業情境進行多標籤分類推論。若服務未啟動或模型未訓練，將回報真實不可用狀態，嚴禁編造模型分數；分類分數僅為文字分類傾向，不可解讀為職災機率或風險分數。',
    parameters: {
      type: 'object',
      properties: {
        scenarioText: {
          type: 'string',
          description: '完整作業情境描述文字',
        },
        workType: {
          type: 'string',
          enum: [...STANDARD_WORK_TYPES],
          description: '對應之標準作業類型（選填）',
        },
      },
      required: ['scenarioText'],
    },
  },
  {
    type: 'function',
    name: 'search_reference_pdfs',
    description:
      '檢索使用者於工作台額外上傳並掛載之參考 PDF 文件段落（附檔名與頁碼）。當使用者有掛載參考 PDF 時，應呼叫此工具查詢文件內文並標註檔名與頁碼。',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '要在參考 PDF 中搜尋的關鍵字或主題詞（若想先瀏覽開頭摘要可填空字串）',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'search_accident_cases',
    description:
      '檢索勞動部職業安全衛生署公開職業災害案例摘要，了解同類作業或設備之事故經過、原因分析與防災對策。',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '搜尋關鍵字，例如：屋頂、採光罩、馬達、感電、輸送帶、氯氣、未斷電',
        },
        industry: {
          type: 'string',
          description: '產業分類（選填）：製造業、營造業、化學工業、倉儲與運輸業、公用事業與設備維護',
        },
        hazardType: {
          type: 'string',
          description:
            '危害類型（選填）：墜落、滾落、感電、被夾、被捲、物體飛落、火災與爆炸、有害物接觸、缺氧窒息、物體倒塌、崩塌',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'identify_hazards',
    description:
      '依作業類型（workType）、標準化危害代碼（HAZ-01～HAZ-10）或關鍵字進行結構化危害辨識，回傳作業×設備危害關聯、專業安全規則與必要現場檢查項目、控制階層及經驗證法規依據。',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '作業或危害關鍵字，例如：屋頂、墜落、感電、被夾、化學品、局限空間、吊掛、滑倒',
        },
        workType: {
          type: 'string',
          enum: [...STANDARD_WORK_TYPES],
          description: '標準化作業類型（選填），依作業情境精準查詢對應危害與必要檢查規則',
        },
        hazardId: {
          type: 'string',
          enum: STANDARD_HAZARDS.map((h) => h.id),
          description: '標準化危害分類代碼（選填）：HAZ-01～HAZ-10',
        },
        category: {
          type: 'string',
          description: '對應知識分類（選填）',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'calculate_risk',
    description:
      '依明確 5×5 風險矩陣規則（可能性 1-5 × 嚴重度 1-5）計算改善前與剩餘風險等級。僅能在使用者已明確確認現場條件與 P/S 等級時呼叫（userConfirmedConditions 必須為 true）；若使用者尚未確認，不得自行猜測分數。',
    parameters: {
      type: 'object',
      properties: {
        hazardName: {
          type: 'string',
          description: '危害項目名稱，例如：屋頂高處墜落',
        },
        probability: {
          type: 'integer',
          description: '使用者確認之改善前發生可能性（1 至 5 整數）',
        },
        severity: {
          type: 'integer',
          description: '使用者確認之改善前後果嚴重度（1 至 5 整數）',
        },
        residualProbability: {
          type: 'integer',
          description: '（選填）採行控制措施後確認之剩餘可能性（1 至 5 整數）',
        },
        residualSeverity: {
          type: 'integer',
          description: '（選填）採行控制措施後確認之剩餘嚴重度（1 至 5 整數）',
        },
        userConfirmedConditions: {
          type: 'boolean',
          description: '使用者是否已明確確認現場作業條件與對應 P/S 數值（未確認不得為 true）',
        },
      },
      required: ['hazardName', 'probability', 'severity', 'userConfirmedConditions'],
    },
  },
  {
    type: 'function',
    name: 'generate_report',
    description:
      '產出結構化 Markdown 初步危害辨識與風險評估報告，自動附加研究概念驗證（PoC）免責聲明與表格格式。',
    parameters: {
      type: 'object',
      properties: {
        scenarioTitle: { type: 'string', description: '作業情境標題' },
        scenarioSummary: { type: 'string', description: '作業情境摘要' },
        hazards: {
          type: 'array',
          description: '已辨識危害清單',
          items: {
            type: 'object',
            properties: {
              hazardType: { type: 'string' },
              description: { type: 'string' },
              potentialConsequence: { type: 'string' },
              recommendedControls: { type: 'array', items: { type: 'string' } },
              relatedRegulations: { type: 'array', items: { type: 'string' } },
            },
          },
        },
        recommendedActions: {
          type: 'array',
          items: { type: 'string' },
          description: '建議優先執行控制措施',
        },
        clarificationQuestions: {
          type: 'array',
          items: { type: 'string' },
          description: '待確認現場條件問題',
        },
      },
      required: ['scenarioTitle', 'scenarioSummary', 'hazards'],
    },
  },
];

export interface ToolExecutionResult {
  outputJson: string;
  traceItem: AgentToolTraceItem;
  sources: ReferenceSourceItem[];
}

function deduplicateSources(sources: ReferenceSourceItem[]): ReferenceSourceItem[] {
  const seen = new Set<string>();
  const unique: ReferenceSourceItem[] = [];
  for (const src of sources) {
    const key = `${src.title}::${src.officialUrl}::${src.updatedAt}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(src);
    }
  }
  return unique;
}

function formatInputSummary(args: Record<string, unknown>): string {
  const entries = Object.entries(args)
    .filter(([, value]) => typeof value === 'string' && value.trim().length > 0)
    .map(([key, value]) => `${key}=${String(value).trim()}`);
  return entries.length > 0 ? entries.join(', ') : '（無指定篩選參數）';
}

function parseArguments(rawArgs: string): Record<string, unknown> {
  if (!rawArgs.trim()) return {};
  try {
    const parsed = JSON.parse(rawArgs) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function formatToolInputSummary(rawArgs: string): string {
  return formatInputSummary(parseArguments(rawArgs));
}

export function executeSafetyTool(
  toolName: string,
  rawArgs: string,
  callId: string,
  customKnowledge: KnowledgeArticle[] = [],
  referencePdfs: WorkspacePdfReferencePayload[] = [],
): ToolExecutionResult {
  const startedAt = Date.now();
  const args = parseArguments(rawArgs);
  const query = typeof args.query === 'string' ? args.query : '';
  const category = typeof args.category === 'string' ? args.category : undefined;
  const inputSummary = formatInputSummary(args);

  if (toolName === 'search_safety_knowledge') {
    const type = typeof args.type === 'string' ? args.type : undefined;
    let result = searchKnowledgeArticles({ query, category, type }, customKnowledge);
    let broadened = false;
    if (result.total === 0 && (category || type)) {
      result = searchKnowledgeArticles({ query }, customKnowledge);
      broadened = result.total > 0;
    }
    const topItems = result.items.slice(0, 5).map((item) => ({
      id: item.id,
      title: item.title,
      type: item.type,
      category: item.category,
      summary: item.summary,
      keyPoints: item.keyPoints,
      contentExcerpt: item.contentMarkdown.slice(0, 1500),
      source: item.source,
    }));
    const sources = deduplicateSources(topItems.map((item) => item.source));

    return {
      outputJson: JSON.stringify({ totalMatched: result.total, items: topItems }),
      sources,
      traceItem: {
        id: callId,
        toolName: 'search_safety_knowledge',
        executionStatus: 'completed',
        executionDurationMs: Math.max(1, Date.now() - startedAt),
        inputSummary,
        outputSummary:
          topItems.length > 0
            ? `檢索到 ${result.total} 筆知識條目（回傳前 ${topItems.length} 筆${broadened ? '，已自動放寬分類篩選' : ''}）`
            : '查無符合條件之知識條目',
        referenceSources: sources,
      },
    };
  }

  if (toolName === 'search_reference_pdfs') {
    if (referencePdfs.length === 0) {
      return {
        outputJson: JSON.stringify({
          totalMatched: 0,
          attachedPdfCount: 0,
          message: '使用者目前未掛載任何參考 PDF 文件。',
          hits: [],
        }),
        sources: [],
        traceItem: {
          id: callId,
          toolName: 'search_reference_pdfs',
          executionStatus: 'completed',
          executionDurationMs: Math.max(1, Date.now() - startedAt),
          inputSummary,
          outputSummary: '目前未掛載參考 PDF 文件',
          referenceSources: [],
        },
      };
    }

    const searchResult = searchReferencePdfChunks(referencePdfs, query, 5);
    const pagesByFile = new Map<string, Set<number>>();
    for (const hit of searchResult.hits) {
      if (!pagesByFile.has(hit.fileName)) {
        pagesByFile.set(hit.fileName, new Set());
      }
      pagesByFile.get(hit.fileName)!.add(hit.pageNumber);
    }

    const today = new Date().toISOString().slice(0, 10);
    const sources: ReferenceSourceItem[] = Array.from(pagesByFile.entries()).map(
      ([fileName, pages]) => {
        const sortedPages = Array.from(pages).sort((a, b) => a - b);
        const pageLabel = sortedPages.map((p) => `P.${p}`).join('、');
        return {
          title: `使用者參考 PDF：${fileName}`,
          publisher: '使用者本機掛載 PDF（非官方資料庫）',
          officialUrl: '',
          updatedAt: today,
          citationSummary: `檢索命中頁碼：${pageLabel}（僅供本次個人輔助分析參考）。`,
        };
      },
    );

    return {
      outputJson: JSON.stringify({
        attachedPdfCount: referencePdfs.length,
        totalMatched: searchResult.total,
        hits: searchResult.hits.map((hit) => ({
          fileName: hit.fileName,
          pageNumber: hit.pageNumber,
          excerpt: hit.excerpt,
        })),
      }),
      sources,
      traceItem: {
        id: callId,
        toolName: 'search_reference_pdfs',
        executionStatus: 'completed',
        executionDurationMs: Math.max(1, Date.now() - startedAt),
        inputSummary,
        outputSummary:
          searchResult.hits.length > 0
            ? `自 ${referencePdfs.length} 份掛載 PDF 檢索到 ${searchResult.hits.length} 個相關段落`
            : `已檢查 ${referencePdfs.length} 份掛載 PDF，查無符合段落`,
        referenceSources: sources,
      },
    };
  }

  if (toolName === 'search_accident_cases') {
    const industry = typeof args.industry === 'string' ? args.industry : undefined;
    const hazardType = typeof args.hazardType === 'string' ? args.hazardType : undefined;
    let result = searchAccidentCases({ query, industry, hazardType });
    let broadened = false;
    if (result.total === 0 && (industry || hazardType)) {
      result = searchAccidentCases({ query });
      broadened = result.total > 0;
    }
    const topItems = result.items.slice(0, 4).map((item) => ({
      id: item.id,
      title: item.title,
      industry: item.industry,
      hazardType: item.hazardType,
      medium: item.medium,
      summary: item.summary,
      causes: item.causes,
      preventiveMeasures: item.preventiveMeasures,
      relatedRegulations: item.relatedRegulations,
      source: item.source,
    }));
    const sources = deduplicateSources(topItems.map((item) => item.source));

    return {
      outputJson: JSON.stringify({ totalMatched: result.total, items: topItems }),
      sources,
      traceItem: {
        id: callId,
        toolName: 'search_accident_cases',
        executionStatus: 'completed',
        executionDurationMs: Math.max(1, Date.now() - startedAt),
        inputSummary,
        outputSummary:
          topItems.length > 0
            ? `檢索到 ${result.total} 筆公開職災案例（回傳前 ${topItems.length} 筆${broadened ? '，已自動放寬產業或危害篩選' : ''}）`
            : '查無符合條件之職災案例',
        referenceSources: sources,
      },
    };
  }

  if (toolName === 'identify_hazards') {
    let result = searchHazards({ query, category });
    let broadened = false;
    if (result.total === 0 && category) {
      result = searchHazards({ query });
      broadened = result.total > 0;
    }
    const items = result.items.slice(0, 5);
    const sources = deduplicateSources(items.map((item) => item.source));

    return {
      outputJson: JSON.stringify({ totalMatched: result.total, items }),
      sources,
      traceItem: {
        id: callId,
        toolName: 'identify_hazards',
        executionStatus: 'completed',
        executionDurationMs: Math.max(1, Date.now() - startedAt),
        inputSummary,
        outputSummary:
          items.length > 0
            ? `比對到 ${result.total} 類危害控制階層項目${broadened ? '（已自動放寬分類篩選）' : ''}`
            : '未比對到特定危害目錄項目',
        referenceSources: sources,
      },
    };
  }

  if (toolName === 'calculate_risk') {
    const hazardName = typeof args.hazardName === 'string' ? args.hazardName.trim() : '未命名危害項目';
    const userConfirmed = args.userConfirmedConditions === true;
    const p = args.probability;
    const s = args.severity;

    if (!userConfirmed) {
      return {
        outputJson: JSON.stringify({
          status: 'NEEDS_USER_CONFIRMATION',
          message:
            '現場條件或 P/S 等級尚未經使用者確認，依規範不得自動計算風險分數。請先向使用者確認現場條件，或引導至「5×5 風險矩陣」頁面由人工確認後計算。',
        }),
        sources: [RISK_GUIDELINE_SOURCE],
        traceItem: {
          id: callId,
          toolName: 'calculate_risk',
          executionStatus: 'completed',
          executionDurationMs: Math.max(1, Date.now() - startedAt),
          inputSummary,
          outputSummary: '因現場條件未經使用者確認，未產出未確認分數（已攔截）',
          referenceSources: [RISK_GUIDELINE_SOURCE],
        },
      };
    }

    if (!isValidRiskScale(p) || !isValidRiskScale(s)) {
      return {
        outputJson: JSON.stringify({
          status: 'INVALID_SCALE',
          message: 'probability 與 severity 必須為 1 至 5 的整數。',
        }),
        sources: [RISK_GUIDELINE_SOURCE],
        traceItem: {
          id: callId,
          toolName: 'calculate_risk',
          executionStatus: 'failed',
          executionDurationMs: Math.max(1, Date.now() - startedAt),
          inputSummary,
          outputSummary: 'P/S 參數不在 1-5 整數範圍內',
          referenceSources: [RISK_GUIDELINE_SOURCE],
        },
      };
    }

    const initialRisk = calculateRiskGrade(p, s);
    const residualRisk =
      isValidRiskScale(args.residualProbability) && isValidRiskScale(args.residualSeverity)
        ? calculateRiskGrade(args.residualProbability, args.residualSeverity)
        : null;

    return {
      outputJson: JSON.stringify({
        status: 'CALCULATED',
        hazardName,
        initialRisk,
        residualRisk,
        guideline: RISK_GUIDELINE_SOURCE,
      }),
      sources: [RISK_GUIDELINE_SOURCE],
      traceItem: {
        id: callId,
        toolName: 'calculate_risk',
        executionStatus: 'completed',
        executionDurationMs: Math.max(1, Date.now() - startedAt),
        inputSummary,
        outputSummary: `${hazardName}：改善前 ${initialRisk.score} 分（${initialRisk.gradeLabel}）${
          residualRisk ? `，剩餘 ${residualRisk.score} 分（${residualRisk.gradeLabel}）` : ''
        }`,
        referenceSources: [RISK_GUIDELINE_SOURCE],
      },
    };
  }

  if (toolName === 'generate_report') {
    const scenarioTitle =
      typeof args.scenarioTitle === 'string' && args.scenarioTitle.trim()
        ? args.scenarioTitle.trim()
        : '作業安全初步評估';
    const scenarioSummary =
      typeof args.scenarioSummary === 'string' ? args.scenarioSummary.trim() : '';
    const hazards = Array.isArray(args.hazards)
      ? (args.hazards as Array<{
          hazardType: string;
          description: string;
          potentialConsequence: string;
          recommendedControls: string[];
          relatedRegulations: string[];
        }>)
      : [];
    const recommendedActions = Array.isArray(args.recommendedActions)
      ? args.recommendedActions.filter((item): item is string => typeof item === 'string')
      : [];
    const clarificationQuestions = Array.isArray(args.clarificationQuestions)
      ? args.clarificationQuestions.filter((item): item is string => typeof item === 'string')
      : [];

    const report = formatPreliminaryReportMarkdown({
      scenarioTitle,
      scenarioSummary,
      hazards,
      recommendedActions,
      clarificationQuestions,
    });

    return {
      outputJson: JSON.stringify(report),
      sources: [RISK_GUIDELINE_SOURCE],
      traceItem: {
        id: callId,
        toolName: 'generate_report',
        executionStatus: 'completed',
        executionDurationMs: Math.max(1, Date.now() - startedAt),
        inputSummary: `scenarioTitle=${scenarioTitle}, hazards=${hazards.length}`,
        outputSummary: `已產出結構化 Markdown 初步報告（含 PoC 免責聲明）`,
        referenceSources: [RISK_GUIDELINE_SOURCE],
      },
    };
  }

  const validUnknownTool: AgentToolName = 'search_safety_knowledge';
  return {
    outputJson: JSON.stringify({
      error: `不支援的工具名稱：${toolName}`,
    }),
    sources: [],
    traceItem: {
      id: callId,
      toolName: validUnknownTool,
      executionStatus: 'failed',
      executionDurationMs: Math.max(1, Date.now() - startedAt),
      inputSummary: `unknown tool=${toolName}, ${inputSummary}`,
      outputSummary: `工具 ${toolName} 未註冊`,
      referenceSources: [],
    },
  };
}

/**
 * Phase 1 async tool executor powered by Repository Pattern (supports exact law article lookup,
 * structured workType/hazardId relations, mandatory safety rules, and RAG knowledge + PDFs).
 */
export async function executeSafetyToolAsync(
  toolName: string,
  rawArgs: string,
  callId: string,
  customKnowledge: KnowledgeArticle[] = [],
  referencePdfs: WorkspacePdfReferencePayload[] = [],
  options: { mlApiBaseUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<ToolExecutionResult> {
  const startedAt = Date.now();
  const args = parseArguments(rawArgs);
  const inputSummary = formatInputSummary(args);

  if (toolName === 'predict_hazards_ml') {
    const scenarioText = typeof args.scenarioText === 'string' ? args.scenarioText.trim() : '';
    const workType = typeof args.workType === 'string' ? args.workType.trim() : '';
    if (!scenarioText) {
      return {
        outputJson: JSON.stringify({
          serviceAvailable: false,
          error: 'scenarioText 為必填欄位',
        }),
        sources: [],
        traceItem: {
          id: callId,
          toolName: 'predict_hazards_ml',
          executionStatus: 'failed',
          executionDurationMs: Math.max(1, Date.now() - startedAt),
          inputSummary,
          outputSummary: '缺少必填作業情境描述（scenarioText）',
          referenceSources: [],
        },
      };
    }

    const pred = await requestMlHazardPrediction(
      { scenarioText, workType },
      options.mlApiBaseUrl,
      options.fetchImpl ?? fetch,
    );

    const summary = !pred.serviceAvailable
      ? 'ML 模型服務未連線或不可用（未產生虛構分數）'
      : pred.readinessStatus === 'not_trained'
        ? 'ML 模型尚未完成訓練（未產生虛構分數）'
        : `模型 ${pred.modelVersion} 檢出 ${pred.predictedHazardIds.length} 類候選危害（${
            pred.predictedHazardIds.join('、') || '無超過閾值項目'
          }；狀態：${pred.readinessStatus}）`;

    return {
      outputJson: JSON.stringify(pred),
      sources: [],
      traceItem: {
        id: callId,
        toolName: 'predict_hazards_ml',
        executionStatus: 'completed',
        executionDurationMs: Math.max(1, Date.now() - startedAt),
        inputSummary: `workType=${workType || '未指定'}, textLen=${scenarioText.length}`,
        outputSummary: summary,
        referenceSources: [],
      },
    };
  }

  if (toolName === 'lookup_law_article') {
    const pcode = typeof args.pcode === 'string' && args.pcode.trim() ? args.pcode.trim().toUpperCase() : 'N0060001';
    const lawName = typeof args.lawName === 'string' && args.lawName.trim() ? args.lawName.trim() : undefined;
    const articleNo = typeof args.articleNo === 'string' ? args.articleNo.trim() : '';
    const versionId = typeof args.versionId === 'string' && args.versionId.trim() ? args.versionId.trim() : undefined;

    if (!articleNo) {
      return {
        outputJson: JSON.stringify({
          status: 'INVALID_ARGUMENT',
          message: 'articleNo 為必填欄位，請提供欲查詢的條號（例如 6、15-1、26）。',
        }),
        sources: [],
        traceItem: {
          id: callId,
          toolName: 'lookup_law_article',
          executionStatus: 'failed',
          executionDurationMs: Math.max(1, Date.now() - startedAt),
          inputSummary,
          outputSummary: '缺少必填條號（articleNo）',
          referenceSources: [],
        },
      };
    }

    const article = await defaultKnowledgeRepositories.laws.lookupArticle({
      pcode,
      lawName,
      articleNo,
      versionId,
    });

    if (!article) {
      return {
        outputJson: JSON.stringify({
          status: 'NOT_FOUND',
          pcode,
          articleNo,
          message: `官方 XML 知識庫查無 ${pcode} 第 ${articleNo} 條原文。資料不足，嚴禁猜測或自行補寫該條文內容。`,
        }),
        sources: [],
        traceItem: {
          id: callId,
          toolName: 'lookup_law_article',
          executionStatus: 'completed',
          executionDurationMs: Math.max(1, Date.now() - startedAt),
          inputSummary,
          outputSummary: `查無 ${pcode} 第 ${articleNo} 條官方條文（已回報資料不足）`,
          referenceSources: [],
        },
      };
    }

    const source: ReferenceSourceItem = {
      title: `全國法規資料庫－${article.lawName} ${article.articleNo}（${article.versionId}）`,
      publisher: '勞動部／法務部全國法規資料庫（官方開放 XML）',
      officialUrl: article.sourceUrl,
      updatedAt: article.amendedDate,
      citationSummary: `${article.chapter ? `${article.chapter}｜` : ''}生效狀態：${article.effectiveStatus}（修正日期 ${article.amendedDate}${article.effectiveDate ? `、生效日期 ${article.effectiveDate}` : ''}）`,
    };

    return {
      outputJson: JSON.stringify({
        status: 'FOUND',
        article,
      }),
      sources: [source],
      traceItem: {
        id: callId,
        toolName: 'lookup_law_article',
        executionStatus: 'completed',
        executionDurationMs: Math.max(1, Date.now() - startedAt),
        inputSummary,
        outputSummary: `精確命中 ${article.lawName} ${article.articleNo}（${article.versionId}，狀態：${article.effectiveStatus}）`,
        referenceSources: [source],
      },
    };
  }

  if (toolName === 'search_safety_knowledge') {
    const baseResult = executeSafetyTool(toolName, rawArgs, callId, customKnowledge, referencePdfs);
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    const lawHits = query
      ? await defaultKnowledgeRepositories.laws.searchArticles({ query, limit: 3 })
      : [];

    if (lawHits.length === 0) {
      return baseResult;
    }

    const baseJson = JSON.parse(baseResult.outputJson) as {
      totalMatched: number;
      items: unknown[];
    };
    const lawSources: ReferenceSourceItem[] = lawHits.map((art) => ({
      title: `全國法規資料庫－${art.lawName} ${art.articleNo}（${art.versionId}）`,
      publisher: '勞動部／法務部全國法規資料庫（官方開放 XML）',
      officialUrl: art.sourceUrl,
      updatedAt: art.amendedDate,
      citationSummary: `${art.chapter ? `${art.chapter}｜` : ''}生效狀態：${art.effectiveStatus}`,
    }));
    const mergedSources = deduplicateSources([...baseResult.sources, ...lawSources]);

    return {
      outputJson: JSON.stringify({
        ...baseJson,
        officialLawArticles: lawHits.map((art) => ({
          id: art.id,
          pcode: art.pcode,
          lawName: art.lawName,
          chapter: art.chapter,
          articleNo: art.articleNo,
          effectiveStatus: art.effectiveStatus,
          amendedDate: art.amendedDate,
          content: art.content.slice(0, 1200),
          sourceUrl: art.sourceUrl,
        })),
      }),
      sources: mergedSources,
      traceItem: {
        ...baseResult.traceItem,
        executionDurationMs: Math.max(1, Date.now() - startedAt),
        outputSummary: `${baseResult.traceItem.outputSummary}；另命中 ${lawHits.length} 條《職業安全衛生法》官方逐條原文`,
        referenceSources: mergedSources,
      },
    };
  }

  if (toolName === 'identify_hazards') {
    const query = typeof args.query === 'string' ? args.query : '';
    const workType = typeof args.workType === 'string' ? args.workType : undefined;
    const hazardId = typeof args.hazardId === 'string' ? args.hazardId : undefined;
    const category = typeof args.category === 'string' ? args.category : undefined;

    const legacyResult = executeSafetyTool(
      'identify_hazards',
      JSON.stringify({ query, category }),
      callId,
      customKnowledge,
      referencePdfs,
    );
    const relations = await defaultKnowledgeRepositories.hazardRelations.listRelations({
      workType,
      hazardId,
      query,
    });
    const rules = await defaultKnowledgeRepositories.safetyRules.listRules({
      workType,
      hazardId,
      query,
    });

    const legacyJson = JSON.parse(legacyResult.outputJson) as {
      totalMatched: number;
      items: unknown[];
    };

    const structuredSources: ReferenceSourceItem[] = [
      ...relations.map((r) => ({
        title: r.source.title,
        publisher: 'SafeAgent 結構化危害關聯庫（已審核）',
        officialUrl: r.source.officialUrl,
        updatedAt: r.source.updatedAt,
        citationSummary: `作業類型「${r.workType}」關聯標準危害：${r.hazardIds.join('、')}`,
      })),
      ...rules.map((r) => ({
        title: r.source.title,
        publisher: 'SafeAgent 專業安全規則庫（已審核）',
        officialUrl: r.source.officialUrl,
        updatedAt: r.source.updatedAt,
        citationSummary: `規則「${r.title}」（含 ${r.mandatoryChecks.length} 項必要現場檢查）`,
      })),
    ];
    const mergedSources = deduplicateSources([...legacyResult.sources, ...structuredSources]);

    return {
      outputJson: JSON.stringify({
        totalMatched: legacyJson.totalMatched + relations.length + rules.length,
        standardHazardCatalog: STANDARD_HAZARDS,
        hazardRelations: relations.slice(0, 4),
        safetyRules: rules.slice(0, 4),
        legacyHazardCatalog: legacyJson.items,
      }),
      sources: mergedSources,
      traceItem: {
        id: callId,
        toolName: 'identify_hazards',
        executionStatus: 'completed',
        executionDurationMs: Math.max(1, Date.now() - startedAt),
        inputSummary,
        outputSummary:
          relations.length > 0 || rules.length > 0 || legacyJson.items.length > 0
            ? `比對到 ${relations.length} 筆作業危害關聯、${rules.length} 條專業檢查規則與 ${legacyJson.items.length} 類危害控制階層`
            : '查無符合條件之結構化危害關聯與規則（資料不足）',
        referenceSources: mergedSources,
      },
    };
  }

  return executeSafetyTool(toolName, rawArgs, callId, customKnowledge, referencePdfs);
}
