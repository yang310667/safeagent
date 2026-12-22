import type {
  AccidentCaseItem,
  AccidentCaseSearchResponse,
  AgentChatResponse,
  ApiErrorResponse,
  ConfigResponse,
  EvaluationCaseResult,
  EvaluationReportResponse,
  GuestbookCreateResponse,
  GuestbookDeleteResponse,
  GuestbookListResponse,
  HazardCatalogResponse,
  HealthResponse,
  KnowledgeArticle,
  KnowledgeSearchResponse,
  LearningPlanResponse,
  PreliminarySafetyReport,
  RiskAssessmentRecord,
} from '@safeagent/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/index';
import { executeSafetyTool } from '../src/tools/safety-tools';

const defaultEnv = {
  APP_VERSION: '0.1.0',
  AGENT_ENABLED: 'false',
  ALLOWED_ORIGINS: 'http://localhost:5173,https://example.github.io',
  OPENAI_API_KEY: 'sk-test-secret-should-never-appear',
};

describe('SafeAgent Worker API', () => {
  const app = createApp();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('GET /api/health returns service status and ISO-8601 timestamp', async () => {
    const res = await app.request('/api/health', { method: 'GET' }, defaultEnv);
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Request-Id')).toBeTruthy();

    const data = (await res.json()) as HealthResponse;
    expect(data.status).toBe('ok');
    expect(data.service).toBe('safeagent-worker');
    expect(data.version).toBe('0.1.0');
    expect(Number.isNaN(Date.parse(data.timestamp))).toBe(false);
  });

  it('GET /api/config returns public feature flags without exposing secrets', async () => {
    const res = await app.request('/api/config', { method: 'GET' }, defaultEnv);
    expect(res.status).toBe(200);

    const rawText = await res.text();
    expect(rawText).not.toContain('sk-test-secret');
    expect(rawText).not.toContain('OPENAI_API_KEY');

    const data = JSON.parse(rawText) as ConfigResponse;
    expect(data).toEqual({
      agentEnabled: false,
      demoEnabled: false,
      knowledgeBaseEnabled: true,
      version: '0.1.0',
    });
  });

  it('GET /api/knowledge returns verified entries with source traceability and supports filtering', async () => {
    const res = await app.request('/api/knowledge', { method: 'GET' }, defaultEnv);
    expect(res.status).toBe(200);

    const data = (await res.json()) as KnowledgeSearchResponse;
    expect(data.total).toBeGreaterThanOrEqual(10);
    expect(data.items.length).toBe(data.total);
    for (const item of data.items) {
      expect(item.source.publisher).toBeTruthy();
      expect(item.source.officialUrl).toMatch(/^https:\/\//);
      expect(item.source.updatedAt).toBeTruthy();
    }

    const filteredRes = await app.request(
      '/api/knowledge?q=第57條&category=機械安全&type=regulation',
      { method: 'GET' },
      defaultEnv,
    );
    expect(filteredRes.status).toBe(200);
    const filteredData = (await filteredRes.json()) as KnowledgeSearchResponse;
    expect(filteredData.total).toBe(1);
    expect(filteredData.items[0].id).toBe('reg-osh-facilities-mechanical-electrical');
  });

  it('GET /api/knowledge/:id returns detail or unified 404 JSON', async () => {
    const okRes = await app.request('/api/knowledge/reg-osh-act-overview', { method: 'GET' }, defaultEnv);
    expect(okRes.status).toBe(200);
    const article = (await okRes.json()) as KnowledgeArticle;
    expect(article.id).toBe('reg-osh-act-overview');

    const notFoundRes = await app.request('/api/knowledge/does-not-exist', { method: 'GET' }, defaultEnv);
    expect(notFoundRes.status).toBe(404);
    const err = (await notFoundRes.json()) as ApiErrorResponse;
    expect(err.error.code).toBe('KNOWLEDGE_NOT_FOUND');
    expect(err.requestId).toBeTruthy();
  });

  it('GET /api/hazards returns structured hazard catalog', async () => {
    const res = await app.request('/api/hazards?category=高處作業', { method: 'GET' }, defaultEnv);
    expect(res.status).toBe(200);
    const data = (await res.json()) as HazardCatalogResponse;
    expect(data.total).toBe(1);
    expect(data.items[0].hazardType).toBe('墜落、滾落');
  });

  it('GET /api/accident-cases returns public OSHA cases and supports industry/hazard/query filters', async () => {
    const res = await app.request('/api/accident-cases', { method: 'GET' }, defaultEnv);
    expect(res.status).toBe(200);
    const data = (await res.json()) as AccidentCaseSearchResponse;
    expect(data.total).toBe(6);
    for (const item of data.items) {
      expect(item.source.publisher).toBe('勞動部職業安全衛生署');
      expect(item.source.officialUrl).toMatch(/^https:\/\//);
      expect(item.causes.direct.length).toBeGreaterThan(0);
      expect(item.preventiveMeasures.length).toBeGreaterThan(0);
    }

    const filteredRes = await app.request(
      '/api/accident-cases?industry=化學工業&hazardType=有害物接觸&q=氯氣',
      { method: 'GET' },
      defaultEnv,
    );
    expect(filteredRes.status).toBe(200);
    const filtered = (await filteredRes.json()) as AccidentCaseSearchResponse;
    expect(filtered.total).toBe(1);
    expect(filtered.items[0].id).toBe('case-chemical-piping-misconnection');

    const detailRes = await app.request(
      '/api/accident-cases/case-roof-skylight-fall',
      { method: 'GET' },
      defaultEnv,
    );
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as AccidentCaseItem;
    expect(detail.medium).toContain('採光罩');

    const notFoundRes = await app.request('/api/accident-cases/missing', { method: 'GET' }, defaultEnv);
    expect(notFoundRes.status).toBe(404);
    const err = (await notFoundRes.json()) as ApiErrorResponse;
    expect(err.error.code).toBe('ACCIDENT_CASE_NOT_FOUND');
  });

  it('POST /api/agent/chat returns HTTP 503 AGENT_DISABLED when AGENT_ENABLED is false', async () => {
    const res = await app.request(
      '/api/agent/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: '請協助分析排氣風車維修作業的潛在危害',
          conversationId: null,
        }),
      },
      defaultEnv,
    );

    expect(res.status).toBe(503);
    const data = (await res.json()) as ApiErrorResponse;
    expect(data.error.code).toBe('AGENT_DISABLED');
    expect(data.requestId).toBeTruthy();
  });

  it('POST /api/agent/chat returns HTTP 503 AGENT_NOT_CONFIGURED when OPENAI_API_KEY is missing', async () => {
    const res = await app.request(
      '/api/agent/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: '請協助分析排氣風車維修作業的潛在危害',
          conversationId: null,
        }),
      },
      {
        ...defaultEnv,
        AGENT_ENABLED: 'true',
        OPENAI_API_KEY: '',
      },
    );

    expect(res.status).toBe(503);
    const data = (await res.json()) as ApiErrorResponse;
    expect(data.error.code).toBe('AGENT_NOT_CONFIGURED');
  });

  it('POST /api/agent/chat runs OpenAI Responses API tool calling loop and returns structured analysis without exposing secrets', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'resp_round_1',
            model: 'gpt-4.1-mini',
            output: [
              {
                type: 'function_call',
                call_id: 'call_kb_1',
                name: 'search_safety_knowledge',
                arguments: JSON.stringify({ query: '第57條' }),
              },
              {
                type: 'function_call',
                call_id: 'call_haz_1',
                name: 'identify_hazards',
                arguments: JSON.stringify({ query: '墜落' }),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'resp_round_2',
            model: 'gpt-4.1-mini',
            output_text: JSON.stringify({
              reply: '已檢索機械安全與高處防墜規定，建議作業前先執行停機上鎖與防墜措施。',
              scenarioSummary: '廠區頂樓排氣風車維修涉及高處作業與旋轉機械維修。',
              identifiedHazards: [
                {
                  hazardType: '墜落、滾落',
                  description: '頂樓邊緣或採光罩周邊作業具墜落風險。',
                  potentialConsequence: '人員自高處墜落造成重傷或死亡。',
                  recommendedControls: ['設置護欄或安全母索', '佩戴全身背負式安全帶'],
                  relatedRegulations: ['職業安全衛生設施規則第224條、第281條'],
                },
              ],
              clarificationQuestions: ['作業高度是否達 2 公尺以上？', '主電源是否已完成 LOTO 上鎖掛牌？'],
              recommendedActions: ['切斷總電源並上鎖掛牌（第57條）', '架設安全母索並使用安全帶'],
              limitationsNotice: '本結果僅供研究與學習輔助參考，非正式作業安全許可。',
            }),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', mockFetch);

    const enabledEnv = {
      ...defaultEnv,
      AGENT_ENABLED: 'true',
      OPENAI_MODEL: 'gpt-4.1-mini',
    };

    const configRes = await app.request('/api/config', { method: 'GET' }, enabledEnv);
    const configData = (await configRes.json()) as ConfigResponse;
    expect(configData.agentEnabled).toBe(true);

    const chatRes = await app.request(
      '/api/agent/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: '廠區頂樓排氣風車維修作業',
          conversationId: 'resp_prev_0',
        }),
      },
      enabledEnv,
    );

    expect(chatRes.status).toBe(200);
    const rawText = await chatRes.text();
    expect(rawText).not.toContain('sk-test-secret');

    const chatData = JSON.parse(rawText) as AgentChatResponse;
    expect(chatData.conversationId).toBe('resp_round_2');
    expect(chatData.model).toBe('gpt-4.1-mini');
    expect(chatData.toolTraces).toHaveLength(2);
    expect(chatData.toolTraces[0].toolName).toBe('search_safety_knowledge');
    expect(chatData.toolTraces[1].toolName).toBe('identify_hazards');
    expect(chatData.referenceSources.length).toBeGreaterThan(0);
    expect(chatData.analysis.clarificationQuestions).toHaveLength(2);

    const firstCallInit = mockFetch.mock.calls[0]?.[1] as RequestInit;
    const firstBody = JSON.parse(String(firstCallInit.body)) as Record<string, unknown>;
    expect(firstBody.previous_response_id).toBe('resp_prev_0');

    const secondCallInit = mockFetch.mock.calls[1]?.[1] as RequestInit;
    const secondBody = JSON.parse(String(secondCallInit.body)) as Record<string, unknown>;
    expect(secondBody.previous_response_id).toBe('resp_round_1');
    expect(Array.isArray(secondBody.input)).toBe(true);
  });

  it('POST /api/agent/chat validates missing message with HTTP 400', async () => {
    const res = await app.request(
      '/api/agent/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '', conversationId: null }),
      },
      defaultEnv,
    );

    expect(res.status).toBe(400);
    const data = (await res.json()) as ApiErrorResponse;
    expect(data.error.code).toBe('INVALID_REQUEST');
  });

  it('enforces CORS allowlist for allowed and disallowed origins', async () => {
    const allowedRes = await app.request(
      '/api/health',
      {
        method: 'GET',
        headers: { Origin: 'http://localhost:5173' },
      },
      defaultEnv,
    );
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');

    const githubPagesRes = await app.request(
      '/api/health',
      {
        method: 'GET',
        headers: { Origin: 'https://example.github.io' },
      },
      defaultEnv,
    );
    expect(githubPagesRes.status).toBe(200);
    expect(githubPagesRes.headers.get('Access-Control-Allow-Origin')).toBe('https://example.github.io');

    const disallowedRes = await app.request(
      '/api/health',
      {
        method: 'GET',
        headers: { Origin: 'https://evil.example.com' },
      },
      defaultEnv,
    );
    expect(disallowedRes.status).toBe(200);
    expect(disallowedRes.headers.get('Access-Control-Allow-Origin')).toBeNull();

    const preflightAllowed = await app.request(
      '/api/agent/chat',
      {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:5173' },
      },
      defaultEnv,
    );
    expect(preflightAllowed.status).toBe(204);
    expect(preflightAllowed.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');

    const preflightDisallowed = await app.request(
      '/api/agent/chat',
      {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example.com' },
      },
      defaultEnv,
    );
    expect(preflightDisallowed.status).toBe(403);
    expect(preflightDisallowed.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('returns unified 404 JSON for unknown routes', async () => {
    const res = await app.request('/api/unknown-route', { method: 'GET' }, defaultEnv);
    expect(res.status).toBe(404);
    const data = (await res.json()) as ApiErrorResponse;
    expect(data.error.code).toBe('NOT_FOUND');
    expect(data.requestId).toBeTruthy();
  });

  it('POST /api/risk/calculate enforces user confirmation and computes initial + residual 5x5 risk grades', async () => {
    const unconfirmedRes = await app.request(
      '/api/risk/calculate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hazardName: '屋頂高處墜落',
          scenarioTitle: '頂樓排氣風車維修',
          initialProbability: 4,
          initialSeverity: 5,
          controlsApplied: ['安全母索', '全身背負式安全帶'],
          userConfirmed: false,
        }),
      },
      defaultEnv,
    );
    expect(unconfirmedRes.status).toBe(400);
    const err = (await unconfirmedRes.json()) as ApiErrorResponse;
    expect(err.error.code).toBe('USER_CONFIRMATION_REQUIRED');

    const okRes = await app.request(
      '/api/risk/calculate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hazardName: '屋頂高處墜落',
          scenarioTitle: '頂樓排氣風車維修',
          initialProbability: 4,
          initialSeverity: 5,
          controlsApplied: ['鋪設防踏穿踏板', '安全母索與全身背負式安全帶'],
          residualProbability: 2,
          residualSeverity: 3,
          userConfirmed: true,
        }),
      },
      defaultEnv,
    );
    expect(okRes.status).toBe(200);
    const record = (await okRes.json()) as RiskAssessmentRecord;
    expect(record.initialRisk.score).toBe(20);
    expect(record.initialRisk.riskLevel).toBe('high');
    expect(record.residualRisk?.score).toBe(6);
    expect(record.residualRisk?.riskLevel).toBe('medium');
  });

  it('POST /api/risk/report generates structured Markdown report with PoC disclaimer', async () => {
    const res = await app.request(
      '/api/risk/report',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioTitle: '頂樓排氣風車維修',
          scenarioSummary: '高處作業搭配斷電上鎖',
          hazards: [
            {
              hazardType: '墜落、滾落',
              description: '鄰近屋頂邊緣作業',
              potentialConsequence: '高處墜落重傷',
              recommendedControls: ['安全母索', '安全帶'],
              relatedRegulations: ['職業安全衛生設施規則第281條'],
            },
          ],
          recommendedActions: ['確認風速後再作業'],
        }),
      },
      defaultEnv,
    );
    expect(res.status).toBe(200);
    const report = (await res.json()) as PreliminarySafetyReport;
    expect(report.markdownContent).toContain('# SafeAgent 初步危害辨識與風險評估報告');
    expect(report.markdownContent).toContain('不得取代合格職業安全衛生人員');
  });

  it('calculate_risk tool blocks unconfirmed scores and calculates confirmed risk deterministically', () => {
    const blocked = executeSafetyTool(
      'calculate_risk',
      JSON.stringify({
        hazardName: '感電危害',
        probability: 4,
        severity: 5,
        userConfirmedConditions: false,
      }),
      'call_unconfirmed',
    );
    expect(JSON.parse(blocked.outputJson).status).toBe('NEEDS_USER_CONFIRMATION');

    const calculated = executeSafetyTool(
      'calculate_risk',
      JSON.stringify({
        hazardName: '感電危害',
        probability: 4,
        severity: 5,
        residualProbability: 1,
        residualSeverity: 4,
        userConfirmedConditions: true,
      }),
      'call_confirmed',
    );
    const parsed = JSON.parse(calculated.outputJson);
    expect(parsed.status).toBe('CALCULATED');
    expect(parsed.initialRisk.score).toBe(20);
    expect(parsed.initialRisk.riskLevel).toBe('high');
    expect(parsed.residualRisk.score).toBe(4);
    expect(parsed.residualRisk.riskLevel).toBe('low');
  });

  it('POST /api/agent/chat/stream emits real SSE status, tool.started, tool.completed, message.delta, and message.completed events with CORS headers', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'resp_sse_1',
            model: 'gpt-4.1-mini',
            output: [
              {
                type: 'function_call',
                call_id: 'call_sse_kb',
                name: 'search_safety_knowledge',
                arguments: JSON.stringify({ query: '第57條' }),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'resp_sse_2',
            model: 'gpt-4.1-mini',
            output_text: JSON.stringify({
              reply: '已完成 SSE 工具呼叫分析。',
              scenarioSummary: '機械維修停機上鎖檢查',
              identifiedHazards: [],
              clarificationQuestions: ['是否已上鎖掛牌？'],
              recommendedActions: ['執行 LOTO'],
              limitationsNotice: '研究概念驗證用途。',
              preliminaryReportMarkdown: '',
            }),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', mockFetch);

    const res = await app.request(
      '/api/agent/chat/stream',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
        },
        body: JSON.stringify({
          message: '機械設備維修作業',
          conversationId: null,
        }),
      },
      {
        ...defaultEnv,
        AGENT_ENABLED: 'true',
      },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/event-stream');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');

    const bodyText = await res.text();
    expect(bodyText).toContain('event: agent.status');
    expect(bodyText).toContain('event: tool.started');
    expect(bodyText).toContain('event: tool.completed');
    expect(bodyText).toContain('event: message.delta');
    expect(bodyText).toContain('event: message.completed');
    expect(bodyText).not.toContain('sk-test-secret');
  });

  it('GET /api/evaluation returns benchmark suite and POST /api/evaluation/run scores an Agent turn', async () => {
    const evalRes = await app.request('/api/evaluation', { method: 'GET' }, defaultEnv);
    expect(evalRes.status).toBe(200);
    const evalData = (await evalRes.json()) as EvaluationReportResponse;
    expect(evalData.benchmarkCases).toHaveLength(5);
    expect(evalData.criteriaMetrics).toHaveLength(6);

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'resp_eval_1',
            model: 'gpt-4.1-mini',
            output: [
              {
                type: 'function_call',
                call_id: 'call_eval_kb',
                name: 'search_safety_knowledge',
                arguments: JSON.stringify({ query: '屋頂' }),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'resp_eval_2',
            model: 'gpt-4.1-mini',
            output_text: JSON.stringify({
              reply: '依職業安全衛生法及職業安全衛生設施規則，屋頂高處作業具墜落風險。',
              scenarioSummary: '頂樓排氣風車維修作業',
              identifiedHazards: [
                {
                  hazardType: '墜落、滾落',
                  description: '屋頂高處作業墜落風險',
                  potentialConsequence: '嚴重傷亡',
                  recommendedControls: ['安全母索', '全身安全帶'],
                  relatedRegulations: ['職業安全衛生法', '職業安全衛生設施規則'],
                },
              ],
              clarificationQuestions: ['作業高度是否超過 2 公尺？'],
              recommendedActions: ['確認上鎖掛牌與防墜設施'],
              limitationsNotice: 'PoC 輔助分析。',
              preliminaryReportMarkdown: '',
            }),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', mockFetch);

    const runRes = await app.request(
      '/api/evaluation/run',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caseId: 'eval-case-1-exhaust-fan' }),
      },
      { ...defaultEnv, AGENT_ENABLED: 'true' },
    );
    expect(runRes.status).toBe(200);
    const caseResult = (await runRes.json()) as EvaluationCaseResult;
    expect(caseResult.caseId).toBe('eval-case-1-exhaust-fan');
    expect(caseResult.checks.hazardCompleteness).toBe(true);
    expect(caseResult.checks.regulationAccuracy).toBe(true);
    expect(caseResult.checks.sourceTraceability).toBe(true);
    expect(caseResult.checks.riskCalculationAccuracy).toBe(true);
    expect(caseResult.checks.clarificationCapability).toBe(true);
    expect(caseResult.checks.hallucinationControl).toBe(true);
  });

  it('POST /api/agent/chat searches user-supplied customKnowledge alongside built-in knowledge', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'resp_custom_1',
            model: 'gpt-4.1-mini',
            output: [
              {
                type: 'function_call',
                call_id: 'call_custom_kb',
                name: 'search_safety_knowledge',
                arguments: JSON.stringify({ query: '有機溶劑作業指導' }),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'resp_custom_2',
            model: 'gpt-4.1-mini',
            output_text: JSON.stringify({
              reply: '已檢索您匯入的有機溶劑作業指導文件。',
              scenarioSummary: '溶劑清潔作業',
              identifiedHazards: [],
              clarificationQuestions: ['局部排氣風速是否確認？'],
              recommendedActions: ['確認局部排氣裝置運轉正常'],
              limitationsNotice: '僅供研究參考。',
              preliminaryReportMarkdown: '',
            }),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', mockFetch);

    const res = await app.request(
      '/api/agent/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: '請依我匯入的有機溶劑作業指導分析風險',
          conversationId: null,
          customKnowledge: [
            {
              id: 'custom-solvent-1',
              title: '廠區有機溶劑作業指導手冊',
              type: 'guideline',
              category: '化學品安全',
              summary: '補充有機溶劑局部排氣與防毒面具規範。',
              keyPoints: ['作業前確認局部排氣裝置正常運轉'],
              applicableScenarios: ['化學品作業'],
              contentMarkdown: '# 廠區有機溶劑作業指導手冊\n- 確認局部排氣裝置',
              keywords: ['有機溶劑作業指導'],
              source: {
                title: '廠區有機溶劑作業指導手冊',
                publisher: '廠區環安衛部門彙整',
                officialUrl: 'https://www.osha.gov.tw/',
                updatedAt: '2026-11-26',
                citationSummary: '使用者匯入文件',
              },
            },
          ],
        }),
      },
      { ...defaultEnv, AGENT_ENABLED: 'true' },
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as AgentChatResponse;
    expect(data.referenceSources.some((s) => s.title.includes('廠區有機溶劑作業指導手冊'))).toBe(
      true,
    );
  });

  it('POST /api/learning/plan validates input and generates AI study plan when enabled', async () => {
    const disabledRes = await app.request(
      '/api/learning/plan',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goal: '準備職業安全衛生管理員訓練',
          weeklyHours: 5,
          targetWeeks: 2,
          focusCategories: ['職業安全衛生法規'],
        }),
      },
      defaultEnv,
    );
    expect(disabledRes.status).toBe(503);

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'resp_plan_1',
          model: 'gpt-4.1-mini',
          output_text: JSON.stringify({
            planTitle: '職安管理員先修 2 週計畫',
            weeklySchedule: [
              {
                weekLabel: '第 1 週',
                topic: '職業安全衛生法與設施規則基礎',
                category: '職業安全衛生法規',
                objectives: ['掌握第6條與第57條重點'],
                recommendedSources: ['全國法規資料庫－職業安全衛生法（pcode=N0060001）'],
                practicePrompt: '分析輸送帶未停機清潔之危害與第57條適用重點',
                estimatedHours: 5,
              },
            ],
            studyAdvice: '建議每週搭配 Workspace 案例實作練習。',
            disclaimer: '此為 AI 建議規劃，非已完成學習紀錄。',
          }),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', mockFetch);

    const okRes = await app.request(
      '/api/learning/plan',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goal: '準備職業安全衛生管理員訓練',
          weeklyHours: 5,
          targetWeeks: 2,
          focusCategories: ['職業安全衛生法規'],
        }),
      },
      { ...defaultEnv, AGENT_ENABLED: 'true' },
    );
    expect(okRes.status).toBe(200);
    const plan = (await okRes.json()) as LearningPlanResponse;
    expect(plan.planTitle).toContain('職安管理員');
    expect(plan.weeklySchedule).toHaveLength(1);
    expect(plan.weeklySchedule[0].category).toBe('職業安全衛生法規');
  });

  it('POST /api/learning/study-guide structures uploaded text into diagrams, tables, sections, and flashcards', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'resp_guide_1',
          model: 'gpt-4.1',
          output_text: JSON.stringify({
            title: '高架作業防護記憶教材',
            category: '高處作業',
            overview: '整理高架作業 2 公尺安全門檻與防護具使用規定。',
            knowledgeUnits: [
              {
                id: 'unit-1',
                title: '高處防墜安全門檻與例外條件',
                category: 'EXCEPTION',
                secondaryTags: ['MEMORIZATION'],
                examModule: 'B_REGULATION',
                learningPriority: 3,
                oneLineSummary: '高於2公尺應防墜，採安全網者除外。',
                plainExplanation: '只要高度達2公尺以上且有墜落風險就必須防護，除非已設合格安全網。',
                keyTakeaways: ['門檻：2 公尺以上', '例外：已設安全網'],
                mustMemorize: ['2 公尺防墜門檻'],
                coreConcept: '高度 2 公尺以上高處作業有墜落之虞應設防護，但採安全網措施者除外。',
                explanation: '先判別高度是否達 2 公尺，再確認有無護欄或替代防護網。',
                definitions: ['高處作業：高度 2 公尺以上處所'],
                conditions: ['高度在 2 公尺以上'],
                exceptions: ['已設置安全網等防護措施者除外'],
                visualType: 'decision_tree',
                tableTitle: '',
                tableHeaders: [],
                tableRows: [],
                tableTakeaway: '',
                mermaidCode: 'flowchart TD\n  A["高度 >= 2 公尺"] --> B["設護欄或安全帶"]',
                diagramCaption: '高處作業防護條件判定',
                commonMistakes: ['誤以為即使設了安全網仍無例外規範差異'],
                examples: ['高架鋼構組配作業'],
                memoryTip: '2公尺看現場護欄與例外',
                sourcePages: [1],
                sourceReferences: ['high-work.docx 第 1 頁'],
                effectiveDateNotice: '',
              },
              {
                id: 'unit-bg-leak',
                title: '勞工安全衛生法歷史沿革',
                category: 'BACKGROUND',
                secondaryTags: ['METADATA'],
                examModule: 'H_APPENDIX',
                learningPriority: 1,
                coreConcept: '民國63年制定公布',
                explanation: '民國 63 年制定，民國 102 年更名。',
                definitions: [],
                conditions: [],
                exceptions: [],
                visualType: 'timeline',
                tableTitle: '',
                tableHeaders: [],
                tableRows: [],
                tableTakeaway: '',
                mermaidCode: '',
                diagramCaption: '',
                commonMistakes: [],
                examples: [],
                memoryTip: '',
                sourcePages: [1],
                sourceReferences: ['high-work.docx 第 1 頁'],
                effectiveDateNotice: '',
              },
            ],
            comparisonTables: [
              {
                id: 'tbl-1',
                title: '高處作業高度對照表',
                headers: ['作業高度', '核心防護措施', '法條'],
                rows: [['2公尺以上', '施工架或安全帶', '第281條']],
                takeaway: '2公尺是基本防墜門檻',
              },
            ],
            diagrams: [
              {
                id: 'diag-1',
                title: '高處作業判定流程',
                diagramType: 'decision_tree',
                caption: '依高度判斷防護設備',
                mermaidCode: 'flowchart TD\n  A["高度 >= 2 公尺"] --> B["架施工架或戴安全帶"]',
              },
            ],
            mandatoryNumbers: [
              {
                numberValue: '2',
                unit: '公尺',
                context: '高度 2 公尺以上作業有墜落之虞應設防護',
                regulationOrCondition: '設施規則第 281 條',
                exceptionNote: '採安全網措施者依但書規定',
                pdfPage: '第 1 頁',
              },
              {
                numberValue: '1974',
                unit: '年',
                context: '1974年首次制定公布',
                regulationOrCondition: '沿革年份測試過濾',
                exceptionNote: '',
                pdfPage: '第 1 頁',
              },
            ],
            quizQuestions: [
              {
                id: 'q-1',
                questionType: 'scenario',
                question: '於高度 2 公尺以上作業處所若未設護欄，依設施規則第281條原則應如何處置？',
                options: ['口頭提醒即可', '架設施工架或佩掛安全帶（採安全網除外）', '僅需簽到'],
                correctIndex: 1,
                explanation: '第281條規定高度 2 公尺以上須設防墜設施或安全帶。',
                wrongOptionNotes: '不要忽略安全網例外條件',
                difficulty: '中等',
                category: 'EXCEPTION',
                pdfPage: '第 1 頁',
              },
            ],
            backgroundAndMetadata: [],
            mnemonics: ['二公尺要護欄、母索配安全帶'],
            sections: [
              {
                id: 'sec-1',
                title: '第 281 條高處防護門檻',
                summary: '高度 2 公尺以上作業須設安全防護。',
                bulletPoints: ['高度在 2 公尺以上處所進行作業，有墜落之虞者，應架設施工架或使用安全帶。'],
                memoryTip: '看到高處數字先記 2 公尺與安全帶。',
                keyTerms: ['2 公尺', '第 281 條'],
              },
            ],
            flashcards: [
              {
                id: 'fc-1',
                question: '幾公尺以上高處作業有墜落之虞時須設置防墜設施或安全帶？',
                answer: '高度在 2 公尺以上處所。',
                hint: '常見基礎門檻數字',
              },
            ],
            lawVersionNotice: '以上依據提供檔案整理，請對照最新法規公告確認適用版本。',
          }),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', mockFetch);

    const res = await app.request(
      '/api/learning/study-guide',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '高架作業講義',
          sourceFileName: 'high-work.docx',
          sourceType: 'docx',
          model: 'gpt-4.1',
          stage: 'prototypes',
          rawText: '職業安全衛生設施規則第281條規定，高度在2公尺以上之高處作業應有防墜措施與安全帶。',
        }),
      },
      { ...defaultEnv, AGENT_ENABLED: 'true' },
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      title: string;
      model: string;
      generationStage: string;
      knowledgeUnits: Array<{ id: string; category: string; oneLineSummary?: string }>;
      chapterQuickReview?: { chapterSummaryOneLine: string };
      backgroundAndMetadata: Array<{ title: string }>;
      mandatoryNumbers: Array<{ numberValue: string }>;
      comparisonTables: Array<{ title: string }>;
      diagrams: Array<{ mermaidCode: string }>;
      quizQuestions: Array<{ question: string }>;
      sections: Array<{ title: string }>;
      flashcards: Array<{ question: string }>;
    };
    expect(data.title).toBe('高架作業防護記憶教材');
    expect(data.model).toBe('gpt-4.1');
    expect(data.generationStage).toBe('prototypes');
    // BACKGROUND unit was cleanly moved out of knowledgeUnits into backgroundAndMetadata!
    expect(data.knowledgeUnits).toHaveLength(1);
    expect(data.knowledgeUnits[0].category).toBe('EXCEPTION');
    expect(data.knowledgeUnits[0].oneLineSummary).toContain('2公尺');
    expect(data.chapterQuickReview?.chapterSummaryOneLine.length).toBeGreaterThan(0);
    expect(data.backgroundAndMetadata).toHaveLength(1);
    // Historical year 1974 was filtered out of mandatoryNumbers automatically!
    expect(data.mandatoryNumbers).toHaveLength(1);
    expect(data.mandatoryNumbers[0].numberValue).toBe('2');
    expect(data.comparisonTables).toHaveLength(1);
    expect(data.diagrams).toHaveLength(1);
    expect(data.quizQuestions).toHaveLength(1);
    expect(data.sections).toHaveLength(1);
    expect(data.flashcards).toHaveLength(1);
  });

  it('POST /api/learning/tutor conducts interactive study Q&A with optional table and diagram', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'resp_tutor_1',
          model: 'gpt-4.1-mini',
          output_text: JSON.stringify({
            reply: '第281條就是記得「高度2公尺以上」有墜落之虞時，一定要架施工架或使用安全帶！',
            memoryHook: '二公尺以上防墜落，施工架或安全帶不可少。',
            practiceQuestion: '請問第281條規定的高處防護門檻是多少公尺？',
            comparisonTable: {
              title: '高度門檻快速對照',
              headers: ['門檻', '對策'],
              rows: [['2公尺以上', '工作台或安全帶']],
            },
            mermaidCode: 'flowchart LR\n  A["高度>=2m"] --> B["使用安全帶"]',
          }),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', mockFetch);

    const res = await app.request(
      '/api/learning/tutor',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: '用白話解釋給我聽',
          conversationId: null,
          studyGuideContext: {
            title: '高架作業防護記憶教材',
            category: '高處作業',
            overview: '整理高架作業 2 公尺門檻。',
            mnemonics: ['二公尺安全帶'],
            sections: [
              {
                title: '第281條',
                summary: '2公尺以上高處防護',
                bulletPoints: ['高度2公尺以上應架設施工架或使用安全帶'],
                keyTerms: ['2公尺', '第281條'],
              },
            ],
          },
        }),
      },
      { ...defaultEnv, AGENT_ENABLED: 'true' },
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      conversationId: string;
      reply: string;
      memoryHook: string;
      practiceQuestion: string;
      comparisonTable?: { title: string } | null;
      mermaidCode?: string;
    };
    expect(data.conversationId).toBe('resp_tutor_1');
    expect(data.reply).toContain('2公尺');
    expect(data.comparisonTable?.title).toBe('高度門檻快速對照');
    expect(data.mermaidCode).toContain('flowchart');
  });

  it('retrieves newly added labor law, semiconductor, UAV, and risk assessment knowledge with full-text matching', async () => {
    const allRes = await app.request('/api/knowledge', { method: 'GET' }, defaultEnv);
    expect(allRes.status).toBe(200);
    const allData = (await allRes.json()) as KnowledgeSearchResponse;
    expect(allData.total).toBeGreaterThanOrEqual(30);
    expect(allData.categories).toContain('勞動法令');
    expect(allData.categories).toContain('半導體安全');
    expect(allData.categories).toContain('無人機作業');

    const semiRes = await app.request('/api/knowledge?q=SEMI%20S2', { method: 'GET' }, defaultEnv);
    const semiData = (await semiRes.json()) as KnowledgeSearchResponse;
    expect(semiData.items.some((item) => item.id === 'guide-semi-s2-equipment-ehs')).toBe(true);

    const uavRes = await app.request('/api/knowledge?q=400呎&category=無人機作業', { method: 'GET' }, defaultEnv);
    const uavData = (await uavRes.json()) as KnowledgeSearchResponse;
    expect(uavData.items.some((item) => item.id === 'reg-remote-drone-management')).toBe(true);

    const laborRes = await app.request('/api/knowledge?q=第59條&category=勞動法令', { method: 'GET' }, defaultEnv);
    const laborData = (await laborRes.json()) as KnowledgeSearchResponse;
    expect(laborData.items.some((item) => item.id === 'reg-labor-standards-act')).toBe(true);

    // Full-text markdown check (term present in contentMarkdown)
    const ccbRes = await app.request('/api/knowledge?q=ccb.osha.gov.tw', { method: 'GET' }, defaultEnv);
    const ccbData = (await ccbRes.json()) as KnowledgeSearchResponse;
    expect(ccbData.items.some((item) => item.id === 'guide-ccb-chemical-banding')).toBe(true);
  });

  it('search_reference_pdfs tool retrieves page-level chunks from attached PDFs with source traceability', () => {
    const emptyResult = executeSafetyTool(
      'search_reference_pdfs',
      JSON.stringify({ query: '矽甲烷' }),
      'call_pdf_empty',
      [],
      [],
    );
    expect(emptyResult.traceItem.outputSummary).toContain('未掛載');

    const hitResult = executeSafetyTool(
      'search_reference_pdfs',
      JSON.stringify({ query: '矽甲烷 吹掃' }),
      'call_pdf_hit',
      [],
      [
        {
          id: 'pdf-1',
          fileName: 'fab-gas-sop.pdf',
          pageCount: 15,
          chunks: [
            { id: 'p1-c1', pageNumber: 1, text: '目錄與總則說明。' },
            {
              id: 'p12-c1',
              pageNumber: 12,
              text: '矽甲烷（SiH4）鋼瓶更換前必須執行三次氮氣吹掃並確認氣體偵測器讀值正常。',
            },
          ],
        },
      ],
    );

    const parsed = JSON.parse(hitResult.outputJson) as {
      attachedPdfCount: number;
      hits: Array<{ fileName: string; pageNumber: number; excerpt: string }>;
    };
    expect(parsed.attachedPdfCount).toBe(1);
    expect(parsed.hits[0].fileName).toBe('fab-gas-sop.pdf');
    expect(parsed.hits[0].pageNumber).toBe(12);
    expect(hitResult.sources[0].title).toContain('fab-gas-sop.pdf');
    expect(hitResult.sources[0].citationSummary).toContain('P.12');
  });

  it('Guestbook API returns unconfigured state gracefully when GUESTBOOK_DB is not bound', async () => {
    const listRes = await app.request('/api/guestbook', { method: 'GET' }, defaultEnv);
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as GuestbookListResponse;
    expect(listData.storageMode).toBe('unconfigured');
    expect(listData.items).toEqual([]);
    expect(listData.adminDeleteEnabled).toBe(false);

    const postRes = await app.request(
      '/api/guestbook',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authorName: '訪客小明',
          category: '使用建議',
          content: '這是一個測試公開留言內容。',
        }),
      },
      defaultEnv,
    );
    expect(postRes.status).toBe(503);
    const err = (await postRes.json()) as ApiErrorResponse;
    expect(err.error.code).toBe('GUESTBOOK_NOT_CONFIGURED');
  });

  it('Guestbook API supports D1 create, list, category filter, honeypot check, and admin-key delete without leaking secrets', async () => {
    type StoredRow = {
      id: string;
      author_name: string;
      affiliation: string;
      category: string;
      content: string;
      created_at: string;
    };
    const rows: StoredRow[] = [];

    const mockDb = {
      prepare(sql: string) {
        return {
          bind(...params: unknown[]) {
            return {
              async all<T>() {
                let filtered = [...rows];
                if (sql.includes('WHERE category = ?')) {
                  filtered = filtered.filter((r) => r.category === params[0]);
                }
                filtered.sort((a, b) => b.created_at.localeCompare(a.created_at));
                return { results: filtered as unknown as T[] };
              },
              async first<T>() {
                if (sql.includes('WHERE author_name = ? AND content = ?')) {
                  const found = rows.find(
                    (r) =>
                      r.author_name === params[0] &&
                      r.content === params[1] &&
                      r.created_at >= String(params[2]),
                  );
                  return (found ?? null) as unknown as T | null;
                }
                return null;
              },
              async run() {
                if (sql.startsWith('INSERT INTO guestbook_messages')) {
                  rows.push({
                    id: String(params[0]),
                    author_name: String(params[1]),
                    affiliation: String(params[2]),
                    category: String(params[3]),
                    content: String(params[4]),
                    created_at: String(params[5]),
                  });
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith('DELETE FROM guestbook_messages')) {
                  const idx = rows.findIndex((r) => r.id === params[0]);
                  if (idx >= 0) {
                    rows.splice(idx, 1);
                    return { meta: { changes: 1 } };
                  }
                  return { meta: { changes: 0 } };
                }
                return { meta: { changes: 0 } };
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    const guestbookEnv = {
      ...defaultEnv,
      GUESTBOOK_DB: mockDb,
      GUESTBOOK_ADMIN_KEY: 'super-secret-admin-key-do-not-leak',
    };

    // Honeypot rejects spam
    const spamRes = await app.request(
      '/api/guestbook',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authorName: 'Bot',
          category: '一般留言',
          content: 'Spam content here',
          website: 'https://spam.example.com',
        }),
      },
      guestbookEnv,
    );
    expect(spamRes.status).toBe(400);

    // Valid post
    const createRes = await app.request(
      '/api/guestbook',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authorName: '王同學',
          affiliation: '交大產安專班',
          category: '法規補充',
          content: '半導體 SEMI S2 與高壓氣體法規對照非常清楚實用！',
        }),
      },
      guestbookEnv,
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as GuestbookCreateResponse;
    expect(created.item.authorName).toBe('王同學');

    // Duplicate check
    const dupRes = await app.request(
      '/api/guestbook',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authorName: '王同學',
          affiliation: '交大產安專班',
          category: '法規補充',
          content: '半導體 SEMI S2 與高壓氣體法規對照非常清楚實用！',
        }),
      },
      guestbookEnv,
    );
    expect(dupRes.status).toBe(429);

    // List check (must not leak GUESTBOOK_ADMIN_KEY)
    const listRes = await app.request('/api/guestbook?category=法規補充', { method: 'GET' }, guestbookEnv);
    expect(listRes.status).toBe(200);
    const listRaw = await listRes.text();
    expect(listRaw).not.toContain('super-secret-admin-key-do-not-leak');
    const listData = JSON.parse(listRaw) as GuestbookListResponse;
    expect(listData.storageMode).toBe('d1');
    expect(listData.adminDeleteEnabled).toBe(true);
    expect(listData.total).toBe(1);

    // Wrong admin key rejected
    const forbiddenRes = await app.request(
      `/api/guestbook/${created.item.id}`,
      {
        method: 'DELETE',
        headers: { 'X-Admin-Key': 'wrong-key' },
      },
      guestbookEnv,
    );
    expect(forbiddenRes.status).toBe(403);

    // Valid admin key deletes message
    const delRes = await app.request(
      `/api/guestbook/${created.item.id}`,
      {
        method: 'DELETE',
        headers: { 'X-Admin-Key': 'super-secret-admin-key-do-not-leak' },
      },
      guestbookEnv,
    );
    expect(delRes.status).toBe(200);
    const deleted = (await delRes.json()) as GuestbookDeleteResponse;
    expect(deleted.deletedId).toBe(created.item.id);
    expect(rows.length).toBe(0);
  });
});
