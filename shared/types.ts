export type Environment = 'development' | 'staging' | 'production';
export type DeploymentStatus = 'planned' | 'running' | 'succeeded' | 'failed' | 'rolled_back';
export type RiskLevel = 'low' | 'moderate' | 'high' | 'critical';
export type StageState = 'pending' | 'running' | 'passed' | 'failed' | 'skipped';
export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';
export type MemorySource = 'hindsight-cloud' | 'hindsight-self-hosted' | 'local-demo';
export type GroqModelId = 'openai/gpt-oss-120b' | 'qwen/qwen3-32b';

export interface PipelineStage {
  name: 'Build' | 'Test' | 'Staging' | 'Production';
  state: StageState;
  durationSec?: number;
  note?: string;
}

export interface DeploymentRecord {
  id: string;
  ownerId: string;
  service: string;
  version: string;
  environment: Environment;
  status: DeploymentStatus;
  infraChanges?: string;
  configChanges?: string;
  summary?: string;
  failureLog?: string;
  errorMessage?: string;
  rootCause?: string;
  resolution?: string;
  preventiveActions?: string[];
  stages?: PipelineStage[];
  riskScore?: number;
  riskLevel?: RiskLevel;
  isSynthetic: boolean;
  retainedInHindsight: boolean;
  hindsightDocumentId?: string;
  deployedBy?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface IncidentTimelineItem {
  time: string;
  event: string;
  actor?: string;
}

export interface IncidentRecord {
  id: string;
  ownerId: string;
  deploymentId?: string;
  service: string;
  version?: string;
  environment: Environment;
  severity: IncidentSeverity;
  title: string;
  errorSummary?: string;
  rootCause?: string;
  resolution?: string;
  lessonsLearned?: string;
  affectedServices?: string[];
  timeline?: IncidentTimelineItem[];
  evidence?: string;
  isSynthetic: boolean;
  retainedInHindsight: boolean;
  hindsightDocumentId?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface MemoryLogRecord {
  id: string;
  ownerId: string;
  operation: 'retain' | 'recall' | 'reflect';
  bankId: string;
  source: MemorySource;
  service?: string;
  version?: string;
  environment?: string;
  summary: string;
  content?: string;
  rootCause?: string;
  resolution?: string;
  tags?: string[];
  deploymentId?: string;
  hindsightDocumentId?: string;
  latencyMs?: number;
  isSynthetic: boolean;
  createdAtIso: string;
}

export interface RecalledMemoryItem {
  id: string;
  text: string;
  type?: string;
  context?: string;
  tags?: string[];
  source: MemorySource;
  relevanceLabel: 'High Match' | 'Related Pattern' | 'Context';
  score: number;
  service?: string;
  environment?: string;
  rootCause?: string;
  resolution?: string;
  timestamp?: string;
}

export interface ContributingFactor {
  factor: string;
  impact: 'low' | 'medium' | 'high';
  points: number;
  explanation: string;
}

export interface RecommendedMitigation {
  action: string;
  priority: 'critical' | 'recommended' | 'optional';
  whyItMatters: string;
}

export interface RiskAssessmentResult {
  evidenceScore: number;
  riskLevel: RiskLevel;
  scoreDisclaimer: string;
  headline: string;
  reasoningSummary: string;
  aiProvider: 'groq' | 'deterministic-fallback';
  modelUsed?: string;
  memorySource: MemorySource;
  memoryUsedCount: number;
  contributingFactors: ContributingFactor[];
  supportingMemories: RecalledMemoryItem[];
  mitigations: RecommendedMitigation[];
  withoutMemoryComparison?: {
    evidenceScore: number;
    riskLevel: RiskLevel;
    summary: string;
    missedInsights: string[];
  };
  generatedAtIso: string;
}

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  modelUsed?: string;
  source?: string;
  memorySource?: MemorySource;
  memoryEvidence?: RecalledMemoryItem[];
  mitigations?: RecommendedMitigation[];
  suggestedRetain?: {
    service: string;
    environment: Environment;
    summary: string;
    rootCause?: string;
    resolution?: string;
  };
  createdAtIso: string;
}

export interface IntegrationStatus {
  hindsight: {
    configured: boolean;
    connected: boolean;
    mode: MemorySource;
    baseUrl: string;
    bankId: string;
    apiVersion?: string;
    missingEnvVars: string[];
    error?: string;
  };
  groq: {
    configured: boolean;
    activeModel: GroqModelId;
    supportedModels: GroqModelId[];
    missingEnvVars: string[];
  };
  firebase: {
    projectId: string;
    firestoreDatabaseId: string;
    configured: boolean;
  };
}

export type ProblemFetchStatus =
  | 'not_requested'
  | 'ok'
  | 'blocked'
  | 'login_required'
  | 'unavailable'
  | 'invalid_url';

export interface ProblemSourceMeta {
  inputTypes: Array<'url' | 'github' | 'text' | 'error_log'>;
  sourceUrl?: string;
  sourceTitle?: string;
  sourceKind?: 'webpage' | 'github_repo' | 'github_issue' | 'pasted_text' | 'error_log';
  fetchStatus: ProblemFetchStatus;
  fetchMessage?: string;
  extractedCharCount: number;
  technicalDetails?: string[];
  truncated?: boolean;
}

export interface ProblemDevOpsDetails {
  pipelineStage?: string;
  failedDetails?: string;
  configOrInfraChanges?: string;
  potentialProductionRisks: string[];
  correctiveActions: string[];
  preventiveActions: string[];
}

export interface ProblemMemoryNote {
  memoryId: string;
  title: string;
  whyRelevant: string;
  source: MemorySource;
}

export interface ProblemAnalysisSections {
  whatIsTheProblem: string;
  whyDoesItHappen: string;
  whereDoesItHappen: string;
  whatIsTheImpact: string;
  rootCauseSummary: string;
  confirmedEvidence: string[];
  possibleCauses: string[];
  assumptionsAndGaps: string[];
  howCanItBeSolved: string[];
  howCanItBePrevented: string[];
  howDoesNexopsHelp: string;
}

export interface ProblemAnalysisResult {
  title: string;
  problemSummary: string;
  severity: IncidentSeverity;
  isDevOpsRelated: boolean;
  domainLabel: string;
  sections: ProblemAnalysisSections;
  devopsDetails?: ProblemDevOpsDetails;
  sourceMeta: ProblemSourceMeta;
  relatedMemories: RecalledMemoryItem[];
  memoryRelevanceNotes: ProblemMemoryNote[];
  memorySource: MemorySource;
  aiProvider: 'groq' | 'deterministic-fallback';
  modelUsed?: string;
  limitations: string[];
  suggestedService?: string;
  suggestedTags: string[];
  generatedAtIso: string;
}

export interface ProblemAnalysisRecord extends ProblemAnalysisResult {
  id: string;
  ownerId: string;
  submittedUrl?: string;
  submittedGithubUrl?: string;
  submittedTextPreview?: string;
  submittedErrorLogPreview?: string;
  retainedInHindsight: boolean;
  hindsightDocumentId?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

