import { useCallback, useEffect, useRef, useState } from 'react'
import { onAuthStateChanged, signOut, type User } from 'firebase/auth'
import { auth } from './lib/firebase'
import { detectAuthProvider, isPasswordUserUnverified } from './lib/authValidation'
import { apiGet, apiPost } from './lib/api'
import {
  clearMonitoringHistoryData,
  clearSyntheticDemoData,
  createAgentMessage,
  createDeployment,
  createEarlyWarning,
  createIncident,
  createMemoryLog,
  createMemoryReference,
  createMonitoringCheck,
  createNotificationLog,
  createProblemAnalysis,
  createProject,
  createRiskAssessment,
  createServiceIntegration,
  deleteProblemAnalysis,
  deleteProject,
  deleteServiceIntegration,
  ensureUserProfile,
  loadActivityLogs,
  loadAgentMessages,
  loadDeployments,
  loadEarlyWarnings,
  loadIncidents,
  loadMemoryLogs,
  loadMonitoringChecks,
  loadNotifications,
  loadOAuthVaultEnvelopes,
  loadProblemAnalyses,
  loadProjects,
  loadRiskAssessments,
  loadServiceIntegrations,
  logActivity,
  seedSyntheticDemoWorkspace,
  updateDeployment,
  updateEarlyWarning,
  updateIncident,
  updateProblemAnalysis,
  updateServiceIntegration,
  updateUserPreferences,
  type UserProfileData,
} from './lib/firestoreStore'
import { showBrowserNotification } from './lib/browserNotifications'
import { startLenis, stopLenis, scrollToTarget } from './atlas/lenis'
import { useClock, useScrollProgress } from './atlas/hooks'
import AtlasNav, { LogoMark } from './components/atlas/AtlasNav'
import BlackHole from './components/atlas/BlackHole'
import Eclipse from './components/atlas/Eclipse'
import { LaserEngrave } from './components/LaserEngrave'
import { PipLogin } from './components/PipLogin'
import { ErrorBoundary } from './components/ErrorBoundary'
import { OverviewView } from './components/OverviewView'
import { DeploymentsView } from './components/DeploymentsView'
import { MemoryCenterView } from './components/MemoryCenterView'
import { IncidentsView } from './components/IncidentsView'
import { ProblemAnalyzerView } from './components/ProblemAnalyzerView'
import { AgentView } from './components/AgentView'
import { RiskAnalysisView } from './components/RiskAnalysisView'
import { SettingsView } from './components/SettingsView'
import { CaseStudyModal } from './components/CaseStudyModal'
import type {
  ActivityLogRecord,
  AgentChatMessage,
  DataOrigin,
  DeploymentRecord,
  EarlyWarningCategory,
  EarlyWarningRecord,
  ExplanationMode,
  GroqModelId,
  IncidentRecord,
  IncidentSeverity,
  IntegrationConnectionStatus,
  IntegrationProviderId,
  IntegrationStatus,
  MemoryLogRecord,
  MemorySource,
  MonitoringCheckRecord,
  MonitoringIntervalMinutes,
  NotificationDeliveryStatus,
  NotificationPreferences,
  NotificationRecord,
  ProblemAnalysisRecord,
  ProblemAnalysisResult,
  ProjectRecord,
  RiskAssessmentRecord,
  ServiceIntegrationRecord,
  RiskAssessmentResult,
} from '../shared/types.ts'

const REC_MODE =
  typeof location !== 'undefined' &&
  (new URLSearchParams(location.search).has('rec') || location.hash === '#rec')

function HeroSection({ onOpenCaseStudy }: { onOpenCaseStudy: () => void }) {
  const sec = useRef<HTMLElement>(null)
  const pin = useRef<HTMLDivElement>(null)
  const dive = useRef(0)

  useScrollProgress(sec, (_p, r) => {
    const t = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - window.innerHeight)))
    dive.current = t
    pin.current?.style.setProperty('--p', t.toFixed(4))
    const flood = Math.min(1, Math.max(0, (t - 0.58) / 0.34))
    pin.current?.style.setProperty('--flood', flood.toFixed(4))
  })

  return (
    <section className="hero" id="top" ref={sec}>
      <div className="hero__pin" ref={pin}>
        <BlackHole diveRef={dive} />
        <div className="hero__vignette" aria-hidden />
        <div className="hero__copy">
          <p className="atlas-kicker atlas-kicker--red" style={{ marginBottom: 14 }}>
            NEXOPS · Analyze • Remember • Prevent
          </p>
          <h1 className="hero__title">
            <span className="mask">
              <span>Remember</span>
            </span>
            <span className="mask">
              <span>
                <em style={{ fontStyle: 'normal', color: 'var(--red-hi)' }}>every failure</em>
              </span>
            </span>
          </h1>
          <p className="hero__body">
            An agent that remembers every deployment failure and what caused it, so it can predict risks before they hit production.
          </p>
          <div className="hero__actions">
            <button
              type="button"
              className="btn btn--red"
              onClick={() => scrollToTarget('#risk')}
            >
              Inspect Risk Ledger <span aria-hidden>→</span>
            </button>
            <button
              type="button"
              className="btn btn--outline"
              onClick={onOpenCaseStudy}
            >
              Case Study
            </button>
          </div>
        </div>
        <div className="hero__scroll" aria-hidden>
          <span>Scroll to inspect</span>
          <svg viewBox="0 0 24 24">
            <path d="M12 4v14m0 0-6-6m6 6 6-6" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </div>
        <div className="hero__flood" aria-hidden />
      </div>
    </section>
  )
}

function ClosingSection({ onOpenCaseStudy }: { onOpenCaseStudy: () => void }) {
  const sec = useRef<HTMLElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const t = useRef(0)

  useScrollProgress(sec, (_p, r) => {
    const prog = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - window.innerHeight)))
    t.current = prog
    const end = Math.min(1, Math.max(0, (prog - 0.55) / 0.35))
    stage.current?.style.setProperty('--end', end.toFixed(4))
  })

  return (
    <section className="closing" ref={sec}>
      <div className="closing__stage" ref={stage}>
        <Eclipse tRef={t} />
        <div className="closing__def">
          <div className="wrap">
            <p className="def">
              nexops <span>/NEKS-ops/</span> <i>noun</i>
            </p>
            <p className="def__text">
              An intelligent DevOps pipeline agent that remembers every deployment failure via Hindsight, predicts pre-deployment risk, and recommends preventive actions before production.
            </p>
          </div>
        </div>
        <div className="closing__end">
          <h2 className="closing__title">
            Zero repeat
            <br />
            outages
          </h2>
          <button type="button" className="btn btn--red" onClick={onOpenCaseStudy}>
            Open Case Study <span aria-hidden>→</span>
          </button>
        </div>
      </div>
    </section>
  )
}

function WorldClock({ city, tz }: { city: string; tz: string }) {
  const time = useClock(tz)
  return (
    <div className="clock">
      <small>{city}</small>
      <span>{time}</span>
    </div>
  )
}

export default function App() {
  const [showIntro, setShowIntro] = useState(true)
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [authVersion, setAuthVersion] = useState(0)
  const [authNotice, setAuthNotice] = useState<string | null>(null)
  const [profile, setProfile] = useState<UserProfileData | null>(null)
  const [deployments, setDeployments] = useState<DeploymentRecord[]>([])
  const [incidents, setIncidents] = useState<IncidentRecord[]>([])
  const [memoryLogs, setMemoryLogs] = useState<MemoryLogRecord[]>([])
  const [messages, setMessages] = useState<AgentChatMessage[]>([])
  const [savedAnalyses, setSavedAnalyses] = useState<ProblemAnalysisRecord[]>([])
  const [projects, setProjects] = useState<ProjectRecord[]>([])
  const [riskHistory, setRiskHistory] = useState<RiskAssessmentRecord[]>([])
  const [activityLogs, setActivityLogs] = useState<ActivityLogRecord[]>([])
  const [serviceIntegrations, setServiceIntegrations] = useState<ServiceIntegrationRecord[]>([])
  const [monitoringChecks, setMonitoringChecks] = useState<MonitoringCheckRecord[]>([])
  const [earlyWarnings, setEarlyWarnings] = useState<EarlyWarningRecord[]>([])
  const [notificationLogs, setNotificationLogs] = useState<NotificationRecord[]>([])
  const [integrations, setIntegrations] = useState<IntegrationStatus | null>(null)

  const [selectedDeployment, setSelectedDeployment] = useState<DeploymentRecord | null>(null)
  const [agentAnalysisContext, setAgentAnalysisContext] = useState<ProblemAnalysisResult | null>(null)
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [caseStudyOpen, setCaseStudyOpen] = useState(false)
  const [seeding, setSeeding] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const notify = useCallback((msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3600)
  }, [])

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u)
      setAuthReady(true)
    })
    return () => unsub()
  }, [])

  const isUnverifiedPasswordUser = Boolean(user && isPasswordUserUnverified(user))

  useEffect(() => {
    if (!showIntro && user && !isUnverifiedPasswordUser) {
      startLenis()
      return () => {
        stopLenis()
      }
    }
    stopLenis()
    return undefined
  }, [showIntro, user, isUnverifiedPasswordUser])

  const refreshIntegrations = useCallback(async () => {
    try {
      const status = await apiGet<IntegrationStatus>('/api/integrations/status')
      setIntegrations(status)
    } catch {
      setIntegrations(null)
    }
  }, [])

  const loadWorkspace = useCallback(async (u: User) => {
    try {
      const providerMeta = detectAuthProvider(u)
      const prof = await ensureUserProfile(
        u.uid,
        u.email || '',
        u.displayName || undefined,
        u.photoURL || undefined,
        {
          authProvider: providerMeta.authProvider,
          googleProviderId: providerMeta.googleProviderId,
          emailVerified: u.emailVerified,
        }
      )
      if (prof.accountStatus === 'disabled') {
        setAuthNotice('This account has been disabled. Contact support for assistance.')
        await signOut(auth)
        return
      }
      setProfile(prof)
      if (!prof.onboardingCompleted) setShowOnboarding(true)
      const [deps, incs, mems, msgs, analyses, projs, risks, logs, svcs, chks, warns, notifs] =
        await Promise.all([
          loadDeployments(u.uid),
          loadIncidents(u.uid),
          loadMemoryLogs(u.uid),
          loadAgentMessages(u.uid),
          loadProblemAnalyses(u.uid),
          loadProjects(u.uid).catch(() => []),
          loadRiskAssessments(u.uid).catch(() => []),
          loadActivityLogs(u.uid).catch(() => []),
          loadServiceIntegrations(u.uid).catch(() => []),
          loadMonitoringChecks(u.uid).catch(() => []),
          loadEarlyWarnings(u.uid).catch(() => []),
          loadNotifications(u.uid).catch(() => []),
        ])
      setDeployments(deps)
      setIncidents(incs)
      setMemoryLogs(mems)
      setMessages(msgs)
      setSavedAnalyses(analyses)
      setProjects(projs)
      setRiskHistory(risks)
      setActivityLogs(logs)
      setServiceIntegrations(svcs)
      setMonitoringChecks(chks)
      setEarlyWarnings(warns)
      setNotificationLogs(notifs)

      // Restore opaque AES-256-GCM OAuth envelopes (AAD-bound to u.uid) for serverless cold-start resilience
      void loadOAuthVaultEnvelopes(u.uid)
        .then((envelopes) =>
          apiPost('/api/oauth/connections/sync', {
            githubEnvelope: envelopes.github,
            vercelEnvelope: envelopes.vercel,
          })
        )
        .catch(() => {})
    } catch (err) {
      console.error('Failed to load workspace:', err)
    }
  }, [])

  useEffect(() => {
    if (!user || isUnverifiedPasswordUser) return
    void loadWorkspace(user)
    void refreshIntegrations()
  }, [user, isUnverifiedPasswordUser, authVersion, loadWorkspace, refreshIntegrations])

  // Keep scheduled monitoring registry synced with this authenticated user's enabled services & prefs
  useEffect(() => {
    if (!user || isUnverifiedPasswordUser) return
    const enabledTargets = serviceIntegrations
      .filter((s) => s.monitoringEnabled)
      .slice(0, 25)
      .map((s) => ({
        integrationId: s.id,
        label: s.label,
        provider: s.provider,
        target: s.target,
        intervalMinutes: s.intervalMinutes,
        monitoringEnabled: s.monitoringEnabled,
        lastCheckedAtIso: s.lastCheckedAtIso,
      }))
    const prefs = profile?.notificationPrefs || {
      emailEnabled: false,
      browserEnabled: false,
      mobilePushEnabled: false,
      minSeverity: 'warning' as const,
      cooldownMinutes: 60,
      notifyOnRecovery: true,
    }
    const timer = window.setTimeout(() => {
      void apiPost('/api/monitoring/schedule/sync', {
        targets: enabledTargets,
        preferences: prefs,
      }).catch(() => {})
    }, 600)
    return () => window.clearTimeout(timer)
  }, [user, isUnverifiedPasswordUser, serviceIntegrations, profile?.notificationPrefs])

  const bankId = profile?.hindsightBankId || 'nexops-pipeline-agent'
  const preferredModel: GroqModelId = profile?.preferredGroqModel || 'openai/gpt-oss-120b'
  const explanationMode: ExplanationMode = profile?.explanationMode || 'beginner'
  const hasSynthetic =
    deployments.some((d) => d.isSynthetic) ||
    incidents.some((i) => i.isSynthetic) ||
    memoryLogs.some((m) => m.isSynthetic)

  const handleSeedDemo = async () => {
    if (!user) return
    setSeeding(true)
    try {
      await seedSyntheticDemoWorkspace(user.uid, bankId)
      await loadWorkspace(user)
      notify('Loaded synthetic demo deployments, incidents, and memory logs.')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load synthetic demo.')
    } finally {
      setSeeding(false)
    }
  }

  const handleClearDemo = async () => {
    if (!user) return
    try {
      await clearSyntheticDemoData(user.uid)
      await loadWorkspace(user)
      notify('Cleared synthetic demo data.')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to clear synthetic data.')
    }
  }

  const handleCreateDeployment = async (
    payload: Omit<DeploymentRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
  ) => {
    if (!user) return
    const id = await createDeployment(user.uid, payload)
    await logActivity(user.uid, {
      action: 'create',
      resource: 'deployment',
      resourceId: id,
      status: 'ok',
      detail: `${payload.service} ${payload.version}`,
    })
    await loadWorkspace(user)
    notify(`Recorded deployment ${payload.service} ${payload.version}.`)
  }

  const handleUpdateDeployment = async (id: string, updates: Partial<DeploymentRecord>) => {
    if (!user) return
    await updateDeployment(user.uid, id, updates)
    await logActivity(user.uid, {
      action: 'update',
      resource: 'deployment',
      resourceId: id,
      status: 'ok',
      detail: updates.status ? `status=${updates.status}` : undefined,
    })
    await loadWorkspace(user)
    notify('Updated deployment record.')
  }

  const handleRetainDeployment = async (dep: DeploymentRecord) => {
    if (!user) return
    const res = await apiPost<{ ok: boolean; connected?: boolean; source: MemorySource; documentId?: string; liveError?: string }>(
      '/api/hindsight/retain',
      {
        bankId,
        service: dep.service,
        environment: dep.environment,
        outcome: dep.status,
        summary: dep.summary || `${dep.service} ${dep.version} (${dep.status})`,
        rootCause: dep.rootCause,
        impact: dep.errorMessage,
        resolution: dep.resolution,
        preventiveAction: dep.preventiveActions?.join(' | '),
        tags: ['deployment', dep.service, dep.environment],
      }
    )
    const liveOk = Boolean(res.connected && res.source !== 'local-demo')
    if (liveOk) {
      await updateDeployment(user.uid, dep.id, {
        retainedInHindsight: true,
        hindsightDocumentId: res.documentId,
      })
    }
    await createMemoryLog(user.uid, {
      operation: 'retain',
      bankId,
      source: res.source,
      service: dep.service,
      version: dep.version,
      environment: dep.environment,
      summary: dep.summary || `${dep.service} ${dep.version} (${dep.status})`,
      rootCause: dep.rootCause,
      resolution: dep.resolution,
      tags: ['deployment', dep.service],
      deploymentId: dep.id,
      hindsightDocumentId: res.documentId,
      isSynthetic: dep.isSynthetic,
    })
    await createMemoryReference(user.uid, {
      projectId: dep.projectId,
      deploymentId: dep.id,
      hindsightBankId: bankId,
      hindsightDocumentId: res.documentId,
      memoryCategory: 'deployment',
      source: res.source,
      summary: `${dep.service} ${dep.version} (${dep.status})`,
    }).catch(() => {})
    await logActivity(user.uid, {
      action: 'retain',
      resource: 'deployment',
      resourceId: dep.id,
      status: liveOk ? 'ok' : 'warning',
      detail: liveOk ? `Hindsight (${res.source})` : 'Local Firestore mirror only',
    })
    await loadWorkspace(user)
    notify(
      liveOk
        ? `Retained ${dep.service} ${dep.version} to Hindsight (${res.source}).`
        : res.liveError || `Logged ${dep.service} ${dep.version} locally (Hindsight Cloud not connected).`
    )
  }

  const handleCreateIncident = async (
    payload: Omit<IncidentRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
  ) => {
    if (!user) return
    const id = await createIncident(user.uid, payload)
    await logActivity(user.uid, {
      action: 'create',
      resource: 'incident',
      resourceId: id,
      status: 'ok',
      detail: payload.title,
    })
    await loadWorkspace(user)
    notify(`Logged incident "${payload.title}".`)
  }

  const handleUpdateIncident = async (id: string, updates: Partial<IncidentRecord>) => {
    if (!user) return
    await updateIncident(user.uid, id, updates)
    await logActivity(user.uid, {
      action: 'update',
      resource: 'incident',
      resourceId: id,
      status: 'ok',
      detail: updates.status ? `status=${updates.status}` : undefined,
    })
    await loadWorkspace(user)
    notify('Updated incident.')
  }

  const handleRetainIncident = async (inc: IncidentRecord) => {
    if (!user) return
    const res = await apiPost<{
      source: MemorySource
      documentId?: string
      connected?: boolean
      liveError?: string
    }>('/api/hindsight/retain', {
      bankId,
      service: inc.service,
      environment: inc.environment,
      outcome: 'failed',
      summary: inc.title,
      rootCause: inc.rootCause,
      impact: inc.errorSummary,
      resolution: inc.resolution,
      preventiveAction: inc.lessonsLearned,
      tags: ['incident', inc.service, inc.severity],
    })
    const liveOk = Boolean(res.connected && res.source !== 'local-demo')
    if (liveOk) {
      await updateIncident(user.uid, inc.id, {
        retainedInHindsight: true,
        hindsightDocumentId: res.documentId,
      })
    }
    await createMemoryLog(user.uid, {
      operation: 'retain',
      bankId,
      source: res.source,
      service: inc.service,
      environment: inc.environment,
      summary: inc.title,
      rootCause: inc.rootCause,
      resolution: inc.resolution,
      tags: ['incident', inc.service, inc.severity],
      hindsightDocumentId: res.documentId,
      isSynthetic: inc.isSynthetic,
    })
    await createMemoryReference(user.uid, {
      projectId: inc.projectId,
      incidentId: inc.id,
      hindsightBankId: bankId,
      hindsightDocumentId: res.documentId,
      memoryCategory: 'incident',
      source: res.source,
      summary: inc.title,
    }).catch(() => {})
    await logActivity(user.uid, {
      action: 'retain',
      resource: 'incident',
      resourceId: inc.id,
      status: liveOk ? 'ok' : 'warning',
      detail: liveOk ? `Hindsight (${res.source})` : 'Local Firestore mirror only',
    })
    await loadWorkspace(user)
    notify(
      liveOk
        ? `Retained incident to Hindsight (${res.source}).`
        : res.liveError || `Recorded incident locally (Hindsight Cloud not connected).`
    )
  }

  const handleLogMemory = async (
    payload: Omit<MemoryLogRecord, 'id' | 'ownerId' | 'createdAtIso'>
  ) => {
    if (!user) return
    await createMemoryLog(user.uid, payload)
    await loadWorkspace(user)
  }

  const handleSaveMessage = async (
    msg: Pick<AgentChatMessage, 'role' | 'content' | 'modelUsed' | 'source'>
  ) => {
    if (!user) return
    await createAgentMessage(user.uid, msg)
    setMessages((prev) => [
      ...prev,
      {
        id: `local-${Date.now()}-${Math.random()}`,
        ...msg,
        createdAtIso: new Date().toISOString(),
      },
    ])
  }

  const handleRetainNote = async (summary: string, service?: string) => {
    if (!user) return
    const res = await apiPost<{
      source: MemorySource
      documentId?: string
      connected?: boolean
      liveError?: string
    }>('/api/hindsight/retain', {
      bankId,
      service: service || 'pipeline-agent',
      environment: 'production',
      outcome: 'note',
      summary,
      tags: ['agent-insight'],
    })
    const liveOk = Boolean(res.connected && res.source !== 'local-demo')
    await createMemoryLog(user.uid, {
      operation: 'retain',
      bankId,
      source: res.source,
      service: service || 'pipeline-agent',
      environment: 'production',
      summary,
      tags: ['agent-insight'],
      hindsightDocumentId: res.documentId,
      isSynthetic: false,
    })
    await createMemoryReference(user.uid, {
      hindsightBankId: bankId,
      hindsightDocumentId: res.documentId,
      memoryCategory: 'insight',
      source: res.source,
      summary: summary.slice(0, 200),
    }).catch(() => {})
    await logActivity(user.uid, {
      action: 'retain',
      resource: 'agentNote',
      status: liveOk ? 'ok' : 'warning',
      detail: liveOk ? `Hindsight (${res.source})` : 'Local Firestore mirror only',
    })
    await loadWorkspace(user)
    notify(
      liveOk
        ? `Retained agent insight to Hindsight (${res.source}).`
        : res.liveError || 'Saved agent insight locally (Hindsight Cloud not connected).'
    )
  }

  const handleSaveRiskScore = async (
    dep: DeploymentRecord,
    result: RiskAssessmentResult
  ) => {
    if (!user) return
    await updateDeployment(user.uid, dep.id, {
      riskScore: result.evidenceScore,
      riskLevel: result.riskLevel,
    })
    const riskId = await createRiskAssessment(user.uid, {
      projectId: dep.projectId,
      deploymentId: dep.id,
      service: dep.service,
      version: dep.version,
      environment: dep.environment,
      riskScore: result.evidenceScore,
      riskCategory: result.riskLevel,
      identifiedRisks: result.contributingFactors.map((f) => f.factor),
      mitigationRecommendations: result.mitigations.map((m) => m.action),
      calculationBreakdown: result.calculationBreakdown,
      limitedAssessment: Boolean(result.limitedAssessment),
      aiProvider: result.aiProvider,
      modelUsed: result.modelUsed,
      memorySource: result.memorySource,
      memoryUsedCount: result.memoryUsedCount,
      headline: result.headline,
    })
    await logActivity(user.uid, {
      action: 'assess',
      resource: 'riskAssessment',
      resourceId: riskId,
      status: 'ok',
      detail: `${dep.service} ${dep.version} -> ${result.evidenceScore}/100 (${result.riskLevel})`,
    })
    setDeployments((prev) =>
      prev.map((d) =>
        d.id === dep.id ? { ...d, riskScore: result.evidenceScore, riskLevel: result.riskLevel } : d
      )
    )
    const [risks, logs] = await Promise.all([
      loadRiskAssessments(user.uid).catch(() => riskHistory),
      loadActivityLogs(user.uid).catch(() => activityLogs),
    ])
    setRiskHistory(risks)
    setActivityLogs(logs)
  }

  const handleCreateProject = async (
    payload: Omit<ProjectRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
  ) => {
    if (!user) return
    const id = await createProject(user.uid, payload)
    await logActivity(user.uid, {
      action: 'create',
      resource: 'project',
      resourceId: id,
      status: 'ok',
      detail: payload.name,
    })
    await loadWorkspace(user)
    notify(`Created project "${payload.name}".`)
  }

  const handleDeleteProject = async (id: string) => {
    if (!user) return
    await deleteProject(user.uid, id)
    await logActivity(user.uid, {
      action: 'delete',
      resource: 'project',
      resourceId: id,
      status: 'ok',
    })
    setProjects((prev) => prev.filter((p) => p.id !== id))
    notify('Removed project.')
  }

  const handleSavePreferences = async (
    nextBank: string,
    nextModel: GroqModelId,
    nextMode: ExplanationMode = explanationMode
  ) => {
    if (!user) return
    await updateUserPreferences(user.uid, {
      hindsightBankId: nextBank,
      preferredGroqModel: nextModel,
      explanationMode: nextMode,
    })
    setProfile((prev) =>
      prev
        ? {
            ...prev,
            hindsightBankId: nextBank,
            preferredGroqModel: nextModel,
            explanationMode: nextMode,
          }
        : prev
    )
  }

  const handleChangeExplanationMode = async (nextMode: ExplanationMode) => {
    setProfile((prev) => (prev ? { ...prev, explanationMode: nextMode } : prev))
    if (!user) return
    await updateUserPreferences(user.uid, { explanationMode: nextMode }).catch(() => {})
  }

  const handleDismissOnboarding = async () => {
    setShowOnboarding(false)
    setProfile((prev) => (prev ? { ...prev, onboardingCompleted: true } : prev))
    if (!user) return
    await updateUserPreferences(user.uid, { onboardingCompleted: true }).catch(() => {})
  }

  const handleSaveAnalysis = async (
    payload: Omit<ProblemAnalysisRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
  ): Promise<string | undefined> => {
    if (!user) return undefined
    const id = await createProblemAnalysis(user.uid, payload)
    await loadWorkspace(user)
    notify('Saved problem analysis to Firestore.')
    return id
  }

  const handleDeleteAnalysis = async (id: string) => {
    if (!user) return
    await deleteProblemAnalysis(user.uid, id)
    setSavedAnalyses((prev) => prev.filter((a) => a.id !== id))
    notify('Deleted saved analysis.')
  }

  const handleRetainAnalysis = async (
    analysis: ProblemAnalysisResult,
    savedId?: string
  ): Promise<{ source: MemorySource; documentId?: string; connected?: boolean; message?: string }> => {
    if (!user) return { source: 'local-demo', connected: false }
    const serviceName = (analysis.suggestedService || analysis.title || 'problem-analyzer').slice(0, 100)
    const rootCauseText = [
      analysis.sections.rootCauseSummary,
      analysis.sections.confirmedEvidence.length
        ? `Evidence: ${analysis.sections.confirmedEvidence.join(' | ')}`
        : '',
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 1950)

    const summaryText = [
      `[${analysis.domainLabel}] ${analysis.title}: ${analysis.problemSummary}`,
      analysis.sourceMeta.sourceUrl ? `Source: ${analysis.sourceMeta.sourceUrl}` : '',
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 950)

    const res = await apiPost<{
      source: MemorySource
      documentId?: string
      connected?: boolean
      message?: string
    }>('/api/hindsight/retain', {
      bankId,
      service: serviceName,
      environment: 'production',
      outcome: analysis.isDevOpsRelated ? 'failed' : 'note',
      summary: summaryText,
      rootCause: rootCauseText || undefined,
      impact: analysis.sections.whatIsTheImpact.slice(0, 950),
      resolution: analysis.sections.howCanItBeSolved.join(' | ').slice(0, 1950),
      preventiveAction: analysis.sections.howCanItBePrevented.join(' | ').slice(0, 1450),
      tags: Array.from(new Set(['problem-analyzer', ...(analysis.suggestedTags || [])])).slice(0, 10),
    })

    const liveOk = Boolean(res.connected && res.source !== 'local-demo')
    if (savedId && liveOk) {
      await updateProblemAnalysis(user.uid, savedId, {
        retainedInHindsight: true,
        hindsightDocumentId: res.documentId,
      })
    }

    await createMemoryLog(user.uid, {
      operation: 'retain',
      bankId,
      source: res.source,
      service: serviceName,
      environment: 'production',
      summary: summaryText,
      content: `${summaryText}\n\nRoot Cause: ${rootCauseText}`.slice(0, 5800),
      rootCause: rootCauseText || undefined,
      resolution: analysis.sections.howCanItBeSolved.join(' | ').slice(0, 1950),
      tags: Array.from(new Set(['problem-analyzer', ...(analysis.suggestedTags || [])])).slice(0, 12),
      hindsightDocumentId: res.documentId,
      isSynthetic: false,
    })

    await createMemoryReference(user.uid, {
      analysisId: savedId,
      hindsightBankId: bankId,
      hindsightDocumentId: res.documentId,
      memoryCategory: 'analysis',
      source: res.source,
      summary: summaryText.slice(0, 200),
    }).catch(() => {})

    await logActivity(user.uid, {
      action: 'retain',
      resource: 'problemAnalysis',
      resourceId: savedId,
      status: liveOk ? 'ok' : 'warning',
      detail: liveOk ? `Hindsight (${res.source})` : 'Local Firestore mirror only',
    })

    await loadWorkspace(user)
    return res
  }

  const handleSignOut = async () => {
    await signOut(auth)
    setProfile(null)
    setProjects([])
    setDeployments([])
    setIncidents([])
    setMemoryLogs([])
    setMessages([])
    setSavedAnalyses([])
    setRiskHistory([])
    setActivityLogs([])
    setSelectedDeployment(null)
    setAgentAnalysisContext(null)
    setShowOnboarding(false)
  }

  // Cinematic Laser Engrave intro (no Skip Intro option)
  if (showIntro && !REC_MODE) {
    return <LaserEngrave onComplete={() => setShowIntro(false)} />
  }

  if (showIntro && REC_MODE) {
    return <LaserEngrave />
  }

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white font-[var(--mono)] text-xs uppercase tracking-widest text-[#555555]">
        Initializing NEXOPS…
      </div>
    )
  }

  if (!user || isUnverifiedPasswordUser) {
    return (
      <PipLogin
        onReplayIntro={() => setShowIntro(true)}
        unverifiedUser={isUnverifiedPasswordUser ? user : null}
        initialNotice={authNotice}
        onClearInitialNotice={() => setAuthNotice(null)}
        onEmailVerified={(verifiedUser) => {
          setUser(verifiedUser)
          setAuthVersion((v) => v + 1)
        }}
      />
    )
  }

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-white text-[#111111]">
        <AtlasNav
          onOpenCaseStudy={() => setCaseStudyOpen(true)}
          onSignOut={() => void handleSignOut()}
          userEmail={user.email}
        />

        <HeroSection onOpenCaseStudy={() => setCaseStudyOpen(true)} />

        <main>
          <OverviewView
            deployments={deployments}
            incidents={incidents}
            memoryLogs={memoryLogs}
            integrations={integrations}
            onOpenGuidedDemo={() => setCaseStudyOpen(true)}
            onSeedDemo={handleSeedDemo}
            seeding={seeding}
            hasSynthetic={hasSynthetic}
            projectsCount={projects.length}
            savedAnalysesCount={savedAnalyses.length}
            activityCount={activityLogs.length}
            showOnboarding={showOnboarding}
            onDismissOnboarding={() => void handleDismissOnboarding()}
          />

          <DeploymentsView
            deployments={deployments}
            onCreateDeployment={handleCreateDeployment}
            onUpdateDeployment={handleUpdateDeployment}
            onRetainDeployment={handleRetainDeployment}
            onAnalyzeRisk={(dep) => {
              setSelectedDeployment(dep)
              scrollToTarget('#risk')
            }}
            onAskAgent={(dep) => {
              setSelectedDeployment(dep)
              scrollToTarget('#agent')
            }}
          />

          <MemoryCenterView
            bankId={bankId}
            integrations={integrations}
            memoryLogs={memoryLogs}
            onLogMemory={handleLogMemory}
            onRefreshStatus={refreshIntegrations}
          />

          <IncidentsView
            incidents={incidents}
            onCreateIncident={handleCreateIncident}
            onRetainIncident={handleRetainIncident}
            onUpdateIncident={handleUpdateIncident}
          />

          <ProblemAnalyzerView
            bankId={bankId}
            preferredModel={preferredModel}
            explanationMode={explanationMode}
            memoryLogs={memoryLogs}
            savedAnalyses={savedAnalyses}
            onChangeExplanationMode={(m) => void handleChangeExplanationMode(m)}
            onAskAssistant={(analysis) => {
              setAgentAnalysisContext(analysis)
              scrollToTarget('#agent')
            }}
            onSaveAnalysis={handleSaveAnalysis}
            onDeleteAnalysis={handleDeleteAnalysis}
            onRetainAnalysis={handleRetainAnalysis}
          />

          <AgentView
            bankId={bankId}
            preferredModel={preferredModel}
            explanationMode={explanationMode}
            integrations={integrations}
            deployments={deployments}
            memoryLogs={memoryLogs}
            messages={messages}
            selectedDeployment={selectedDeployment}
            analysisContext={agentAnalysisContext}
            onChangeExplanationMode={(m) => void handleChangeExplanationMode(m)}
            onClearAnalysisContext={() => setAgentAnalysisContext(null)}
            onSaveMessage={handleSaveMessage}
            onRetainNote={handleRetainNote}
          />

          <RiskAnalysisView
            bankId={bankId}
            preferredModel={preferredModel}
            deployments={deployments}
            incidents={incidents}
            memoryLogs={memoryLogs}
            riskHistory={riskHistory}
            onSaveRiskScore={handleSaveRiskScore}
          />

          <SettingsView
            bankId={bankId}
            preferredModel={preferredModel}
            explanationMode={explanationMode}
            integrations={integrations}
            userEmail={user.email}
            displayName={profile?.displayName || user.displayName}
            photoURL={profile?.photoURL || user.photoURL}
            role={profile?.role}
            accountStatus={profile?.accountStatus}
            authProvider={detectAuthProvider(user).authProvider}
            emailVerified={user.emailVerified}
            createdAtIso={profile?.createdAtIso}
            lastLoginAtIso={profile?.lastLoginAtIso}
            projects={projects}
            activityLogs={activityLogs}
            serviceIntegrations={serviceIntegrations}
            monitoringChecks={monitoringChecks}
            earlyWarnings={earlyWarnings}
            notifications={notificationLogs}
            notificationPrefs={profile?.notificationPrefs}
            onSavePreferences={handleSavePreferences}
            onCreateProject={handleCreateProject}
            onDeleteProject={handleDeleteProject}
            onConnectIntegration={async ({ provider, label, target, intervalMinutes }) => {
              const verify = await apiPost<{
                verified: boolean
                status: IntegrationConnectionStatus
                dataOrigin: DataOrigin
                permissionsGranted: string[]
                target: string
                statusCode?: number
                latencyMs?: number
                sslDaysRemaining?: number
                sslValid?: boolean
                sslIssuer?: string
                sslValidTo?: string
                signalSummary: string
                error?: string
                checkedAtIso: string
              }>('/api/integrations/verify', { provider, target })

              const id = await createServiceIntegration(user.uid, {
                provider,
                label,
                target: verify.target === '[REDACTED]' ? target.slice(0, 80) : verify.target,
                status: verify.status,
                monitoringEnabled: verify.verified,
                intervalMinutes,
                permissionsGranted: verify.permissionsGranted,
                lastVerifiedAtIso: verify.verified ? verify.checkedAtIso : undefined,
                lastCheckedAtIso: verify.checkedAtIso,
                lastStatusCode: verify.statusCode,
                lastLatencyMs: verify.latencyMs,
                lastSslDaysRemaining: verify.sslDaysRemaining,
                lastError: verify.error,
                dataOrigin: verify.dataOrigin,
              })

              await createMonitoringCheck(user.uid, {
                integrationId: id,
                provider,
                target: verify.target === '[REDACTED]' ? 'redacted' : verify.target,
                label,
                ok: verify.verified,
                statusCode: verify.statusCode,
                latencyMs: verify.latencyMs,
                dataOrigin: verify.dataOrigin,
                sslValid: verify.sslValid,
                sslDaysRemaining: verify.sslDaysRemaining,
                sslIssuer: verify.sslIssuer,
                sslValidTo: verify.sslValidTo,
                signalSummary: verify.signalSummary,
                errorMessage: verify.error,
                checkedAtIso: verify.checkedAtIso,
              })

              await logActivity(user.uid, {
                action: 'connect',
                resource: 'integration',
                resourceId: id,
                status: verify.verified ? 'ok' : 'warning',
                detail: `${provider}:${label} (${verify.status})`,
              })

              const [svcs, chks, logs] = await Promise.all([
                loadServiceIntegrations(user.uid).catch(() => serviceIntegrations),
                loadMonitoringChecks(user.uid).catch(() => monitoringChecks),
                loadActivityLogs(user.uid).catch(() => activityLogs),
              ])
              setServiceIntegrations(svcs)
              setMonitoringChecks(chks)
              setActivityLogs(logs)

              return {
                verified: verify.verified,
                status: verify.status,
                message: verify.verified
                  ? `Verified & connected "${label}": ${verify.signalSummary}`
                  : `Saved as ${verify.status} (NOT connected): ${verify.error || verify.signalSummary}`,
              }
            }}
            onRunMonitoringCheck={async (integration) => {
              const probe = await apiPost<{
                ok: boolean
                statusCode?: number
                latencyMs?: number
                dataOrigin: DataOrigin
                sslValid?: boolean
                sslDaysRemaining?: number
                sslIssuer?: string
                sslValidTo?: string
                signalSummary: string
                errorMessage?: string
                recentFailureCount?: number
                checkedAtIso: string
              }>('/api/monitoring/check', {
                integrationId: integration.id,
                provider: integration.provider,
                target: integration.target,
                label: integration.label,
              })

              await createMonitoringCheck(user.uid, {
                integrationId: integration.id,
                provider: integration.provider,
                target: integration.target,
                label: integration.label,
                ok: probe.ok,
                statusCode: probe.statusCode,
                latencyMs: probe.latencyMs,
                dataOrigin: probe.dataOrigin,
                sslValid: probe.sslValid,
                sslDaysRemaining: probe.sslDaysRemaining,
                sslIssuer: probe.sslIssuer,
                sslValidTo: probe.sslValidTo,
                signalSummary: probe.signalSummary,
                errorMessage: probe.errorMessage,
                recentFailureCount: probe.recentFailureCount,
                checkedAtIso: probe.checkedAtIso,
              })

              const nextStatus: IntegrationConnectionStatus = probe.ok
                ? 'connected'
                : probe.statusCode === 401 || probe.statusCode === 403
                  ? 'revoked'
                  : 'error'
              await updateServiceIntegration(user.uid, integration.id, {
                status: nextStatus,
                lastCheckedAtIso: probe.checkedAtIso,
                ...(probe.ok ? { lastVerifiedAtIso: probe.checkedAtIso } : {}),
                ...(typeof probe.statusCode === 'number' ? { lastStatusCode: probe.statusCode } : {}),
                ...(typeof probe.latencyMs === 'number' ? { lastLatencyMs: probe.latencyMs } : {}),
                ...(typeof probe.sslDaysRemaining === 'number'
                  ? { lastSslDaysRemaining: probe.sslDaysRemaining }
                  : {}),
                lastError: probe.errorMessage || '',
                dataOrigin: probe.dataOrigin,
              })

              const [svcs, chks] = await Promise.all([
                loadServiceIntegrations(user.uid).catch(() => serviceIntegrations),
                loadMonitoringChecks(user.uid).catch(() => monitoringChecks),
              ])
              setServiceIntegrations(svcs)
              setMonitoringChecks(chks)

              return {
                ok: probe.ok,
                message: `${integration.label}: ${probe.signalSummary}`,
              }
            }}
            onToggleIntegrationMonitoring={async (integration) => {
              await updateServiceIntegration(user.uid, integration.id, {
                monitoringEnabled: !integration.monitoringEnabled,
              })
              setServiceIntegrations((prev) =>
                prev.map((x) =>
                  x.id === integration.id ? { ...x, monitoringEnabled: !x.monitoringEnabled } : x
                )
              )
            }}
            onDisconnectIntegration={async (id) => {
              await deleteServiceIntegration(user.uid, id)
              await logActivity(user.uid, {
                action: 'disconnect',
                resource: 'integration',
                resourceId: id,
                status: 'ok',
              })
              setServiceIntegrations((prev) => prev.filter((x) => x.id !== id))
              notify('Service disconnected and removed.')
            }}
            onEvaluateEarlyWarnings={async () => {
              const evalRes = await apiPost<{
                warnings: Array<{
                  integrationId?: string
                  service: string
                  category: EarlyWarningCategory
                  severity: IncidentSeverity
                  title: string
                  whatDetected: string
                  whyItMightHappen: string
                  supportingEvidence: string[]
                  impactIfIgnored: string
                  whatToDoNow: string[]
                  howToPrevent: string[]
                  dataOrigin: DataOrigin
                  dedupKey: string
                }>
                basisNotice: string
                evaluatedAtIso: string
              }>('/api/warnings/evaluate', {
                checks: monitoringChecks.slice(0, 100),
                deployments: deployments
                  .filter((d) => !d.isSynthetic)
                  .slice(0, 60)
                  .map((d) => ({
                    service: d.service,
                    version: d.version,
                    environment: d.environment,
                    status: d.status,
                    errorMessage: d.errorMessage,
                    createdAtIso: d.createdAtIso,
                  })),
                incidents: incidents
                  .filter((i) => !i.isSynthetic)
                  .slice(0, 60)
                  .map((i) => ({
                    service: i.service,
                    title: i.title,
                    severity: i.severity,
                    status: i.status,
                    rootCause: i.rootCause,
                    createdAtIso: i.createdAtIso,
                  })),
              })

              for (const w of evalRes.warnings) {
                const existing = earlyWarnings.find(
                  (ew) => ew.dedupKey === w.dedupKey && ew.status !== 'resolved'
                )
                if (existing) {
                  await updateEarlyWarning(user.uid, existing.id, {
                    severity: w.severity,
                    whatDetected: w.whatDetected,
                    whyItMightHappen: w.whyItMightHappen,
                    supportingEvidence: w.supportingEvidence,
                    impactIfIgnored: w.impactIfIgnored,
                    whatToDoNow: w.whatToDoNow,
                    howToPrevent: w.howToPrevent,
                    occurrenceCount: existing.occurrenceCount + 1,
                    lastDetectedAtIso: evalRes.evaluatedAtIso,
                  })
                } else {
                  await createEarlyWarning(user.uid, {
                    ...w,
                    status: 'active',
                    occurrenceCount: 1,
                    lastDetectedAtIso: evalRes.evaluatedAtIso,
                  })
                  if (
                    profile?.notificationPrefs?.browserEnabled &&
                    (w.severity === 'high' || w.severity === 'critical')
                  ) {
                    const shown = showBrowserNotification(`NEXOPS Warning: ${w.service}`, w.title)
                    await createNotificationLog(user.uid, {
                      channel: 'browser',
                      severity: w.severity === 'critical' ? 'critical' : 'high',
                      title: w.title,
                      message: w.whatDetected,
                      dedupKey: w.dedupKey,
                      deliveryStatus: shown.delivered ? 'delivered' : 'failed',
                      deliveryDetail: shown.detail,
                    })
                  }
                }
              }

              const [warns, notifs] = await Promise.all([
                loadEarlyWarnings(user.uid).catch(() => earlyWarnings),
                loadNotifications(user.uid).catch(() => notificationLogs),
              ])
              setEarlyWarnings(warns)
              setNotificationLogs(notifs)

              return {
                count: evalRes.warnings.length,
                message:
                  evalRes.warnings.length > 0
                    ? `Detected ${evalRes.warnings.length} evidence-backed warning(s). ${evalRes.basisNotice}`
                    : `No warning thresholds triggered. ${evalRes.basisNotice}`,
              }
            }}
            onUpdateWarningStatus={async (id, status) => {
              await updateEarlyWarning(user.uid, id, {
                status,
                ...(status === 'resolved' ? { resolvedAtIso: new Date().toISOString() } : {}),
              })
              setEarlyWarnings((prev) =>
                prev.map((w) => (w.id === id ? { ...w, status } : w))
              )
            }}
            onSaveNotificationPrefs={async (prefs) => {
              await updateUserPreferences(user.uid, { notificationPrefs: prefs })
              setProfile((prev) => (prev ? { ...prev, notificationPrefs: prefs } : prev))
            }}
            onSendTestNotification={async (prefs) => {
              const title = 'NEXOPS Test Alert'
              const message = 'This confirms your notification channel and alert rules.'
              const dedupKey = `test-alert:${user.uid}`
              if (prefs.browserEnabled) {
                const shown = showBrowserNotification(title, message)
                await createNotificationLog(user.uid, {
                  channel: 'browser',
                  severity: 'warning',
                  title,
                  message,
                  dedupKey,
                  deliveryStatus: shown.delivered ? 'delivered' : 'failed',
                  deliveryDetail: shown.detail,
                })
              }
              const res = await apiPost<{
                deliveryStatus: NotificationDeliveryStatus
                deliveryDetail: string
                providerMessageId?: string
              }>('/api/notifications/send', {
                channel: 'email',
                severity: 'warning',
                title,
                message,
                dedupKey,
                preferences: prefs,
                recentNotifications: notificationLogs.slice(0, 30).map((n) => ({
                  dedupKey: n.dedupKey,
                  createdAtIso: n.createdAtIso,
                  deliveryStatus: n.deliveryStatus,
                })),
              })
              await createNotificationLog(user.uid, {
                channel: 'email',
                severity: 'warning',
                title,
                message,
                dedupKey,
                deliveryStatus: res.deliveryStatus,
                deliveryDetail: res.deliveryDetail,
                providerMessageId: res.providerMessageId,
              })
              setNotificationLogs(await loadNotifications(user.uid).catch(() => notificationLogs))
              return { status: res.deliveryStatus, detail: res.deliveryDetail }
            }}
            onExportUserData={() => {
              const bundle = {
                exportedAtIso: new Date().toISOString(),
                email: user.email,
                projects,
                serviceIntegrations,
                monitoringChecks,
                earlyWarnings,
                notifications: notificationLogs,
                deployments,
                incidents,
                riskHistory,
                savedAnalyses,
              }
              const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
              const href = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = href
              a.download = `nexops-export-${new Date().toISOString().slice(0, 10)}.json`
              a.click()
              URL.revokeObjectURL(href)
              notify('Workspace JSON exported.')
            }}
            onClearMonitoringHistory={async () => {
              await clearMonitoringHistoryData(user.uid)
              setMonitoringChecks([])
              setEarlyWarnings([])
              setNotificationLogs([])
              await logActivity(user.uid, {
                action: 'delete',
                resource: 'monitoringHistory',
                status: 'ok',
              })
            }}
            onRefreshStatus={refreshIntegrations}
            onRefreshAuthProfile={async () => {
              if (auth.currentUser) {
                await auth.currentUser.reload()
                setUser(auth.currentUser)
                setAuthVersion((v) => v + 1)
                await loadWorkspace(auth.currentUser)
              }
            }}
            onSeedDemo={handleSeedDemo}
            onClearDemo={handleClearDemo}
            onOpenOnboarding={() => {
              setShowOnboarding(true)
              scrollToTarget('#overview')
            }}
            onReplayIntro={() => setShowIntro(true)}
            onSignOut={() => void handleSignOut()}
          />
        </main>

        <ClosingSection onOpenCaseStudy={() => setCaseStudyOpen(true)} />

        <footer className="foot">
          <div className="wrap">
            <div className="foot__grid">
              <div className="foot__brand">
                <LogoMark size={26} />
                <span>NEXOPS</span>
              </div>

              <div className="foot__clocks">
                <WorldClock city="San Francisco" tz="America/Los_Angeles" />
                <WorldClock city="London" tz="Europe/London" />
                <WorldClock city="Hyderabad" tz="Asia/Kolkata" />
                <WorldClock city="Tokyo" tz="Asia/Tokyo" />
              </div>

              <div className="foot__links">
                <a
                  href="#overview"
                  onClick={(e) => {
                    e.preventDefault()
                    scrollToTarget('#overview')
                  }}
                >
                  Overview
                </a>
                <a
                  href="#deployments"
                  onClick={(e) => {
                    e.preventDefault()
                    scrollToTarget('#deployments')
                  }}
                >
                  Deployments
                </a>
                <a
                  href="#memory"
                  onClick={(e) => {
                    e.preventDefault()
                    scrollToTarget('#memory')
                  }}
                >
                  Memory
                </a>
                <a
                  href="#incidents"
                  onClick={(e) => {
                    e.preventDefault()
                    scrollToTarget('#incidents')
                  }}
                >
                  Incidents
                </a>
                <a
                  href="#analyzer"
                  onClick={(e) => {
                    e.preventDefault()
                    scrollToTarget('#analyzer')
                  }}
                >
                  Analyzer
                </a>
                <a
                  href="#agent"
                  onClick={(e) => {
                    e.preventDefault()
                    scrollToTarget('#agent')
                  }}
                >
                  Agent
                </a>
                <a
                  href="#risk"
                  onClick={(e) => {
                    e.preventDefault()
                    scrollToTarget('#risk')
                  }}
                >
                  Risk Ledger
                </a>
                <a
                  href="#settings"
                  onClick={(e) => {
                    e.preventDefault()
                    scrollToTarget('#settings')
                  }}
                >
                  Settings
                </a>
              </div>

              <p className="foot__copy">
                NEXOPS – Intelligent DevOps Risk &amp; Memory Platform · Analyze • Remember • Prevent.
                {user.email ? ` Signed in as ${user.email}.` : ''}
              </p>
            </div>
          </div>
        </footer>

        <CaseStudyModal
          open={caseStudyOpen}
          onClose={() => setCaseStudyOpen(false)}
          onOpenRisk={() => scrollToTarget('#risk')}
          onOpenMemory={() => scrollToTarget('#memory')}
        />

        {toast && (
          <div
            role="status"
            className="fixed bottom-6 left-6 z-50 border border-[#111111] bg-white px-4 py-2.5 text-xs font-medium text-[#111111]"
          >
            {toast}
          </div>
        )}
      </div>
    </ErrorBoundary>
  )
}
