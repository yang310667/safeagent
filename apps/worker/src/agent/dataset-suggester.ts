import {
  STANDARD_HAZARDS,
  type DatasetRecord,
  type DatasetSuggestRequest,
  type DatasetSuggestResponse,
  type StandardHazardId,
} from '@safeagent/shared';
import { defaultKnowledgeRepositories } from '../repositories/json-knowledge.repository';
import {
  AgentServiceError,
  callResponsesApi,
  DEFAULT_OPENAI_MODEL,
  extractOutputText,
} from './responses-client';

const DATASET_SUGGEST_INSTRUCTIONS = `你是 SafeAgent 2.0 Dataset Lab 的「職安情境與多標籤危害候選生成助手」。
你的任務是根據使用者指定的作業類型與主題提示，草擬一筆結構化的「合成訓練候選案例」供人工審查。

嚴格規則：
1. 全程使用繁體中文（台灣），情境須貼近真實台灣產業作業場景，但明確定性為研究合成情境（不得冒充真實職災事件）。
2. hazardIds 只能使用以下 10 個標準危害代碼：
   HAZ-01（高處墜落）、HAZ-02（物體飛落）、HAZ-03（感電）、HAZ-04（捲夾及機械危害）、HAZ-05（火災爆炸）、
   HAZ-06（化學品暴露）、HAZ-07（缺氧）、HAZ-08（倒塌崩塌）、HAZ-09（車輛與吊掛危害）、HAZ-10（滑倒及絆倒）。
3. missingInfo 必須列出 2 至 4 項該作業情境中尚待現場確認的關鍵安全條件。
4. candidateArticleNos 僅可填寫與情境高度相關的《職業安全衛生法》條號數字（例如 "6", "10", "15", "16", "18", "19", "23", "26", "27", "32", "37"），系統後端會逐條查驗是否存在於官方 XML，切勿亂填。`;

const DATASET_SUGGEST_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'scenarioText', 'hazardIds', 'missingInfo', 'candidateArticleNos', 'rationale'],
  properties: {
    title: { type: 'string' },
    scenarioText: { type: 'string' },
    hazardIds: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'string',
        enum: STANDARD_HAZARDS.map((h) => h.id),
      },
    },
    missingInfo: {
      type: 'array',
      items: { type: 'string' },
    },
    candidateArticleNos: {
      type: 'array',
      items: { type: 'string' },
    },
    rationale: { type: 'string' },
  },
};

export interface SuggestDatasetOptions {
  apiKey: string;
  model?: string;
  request: DatasetSuggestRequest;
  fetchImpl?: typeof fetch;
}

export async function generateDatasetCandidate(
  options: SuggestDatasetOptions,
): Promise<DatasetSuggestResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const resolvedModel = options.model?.trim() || DEFAULT_OPENAI_MODEL;

  const relations = await defaultKnowledgeRepositories.hazardRelations.listRelations({
    workType: options.request.workType,
  });

  const userPayload = {
    workType: options.request.workType,
    topicHint: options.request.topicHint?.trim() || '',
    focusHazardIds: options.request.focusHazardIds ?? [],
    referenceRelations: relations.slice(0, 2).map((r) => ({
      equipmentOrTask: r.equipmentOrTask,
      hazardIds: r.hazardIds,
      missingInfoChecklist: r.missingInfoChecklist,
    })),
  };

  const response = await callResponsesApi(
    options.apiKey,
    {
      model: resolvedModel,
      instructions: DATASET_SUGGEST_INSTRUCTIONS,
      input: JSON.stringify(userPayload, null, 2),
      text: {
        format: {
          type: 'json_schema',
          name: 'safeagent_dataset_candidate',
          strict: true,
          schema: DATASET_SUGGEST_SCHEMA,
        },
      },
    },
    fetchImpl,
  );

  const rawText = extractOutputText(response);
  if (!rawText.trim()) {
    throw new AgentServiceError(502, 'OPENAI_EMPTY_RESPONSE', '模型未回傳候選情境內容');
  }

  let parsed: {
    title?: string;
    scenarioText?: string;
    hazardIds?: string[];
    missingInfo?: string[];
    candidateArticleNos?: string[];
    rationale?: string;
  };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new AgentServiceError(502, 'OPENAI_INVALID_OUTPUT', '候選情境回傳格式不符合 JSON 規範');
  }

  const validHazardSet = new Set<string>(STANDARD_HAZARDS.map((h) => h.id));
  const hazardIds = Array.from(
    new Set((parsed.hazardIds ?? []).filter((id): id is StandardHazardId => validHazardSet.has(id))),
  );
  if (hazardIds.length === 0) {
    hazardIds.push('HAZ-01');
  }

  // Verify every suggested article against the real imported official law repository!
  const verifiedLawArticleIds: string[] = [];
  for (const artNo of parsed.candidateArticleNos ?? []) {
    const found = await defaultKnowledgeRepositories.laws.lookupArticle({
      pcode: 'N0060001',
      articleNo: artNo,
    });
    if (found && !verifiedLawArticleIds.includes(found.id)) {
      verifiedLawArticleIds.push(found.id);
    }
  }

  const now = new Date().toISOString();
  // Hard-enforce synthetic_ai + pending: LLM output must NEVER auto-approve into training set.
  const candidate: DatasetRecord = {
    id: `ds-synth-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: parsed.title?.trim() || `${options.request.workType} 合成候選情境`,
    workType: options.request.workType,
    scenarioText: parsed.scenarioText?.trim() || '',
    hazardIds,
    missingInfo: (parsed.missingInfo ?? []).filter((s) => typeof s === 'string' && s.trim().length > 0),
    verifiedLawArticleIds,
    dataSourceType: 'synthetic_ai',
    split: 'training',
    reviewStatus: 'pending',
    reviewerNote: parsed.rationale?.trim()
      ? `AI 候選理由：${parsed.rationale.trim()}（尚未人工審核）`
      : '由 LLM 輔助生成之候選資料，尚未人工審核。',
    source: {
      title: `SafeAgent Dataset Lab AI 候選生成（${response.model || resolvedModel}）`,
      officialUrl: '',
      version: '1.0.0',
    },
    createdAt: now,
    updatedAt: now,
  };

  return {
    candidate,
    model: response.model || resolvedModel,
    notice:
      '本候選情境由 LLM 輔助生成，已強制標記為 synthetic_ai 且審核狀態為 pending；請人工檢核法規與標籤正確性後再審核，並匯出 JSONL 保存。',
  };
}
