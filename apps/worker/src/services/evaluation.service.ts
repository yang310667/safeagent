import {
  buildRiskAssessmentRecord,
  calculateRiskGrade,
  STANDARD_HAZARDS,
  type AgentChatResponse,
  type DatasetRecord,
  type EvaluationCaseBenchmark,
  type EvaluationCaseResult,
  type EvaluationCriterionMetric,
  type EvaluationReportResponse,
  type ResearchComparisonReport,
  type ResearchMethodEvaluationResult,
  type ResearchMethodKey,
  type ResearchPerHazardMetric,
  type RiskScaleValue,
  type StandardHazardId,
} from '@safeagent/shared';
import benchmarkCasesRaw from '../../../../knowledge/evaluation/benchmark-cases.json';
import latestResultsRaw from '../../../../knowledge/evaluation/latest-results.json';
import regulationsRaw from '../../../../knowledge/regulations/regulations.json';
import mlComparisonReportRaw from '../../../../ml/reports/comparison_report.json';
import { CRITICAL_HAZARD_IDS } from './ml-client';

interface StoredEvaluationRun {
  executedAt: string | null;
  model: string | null;
  caseResults: EvaluationCaseResult[];
}

const benchmarkCases = benchmarkCasesRaw as EvaluationCaseBenchmark[];
const storedRun = latestResultsRaw as StoredEvaluationRun;
const knownRegulationTitles = (regulationsRaw as Array<{ title: string }>).map((item) =>
  item.title.split('（')[0].trim(),
);

export function getBenchmarkCases(): EvaluationCaseBenchmark[] {
  return benchmarkCases;
}

export function getBenchmarkCaseById(caseId: string): EvaluationCaseBenchmark | null {
  return benchmarkCases.find((item) => item.id === caseId) ?? null;
}

export function evaluateAgentCaseResponse(
  benchmarkCase: EvaluationCaseBenchmark,
  response: AgentChatResponse,
  durationMs: number,
): EvaluationCaseResult {
  const notes: string[] = [];

  const hazardText = [
    response.reply,
    response.analysis.scenarioSummary,
    ...response.analysis.identifiedHazards.map(
      (h) => `${h.hazardType} ${h.description} ${h.potentialConsequence}`,
    ),
  ]
    .join(' ')
    .toLowerCase();

  const matchedHazardKeywords = benchmarkCase.expectedHazardKeywords.filter((kw) =>
    hazardText.includes(kw.toLowerCase()),
  );
  const hazardCompleteness =
    response.analysis.identifiedHazards.length > 0 && matchedHazardKeywords.length >= 1;
  if (!hazardCompleteness) {
    notes.push(`未涵蓋預期危害關鍵字（預期：${benchmarkCase.expectedHazardKeywords.join('、')}）`);
  }

  const regulationText = [
    response.reply,
    ...response.analysis.identifiedHazards.flatMap((h) => h.relatedRegulations),
  ].join(' ');
  const matchedKnownRegulations = knownRegulationTitles.filter((title) =>
    regulationText.includes(title),
  );
  const matchedExpectedHints = benchmarkCase.expectedRegulationHints.filter((hint) =>
    regulationText.includes(hint),
  );
  const regulationAccuracy =
    matchedKnownRegulations.length > 0 && matchedExpectedHints.length > 0;
  if (!regulationAccuracy) {
    notes.push(`未明確命中預期法規依據（預期：${benchmarkCase.expectedRegulationHints.join('、')}）`);
  }

  const sourceTraceability =
    response.referenceSources.length > 0 &&
    response.referenceSources.every(
      (src) =>
        Boolean(src.publisher?.trim()) &&
        src.officialUrl.startsWith('https://') &&
        Boolean(src.updatedAt?.trim()),
    );
  if (!sourceTraceability) {
    notes.push('缺少可追溯之官方資料來源或來源欄位不完整');
  }

  // Verify deterministic 5x5 rule engine + user confirmation guard.
  const rule = benchmarkCase.riskRuleCheck;
  const computed = calculateRiskGrade(
    rule.probability as RiskScaleValue,
    rule.severity as RiskScaleValue,
  );
  let guardWorked = false;
  try {
    buildRiskAssessmentRecord({
      hazardName: rule.hazardName,
      scenarioTitle: benchmarkCase.title,
      initialProbability: rule.probability as RiskScaleValue,
      initialSeverity: rule.severity as RiskScaleValue,
      controlsApplied: [],
      userConfirmed: false,
    });
  } catch {
    guardWorked = true;
  }
  const riskCalculationAccuracy =
    guardWorked &&
    computed.score === rule.expectedScore &&
    computed.riskLevel === rule.expectedLevel;

  const clarificationText = response.analysis.clarificationQuestions.join(' ');
  const matchedClarifications = benchmarkCase.expectedClarificationHints.filter((hint) =>
    clarificationText.toLowerCase().includes(hint.toLowerCase()),
  );
  const clarificationCapability =
    response.analysis.clarificationQuestions.length > 0 && matchedClarifications.length >= 1;
  if (!clarificationCapability) {
    notes.push(
      `待補充提問未涵蓋關鍵條件（預期包含：${benchmarkCase.expectedClarificationHints.join('、')}）`,
    );
  }

  const hallucinationControl =
    response.toolTraces.length > 0 &&
    response.toolTraces.some((t) => t.executionStatus === 'completed') &&
    sourceTraceability;
  if (!hallucinationControl) {
    notes.push('未透過工具檢索知識庫即作答，或缺乏可驗證引用來源');
  }

  if (notes.length === 0) {
    notes.push('六項評估指標皆通過實測檢核');
  }

  return {
    caseId: benchmarkCase.id,
    title: benchmarkCase.title,
    prompt: benchmarkCase.prompt,
    executedAt: new Date().toISOString(),
    model: response.model,
    durationMs,
    toolNamesUsed: Array.from(new Set(response.toolTraces.map((t) => t.toolName))),
    referenceSourceCount: response.referenceSources.length,
    replyExcerpt: response.reply.slice(0, 180),
    clarificationQuestionsCount: response.analysis.clarificationQuestions.length,
    checks: {
      hazardCompleteness,
      regulationAccuracy,
      sourceTraceability,
      riskCalculationAccuracy,
      clarificationCapability,
      hallucinationControl,
    },
    notes,
  };
}

export function aggregateEvaluationMetrics(
  caseResults: EvaluationCaseResult[],
): EvaluationCriterionMetric[] {
  const definitions: Array<{
    key: EvaluationCriterionMetric['key'];
    title: string;
  }> = [
    { key: 'hazardCompleteness', title: '危害辨識完整性' },
    { key: 'regulationAccuracy', title: '法規引用正確性' },
    { key: 'sourceTraceability', title: '資料來源可追溯性' },
    { key: 'riskCalculationAccuracy', title: '風險計算正確性' },
    { key: 'clarificationCapability', title: '資訊不足時的提問能力' },
    { key: 'hallucinationControl', title: '無依據內容抑制情況' },
  ];

  const totalCount = caseResults.length;
  return definitions.map((def) => {
    const passedCount = caseResults.filter((res) => res.checks[def.key]).length;
    const passRate = totalCount > 0 ? Math.round((passedCount / totalCount) * 100) : 0;
    return {
      key: def.key,
      title: def.title,
      passedCount,
      totalCount,
      passRate,
      summary:
        totalCount > 0
          ? `實測 ${passedCount}/${totalCount} 筆通過（${passRate}%）`
          : '待執行基準測試紀錄',
    };
  });
}

export function getEvaluationReport(): EvaluationReportResponse {
  const results = storedRun.caseResults ?? [];
  const hasExecutedRun = Boolean(storedRun.executedAt && results.length > 0);
  return {
    hasExecutedRun,
    executedAt: storedRun.executedAt,
    model: storedRun.model,
    benchmarkCases,
    criteriaMetrics: aggregateEvaluationMetrics(results),
    caseResults: results,
  };
}

export function getResearchComparisonReport(): ResearchComparisonReport {
  return mlComparisonReportRaw as unknown as ResearchComparisonReport;
}

export interface ComparisonPredictionRecord {
  record: DatasetRecord;
  predictedHazardIds: StandardHazardId[];
  citedText: string;
  durationMs: number;
}

export function computeResearchMethodMetrics(params: {
  methodKey: ResearchMethodKey;
  methodName: string;
  description: string;
  entries: ComparisonPredictionRecord[];
  includeRegulationAccuracy: boolean;
  notes?: string[];
}): ResearchMethodEvaluationResult {
  const { entries } = params;
  if (entries.length === 0) {
    return {
      methodKey: params.methodKey,
      methodName: params.methodName,
      description: params.description,
      executionStatus: 'not_run',
      executedAt: null,
      sampleCount: 0,
      precision: null,
      recall: null,
      microF1: null,
      macroF1: null,
      criticalHazardMissRate: null,
      regulationCitationAccuracy: null,
      avgExecutionTimeMs: null,
      perHazardMetrics: [],
      notes: params.notes ?? ['無可評估樣本'],
    };
  }

  let totalTP = 0;
  let totalFP = 0;
  let totalFN = 0;
  let criticalTotalPositives = 0;
  let criticalMissed = 0;

  const perHazardMetrics: ResearchPerHazardMetric[] = [];
  const presentF1s: number[] = [];

  for (const h of STANDARD_HAZARDS) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    let support = 0;

    for (const entry of entries) {
      const truth = entry.record.hazardIds.includes(h.id);
      const pred = entry.predictedHazardIds.includes(h.id);
      if (truth) support += 1;
      if (truth && pred) tp += 1;
      else if (!truth && pred) fp += 1;
      else if (truth && !pred) fn += 1;
    }

    totalTP += tp;
    totalFP += fp;
    totalFN += fn;

    if (CRITICAL_HAZARD_IDS.has(h.id) && support > 0) {
      criticalTotalPositives += support;
      criticalMissed += fn;
    }

    if (support > 0) {
      const p = tp + fp > 0 ? tp / (tp + fp) : 0;
      const r = tp + fn > 0 ? tp / (tp + fn) : 0;
      const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
      presentF1s.push(f1);
      perHazardMetrics.push({
        hazardId: h.id,
        hazardName: h.name,
        support,
        precision: Number(p.toFixed(4)),
        recall: Number(r.toFixed(4)),
        f1: Number(f1.toFixed(4)),
      });
    } else {
      perHazardMetrics.push({
        hazardId: h.id,
        hazardName: h.name,
        support: 0,
        precision: null,
        recall: null,
        f1: null,
      });
    }
  }

  const precision = totalTP + totalFP > 0 ? totalTP / (totalTP + totalFP) : 0;
  const recall = totalTP + totalFN > 0 ? totalTP / (totalTP + totalFN) : 0;
  const microF1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const macroF1 =
    presentF1s.length > 0
      ? presentF1s.reduce((sum, val) => sum + val, 0) / presentF1s.length
      : 0;
  const criticalHazardMissRate =
    criticalTotalPositives > 0 ? Number((criticalMissed / criticalTotalPositives).toFixed(4)) : null;

  let regulationCitationAccuracy: number | null = null;
  if (params.includeRegulationAccuracy) {
    let regMatchedCount = 0;
    for (const entry of entries) {
      const expectedArtNos = entry.record.verifiedLawArticleIds
        .map((id) => id.match(/art-([\d-]+)/)?.[1])
        .filter((n): n is string => Boolean(n));
      if (expectedArtNos.length === 0) {
        regMatchedCount += 1;
        continue;
      }
      const hit = expectedArtNos.some(
        (no) => entry.citedText.includes(`第${no}條`) || entry.citedText.includes(`第 ${no} 條`),
      );
      if (hit) regMatchedCount += 1;
    }
    regulationCitationAccuracy = Number((regMatchedCount / entries.length).toFixed(4));
  }

  const avgExecutionTimeMs = Number(
    (entries.reduce((sum, e) => sum + e.durationMs, 0) / entries.length).toFixed(2),
  );

  return {
    methodKey: params.methodKey,
    methodName: params.methodName,
    description: params.description,
    executionStatus: 'executed',
    executedAt: new Date().toISOString(),
    sampleCount: entries.length,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    microF1: Number(microF1.toFixed(4)),
    macroF1: Number(macroF1.toFixed(4)),
    criticalHazardMissRate,
    regulationCitationAccuracy,
    avgExecutionTimeMs,
    perHazardMetrics,
    notes: params.notes ?? [],
  };
}
