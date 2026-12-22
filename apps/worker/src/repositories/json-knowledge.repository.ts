import {
  STANDARD_HAZARDS,
  type DatasetDistributionStats,
  type DatasetRecord,
  type DatasetSplit,
  type HazardRelationItem,
  type OfficialLawArticle,
  type OfficialLawDocument,
  type OfficialLawSummary,
  type ReviewStatus,
  type SafetyRuleItem,
  type StandardHazardId,
} from '@safeagent/shared';
import oshActRaw from '../../../../knowledge/laws/N0060001.json';
import hazardRelationsRaw from '../../../../knowledge/hazard-relations/relations.json';
import safetyRulesRaw from '../../../../knowledge/safety-rules/rules.json';
import scenariosJsonlRaw from '../../../../knowledge/datasets/scenarios.json';
import type {
  DatasetQuery,
  HazardRelationQuery,
  IDatasetRepository,
  IHazardRelationRepository,
  ILawRepository,
  IPhase1KnowledgeRepositories,
  ISafetyRuleRepository,
  LawArticleQuery,
  SafetyRuleQuery,
} from './interfaces';

const LAW_DOCUMENTS: OfficialLawDocument[] = [oshActRaw as unknown as OfficialLawDocument];
const HAZARD_RELATIONS: HazardRelationItem[] = hazardRelationsRaw as unknown as HazardRelationItem[];
const SAFETY_RULES: SafetyRuleItem[] = safetyRulesRaw as unknown as SafetyRuleItem[];
const INITIAL_DATASETS: DatasetRecord[] = scenariosJsonlRaw as unknown as DatasetRecord[];

export function normalizeArticleNumberInput(raw: string): string {
  const cleaned = raw.trim().replace(/\u3000/g, ' ');
  const subMatch = cleaned.match(/(\d+)\s*條?\s*(?:之|-|_)\s*(\d+)/);
  if (subMatch) {
    return `${Number(subMatch[1])}-${Number(subMatch[2])}`;
  }
  const mainMatch = cleaned.match(/(\d+)/);
  if (mainMatch) {
    return String(Number(mainMatch[1]));
  }
  return cleaned.replace(/\s+/g, '');
}

export function resolveStandardHazardId(input?: string): StandardHazardId | null {
  if (!input) return null;
  const trimmed = input.trim();
  const upper = trimmed.toUpperCase();
  const byId = STANDARD_HAZARDS.find((h) => h.id === upper);
  if (byId) return byId.id;
  const lower = trimmed.toLowerCase();
  const byAlias = STANDARD_HAZARDS.find(
    (h) => h.name === trimmed || h.aliases.some((alias) => alias.toLowerCase() === lower || lower.includes(alias.toLowerCase())),
  );
  return byAlias?.id ?? null;
}

function summarizeLaw(doc: OfficialLawDocument): OfficialLawSummary {
  const latest = doc.versions.find((v) => v.isLatest) ?? doc.versions[0];
  return {
    pcode: doc.pcode,
    lawName: doc.lawName,
    lawCategory: doc.lawCategory,
    latestVersionId: latest.versionId,
    latestAmendedDate: latest.amendedDate,
    effectiveStatus: latest.effectiveStatus,
    articleCount: latest.articleCount,
    officialUrl: doc.source.officialUrl,
    importedAt: doc.source.importedAt,
    reviewStatus: doc.reviewStatus,
  };
}

class JsonLawRepository implements ILawRepository {
  async listLaws(): Promise<OfficialLawSummary[]> {
    return LAW_DOCUMENTS.map(summarizeLaw);
  }

  async getLawDocument(pcode: string): Promise<OfficialLawDocument | null> {
    const target = pcode.trim().toUpperCase();
    return LAW_DOCUMENTS.find((doc) => doc.pcode === target) ?? null;
  }

  async lookupArticle(params: {
    pcode?: string;
    lawName?: string;
    articleNo: string;
    versionId?: string;
  }): Promise<OfficialLawArticle | null> {
    const normalizedNo = normalizeArticleNumberInput(params.articleNo);
    if (!normalizedNo) return null;

    const pcodeUpper = params.pcode?.trim().toUpperCase();
    const lawNameTrim = params.lawName?.trim();

    const candidateDocs = LAW_DOCUMENTS.filter((doc) => {
      if (pcodeUpper && doc.pcode !== pcodeUpper) return false;
      if (lawNameTrim && !doc.lawName.includes(lawNameTrim)) return false;
      return true;
    });

    for (const doc of candidateDocs) {
      const targetVersionId =
        params.versionId?.trim() ||
        (doc.versions.find((v) => v.isLatest) ?? doc.versions[0])?.versionId;

      const found = doc.articles.find(
        (art) =>
          art.articleNoNormalized === normalizedNo &&
          (!targetVersionId || art.versionId === targetVersionId),
      );
      if (found) return found;
    }

    return null;
  }

  async getArticleById(articleId: string): Promise<OfficialLawArticle | null> {
    const target = articleId.trim();
    for (const doc of LAW_DOCUMENTS) {
      const found = doc.articles.find((art) => art.id === target);
      if (found) return found;
    }
    return null;
  }

  async searchArticles(query: LawArticleQuery): Promise<OfficialLawArticle[]> {
    const pcodeUpper = query.pcode?.trim().toUpperCase();
    const lawNameTrim = query.lawName?.trim();
    const chapterTrim = query.chapter?.trim();
    const normalizedNo = query.articleNo ? normalizeArticleNumberInput(query.articleNo) : '';
    const terms = (query.query ?? '')
      .trim()
      .toLowerCase()
      .split(/[\s,，、；;]+/)
      .filter(Boolean);

    const matched: Array<{ article: OfficialLawArticle; score: number }> = [];

    for (const doc of LAW_DOCUMENTS) {
      if (pcodeUpper && doc.pcode !== pcodeUpper) continue;
      if (lawNameTrim && !doc.lawName.includes(lawNameTrim)) continue;

      const latestVersionId = (doc.versions.find((v) => v.isLatest) ?? doc.versions[0])?.versionId;
      const versionFilter = query.versionId?.trim() || latestVersionId;

      for (const art of doc.articles) {
        if (versionFilter && art.versionId !== versionFilter) continue;
        if (query.effectiveStatus && art.effectiveStatus !== query.effectiveStatus) continue;
        if (chapterTrim && !art.chapter.includes(chapterTrim)) continue;
        if (normalizedNo && art.articleNoNormalized !== normalizedNo) continue;

        if (terms.length === 0) {
          matched.push({ article: art, score: 1 });
          continue;
        }

        const haystack = `${art.lawName} ${art.chapter} ${art.articleNo} ${art.content}`.toLowerCase();
        let score = 0;
        if (terms.every((t) => haystack.includes(t))) {
          score += 100;
        }
        for (const t of terms) {
          if (art.articleNo.toLowerCase().includes(t)) score += 10;
          if (art.chapter.toLowerCase().includes(t)) score += 5;
          if (art.content.toLowerCase().includes(t)) score += 3;
        }
        if (score > 0) {
          matched.push({ article: art, score });
        }
      }
    }

    matched.sort((a, b) => b.score - a.score);
    const limit = query.limit ?? 50;
    return matched.slice(0, limit).map((m) => m.article);
  }
}

class JsonHazardRelationRepository implements IHazardRelationRepository {
  async listRelations(query: HazardRelationQuery = {}): Promise<HazardRelationItem[]> {
    const workTypeTrim = query.workType?.trim();
    const resolvedHazardId = resolveStandardHazardId(query.hazardId);
    const terms = (query.query ?? '')
      .trim()
      .toLowerCase()
      .split(/[\s,，、；;]+/)
      .filter(Boolean);

    return HAZARD_RELATIONS.filter((rel) => {
      if (workTypeTrim && !rel.workType.includes(workTypeTrim)) {
        return false;
      }
      if (resolvedHazardId && !rel.hazardIds.includes(resolvedHazardId)) {
        return false;
      }
      if (terms.length > 0) {
        const hazardNames = rel.hazardIds
          .map((id) => STANDARD_HAZARDS.find((h) => h.id === id))
          .flatMap((h) => (h ? [h.id, h.name, ...h.aliases] : []));
        const combined = [
          rel.workType,
          ...rel.equipmentOrTask,
          ...rel.missingInfoChecklist,
          ...hazardNames,
        ]
          .join(' ')
          .toLowerCase();
        if (!terms.some((t) => combined.includes(t))) {
          return false;
        }
      }
      return true;
    });
  }
}

class JsonSafetyRuleRepository implements ISafetyRuleRepository {
  async listRules(query: SafetyRuleQuery = {}): Promise<SafetyRuleItem[]> {
    const workTypeTrim = query.workType?.trim();
    const resolvedHazardId = resolveStandardHazardId(query.hazardId);
    const terms = (query.query ?? '')
      .trim()
      .toLowerCase()
      .split(/[\s,，、；;]+/)
      .filter(Boolean);

    return SAFETY_RULES.filter((rule) => {
      if (workTypeTrim && !rule.workTypes.some((wt) => wt.includes(workTypeTrim))) {
        return false;
      }
      if (resolvedHazardId && !rule.hazardIds.includes(resolvedHazardId)) {
        return false;
      }
      if (terms.length > 0) {
        const combined = [
          rule.title,
          ...rule.workTypes,
          ...rule.triggerConditions,
          ...rule.mandatoryChecks,
          rule.severityGuidance,
        ]
          .join(' ')
          .toLowerCase();
        if (!terms.some((t) => combined.includes(t))) {
          return false;
        }
      }
      return true;
    });
  }
}

export function computeDatasetDistribution(records: DatasetRecord[]): DatasetDistributionStats {
  const byReviewStatus: Record<ReviewStatus, number> = {
    pending: 0,
    approved: 0,
    rejected: 0,
  };
  const bySplit: Record<DatasetSplit, number> = {
    training: 0,
    validation: 0,
    test: 0,
  };
  const bySourceType: Record<'public_case' | 'synthetic_ai', number> = {
    public_case: 0,
    synthetic_ai: 0,
  };

  const hazardCounts = new Map<StandardHazardId, { total: number; approved: number }>();
  for (const h of STANDARD_HAZARDS) {
    hazardCounts.set(h.id, { total: 0, approved: 0 });
  }

  for (const rec of records) {
    byReviewStatus[rec.reviewStatus] = (byReviewStatus[rec.reviewStatus] ?? 0) + 1;
    bySplit[rec.split] = (bySplit[rec.split] ?? 0) + 1;
    bySourceType[rec.dataSourceType] = (bySourceType[rec.dataSourceType] ?? 0) + 1;
    for (const hid of rec.hazardIds) {
      const bucket = hazardCounts.get(hid);
      if (bucket) {
        bucket.total += 1;
        if (rec.reviewStatus === 'approved') {
          bucket.approved += 1;
        }
      }
    }
  }

  return {
    total: records.length,
    byHazard: STANDARD_HAZARDS.map((h) => ({
      hazardId: h.id,
      hazardName: h.name,
      total: hazardCounts.get(h.id)?.total ?? 0,
      approved: hazardCounts.get(h.id)?.approved ?? 0,
    })),
    byReviewStatus,
    bySplit,
    bySourceType,
  };
}

class JsonDatasetRepository implements IDatasetRepository {
  async listRecords(query: DatasetQuery = {}): Promise<DatasetRecord[]> {
    const resolvedHazard = resolveStandardHazardId(query.hazardId);
    return INITIAL_DATASETS.filter((rec) => {
      if (query.workType && rec.workType !== query.workType) return false;
      if (resolvedHazard && !rec.hazardIds.includes(resolvedHazard)) return false;
      if (query.reviewStatus && rec.reviewStatus !== query.reviewStatus) return false;
      if (query.split && rec.split !== query.split) return false;
      return true;
    });
  }

  async getDistributionStats(records?: DatasetRecord[]): Promise<DatasetDistributionStats> {
    return computeDatasetDistribution(records ?? INITIAL_DATASETS);
  }
}

export function createJsonKnowledgeRepositories(): IPhase1KnowledgeRepositories {
  return {
    laws: new JsonLawRepository(),
    hazardRelations: new JsonHazardRelationRepository(),
    safetyRules: new JsonSafetyRuleRepository(),
    datasets: new JsonDatasetRepository(),
  };
}

export const defaultKnowledgeRepositories = createJsonKnowledgeRepositories();
