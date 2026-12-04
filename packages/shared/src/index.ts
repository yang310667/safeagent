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

export interface AgentChatRequest {
  message: string;
  conversationId: string | null;
  customKnowledge?: KnowledgeArticle[];
}

export interface IdentifiedHazardItem {
  hazardType: string;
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
  preliminaryReportMarkdown?: string;
}

export interface AgentChatResponse {
  conversationId: string;
  reply: string;
  model: string;
  analysis: AgentStructuredAnalysis;
  toolTraces: AgentToolTraceItem[];
  referenceSources: ReferenceSourceItem[];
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

export type StudyPurposeOption =
  | '證照考試準備'
  | '學校課程複習'
  | '工作專業知識'
  | '初學者入門'
  | '考前快速複習'
  | '其他自訂目標';

export type StudyDepthOption = '精簡版' | '標準版' | '詳細版' | '完整考試版';

export type StudyPresentationOption =
  | '重點比較表'
  | '流程圖'
  | '階層關係圖'
  | '數字必背表'
  | '知識卡片'
  | '實際案例'
  | '翻面記憶卡'
  | '模擬選擇題'
  | '是非題'
  | '情境題';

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
  examMode: boolean;
  printFriendly: boolean;
  pageCitations: boolean;
}

export interface StudyLabPreferences {
  purpose: StudyPurposeOption;
  certificationName: string;
  examType: string;
  depth: StudyDepthOption;
  presentations: StudyPresentationOption[];
  learnerLevel: LearnerLevelOption;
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
  tableCandidates: string[];
  diagramCandidates: string[];
  quizCandidates: string[];
  numericRuleCandidates: string[];
  rawTextWithPageMarkers: string;
}

export interface StudyMandatoryNumberRow {
  numberValue: string;
  unit: string;
  context: string;
  regulationOrCondition: string;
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

export interface StudyExamModuleItem {
  id: string;
  moduleCode: string;
  moduleName: string;
  title: string;
  priorityStars: 1 | 2 | 3;
  summary: string;
  keyPoints: string[];
  conditionOrException?: string;
  commonConfusion?: string;
  memoryHook?: string;
  pdfPage: string;
  sourceTag: '教材原文' | '白話解析與口訣';
}

export interface StudyGuideStructurePayload {
  title: string;
  category: KnowledgeCategory;
  overview: string;
  comparisonTables?: StudyComparisonTable[];
  diagrams?: StudyVisualDiagram[];
  sections: StudyGuideSection[];
  flashcards: StudyFlashcard[];
  mnemonics: string[];
  mandatoryNumbers?: StudyMandatoryNumberRow[];
  quizQuestions?: StudyQuizQuestion[];
  examModules?: StudyExamModuleItem[];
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

export type KnowledgeCategory =
  | '職安基礎'
  | '職業安全衛生法規'
  | '危害辨識'
  | '風險評估'
  | '製程安全'
  | '機械安全'
  | '電氣安全'
  | '高處作業'
  | '化學品安全'
  | '智慧工安';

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

export * from './risk-matrix';
