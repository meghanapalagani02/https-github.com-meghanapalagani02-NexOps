export type Environment = 'development' | 'staging' | 'production';
export type DeploymentStatus = 'planned' | 'running' | 'succeeded' | 'failed' | 'rolled_back';
export type RiskLevel = 'low' | 'moderate' | 'high' | 'critical';
export type StageState = 'pending' | 'running' | 'passed' | 'failed' | 'skipped';
export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';
export type IncidentStatus = 'open' | 'investigating' | 'resolved';
export type MemorySource = 'hindsight-cloud' | 'hindsight-self-hosted' | 'local-demo';
export type GroqModelId = 'openai/gpt-oss-120b' | 'qwen/qwen3-32b';
export type UserRole = 'user' | 'member' | 'admin';
export type AuthProviderType = 'google' | 'password' | 'linked';
export type AccountStatus = 'active' | 'disabled';
export type ExplanationMode = 'beginner' | 'advanced';

export interface ProjectRecord {
  id: string;
  ownerId: string;
  name: string;
  repositoryUrl?: string;
  description?: string;
  defaultEnvironment?: Environment;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface PipelineStage {
  name: 'Build' | 'Test' | 'Staging' | 'Production';
  state: StageState;
  durationSec?: number;
  note?: string;
}

export interface DeploymentRecord {
  id: string;
  ownerId: string;
  projectId?: string;
  service: string;
  version: string;
  environment: Environment;
  status: DeploymentStatus;
  branch?: string;
  commitRef?: string;
  buildInfo?: string;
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
  projectId?: string;
  deploymentId?: string;
  service: string;
  version?: string;
  environment: Environment;
  severity: IncidentSeverity;
  status?: IncidentStatus;
  title: string;
  description?: string;
  errorSummary?: string;
  rootCause?: string;
  impact?: string;
  resolution?: string;
  lessonsLearned?: string;
  preventionRecommendations?: string[];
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
  projectId?: string;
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
  incidentId?: string;
  hindsightDocumentId?: string;
  latencyMs?: number;
  isSynthetic: boolean;
  createdAtIso: string;
}

export interface MemoryReferenceRecord {
  id: string;
  ownerId: string;
  userId: string;
  projectId?: string;
  incidentId?: string;
  deploymentId?: string;
  analysisId?: string;
  hindsightBankId: string;
  hindsightDocumentId?: string;
  memoryCategory: 'incident' | 'deployment' | 'analysis' | 'insight' | 'manual';
  source: MemorySource;
  summary: string;
  createdAtIso: string;
}

export interface ActivityLogRecord {
  id: string;
  ownerId: string;
  userId: string;
  action: string;
  resource: string;
  resourceId?: string;
  status: 'ok' | 'warning' | 'error';
  detail?: string;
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

export interface RiskCalculationItem {
  category: 'environment' | 'change_keywords' | 'build_error' | 'history' | 'incidents' | 'memory' | 'baseline';
  label: string;
  points: number;
  detail: string;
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
  calculationBreakdown?: RiskCalculationItem[];
  limitedAssessment?: boolean;
  deploymentReadiness?: 'proceed' | 'proceed_with_guardrails' | 'hold_review';
  withoutMemoryComparison?: {
    evidenceScore: number;
    riskLevel: RiskLevel;
    summary: string;
    missedInsights: string[];
  };
  generatedAtIso: string;
}

export interface RiskAssessmentRecord {
  id: string;
  ownerId: string;
  projectId?: string;
  deploymentId?: string;
  service: string;
  version: string;
  environment: Environment;
  riskScore: number;
  riskCategory: RiskLevel;
  identifiedRisks: string[];
  mitigationRecommendations: string[];
  calculationBreakdown?: RiskCalculationItem[];
  limitedAssessment: boolean;
  aiProvider: 'groq' | 'deterministic-fallback';
  modelUsed?: string;
  memorySource: MemorySource;
  memoryUsedCount: number;
  headline: string;
  createdAtIso: string;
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
  envChecklist?: Record<string, boolean>;
}

export type ProblemFetchStatus =
  | 'not_requested'
  | 'ok'
  | 'blocked'
  | 'login_required'
  | 'unavailable'
  | 'invalid_url';

export interface GitHubRepoReport {
  fullName: string;
  htmlUrl: string;
  description?: string;
  defaultBranch?: string;
  visibility: 'public';
  primaryLanguage?: string;
  languages: string[];
  openIssuesCount?: number;
  starsCount?: number;
  pushedAt?: string;
  detectedFrameworks: string[];
  manifestFiles: string[];
  configFiles: string[];
  ciWorkflows: string[];
  dependencyHighlights: string[];
  configRisks: string[];
  treeSample: string[];
  treeTruncated: boolean;
  rateLimited?: boolean;
}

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

export interface BeginnerExplanation {
  simpleSummary: string;
  keyTerms: Array<{ term: string; meaning: string }>;
  whatHappened: string;
  whyItHappened: string;
  stepByStep: string[];
  practicalExample: string;
  whatToDoNext: string;
}

export interface AdvancedExplanation {
  technicalSummary: string;
  architectureNotes: string;
  evidenceSummary: string;
  configAndInfraNotes: string;
  riskNotes: string;
  technicalRecommendations: string[];
}

export interface ProblemAnalysisResult {
  title: string;
  problemSummary: string;
  severity: IncidentSeverity;
  isDevOpsRelated: boolean;
  domainLabel: string;
  sections: ProblemAnalysisSections;
  beginnerExplanation?: BeginnerExplanation;
  advancedExplanation?: AdvancedExplanation;
  explanationModeUsed?: ExplanationMode;
  devopsDetails?: ProblemDevOpsDetails;
  githubReport?: GitHubRepoReport;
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
  projectId?: string;
  submittedUrl?: string;
  submittedGithubUrl?: string;
  submittedTextPreview?: string;
  submittedErrorLogPreview?: string;
  retainedInHindsight: boolean;
  hindsightDocumentId?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

// ============================================================================
// Universal Integration Center, Monitoring, Early Warnings & Notifications
// ============================================================================

export type IntegrationProviderId =
  | 'github'
  | 'vercel'
  | 'firebase'
  | 'cloud'
  | 'website'
  | 'api'
  | 'custom';

export type IntegrationConnectionStatus =
  | 'connected'
  | 'error'
  | 'revoked'
  | 'unconfigured'
  | 'disconnected';

export type DataOrigin = 'live' | 'historical' | 'demo' | 'unavailable';

export type MonitoringIntervalMinutes = 5 | 15 | 30 | 60 | 360;

export interface IntegrationProviderDescriptor {
  id: IntegrationProviderId;
  name: string;
  category: 'code' | 'deployment' | 'cloud' | 'endpoint';
  description: string;
  authMethod: 'public_probe' | 'server_env_token' | 'oauth_ready' | 'firebase_project';
  requiredPermissions: string[];
  requiredEnvVars: string[];
  configuredOnServer: boolean;
  supportsMonitoring: boolean;
  supportsSslCheck: boolean;
}

export interface ServiceIntegrationRecord {
  id: string;
  ownerId: string;
  provider: IntegrationProviderId;
  label: string;
  target: string; // URL, owner/repo, Vercel project ID, or Firebase project ID (NEVER a token/secret)
  status: IntegrationConnectionStatus;
  monitoringEnabled: boolean;
  intervalMinutes: MonitoringIntervalMinutes;
  permissionsGranted?: string[];
  lastVerifiedAtIso?: string;
  lastCheckedAtIso?: string;
  lastStatusCode?: number;
  lastLatencyMs?: number;
  lastSslDaysRemaining?: number;
  lastError?: string;
  dataOrigin: DataOrigin;
  hasEncryptedCredential?: boolean;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface SslCertificateInfo {
  valid: boolean;
  subject?: string;
  issuer?: string;
  validFrom?: string;
  validTo?: string;
  daysRemaining?: number;
  protocol?: string;
  error?: string;
}

export interface MonitoringCheckRecord {
  id: string;
  ownerId: string;
  integrationId: string;
  provider: IntegrationProviderId;
  target: string;
  label: string;
  ok: boolean;
  statusCode?: number;
  latencyMs?: number;
  dataOrigin: DataOrigin;
  sslValid?: boolean;
  sslDaysRemaining?: number;
  sslIssuer?: string;
  sslValidTo?: string;
  signalSummary: string;
  errorMessage?: string;
  recentFailureCount?: number;
  checkedAtIso: string;
}

export type EarlyWarningCategory =
  | 'latency_degradation'
  | 'repeated_errors'
  | 'ssl_expiry'
  | 'deployment_failure'
  | 'build_failure'
  | 'abnormal_behavior'
  | 'recurring_incident';

export interface EarlyWarningRecord {
  id: string;
  ownerId: string;
  integrationId?: string;
  service: string;
  category: EarlyWarningCategory;
  severity: IncidentSeverity;
  status: 'active' | 'acknowledged' | 'resolved';
  title: string;
  whatDetected: string;
  whyItMightHappen: string;
  supportingEvidence: string[];
  impactIfIgnored: string;
  whatToDoNow: string[];
  howToPrevent: string[];
  dataOrigin: DataOrigin;
  dedupKey: string;
  occurrenceCount: number;
  lastDetectedAtIso: string;
  resolvedAtIso?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export type NotificationChannel = 'email' | 'browser' | 'mobile_push';
export type NotificationSeverity = 'info' | 'warning' | 'high' | 'critical' | 'recovery';
export type NotificationDeliveryStatus =
  | 'delivered'
  | 'failed'
  | 'skipped_duplicate'
  | 'skipped_preference'
  | 'unconfigured_channel';

export interface NotificationPreferences {
  emailEnabled: boolean;
  browserEnabled: boolean;
  mobilePushEnabled: boolean;
  notifyEmail?: string;
  minSeverity: 'warning' | 'high' | 'critical';
  cooldownMinutes: number;
  notifyOnRecovery: boolean;
}

export interface NotificationRecord {
  id: string;
  ownerId: string;
  channel: NotificationChannel;
  severity: NotificationSeverity;
  title: string;
  message: string;
  dedupKey: string;
  deliveryStatus: NotificationDeliveryStatus;
  deliveryDetail?: string;
  providerMessageId?: string;
  relatedWarningId?: string;
  relatedIntegrationId?: string;
  createdAtIso: string;
}

