export interface HealthResponse {
  status: 'ok';
  service: string;
  version: string;
  timestamp: string;
}

export interface ConfigResponse {
  agentEnabled: boolean;
  demoEnabled: boolean;
  knowledgeBaseEnabled: boolean;
  version: string;
}

export interface WorkspacePdfChunk {
  id: string;
  pageNumber: number;
  text: string;
}

export interface WorkspacePdfReferencePayload {
  id: string;
  fileName: string;
  pageCount: number;
  chunks: WorkspacePdfChunk[];
}

export interface WorkspacePdfReference extends WorkspacePdfReferencePayload {
  charCount: number;
  uploadedAt: string;
  enabled: boolean;
}

export interface AgentChatRequest {
  message: string;
  conversationId: string | null;
  customKnowledge?: KnowledgeArticle[];
  referencePdfs?: WorkspacePdfReferencePayload[];
}

export type TemporalHazardScope = 'current_operation' | 'future_operation' | 'speculative';

export interface IdentifiedHazardItem {
  hazardId?: StandardHazardId | '';
  hazardType: string;
  temporalScope?: TemporalHazardScope;
  description: string;
  potentialConsequence: string;
  recommendedControls: string[];
  relatedRegulations: string[];
}

export interface AgentStructuredAnalysis {
  scenarioSummary: string;
  identifiedHazards: IdentifiedHazardItem[];
  clarificationQuestions: string[];
  recommendedActions: string[];
  limitationsNotice: string;
  insufficientDataNotice?: string;
  preliminaryReportMarkdown?: string;
}

export interface AgentChatResponse {
  conversationId: string;
  reply: string;
  model: string;
  analysis: AgentStructuredAnalysis;
  toolTraces: AgentToolTraceItem[];
  referenceSources: ReferenceSourceItem[];
  hybridBreakdown?: HybridAnalysisBreakdown;
}

export interface ApiErrorDetail {
  code: string;
  message: string;
}

export interface ApiErrorResponse {
  error: ApiErrorDetail;
  requestId?: string;
}

export type AgentToolName =
  | 'search_safety_knowledge'
  | 'lookup_law_article'
  | 'predict_hazards_ml'
  | 'search_reference_pdfs'
  | 'search_accident_cases'
  | 'identify_hazards'
  | 'calculate_risk'
  | 'generate_report';

export type ToolExecutionStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface AgentToolTraceItem {
  id: string;
  toolName: AgentToolName;
  executionStatus: ToolExecutionStatus;
  executionDurationMs: number | null;
  inputSummary: string;
  outputSummary: string;
  referenceSources: ReferenceSourceItem[];
}

export interface ReferenceSourceItem {
  title: string;
  publisher: string;
  officialUrl: string;
  updatedAt: string;
  citationSummary: string;
}

export type SseEventType =
  | 'agent.status'
  | 'tool.started'
  | 'tool.completed'
  | 'message.delta'
  | 'message.completed'
  | 'error';

export interface SseEventPayload<T = unknown> {
  event: SseEventType;
  data: T;
  timestamp: string;
}

export interface SseAgentStatusData {
  stage: 'analyzing' | 'calling_tools' | 'synthesizing';
  message: string;
  round?: number;
}

export interface SseToolStartedData {
  id: string;
  toolName: AgentToolName;
  inputSummary: string;
}

export interface SseToolCompletedData {
  trace: AgentToolTraceItem;
}

export interface SseMessageDeltaData {
  text: string;
}

export interface SseMessageCompletedData {
  response: AgentChatResponse;
}

export interface SseErrorData {
  code: string;
  message: string;
  requestId?: string;
}

export interface EvaluationCriterionMetric {
  key:
    | 'hazardCompleteness'
    | 'regulationAccuracy'
    | 'sourceTraceability'
    | 'riskCalculationAccuracy'
    | 'clarificationCapability'
    | 'hallucinationControl';
  title: string;
  passedCount: number;
  totalCount: number;
  passRate: number;
  summary: string;
}

export interface EvaluationCaseBenchmark {
  id: string;
  title: string;
  prompt: string;
  expectedHazardKeywords: string[];
  expectedRegulationHints: string[];
  expectedClarificationHints: string[];
  riskRuleCheck: {
    hazardName: string;
    probability: number;
    severity: number;
    expectedScore: number;
    expectedLevel: RiskLevel;
  };
}

export interface EvaluationCaseResult {
  caseId: string;
  title: string;
  prompt: string;
  executedAt: string;
  model: string;
  durationMs: number;
  toolNamesUsed: AgentToolName[];
  referenceSourceCount: number;
  replyExcerpt: string;
  clarificationQuestionsCount: number;
  checks: {
    hazardCompleteness: boolean;
    regulationAccuracy: boolean;
    sourceTraceability: boolean;
    riskCalculationAccuracy: boolean;
    clarificationCapability: boolean;
    hallucinationControl: boolean;
  };
  notes: string[];
}

export interface EvaluationReportResponse {
  hasExecutedRun: boolean;
  executedAt: string | null;
  model: string | null;
  benchmarkCases: EvaluationCaseBenchmark[];
  criteriaMetrics: EvaluationCriterionMetric[];
  caseResults: EvaluationCaseResult[];
}

export interface LearningLogEntry {
  id: string;
  studyDate: string;
  topic: string;
  category: KnowledgeCategory;
  keyTakeaways: string[];
  reflection: string;
  references: string[];
  createdAt: string;
}

export interface LearningPlanRequest {
  goal: string;
  weeklyHours: number;
  targetWeeks: number;
  focusCategories: KnowledgeCategory[];
  completedTopics?: string[];
}

export interface LearningPlanItem {
  weekLabel: string;
  topic: string;
  category: KnowledgeCategory;
  objectives: string[];
  recommendedSources: string[];
  practicePrompt: string;
  estimatedHours: number;
}

export interface LearningPlanResponse {
  planTitle: string;
  model: string;
  generatedAt: string;
  weeklySchedule: LearningPlanItem[];
  studyAdvice: string;
  disclaimer: string;
}

export type StudyMaterialSourceType = 'pdf' | 'docx' | 'markdown';

export interface StudyGuideSection {
  id: string;
  title: string;
  summary: string;
  bulletPoints: string[];
  memoryTip?: string;
  keyTerms: string[];
}

export interface StudyFlashcard {
  id: string;
  question: string;
  answer: string;
  hint?: string;
}

export interface StudyComparisonTable {
  id: string;
  title: string;
  headers: string[];
  rows: string[][];
  takeaway?: string;
}

export interface StudyVisualDiagram {
  id: string;
  title: string;
  diagramType: 'flowchart' | 'mindmap' | 'decision_tree';
  caption: string;
  mermaidCode: string;
}

export type KnowledgeUnitCategory =
  | 'CORE_CONCEPT'
  | 'COMPARISON'
  | 'MEMORIZATION'
  | 'PROCEDURE'
  | 'RESPONSIBILITY'
  | 'EXCEPTION'
  | 'APPLICATION'
  | 'BACKGROUND'
  | 'METADATA';

export type KnowledgeVisualType =
  | 'definition_table'
  | 'nested_diagram'
  | 'tree_diagram'
  | 'comparison_table'
  | 'responsibility_matrix'
  | 'condition_table'
  | 'flowchart'
  | 'decision_tree'
  | 'cause_effect'
  | 'number_table'
  | 'case_study'
  | 'mistake_contrast'
  | 'flashcard'
  | 'timeline';

export type DateInfoClassification =
  | 'substantive_exam_number'
  | 'legal_applicability_date'
  | 'historical_background_date';

export type ExamModuleCode =
  | 'A_CONCEPT'
  | 'B_REGULATION'
  | 'C_NUMBERS'
  | 'D_CONFUSION'
  | 'E_PROCEDURE_CASE'
  | 'F_QUIZ'
  | 'G_CRAM'
  | 'H_APPENDIX';

export type KnowledgeProcessingDecision =
  | 'KEEP'
  | 'SIMPLIFY'
  | 'MERGE'
  | 'VISUALIZE'
  | 'REFERENCE'
  | 'OMIT';

export type StudySimplificationLevel =
  | '極簡模式'
  | '重點模式'
  | '完整學習模式'
  | '原文參考模式';

export type StudyPurposeOption =
  | '證照考試準備'
  | '學校課程複習'
  | '工作專業知識'
  | '初學者入門'
  | '考前快速複習'
  | '其他自訂目標';

export type StudyDepthOption = '精簡版' | '標準版' | '詳細版' | '完整考試版';

export type StudyPresentationOption =
  | '定義比較表'
  | '差異比較表'
  | '流程圖'
  | '決策樹'
  | '權責矩陣'
  | '巢狀圖／樹狀圖'
  | '數字必背表'
  | '正誤對照'
  | '情境案例'
  | '翻面記憶卡'
  | '模擬測驗';

export type LearnerLevelOption =
  | '完全沒有基礎'
  | '具備基礎觀念'
  | '已經上過相關課程'
  | '正在準備考試'
  | '具備實務工作經驗';

export interface StudyWebsiteFeatureFlags {
  darkMode: boolean;
  keywordSearch: boolean;
  progressTracking: boolean;
  favorites: boolean;
  wrongAnswerNotebook: boolean;
  randomQuiz: boolean;
  printFriendly: boolean;
  pageCitations: boolean;
}

export interface StudyLabPreferences {
  purpose: StudyPurposeOption;
  certificationName: string;
  examType: string;
  learnerLevel: LearnerLevelOption;
  depth: StudyDepthOption;
  simplificationLevel?: StudySimplificationLevel;
  presentations: StudyPresentationOption[];
  includeFlashcardsAndQuiz: boolean;
  allowExternalSupplement: boolean;
  preserveHistoricalEvolution: boolean;
  websiteFeatures: StudyWebsiteFeatureFlags;
}

export interface StudyLabPhase1Analysis {
  fileName: string;
  sourceType: StudyMaterialSourceType;
  totalPages: number;
  readablePagesCount: number;
  unreadableOrScannedPages: number[];
  detectedCategory: KnowledgeCategory;
  detectedTopics: string[];
  categoryBreakdown: Partial<Record<KnowledgeUnitCategory, number>>;
  substantiveNumbersFound: string[];
  legalApplicabilityDatesFound: string[];
  historicalBackgroundDatesFiltered: string[];
  duplicateGroupsDetected?: number;
  tableCandidates: string[];
  diagramCandidates: string[];
  quizCandidates: string[];
  rawTextWithPageMarkers: string;
}

export interface StudyMandatoryNumberRow {
  numberValue: string;
  unit: string;
  context: string;
  regulationOrCondition: string;
  exceptionNote?: string;
  pdfPage: string;
}

export interface StudyQuizQuestion {
  id: string;
  questionType: 'single_choice' | 'true_false' | 'scenario';
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  wrongOptionNotes: string;
  difficulty: '基礎' | '中等' | '進階';
  category: string;
  pdfPage: string;
}

export interface StudyKnowledgeVisualData {
  caption?: string;
  mermaidCode?: string;
  table?: {
    title: string;
    headers: string[];
    rows: string[][];
    takeaway?: string;
  };
  contrastPairs?: Array<{
    myth: string;
    fact: string;
  }>;
}

export interface StudyKnowledgeUnit {
  id: string;
  title: string;
  category: KnowledgeUnitCategory;
  secondaryTags?: KnowledgeUnitCategory[];
  examModule: ExamModuleCode;
  learningPriority: 1 | 2 | 3;
  // V4 First-layer quick grasp fields
  oneLineSummary?: string;
  plainExplanation?: string;
  keyTakeaways?: string[];
  mustMemorize?: string[];
  comparisonData?: {
    title: string;
    headers: string[];
    rows: string[][];
    takeaway?: string;
  };
  // Core / shared & second-layer deep fields
  coreConcept: string;
  explanation: string;
  definitions?: string[];
  conditions: string[];
  exceptions: string[];
  visualType: KnowledgeVisualType;
  visualData?: StudyKnowledgeVisualData;
  commonMistakes: string[];
  examples: string[];
  detailedExplanation?: string;
  // Third-layer original / reference & V4 triage audit metadata
  originalText?: string;
  processingDecision?: KnowledgeProcessingDecision;
  processingReason?: string;
  memoryTip?: string;
  quiz?: StudyQuizQuestion[];
  sourcePages: number[];
  sourceReferences: string[];
  metadata?: {
    effectiveDateNotice?: string;
    lawVersion?: string;
    backgroundNotes?: string[];
  };
}

export interface StudyParagraphAnalysisRecord {
  id: string;
  sourcePages: number[];
  rawSnippet: string;
  decision: KnowledgeProcessingDecision;
  reason: string;
  targetTopic?: string;
}

export interface StudyChapterQuickReview {
  chapterSummaryOneLine: string;
  mustUnderstandConcepts: string[];
  mustMemorizeNumbers: StudyMandatoryNumberRow[];
  commonConfusions: string[];
  thirtySecondCramNotes: string[];
}

export interface StudyBackgroundMetadataItem {
  id: string;
  title: string;
  classification: 'BACKGROUND' | 'METADATA';
  dateType: DateInfoClassification;
  content: string;
  sourcePages: number[];
}

export interface StudyQualityCheckItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface StudyQualityReport {
  passed: boolean;
  checkedAt: string;
  checks: StudyQualityCheckItem[];
}

export interface StudyGuideStructurePayload {
  title: string;
  category: KnowledgeCategory;
  overview: string;
  generationStage?: 'prototypes' | 'full';
  knowledgeUnits?: StudyKnowledgeUnit[];
  chapterQuickReview?: StudyChapterQuickReview;
  paragraphAnalyses?: StudyParagraphAnalysisRecord[];
  comparisonTables?: StudyComparisonTable[];
  diagrams?: StudyVisualDiagram[];
  mandatoryNumbers?: StudyMandatoryNumberRow[];
  quizQuestions?: StudyQuizQuestion[];
  backgroundAndMetadata?: StudyBackgroundMetadataItem[];
  qualityReport?: StudyQualityReport;
  sections: StudyGuideSection[];
  flashcards: StudyFlashcard[];
  mnemonics: string[];
  lawVersionNotice?: string;
  unreadablePages?: number[];
  preferences?: StudyLabPreferences;
}

export type StudyGuideModelChoice = 'gpt-4.1-mini' | 'gpt-4.1';

export interface StudyGuideGenerateRequest {
  title: string;
  sourceFileName: string;
  sourceType: StudyMaterialSourceType;
  category?: KnowledgeCategory;
  rawText: string;
  model?: StudyGuideModelChoice;
  stage?: 'prototypes' | 'full';
  preferences?: StudyLabPreferences;
  unreadablePages?: number[];
}

export interface StudyGuideDocument extends StudyGuideStructurePayload {
  id: string;
  sourceFileName: string;
  sourceType: StudyMaterialSourceType;
  generatedBy: 'local_parser' | 'ai_enhanced';
  model?: string;
  createdAt: string;
  htmlContent: string;
}

export interface StudyTutorContextSection {
  title: string;
  summary: string;
  bulletPoints: string[];
  keyTerms: string[];
}

export interface StudyTutorRequest {
  message: string;
  conversationId: string | null;
  studyGuideContext: {
    title: string;
    category: KnowledgeCategory;
    overview: string;
    mnemonics: string[];
    comparisonTables?: StudyComparisonTable[];
    sections: StudyTutorContextSection[];
  };
}

export interface StudyTutorResponse {
  conversationId: string;
  model: string;
  reply: string;
  memoryHook: string;
  practiceQuestion: string;
  comparisonTable?: {
    title: string;
    headers: string[];
    rows: string[][];
  } | null;
  mermaidCode?: string;
  disclaimer: string;
}

export interface ScenarioPreset {
  id: string;
  title: string;
  category: string;
  description: string;
  disclaimer: string;
}

export const ALL_KNOWLEDGE_CATEGORIES = [
  '職安基礎',
  '職業安全衛生法規',
  '勞動法令',
  '危害辨識',
  '風險評估',
  '製程安全',
  '半導體安全',
  '機械安全',
  '電氣安全',
  '高處作業',
  '化學品安全',
  '智慧工安',
  '無人機作業',
] as const;

export type KnowledgeCategory = (typeof ALL_KNOWLEDGE_CATEGORIES)[number];

export type KnowledgeEntryType = 'regulation' | 'guideline';

export interface KnowledgeArticle {
  id: string;
  title: string;
  type: KnowledgeEntryType;
  category: KnowledgeCategory;
  summary: string;
  keyPoints: string[];
  applicableScenarios: string[];
  contentMarkdown: string;
  keywords: string[];
  source: ReferenceSourceItem;
}

export interface KnowledgeSearchResponse {
  items: KnowledgeArticle[];
  total: number;
  categories: KnowledgeCategory[];
}

export type AccidentCaseIndustry =
  | '製造業'
  | '營造業'
  | '化學工業'
  | '倉儲與運輸業'
  | '公用事業與設備維護';

export type AccidentCaseHazardType =
  | '墜落、滾落'
  | '感電'
  | '被夾、被捲'
  | '物體飛落'
  | '火災與爆炸'
  | '有害物接觸'
  | '缺氧窒息'
  | '物體倒塌、崩塌';

export interface AccidentCaseCauses {
  direct: string[];
  indirect: string[];
  basic: string[];
}

export interface AccidentCaseItem {
  id: string;
  title: string;
  industry: AccidentCaseIndustry;
  hazardType: AccidentCaseHazardType;
  medium: string;
  summary: string;
  incidentDescription: string;
  causes: AccidentCaseCauses;
  preventiveMeasures: string[];
  relatedRegulations: string[];
  keywords: string[];
  source: ReferenceSourceItem;
}

export interface AccidentCaseSearchResponse {
  items: AccidentCaseItem[];
  total: number;
  industries: AccidentCaseIndustry[];
  hazardTypes: AccidentCaseHazardType[];
}

export interface HazardControlHierarchy {
  eliminationOrSubstitution: string[];
  engineeringControls: string[];
  administrativeControls: string[];
  ppe: string[];
}

export interface HazardCatalogItem {
  id: string;
  hazardType: AccidentCaseHazardType;
  category: KnowledgeCategory;
  description: string;
  typicalScenarios: string[];
  potentialConsequences: string[];
  controlHierarchy: HazardControlHierarchy;
  relatedLawRefs: string[];
  source: ReferenceSourceItem;
}

export interface HazardCatalogResponse {
  items: HazardCatalogItem[];
  total: number;
}

export type RiskLevel = 'low' | 'medium' | 'high';

export const GUESTBOOK_CATEGORIES = ['使用建議', '法規補充', '職安交流', '一般留言'] as const;

export type GuestbookCategory = (typeof GUESTBOOK_CATEGORIES)[number];

export interface GuestbookMessage {
  id: string;
  authorName: string;
  affiliation: string;
  category: GuestbookCategory;
  content: string;
  createdAt: string;
}

export interface GuestbookListResponse {
  items: GuestbookMessage[];
  total: number;
  storageMode: 'd1' | 'unconfigured';
  adminDeleteEnabled: boolean;
}

export interface GuestbookCreateRequest {
  authorName: string;
  affiliation?: string;
  category: GuestbookCategory;
  content: string;
  /** Honeypot field for basic anti-bot protection; must remain empty for valid submissions. */
  website?: string;
}

export interface GuestbookCreateResponse {
  item: GuestbookMessage;
}

export interface GuestbookDeleteResponse {
  deletedId: string;
}

// ============================================================================
// SafeAgent 2.0 — Phase 1: Standardized Hazards, Official Laws, Rules & Datasets
// ============================================================================

export type ReviewStatus = 'pending' | 'approved' | 'rejected';

export type LawEffectiveStatus = 'effective' | 'not_yet_effective' | 'unknown';

export type DatasetSourceType = 'public_case' | 'synthetic_ai';

export type DatasetSplit = 'training' | 'validation' | 'test';

export const STANDARD_HAZARDS = [
  {
    id: 'HAZ-01',
    name: '高處墜落',
    aliases: ['墜落', '滾落', '墜落、滾落', '高架墜落', '屋頂踏穿', '高處墜落'],
  },
  {
    id: 'HAZ-02',
    name: '物體飛落',
    aliases: ['物體飛落', '飛落', '掉落物', '工具掉落', '飛散'],
  },
  {
    id: 'HAZ-03',
    name: '感電',
    aliases: ['感電', '觸電', '漏電', '電弧', '活線接觸'],
  },
  {
    id: 'HAZ-04',
    name: '捲夾及機械危害',
    aliases: ['被夾、被捲', '被夾', '被捲', '捲夾', '機械危害', '切割擦傷'],
  },
  {
    id: 'HAZ-05',
    name: '火災爆炸',
    aliases: ['火災與爆炸', '火災', '爆炸', '閃燃', '粉塵爆炸', '自燃'],
  },
  {
    id: 'HAZ-06',
    name: '化學品暴露',
    aliases: ['有害物接觸', '化學品暴露', '腐蝕', '酸鹼噴濺', '毒氣吸入', '有機溶劑中毒'],
  },
  {
    id: 'HAZ-07',
    name: '缺氧',
    aliases: ['缺氧窒息', '缺氧', '局限空間缺氧', '窒息'],
  },
  {
    id: 'HAZ-08',
    name: '倒塌崩塌',
    aliases: ['物體倒塌、崩塌', '倒塌', '崩塌', '施工架倒塌', '開挖崩塌'],
  },
  {
    id: 'HAZ-09',
    name: '車輛與吊掛危害',
    aliases: ['車輛撞擊', '吊掛危害', '堆高機', '起重機', '吊掛物掉落', '車輛與吊掛危害'],
  },
  {
    id: 'HAZ-10',
    name: '滑倒及絆倒',
    aliases: ['跌倒', '滑倒', '絆倒', '滑倒及絆倒', '油水濕滑'],
  },
] as const;

export type StandardHazardId = (typeof STANDARD_HAZARDS)[number]['id'];
export type StandardHazardName = (typeof STANDARD_HAZARDS)[number]['name'];

export const STANDARD_WORK_TYPES = [
  '高處與屋頂作業',
  '營造施工架與開挖作業',
  '機械設備維修保養',
  '電氣設備檢修與配電作業',
  '化學品與特殊氣體處置',
  '局限空間與儲槽作業',
  '吊掛搬運與廠區車輛作業',
  '無人機空拍與智慧巡檢',
  '一般廠區與承攬共同作業',
] as const;

export type StandardWorkType = (typeof STANDARD_WORK_TYPES)[number];

export interface OfficialLawVersion {
  versionId: string;
  amendedDate: string;
  effectiveDate: string | null;
  effectiveStatus: LawEffectiveStatus;
  effectiveNote: string;
  isLatest: boolean;
  articleCount: number;
  contentHash: string;
}

export interface OfficialLawArticle {
  id: string;
  pcode: string;
  lawName: string;
  versionId: string;
  chapter: string;
  articleNo: string;
  articleNoNormalized: string;
  content: string;
  amendedDate: string;
  effectiveDate: string | null;
  effectiveStatus: LawEffectiveStatus;
  effectiveNote: string;
  sourceUrl: string;
  importedAt: string;
  reviewStatus: ReviewStatus;
  contentHash: string;
}

export interface OfficialLawDocument {
  schemaVersion: string;
  pcode: string;
  lawName: string;
  lawCategory: string;
  source: {
    datasetName: string;
    officialUrl: string;
    openDataUrls: string[];
    importedAt: string;
    importMethod: 'official_xml' | 'official_zip' | 'local_xml';
  };
  reviewStatus: ReviewStatus;
  versions: OfficialLawVersion[];
  articles: OfficialLawArticle[];
}

export interface OfficialLawSummary {
  pcode: string;
  lawName: string;
  lawCategory: string;
  latestVersionId: string;
  latestAmendedDate: string;
  effectiveStatus: LawEffectiveStatus;
  articleCount: number;
  officialUrl: string;
  importedAt: string;
  reviewStatus: ReviewStatus;
}

export interface OfficialLawsListResponse {
  items: OfficialLawSummary[];
  total: number;
}

export interface OfficialLawArticlesResponse {
  law: OfficialLawSummary;
  versions: OfficialLawVersion[];
  items: OfficialLawArticle[];
  total: number;
}

export interface HazardRelationItem {
  id: string;
  workType: StandardWorkType;
  equipmentOrTask: string[];
  hazardIds: StandardHazardId[];
  relatedLawArticleIds: string[];
  missingInfoChecklist: string[];
  source: {
    title: string;
    officialUrl: string;
    version: string;
    updatedAt: string;
  };
  reviewStatus: ReviewStatus;
}

export interface SafetyRuleItem {
  id: string;
  title: string;
  workTypes: StandardWorkType[];
  hazardIds: StandardHazardId[];
  triggerConditions: string[];
  mandatoryChecks: string[];
  requiredLawArticleIds: string[];
  severityGuidance: string;
  source: {
    title: string;
    officialUrl: string;
    version: string;
    updatedAt: string;
  };
  reviewStatus: ReviewStatus;
}

export interface DatasetRecord {
  id: string;
  caseGroupId?: string;
  title: string;
  workType: StandardWorkType;
  scenarioText: string;
  hazardIds: StandardHazardId[];
  missingInfo: string[];
  verifiedLawArticleIds: string[];
  dataSourceType: DatasetSourceType;
  split: DatasetSplit;
  reviewStatus: ReviewStatus;
  reviewerNote: string;
  source: {
    title: string;
    officialUrl: string;
    version: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface DatasetDistributionStats {
  total: number;
  byHazard: Array<{
    hazardId: StandardHazardId;
    hazardName: StandardHazardName;
    total: number;
    approved: number;
  }>;
  byReviewStatus: Record<ReviewStatus, number>;
  bySplit: Record<DatasetSplit, number>;
  bySourceType: Record<DatasetSourceType, number>;
}

export interface DatasetListResponse {
  items: DatasetRecord[];
  stats: DatasetDistributionStats;
  storageNotice: string;
}

export interface DatasetSuggestRequest {
  workType: StandardWorkType;
  topicHint?: string;
  focusHazardIds?: StandardHazardId[];
}

export interface DatasetSuggestResponse {
  candidate: DatasetRecord;
  model: string;
  notice: string;
}

// ============================================================================
// SafeAgent 2.0 — Phase 2: Multi-Label ML Hazard Model & Hybrid AI
// ============================================================================

export type MlModelReadinessStatus =
  | 'unavailable'
  | 'not_trained'
  | 'dev_only_insufficient_data'
  | 'ready';

export type MlUncertaintyStatus =
  | 'unavailable'
  | 'high_uncertainty_dev_model'
  | 'uncertain'
  | 'confident';

export interface MlModelStatusResponse {
  serviceAvailable: boolean;
  modelLoaded: boolean;
  readinessStatus: MlModelReadinessStatus;
  modelVersion: string | null;
  datasetVersion: string | null;
  trainedAt: string | null;
  randomSeed: number | null;
  approvedSamplesCount: number;
  activeLabelCount: number;
  totalLabelCount: number;
  threshold: number;
  warningMessage: string;
}

export interface MlDatasetStatsResponse {
  datasetVersion: string;
  totalRecords: number;
  approvedRecords: number;
  pendingRecords: number;
  rejectedRecords: number;
  bySourceType: {
    public_case: number;
    synthetic_ai: number;
  };
  bySplit: {
    training: number;
    validation: number;
    test: number;
  };
  byHazardApproved: Array<{
    hazardId: StandardHazardId;
    hazardName: StandardHazardName;
    count: number;
  }>;
  uniqueCaseGroups: number;
  dataLeakageCheckPassed: boolean;
  readinessStatus: MlModelReadinessStatus;
  readinessNote: string;
}

export interface MlHazardPredictionItem {
  hazardId: StandardHazardId;
  hazardName: StandardHazardName;
  classificationScore: number;
  predicted: boolean;
  trainedSupportCount: number;
  isCriticalHazard: boolean;
}

export interface MlPredictResponse {
  serviceAvailable: boolean;
  modelVersion: string | null;
  datasetVersion: string | null;
  readinessStatus: MlModelReadinessStatus;
  uncertaintyStatus: MlUncertaintyStatus;
  threshold: number;
  predictions: MlHazardPredictionItem[];
  predictedHazardIds: StandardHazardId[];
  scoreInterpretationNotice: string;
  warningMessage?: string;
}

export interface HybridRuleEngineResult {
  matchedRelationsCount: number;
  matchedRulesCount: number;
  candidateHazardIds: StandardHazardId[];
  mandatoryChecks: string[];
  matchedRuleTitles: string[];
}

export interface HybridRagEvidenceItem {
  sourceType: 'official_law_article' | 'knowledge_article' | 'accident_case' | 'reference_pdf';
  title: string;
  detail: string;
  officialUrl: string;
  updatedAt: string;
}

export interface HybridDiscrepancyItem {
  hazardId: StandardHazardId;
  hazardName: StandardHazardName;
  detectedBy: 'ml_only' | 'rule_only';
  isCriticalHazard: boolean;
  mlScore: number | null;
  reason: string;
  actionRequired: string;
}

export interface HybridHumanReviewStatus {
  status: 'pending_human_review' | 'reviewed';
  riskScoringMode: 'manual_confirmation_required';
  notice: string;
}

export interface HybridAnalysisBreakdown {
  mlModelStatus: {
    serviceAvailable: boolean;
    readinessStatus: MlModelReadinessStatus;
    modelVersion: string | null;
    datasetVersion: string | null;
    uncertaintyStatus: MlUncertaintyStatus;
    message: string;
  };
  mlClassificationResult: MlHazardPredictionItem[];
  mlScoreInterpretationNotice: string;
  ruleEngineResult: HybridRuleEngineResult;
  ragEvidence: HybridRagEvidenceItem[];
  discrepancies: HybridDiscrepancyItem[];
  humanReviewStatus: HybridHumanReviewStatus;
}

export type ResearchMethodKey =
  | 'baseline_a_llm_only'
  | 'baseline_b_llm_rag'
  | 'baseline_c_ml_classifier'
  | 'proposed_hybrid_ai';

export interface ResearchPerHazardMetric {
  hazardId: StandardHazardId;
  hazardName: StandardHazardName;
  support: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

export interface ResearchMethodEvaluationResult {
  methodKey: ResearchMethodKey;
  methodName: string;
  description: string;
  executionStatus: 'executed' | 'not_run' | 'unavailable';
  executedAt: string | null;
  sampleCount: number;
  precision: number | null;
  recall: number | null;
  microF1: number | null;
  macroF1: number | null;
  criticalHazardMissRate: number | null;
  regulationCitationAccuracy: number | null;
  avgExecutionTimeMs: number | null;
  perHazardMetrics: ResearchPerHazardMetric[];
  notes: string[];
}

export interface ResearchComparisonReport {
  reportVersion: string;
  generatedAt: string | null;
  datasetVersion: string;
  evaluationSplit: string;
  evaluatedSampleCount: number;
  readinessWarning: string;
  methods: ResearchMethodEvaluationResult[];
}

export * from './risk-matrix';
export * from './mermaid';
