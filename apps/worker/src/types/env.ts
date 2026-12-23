export interface WorkerBindings {
  APP_VERSION?: string;
  AGENT_ENABLED?: string;
  ALLOWED_ORIGINS?: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  ML_API_BASE_URL?: string;
  GUESTBOOK_DB?: D1Database;
  GUESTBOOK_ADMIN_KEY?: string;
}

export interface WorkerVariables {
  requestId: string;
}

export interface WorkerEnv {
  Bindings: WorkerBindings;
  Variables: WorkerVariables;
}
