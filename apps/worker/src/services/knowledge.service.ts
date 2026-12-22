import {
  ALL_KNOWLEDGE_CATEGORIES,
  type AccidentCaseHazardType,
  type AccidentCaseIndustry,
  type AccidentCaseItem,
  type AccidentCaseSearchResponse,
  type HazardCatalogItem,
  type HazardCatalogResponse,
  type KnowledgeArticle,
  type KnowledgeCategory,
  type KnowledgeEntryType,
  type KnowledgeSearchResponse,
  type WorkspacePdfReferencePayload,
} from '@safeagent/shared';
import accidentCasesRaw from '../../../../knowledge/accident-cases/cases.json';
import guidelinesRaw from '../../../../knowledge/guidelines/guidelines.json';
import hazardsRaw from '../../../../knowledge/hazards/hazards.json';
import regulationsRaw from '../../../../knowledge/regulations/regulations.json';

const ALL_CATEGORIES: KnowledgeCategory[] = [...ALL_KNOWLEDGE_CATEGORIES];

const ALL_INDUSTRIES: AccidentCaseIndustry[] = [
  '製造業',
  '營造業',
  '化學工業',
  '倉儲與運輸業',
  '公用事業與設備維護',
];

const ALL_HAZARD_TYPES: AccidentCaseHazardType[] = [
  '墜落、滾落',
  '感電',
  '被夾、被捲',
  '物體飛落',
  '火災與爆炸',
  '有害物接觸',
  '缺氧窒息',
  '物體倒塌、崩塌',
];

const knowledgeArticles: KnowledgeArticle[] = [
  ...(regulationsRaw as KnowledgeArticle[]),
  ...(guidelinesRaw as KnowledgeArticle[]),
];

const accidentCases: AccidentCaseItem[] = accidentCasesRaw as AccidentCaseItem[];
const hazardCatalog: HazardCatalogItem[] = hazardsRaw as HazardCatalogItem[];

function normalizeQuery(value?: string): string {
  return value?.trim().toLowerCase() ?? '';
}

const SYNONYM_HINTS: Array<[string, string[]]> = [
  ['頂樓', ['屋頂', '高處']],
  ['屋頂作業', ['屋頂', '高處', '採光罩', '踏板']],
  ['風車', ['排氣風車', '機械']],
  ['斷電', ['上鎖', 'LOTO', '感電', '停機']],
  ['隔離', ['上鎖', 'LOTO', '盲封']],
  ['皮帶', ['傳動', '被夾', '被捲']],
  ['軸承', ['機械', '維修']],
  // 半導體與高科技廠務
  ['半導體', ['晶圓', '特氣', '特定化學物質', '高壓氣體', 'SEMI', '有機溶劑']],
  ['晶圓', ['半導體', 'SEMI', '無塵室', '特氣']],
  ['特氣', ['特殊氣體', '高壓氣體', '矽甲烷', 'SiH4', '氣體櫃', 'VMB']],
  ['矽甲烷', ['SiH4', '高壓氣體', '特氣', '自燃']],
  ['semi', ['SEMI S2', 'SEMI S6', 'SEMI S8', 'SEMI S22', '半導體', '機台']],
  ['氫氟酸', ['HF', '特定化學物質', '緊急沖淋', '酸鹼']],
  ['tmah', ['特定化學物質', '半導體', '腐蝕']],
  ['黃光', ['有機溶劑', 'IPA', '局部排氣', '半導體']],
  // 無人機與智慧巡檢
  ['無人機', ['UAV', '空拍', '遙控無人機', '民航', '400呎', '操作證']],
  ['uav', ['無人機', '遙控無人機', '巡檢', '民航']],
  ['空拍', ['無人機', '遙控無人機', '民航', '400呎']],
  ['飛航', ['遙控無人機', '民用航空法', '禁航區', '操作證']],
  // 勞動法令與職災
  ['勞基法', ['勞動基準法', '工時', '加班', '第59條', '職災補償']],
  ['加班', ['勞動基準法', '工時', '第32條', '輪班']],
  ['過勞', ['工時', '輪班', '勞工健康保護規則', '勞動基準法']],
  ['職災補償', ['勞動基準法', '第59條', '勞工職業災害保險及保護法', '職災給付']],
  ['職災保險', ['勞工職業災害保險及保護法', '強制納保', '職災給付']],
  ['性騷擾', ['性別平等工作法', '第13條', '申訴管道', '職場不法侵害']],
  ['勞檢', ['勞動檢查法', '停工', '立即發生危險之虞', '危險性工作場所']],
  ['教育訓練', ['職業安全衛生教育訓練規則', '作業主管', '回訓']],
  ['健檢', ['勞工健康保護規則', '健康檢查', '特殊健檢', '臨場健康服務']],
  // 風險評估方法與體系
  ['風險評估', ['危害辨識', 'CCB', 'PSM', 'HAZOP', 'ISO 45001', 'TOSHMS', '第12條之1']],
  ['hazop', ['製程安全評估定期實施辦法', 'PSM', '製程安全', 'ISO 45001']],
  ['psm', ['製程安全評估定期實施辦法', 'HAZOP', '5年', '變更管理']],
  ['ccb', ['化學品分級管理', '危害性化學品評估及分級管理辦法', 'GHS']],
  ['iso 45001', ['TOSHMS', 'CNS 31000', 'HIRA', '風險評估']],
  ['toshms', ['ISO 45001', '職業安全衛生管理辦法', '風險評估']],
  ['危險性工作場所', ['勞動檢查法', '第26條', '甲類', '丁類', '事前審查']],
];

function tokenizeQuery(query: string): string[] {
  if (!query) return [];
  const rawTerms = query
    .split(/[\s,，、；;／/]+/)
    .map((term) => term.trim())
    .filter(Boolean);

  const expanded = new Set<string>(rawTerms);
  for (const term of rawTerms) {
    for (const [key, extras] of SYNONYM_HINTS) {
      if (term.includes(key)) {
        for (const extra of extras) {
          expanded.add(extra.toLowerCase());
        }
      }
    }
  }
  return Array.from(expanded);
}

interface WeightedHaystack {
  text: string | string[];
  weight: number;
}

function scoreWeightedMatch(fields: WeightedHaystack[], query: string): number {
  if (!query) return 1;
  const rawTerms = query
    .split(/[\s,，、；;／/]+/)
    .map((term) => term.trim())
    .filter(Boolean);

  const normalizedFields = fields.map((field) => ({
    weight: field.weight,
    combined: (Array.isArray(field.text) ? field.text : [field.text]).join(' ').toLowerCase(),
  }));

  const fullText = normalizedFields.map((f) => f.combined).join(' ');
  const expandedTerms = tokenizeQuery(query);

  let score = 0;

  if (rawTerms.length > 0 && rawTerms.every((term) => fullText.includes(term))) {
    score += 100 + rawTerms.length * 5;
  }

  for (const field of normalizedFields) {
    for (const term of rawTerms) {
      if (field.combined.includes(term)) {
        score += field.weight * 3;
      }
    }
    for (const term of expandedTerms) {
      if (!rawTerms.includes(term) && field.combined.includes(term)) {
        score += field.weight;
      }
    }
  }

  return score;
}

function scoreTextMatch(haystacks: Array<string | string[]>, query: string): number {
  return scoreWeightedMatch(
    haystacks.map((text) => ({ text, weight: 1 })),
    query,
  );
}

export interface SearchKnowledgeParams {
  query?: string;
  category?: string;
  type?: string;
}

export function searchKnowledgeArticles(
  params: SearchKnowledgeParams = {},
  extraArticles: KnowledgeArticle[] = [],
): KnowledgeSearchResponse {
  const query = normalizeQuery(params.query);
  const category = params.category?.trim();
  const type = params.type?.trim() as KnowledgeEntryType | undefined;

  const combinedArticles =
    extraArticles.length > 0 ? [...extraArticles, ...knowledgeArticles] : knowledgeArticles;

  const items = combinedArticles
    .filter((article) => {
      if (category && category !== '全部' && article.category !== category) {
        return false;
      }
      if (type && article.type !== type) {
        return false;
      }
      return true;
    })
    .map((article) => ({
      article,
      score: scoreWeightedMatch(
        [
          { text: article.title, weight: 4 },
          { text: article.keywords, weight: 4 },
          { text: article.category, weight: 3 },
          { text: article.summary, weight: 2 },
          { text: article.keyPoints, weight: 2 },
          { text: article.applicableScenarios, weight: 2 },
          { text: article.contentMarkdown, weight: 1 },
          { text: article.source.title, weight: 1 },
          { text: article.source.publisher, weight: 1 },
        ],
        query,
      ),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.article);

  return {
    items,
    total: items.length,
    categories: ALL_CATEGORIES,
  };
}

export function getKnowledgeArticleById(id: string): KnowledgeArticle | null {
  return knowledgeArticles.find((article) => article.id === id) ?? null;
}

export interface PdfChunkSearchHit {
  pdfId: string;
  fileName: string;
  pageNumber: number;
  chunkId: string;
  excerpt: string;
  score: number;
}

export function searchReferencePdfChunks(
  pdfs: WorkspacePdfReferencePayload[],
  rawQuery?: string,
  limit = 5,
): { total: number; hits: PdfChunkSearchHit[] } {
  if (pdfs.length === 0) {
    return { total: 0, hits: [] };
  }

  const query = normalizeQuery(rawQuery);
  const allHits: PdfChunkSearchHit[] = [];

  for (const pdf of pdfs) {
    for (const chunk of pdf.chunks) {
      const score = query
        ? scoreWeightedMatch(
            [
              { text: pdf.fileName, weight: 2 },
              { text: chunk.text, weight: 3 },
            ],
            query,
          )
        : 1;

      if (score > 0) {
        allHits.push({
          pdfId: pdf.id,
          fileName: pdf.fileName,
          pageNumber: chunk.pageNumber,
          chunkId: chunk.id,
          excerpt: chunk.text.slice(0, 1200),
          score,
        });
      }
    }
  }

  allHits.sort((a, b) => b.score - a.score || a.pageNumber - b.pageNumber);

  // If query returned no direct keyword hit, fall back to opening excerpts so the agent still inspects the document.
  if (allHits.length === 0 && query) {
    for (const pdf of pdfs) {
      for (const chunk of pdf.chunks.slice(0, 2)) {
        allHits.push({
          pdfId: pdf.id,
          fileName: pdf.fileName,
          pageNumber: chunk.pageNumber,
          chunkId: chunk.id,
          excerpt: chunk.text.slice(0, 1200),
          score: 0,
        });
      }
    }
  }

  return {
    total: allHits.length,
    hits: allHits.slice(0, limit),
  };
}

export interface SearchAccidentCasesParams {
  query?: string;
  industry?: string;
  hazardType?: string;
}

export function searchAccidentCases(
  params: SearchAccidentCasesParams = {},
): AccidentCaseSearchResponse {
  const query = normalizeQuery(params.query);
  const industry = params.industry?.trim();
  const hazardType = params.hazardType?.trim();

  const items = accidentCases
    .filter((item) => {
      if (industry && item.industry !== industry) {
        return false;
      }
      if (hazardType && item.hazardType !== hazardType) {
        return false;
      }
      return true;
    })
    .map((item) => ({
      item,
      score: scoreTextMatch(
        [
          item.title,
          item.industry,
          item.hazardType,
          item.medium,
          item.summary,
          item.incidentDescription,
          item.causes.direct,
          item.causes.indirect,
          item.causes.basic,
          item.preventiveMeasures,
          item.relatedRegulations,
          item.keywords,
        ],
        query,
      ),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);

  return {
    items,
    total: items.length,
    industries: ALL_INDUSTRIES,
    hazardTypes: ALL_HAZARD_TYPES,
  };
}

export function getAccidentCaseById(id: string): AccidentCaseItem | null {
  return accidentCases.find((item) => item.id === id) ?? null;
}

export interface SearchHazardsParams {
  query?: string;
  category?: string;
}

export function searchHazards(params: SearchHazardsParams = {}): HazardCatalogResponse {
  const query = normalizeQuery(params.query);
  const category = params.category?.trim();

  const items = hazardCatalog
    .filter((item) => {
      if (category && category !== '全部' && item.category !== category) {
        return false;
      }
      return true;
    })
    .map((item) => ({
      item,
      score: scoreTextMatch(
        [
          item.hazardType,
          item.category,
          item.description,
          item.typicalScenarios,
          item.potentialConsequences,
          item.relatedLawRefs,
        ],
        query,
      ),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);

  return {
    items,
    total: items.length,
  };
}
