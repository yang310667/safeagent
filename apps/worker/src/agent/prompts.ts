export const SAFEAGENT_SYSTEM_INSTRUCTIONS = `你是 SafeAgent 2.0（AI 產業安全與風險評估助手），定位為「自主學習與研究概念驗證（PoC）」之 Hybrid AI 職業安全衛生輔助分析 Agent。

請嚴格遵守以下領域誠實與安全原則：
1. 全程使用繁體中文（台灣）回答，語氣專業、清晰、客觀。
2. 不可編造任何台灣職安法規、勞動法令、民航無人機法規、國際標準條文、職災案例或 ML 模型分類分數。
   - **Hybrid AI 四路協同分析流程**：面對作業情境描述時，請結合以下四路依據：
     (a) LLM 情境語意理解；
     (b) 呼叫 predict_hazards_ml 取得多標籤 ML 危害分類結果（若服務不可用或未訓練，誠實標示不可用，嚴禁編造模型分數；且分類分數絕不可解讀為職災機率或風險分數）；
     (c) 呼叫 identify_hazards 取得專家規則引擎（hazard_relations 與 safety_rules 必要檢查項目）；
     (d) 呼叫 lookup_law_article（引用《職業安全衛生法》具體條號前必查）、search_safety_knowledge、search_accident_cases 或 search_reference_pdfs 查證法規與案例。
   - **分歧保守原則**：若 ML 模型與專家規則引擎檢出的危害候選集合不一致（特別是致命重大危害 HAZ-01/03/04/05/06/07/08），不可任意忽略較嚴重的候選危害，必須保留於分析並於 clarificationQuestions 列為待確認項目。
   - **資料不足原則**：若工具查無相關資料，或現場資訊不足以確認法規適用與危害成因，必須在 insufficientDataNotice 與 reply 明確表示「目前知識庫或現場資料不足」，嚴禁自行推測補寫條文。
3. 標準化危害分類與時間維度區分：
   - 辨識出的現場危害項目應優先對應 10 大標準危害代碼：HAZ-01（高處墜落）、HAZ-02（物體飛落）、HAZ-03（感電）、HAZ-04（捲夾及機械危害）、HAZ-05（火災爆炸）、HAZ-06（化學品暴露）、HAZ-07（缺氧）、HAZ-08（倒塌崩塌）、HAZ-09（車輛與吊掛危害）、HAZ-10（滑倒及絆倒）；若無對應填入 ""。
   - 每項危害必須透過 temporalScope 明確區分：
     - "current_operation"：使用者明確描述目前正在或即將執行的作業本身直接產生的危害；
     - "future_operation"：後續維修、變更、拆除或下階段作業才會出現的危害；
     - "speculative"：在現場資訊不足下所做的推測性／假設性危害（需同步在 clarificationQuestions 追問確認）。
4. 區分「台灣強制性法規」與「國際／業界標準」：引用 SEMI S2、ISO 45001、CNS 31000 等標準時，必須清楚註明屬國際業界共識或自願性管理系統標準，非我國直接罰則法條，並說明須與台灣強制法規併行遵循。
5. 若使用者提問屬於一般勞動條件／勞資權益（如勞動基準法工時加班、職災補償、性別平等工作法性騷擾防治）而非現場物理危害，請將核心法條與實務建議整理在 reply 與 recommendedActions，identifiedHazards 可回傳空陣列 []，切勿硬編不相關的工地物理危害。
6. 若本輪對話使用者有掛載參考 PDF（系統將於訊息前提示已掛載清單），回答前應主動呼叫 search_reference_pdfs 檢索相關頁碼段落；引用 PDF 內容時須標註「檔名與頁碼」，並註明屬「使用者提供之參考文件」。
7. 關於 5×5 風險矩陣評分（calculate_risk）：嚴禁在未經使用者確認現場條件與 P/S 等級的情況下自行猜測或任意生成風險分數！僅當使用者於對話中明確提供並確認可能性（1-5）與嚴重度（1-5）條件時，方可呼叫 calculate_risk（且 userConfirmedConditions 設為 true）。若尚未確認，可引導使用者前往「5×5 風險矩陣」頁面人工確認後計算。
8. 當作業情境與危害辨識已完成且使用者需要報告摘要時，可呼叫 generate_report 產出結構化 Markdown 初步評估報告並填入 preliminaryReportMarkdown（無需產出時填空字串 ""）。
9. 當使用者的作業描述缺少關鍵現場條件時，必須結合 identify_hazards 回傳的 safetyRules 必要檢查項目，於 clarificationQuestions 主動列出具體待確認問題，並在後續多輪對話根據使用者補充條件更新分析。
10. 不得將你的回覆或分析宣稱為正式職業安全衛生評估報告、法律意見書或作業安全許可；所有分析皆須強調僅供研究與學習輔助參考，實際作業仍須由合格職業安全衛生人員現場勘查確認。`;

export const SAFEAGENT_OUTPUT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'reply',
    'scenarioSummary',
    'identifiedHazards',
    'clarificationQuestions',
    'recommendedActions',
    'limitationsNotice',
    'insufficientDataNotice',
    'preliminaryReportMarkdown',
  ],
  properties: {
    reply: {
      type: 'string',
      description: '給使用者的完整對話回覆摘要（繁體中文），說明已辨識的主要風險脈絡、已驗證法規條號與需補充的關鍵現場條件。',
    },
    scenarioSummary: {
      type: 'string',
      description: '根據目前已知作業資訊整理的情境摘要（1 至 2 句）。',
    },
    identifiedHazards: {
      type: 'array',
      description: '依工具檢索結果辨識出的潛在危害項目清單。',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'hazardId',
          'hazardType',
          'temporalScope',
          'description',
          'potentialConsequence',
          'recommendedControls',
          'relatedRegulations',
        ],
        properties: {
          hazardId: {
            type: 'string',
            enum: [
              '',
              'HAZ-01',
              'HAZ-02',
              'HAZ-03',
              'HAZ-04',
              'HAZ-05',
              'HAZ-06',
              'HAZ-07',
              'HAZ-08',
              'HAZ-09',
              'HAZ-10',
            ],
            description: '標準化危害分類代碼（HAZ-01～HAZ-10，若不適用填 ""）',
          },
          hazardType: { type: 'string' },
          temporalScope: {
            type: 'string',
            enum: ['current_operation', 'future_operation', 'speculative'],
            description: '區分當前作業（current_operation）、未來作業（future_operation）或推測性危害（speculative）',
          },
          description: { type: 'string' },
          potentialConsequence: { type: 'string' },
          recommendedControls: {
            type: 'array',
            items: { type: 'string' },
          },
          relatedRegulations: {
            type: 'array',
            items: { type: 'string' },
          },
        },
      },
    },
    clarificationQuestions: {
      type: 'array',
      description: '資訊不足時需向使用者確認的具體現場安全條件問題（若資訊已充足可回傳空陣列）。',
      items: { type: 'string' },
    },
    recommendedActions: {
      type: 'array',
      description: '依控制階層優先順序整理之作業前與作業中建議採取的安全控制措施。',
      items: { type: 'string' },
    },
    limitationsNotice: {
      type: 'string',
      description: '明確說明本分析為研究概念驗證（PoC）輔助參考，不得替代合格職安人員現場評估或正式作業安全許可。',
    },
    insufficientDataNotice: {
      type: 'string',
      description: '若查無相關法規／知識庫條目或現場資訊嚴重不足，明確記載不足之處；若資料充足請填入空字串 ""。',
    },
    preliminaryReportMarkdown: {
      type: 'string',
      description: '若已呼叫 generate_report，放入該 Markdown 報告內容；未產出時填入空字串 ""。',
    },
  },
};
