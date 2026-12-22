import type {
  DatasetDistributionStats,
  DatasetRecord,
  DatasetSplit,
  HazardRelationItem,
  LawEffectiveStatus,
  OfficialLawArticle,
  OfficialLawDocument,
  OfficialLawSummary,
  ReviewStatus,
  SafetyRuleItem,
  StandardHazardId,
  StandardWorkType,
} from '@safeagent/shared';

export interface LawArticleQuery {
  pcode?: string;
  lawName?: string;
  articleNo?: string;
  query?: string;
  chapter?: string;
  versionId?: string;
  effectiveStatus?: LawEffectiveStatus;
  limit?: number;
}

export interface HazardRelationQuery {
  workType?: StandardWorkType | string;
  hazardId?: StandardHazardId | string;
  query?: string;
}

export interface SafetyRuleQuery {
  workType?: StandardWorkType | string;
  hazardId?: StandardHazardId | string;
  query?: string;
}

export interface DatasetQuery {
  workType?: StandardWorkType | string;
  hazardId?: StandardHazardId | string;
  reviewStatus?: ReviewStatus;
  split?: DatasetSplit;
}

/**
 * Repository Pattern interfaces for SafeAgent 2.0 Phase 1.
 * All methods return Promises so Phase 2 can swap JsonKnowledgeRepository
 * with a Cloudflare D1 implementation without modifying route or agent callers.
 */
export interface ILawRepository {
  listLaws(): Promise<OfficialLawSummary[]>;
  getLawDocument(pcode: string): Promise<OfficialLawDocument | null>;
  lookupArticle(params: {
    pcode?: string;
    lawName?: string;
    articleNo: string;
    versionId?: string;
  }): Promise<OfficialLawArticle | null>;
  getArticleById(articleId: string): Promise<OfficialLawArticle | null>;
  searchArticles(query: LawArticleQuery): Promise<OfficialLawArticle[]>;
}

export interface IHazardRelationRepository {
  listRelations(query?: HazardRelationQuery): Promise<HazardRelationItem[]>;
}

export interface ISafetyRuleRepository {
  listRules(query?: SafetyRuleQuery): Promise<SafetyRuleItem[]>;
}

export interface IDatasetRepository {
  listRecords(query?: DatasetQuery): Promise<DatasetRecord[]>;
  getDistributionStats(records?: DatasetRecord[]): Promise<DatasetDistributionStats>;
}

export interface IPhase1KnowledgeRepositories {
  laws: ILawRepository;
  hazardRelations: IHazardRelationRepository;
  safetyRules: ISafetyRuleRepository;
  datasets: IDatasetRepository;
}
