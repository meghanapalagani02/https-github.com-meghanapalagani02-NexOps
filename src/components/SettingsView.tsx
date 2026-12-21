import { useEffect, useRef, useState, type FormEvent } from 'react'
import { EmailAuthProvider, linkWithCredential, linkWithPopup } from 'firebase/auth'
import { auth, googleProvider } from '../lib/firebase'
import { mapFirebaseAuthError, validateConfirmPassword, validateStrongPassword } from '../lib/authValidation'
import { apiGet, apiPost } from '../lib/api'
import {
  deleteOAuthVaultEnvelope,
  loadOAuthVaultEnvelopes,
  saveOAuthVaultEnvelope,
  type StoredEncryptedOAuthEnvelope,
} from '../lib/firestoreStore'
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  type BrowserNotificationPermission,
} from '../lib/browserNotifications'
import type {
  ActivityLogRecord,
  AuthProviderType,
  EarlyWarningRecord,
  Environment,
  ExplanationMode,
  GroqModelId,
  IntegrationProviderDescriptor,
  IntegrationProviderId,
  IntegrationStatus,
  MonitoringCheckRecord,
  MonitoringIntervalMinutes,
  NotificationPreferences,
  NotificationRecord,
  ProjectRecord,
  ServiceIntegrationRecord,
} from '../../shared/types.ts'

interface SettingsViewProps {
  bankId: string
  preferredModel: GroqModelId
  explanationMode: ExplanationMode
  integrations: IntegrationStatus | null
  userEmail?: string | null
  displayName?: string | null
  photoURL?: string | null
  role?: string
  accountStatus?: string
  authProvider?: AuthProviderType
  emailVerified?: boolean
  createdAtIso?: string
  lastLoginAtIso?: string
  projects?: ProjectRecord[]
  activityLogs?: ActivityLogRecord[]
  serviceIntegrations?: ServiceIntegrationRecord[]
  monitoringChecks?: MonitoringCheckRecord[]
  earlyWarnings?: EarlyWarningRecord[]
  notifications?: NotificationRecord[]
  notificationPrefs?: NotificationPreferences
  onSavePreferences: (bankId: string, model: GroqModelId, explanationMode: ExplanationMode) => Promise<void>
  onCreateProject?: (payload: Omit<ProjectRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>) => Promise<void>
  onDeleteProject?: (id: string) => Promise<void>
  onConnectIntegration?: (params: {
    provider: IntegrationProviderId
    label: string
    target: string
    intervalMinutes: MonitoringIntervalMinutes
  }) => Promise<{ verified: boolean; status: string; message: string }>
  onRunMonitoringCheck?: (integration: ServiceIntegrationRecord) => Promise<{ ok: boolean; message: string }>
  onToggleIntegrationMonitoring?: (integration: ServiceIntegrationRecord) => Promise<void>
  onDisconnectIntegration?: (id: string) => Promise<void>
  onEvaluateEarlyWarnings?: () => Promise<{ count: number; message: string }>
  onUpdateWarningStatus?: (id: string, status: 'acknowledged' | 'resolved') => Promise<void>
  onSaveNotificationPrefs?: (prefs: NotificationPreferences) => Promise<void>
  onSendTestNotification?: (prefs: NotificationPreferences) => Promise<{ status: string; detail: string }>
  onExportUserData?: () => void
  onClearMonitoringHistory?: () => Promise<void>
  onRefreshStatus: () => Promise<void>
  onRefreshAuthProfile?: () => Promise<void>
  onSeedDemo: () => Promise<void>
  onClearDemo: () => Promise<void>
  onOpenOnboarding?: () => void
  onReplayIntro: () => void
  onSignOut: () => void
}

export function SettingsView({
  bankId,
  preferredModel,
  explanationMode,
  integrations,
  userEmail,
  displayName,
  photoURL,
  role = 'user',
  accountStatus = 'active',
  authProvider = 'password',
  emailVerified = false,
  createdAtIso,
  lastLoginAtIso,
  projects = [],
  activityLogs = [],
  serviceIntegrations = [],
  monitoringChecks = [],
  earlyWarnings = [],
  notifications = [],
  notificationPrefs,
  onSavePreferences,
  onCreateProject,
  onDeleteProject,
  onConnectIntegration,
  onRunMonitoringCheck,
  onToggleIntegrationMonitoring,
  onDisconnectIntegration,
  onEvaluateEarlyWarnings,
  onUpdateWarningStatus,
  onSaveNotificationPrefs,
  onSendTestNotification,
  onExportUserData,
  onClearMonitoringHistory,
  onRefreshStatus,
  onRefreshAuthProfile,
  onSeedDemo,
  onClearDemo,
  onOpenOnboarding,
  onReplayIntro,
  onSignOut,
}: SettingsViewProps) {
  const [draftBank, setDraftBank] = useState(bankId)
  const [draftModel, setDraftModel] = useState<GroqModelId>(preferredModel)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Account linking state (keeps existing UID & workspace data)
  const [showLinkPwd, setShowLinkPwd] = useState(false)
  const [linkPwd, setLinkPwd] = useState('')
  const [linkPwdConfirm, setLinkPwdConfirm] = useState('')

  // Minimal project creation form matching existing design tokens
  const [projName, setProjName] = useState('')
  const [projRepo, setProjRepo] = useState('')
  const [projEnv, setProjEnv] = useState<Environment>('production')

  // Universal Integration Center state
  const [catalog, setCatalog] = useState<IntegrationProviderDescriptor[]>([])
  const [intProvider, setIntProvider] = useState<IntegrationProviderId>('website')
  const [intLabel, setIntLabel] = useState('')
  const [intTarget, setIntTarget] = useState('')
  const [intInterval, setIntInterval] = useState<MonitoringIntervalMinutes>(15)

  // Notification channel & preference state
  const [emailChannelConfigured, setEmailChannelConfigured] = useState<boolean | null>(null)
  const [browserPerm, setBrowserPerm] = useState<BrowserNotificationPermission>(() =>
    getBrowserNotificationPermission()
  )
  const [draftPrefs, setDraftPrefs] = useState<NotificationPreferences>(
    notificationPrefs || {
      emailEnabled: false,
      browserEnabled: false,
      mobilePushEnabled: false,
      notifyEmail: userEmail || '',
      minSeverity: 'warning',
      cooldownMinutes: 60,
      notifyOnRecovery: true,
    }
  )
  const [confirmClearMonitoring, setConfirmClearMonitoring] = useState(false)

  // Per-user OAuth connection state (GitHub & Vercel)
  type OAuthStatusItem = {
    provider: 'github' | 'vercel'
    connected: boolean
    status: string
    accountLabel?: string
    scopes: string[]
    configuredOnServer: boolean
    callbackUrl: string
    missingEnvVars: string[]
    lastError?: string
  }
  const [oauthState, setOauthState] = useState<{
    github: OAuthStatusItem | null
    vercel: OAuthStatusItem | null
    encryptionKeyPersistent: boolean
  }>({ github: null, vercel: null, encryptionKeyPersistent: true })
  const [oauthBusy, setOauthBusy] = useState<'github' | 'vercel' | null>(null)
  const popupRef = useRef<Window | null>(null)

  const refreshOAuthConnections = async () => {
    const uid = auth.currentUser?.uid
    if (!uid) return
    try {
      const envelopes = await loadOAuthVaultEnvelopes(uid).catch(() => ({} as Partial<Record<'github' | 'vercel', StoredEncryptedOAuthEnvelope>>))
      const res = await apiPost<{
        github: OAuthStatusItem
        vercel: OAuthStatusItem
        encryptionKeyPersistent: boolean
      }>('/api/oauth/connections/sync', {
        githubEnvelope: envelopes.github,
        vercelEnvelope: envelopes.vercel,
      })
      setOauthState({
        github: res.github,
        vercel: res.vercel,
        encryptionKeyPersistent: res.encryptionKeyPersistent,
      })
    } catch {
      // Keep previous status silently on transient errors
    }
  }

  useEffect(() => {
    if (notificationPrefs) {
      setDraftPrefs(notificationPrefs)
    }
  }, [notificationPrefs])

  useEffect(() => {
    let active = true
    void apiGet<{ providers: IntegrationProviderDescriptor[] }>('/api/integrations/catalog')
      .then((res) => {
        if (active && Array.isArray(res.providers)) setCatalog(res.providers)
      })
      .catch(() => {})
    void apiGet<{ email?: { configured?: boolean } }>('/api/notifications/channels')
      .then((res) => {
        if (active) setEmailChannelConfigured(Boolean(res.email?.configured))
      })
      .catch(() => {})
    void refreshOAuthConnections()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Strict exact same-origin check per OAuth popup security rules
      if (event.origin !== window.location.origin) return
      if (popupRef.current && event.source !== popupRef.current) return
      const data = event.data as { type?: string; provider?: 'github' | 'vercel'; accountLabel?: string; error?: string } | null
      if (!data || (data.provider !== 'github' && data.provider !== 'vercel')) return
      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        const provider = data.provider
        popupRef.current = null
        setOauthBusy(null)
        void (async () => {
          const uid = auth.currentUser?.uid
          if (uid) {
            try {
              const envRes = await apiGet<{ envelope: StoredEncryptedOAuthEnvelope }>(`/api/oauth/${provider}/envelope`)
              await saveOAuthVaultEnvelope(uid, envRes.envelope)
            } catch {
              // Envelope persistence is best-effort for cold starts
            }
          }
          await refreshOAuthConnections()
          setFeedback(`${provider === 'github' ? 'GitHub' : 'Vercel'} account connected${data.accountLabel ? ` (${data.accountLabel})` : ''}.`)
        })()
      } else if (data.type === 'OAUTH_AUTH_ERROR') {
        popupRef.current = null
        setOauthBusy(null)
        setFeedback(data.error || `${data.provider} authorization failed.`)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  const handleStartOAuth = async (provider: 'github' | 'vercel') => {
    const user = auth.currentUser
    if (!user) return
    setOauthBusy(provider)
    setFeedback(null)
    try {
      const idToken = await user.getIdToken()
      const res = await fetch(`/api/oauth/${provider}/start`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      })
      const payload = (await res.json().catch(() => ({}))) as { url?: string; error?: string; missingEnvVars?: string[] }
      if (!res.ok || !payload.url) {
        setOauthBusy(null)
        const extra = payload.missingEnvVars?.length ? ` (missing: ${payload.missingEnvVars.join(', ')})` : ''
        setFeedback(`${payload.error || 'Could not start authorization.'}${extra}`)
        return
      }
      const popup = window.open(payload.url, 'nexops_oauth_popup', 'width=600,height=700')
      if (!popup) {
        setOauthBusy(null)
        setFeedback('Authorization popup was blocked by your browser. Please allow popups and try again.')
        return
      }
      popupRef.current = popup
      const poll = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(poll)
          popupRef.current = null
          setOauthBusy(null)
          void refreshOAuthConnections()
        }
      }, 600)
    } catch (err) {
      setOauthBusy(null)
      setFeedback(err instanceof Error ? err.message : 'Failed to initiate OAuth flow.')
    }
  }

  const handleDisconnectOAuth = async (provider: 'github' | 'vercel') => {
    const uid = auth.currentUser?.uid
    if (!uid) return
    setOauthBusy(provider)
    try {
      const envelopes = await loadOAuthVaultEnvelopes(uid).catch(() => ({} as Partial<Record<'github' | 'vercel', StoredEncryptedOAuthEnvelope>>))
      const res = await apiPost<{ detail?: string }>(`/api/oauth/${provider}/disconnect`, {
        envelope: envelopes[provider],
      })
      await deleteOAuthVaultEnvelope(uid, provider).catch(() => {})
      await refreshOAuthConnections()
      setFeedback(res.detail || `${provider} disconnected.`)
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : `Failed to disconnect ${provider}.`)
    } finally {
      setOauthBusy(null)
    }
  }

  const handleConnectService = async (e: FormEvent) => {
    e.preventDefault()
    if (!onConnectIntegration || !intLabel.trim() || !intTarget.trim()) return
    setBusy(true)
    setFeedback(null)
    try {
      const res = await onConnectIntegration({
        provider: intProvider,
        label: intLabel.trim(),
        target: intTarget.trim(),
        intervalMinutes: intInterval,
      })
      setFeedback(res.message)
      if (res.verified) {
        setIntLabel('')
        setIntTarget('')
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed verifying connection.')
    } finally {
      setBusy(false)
    }
  }

  const handleLinkGoogle = async () => {
    const cur = auth.currentUser
    if (!cur) return
    setBusy(true)
    setFeedback(null)
    try {
      await linkWithPopup(cur, googleProvider)
      await onRefreshAuthProfile?.()
      setFeedback('Google account linked. You can now sign in with Google or Email & Password using the same workspace.')
    } catch (err) {
      setFeedback(mapFirebaseAuthError(err))
    } finally {
      setBusy(false)
    }
  }

  const handleLinkPassword = async (e: FormEvent) => {
    e.preventDefault()
    const cur = auth.currentUser
    if (!cur || !cur.email) return
    const pwdErr = validateStrongPassword(linkPwd)
    const confirmErr = validateConfirmPassword(linkPwd, linkPwdConfirm)
    if (pwdErr || confirmErr) {
      setFeedback(pwdErr || confirmErr || 'Check your password requirements.')
      return
    }
    setBusy(true)
    setFeedback(null)
    try {
      const cred = EmailAuthProvider.credential(cur.email, linkPwd)
      await linkWithCredential(cur, cred)
      setLinkPwd('')
      setLinkPwdConfirm('')
      setShowLinkPwd(false)
      await onRefreshAuthProfile?.()
      setFeedback('Email & Password sign-in linked to your account. Your UID and workspace data were preserved.')
    } catch (err) {
      setFeedback(mapFirebaseAuthError(err))
    } finally {
      setBusy(false)
    }
  }

  const testHindsight = async () => {
    setBusy(true)
    setFeedback(null)
    try {
      const res = await apiPost<{
        configured: boolean
        connected: boolean
        mode: string
        apiVersion?: string
        error?: string
      }>('/api/integrations/hindsight/test', { bankId: draftBank })
      setFeedback(
        res.connected
          ? `Hindsight reachable (${res.mode}${res.apiVersion ? ` · v${res.apiVersion}` : ''}).`
          : res.error || 'Hindsight unavailable.'
      )
      await onRefreshStatus()
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Test failed.')
    } finally {
      setBusy(false)
    }
  }

  const testGroq = async () => {
    setBusy(true)
    setFeedback(null)
    try {
      const res = await apiPost<{
        configured: boolean
        connected: boolean
        modelUsed: string
        latencyMs: number
        error?: string
      }>('/api/integrations/groq/test', { model: draftModel })
      setFeedback(
        res.connected
          ? `Groq reachable (${res.modelUsed} · ${res.latencyMs}ms).`
          : res.error || 'Groq unavailable.'
      )
      await onRefreshStatus()
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Test failed.')
    } finally {
      setBusy(false)
    }
  }

  const handleAddProject = async (e: FormEvent) => {
    e.preventDefault()
    if (!onCreateProject || !projName.trim()) return
    setBusy(true)
    setFeedback(null)
    try {
      await onCreateProject({
        name: projName.trim(),
        repositoryUrl: projRepo.trim() || undefined,
        defaultEnvironment: projEnv,
      })
      setProjName('')
      setProjRepo('')
      setFeedback('Project saved to Firestore.')
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to create project.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="overview-paper" id="settings">
      <div className="wrap">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-6 border-b border-[rgba(17,17,17,0.18)] pb-6">
          <div>
            <span className="atlas-kicker atlas-kicker--red">07 / Settings &amp; Integrations</span>
            <h2 className="display display--sm mt-3">
              System <em>wiring</em>
            </h2>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {onOpenOnboarding && (
              <button type="button" onClick={onOpenOnboarding} className="btn btn--outline btn--sm">
                Quick Start Guide
              </button>
            )}
            <button type="button" onClick={onReplayIntro} className="btn btn--outline btn--sm">
              Replay Laser Intro
            </button>
            <button type="button" onClick={onSignOut} className="btn btn--sm">
              Sign out{userEmail ? ` · ${userEmail}` : ''}
            </button>
          </div>
        </div>

        {feedback && (
          <div className="mb-6 border-l-2 border-[#C8321E] bg-white px-4 py-3 text-sm text-[#111111]">
            {feedback}
          </div>
        )}

        <div className="grid gap-8 lg:grid-cols-2">
          {/* Account Profile (from Google / Firebase Auth) */}
          <div className="atlas-frame p-7 space-y-4 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                {photoURL ? (
                  <img
                    src={photoURL}
                    alt={displayName || userEmail || 'Profile'}
                    className="h-12 w-12 border border-[#111111] object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center border border-[#111111] font-[var(--mono)] text-sm font-semibold uppercase text-[#111111]">
                    {(displayName || userEmail || 'N').slice(0, 2)}
                  </div>
                )}
                <div>
                  <span className="atlas-kicker atlas-kicker--red">Account Profile</span>
                  <p className="mt-0.5 text-base font-bold text-[#111111]">
                    {displayName || userEmail || 'Signed-in Engineer'}
                  </p>
                  <p className="text-xs text-[#555555]">
                    {userEmail || '—'} · Role: {role} · Status: {accountStatus} · Auth:{' '}
                    {authProvider === 'linked'
                      ? 'Google + Email'
                      : authProvider === 'google'
                        ? 'Google'
                        : 'Email/Password'}{' '}
                    · {emailVerified ? 'Email verified' : 'Email unverified'}
                  </p>
                </div>
              </div>
              <div className="text-right font-[var(--mono)] text-[10px] uppercase tracking-wider text-[#555555]">
                {integrations?.hindsight.bankId && (
                  <div>Isolated memory bank: {integrations.hindsight.bankId}</div>
                )}
                {createdAtIso && <div>Joined: {new Date(createdAtIso).toLocaleDateString()}</div>}
                {lastLoginAtIso && <div>Last login: {new Date(lastLoginAtIso).toLocaleString()}</div>}
              </div>
            </div>

            {authProvider !== 'linked' && (
              <div className="flex flex-wrap items-center gap-3 border-t border-[rgba(17,17,17,0.12)] pt-4">
                <span className="text-xs text-[#555555]">
                  Link a second sign-in method to keep using the same workspace:
                </span>
                {authProvider === 'password' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleLinkGoogle()}
                    className="btn btn--outline btn--sm"
                  >
                    Link Google Account
                  </button>
                )}
                {authProvider === 'google' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setShowLinkPwd((v) => !v)}
                    className="btn btn--outline btn--sm"
                  >
                    {showLinkPwd ? 'Cancel' : 'Add Email & Password'}
                  </button>
                )}
              </div>
            )}

            {showLinkPwd && authProvider === 'google' && (
              <form
                onSubmit={(e) => void handleLinkPassword(e)}
                className="flex flex-wrap items-end gap-3 border-t border-[rgba(17,17,17,0.12)] pt-4"
              >
                <label className="grid gap-1 text-xs font-medium text-[#555555]">
                  New password (8+ chars, A-z, 0-9, symbol)
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={linkPwd}
                    onChange={(e) => setLinkPwd(e.target.value)}
                    placeholder="Create strong password"
                    className="atlas-input"
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium text-[#555555]">
                  Confirm password
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={linkPwdConfirm}
                    onChange={(e) => setLinkPwdConfirm(e.target.value)}
                    placeholder="Re-enter password"
                    className="atlas-input"
                  />
                </label>
                <button type="submit" disabled={busy} className="btn btn--sm">
                  Link Password
                </button>
              </form>
            )}
          </div>

          {/* Status cards */}
          <div className="atlas-frame p-7 space-y-5">
            <span className="atlas-kicker atlas-kicker--red">Connection health (server-side)</span>
            <dl className="divide-y divide-[rgba(17,17,17,0.14)] text-sm">
              <div className="flex items-center justify-between py-3.5">
                <dt>
                  <strong className="block">Hindsight Memory</strong>
                  <span className="text-xs text-[#555555]">
                    {integrations?.hindsight.connected
                      ? `Live API connected (${integrations.hindsight.mode})`
                      : integrations?.hindsight.configured
                        ? 'Configured but unreachable'
                        : 'Not configured · Local Firestore memory only'}
                  </span>
                </dt>
                <button type="button" disabled={busy} onClick={() => void testHindsight()} className="btn btn--outline btn--sm">
                  Test
                </button>
              </div>
              <div className="flex items-center justify-between py-3.5">
                <dt>
                  <strong className="block">Groq Reasoning LLM</strong>
                  <span className="text-xs text-[#555555]">
                    {integrations?.groq.configured
                      ? `Configured (${integrations.groq.activeModel})`
                      : 'Not configured · Deterministic fallback active'}
                  </span>
                </dt>
                <button type="button" disabled={busy} onClick={() => void testGroq()} className="btn btn--outline btn--sm">
                  Test
                </button>
              </div>
              <div className="flex items-center justify-between py-3.5">
                <dt>
                  <strong className="block">Cloud Firestore &amp; Auth</strong>
                  <span className="text-xs text-[#555555]">
                    {integrations?.firebase.projectId || 'Not configured'}
                  </span>
                </dt>
                <span className="font-[var(--mono)] text-[10px] font-semibold uppercase tracking-widest text-[#111111]">
                  {integrations?.firebase.configured ? 'Active' : 'Missing'}
                </span>
              </div>
            </dl>
          </div>

          {/* Preferences + Demo workspace */}
          <div className="atlas-frame p-7 space-y-5">
            <span className="atlas-kicker">Workspace preferences</span>
            <label className="grid gap-1.5 text-xs font-medium text-[#555555]">
              Hindsight bank ID
              <input
                value={draftBank}
                onChange={(e) => setDraftBank(e.target.value)}
                className="atlas-input"
              />
            </label>
            <label className="grid gap-1.5 text-xs font-medium text-[#555555]">
              Preferred Groq model
              <select
                value={draftModel}
                onChange={(e) => setDraftModel(e.target.value as GroqModelId)}
                className="atlas-input"
              >
                <option value="openai/gpt-oss-120b">openai/gpt-oss-120b</option>
                <option value="qwen/qwen3-32b">qwen/qwen3-32b</option>
              </select>
            </label>
            <div className="flex flex-wrap gap-2.5 pt-2">
              <button
                type="button"
                onClick={async () => {
                  await onSavePreferences(
                    draftBank.trim() || 'nexops-pipeline-agent',
                    draftModel,
                    explanationMode
                  )
                  setFeedback('Preferences saved to Firestore.')
                }}
                className="btn btn--sm"
              >
                Save preferences
              </button>
              <button type="button" onClick={() => void onSeedDemo()} className="btn btn--outline btn--sm">
                Seed synthetic demo
              </button>
              <button type="button" onClick={() => void onClearDemo()} className="btn btn--outline btn--sm">
                Clear synthetic data
              </button>
            </div>
          </div>

          {/* Tracked Projects (Firestore CRUD) */}
          {onCreateProject && (
            <div className="atlas-frame p-7 space-y-4">
              <span className="atlas-kicker atlas-kicker--red">Projects ({projects.length})</span>
              <form onSubmit={(e) => void handleAddProject(e)} className="grid gap-3 sm:grid-cols-3">
                <input
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  placeholder="Project name"
                  className="atlas-input"
                />
                <input
                  value={projRepo}
                  onChange={(e) => setProjRepo(e.target.value)}
                  placeholder="https://github.com/org/repo"
                  className="atlas-input"
                />
                <div className="flex gap-2">
                  <select
                    value={projEnv}
                    onChange={(e) => setProjEnv(e.target.value as Environment)}
                    className="atlas-input"
                  >
                    <option value="production">prod</option>
                    <option value="staging">staging</option>
                    <option value="development">dev</option>
                  </select>
                  <button type="submit" disabled={busy} className="btn btn--sm shrink-0">
                    Add
                  </button>
                </div>
              </form>
              <ul className="divide-y divide-[rgba(17,17,17,0.12)] border-t border-[rgba(17,17,17,0.12)] text-xs">
                {projects.slice(0, 8).map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <strong className="text-[#111111]">{p.name}</strong>
                      {p.repositoryUrl && (
                        <span className="ml-2 truncate text-[#555555]">{p.repositoryUrl}</span>
                      )}
                    </div>
                    {onDeleteProject && (
                      <button
                        type="button"
                        onClick={() => void onDeleteProject(p.id)}
                        className="font-[var(--mono)] text-[10px] uppercase text-[#B02A18] underline"
                      >
                        Remove
                      </button>
                    )}
                  </li>
                ))}
                {projects.length === 0 && (
                  <li className="py-3 text-[#555555]">No projects created yet.</li>
                )}
              </ul>
            </div>
          )}

          {/* Recent Activity Log (Firestore Audit Trail) */}
          <div className="atlas-frame p-7 space-y-4">
            <span className="atlas-kicker">Recent Activity ({activityLogs.length})</span>
            <ul className="divide-y divide-[rgba(17,17,17,0.12)] border-t border-[rgba(17,17,17,0.12)] text-xs max-h-[220px] overflow-y-auto">
              {activityLogs.slice(0, 10).map((log) => (
                <li key={log.id} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="text-[#111111]">
                    <strong className="uppercase">{log.action}</strong> · {log.resource}
                    {log.detail ? <span className="ml-1.5 text-[#555555]">{log.detail}</span> : null}
                  </span>
                  <span className="shrink-0 font-[var(--mono)] text-[10px] uppercase text-[#555555]">
                    {log.status}
                  </span>
                </li>
              ))}
              {activityLogs.length === 0 && (
                <li className="py-3 text-[#555555]">Actions will appear here once recorded.</li>
              )}
            </ul>
          </div>

          {/* Universal Integration Center */}
          {onConnectIntegration && (
            <div className="atlas-frame p-7 space-y-5 lg:col-span-2">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <div>
                  <span className="atlas-kicker atlas-kicker--red">Universal Integration Center</span>
                  <p className="mt-1 text-xs text-[#555555]">
                    Connect public websites, APIs, GitHub repositories, Vercel projects, Firebase, or cloud health endpoints. Connections are marked connected only after live verification succeeds. Never enter passwords or secret keys here.
                  </p>
                </div>
                <span className="font-[var(--mono)] text-[10px] uppercase tracking-wider text-[#555555]">
                  {serviceIntegrations.filter((i) => i.status === 'connected').length} verified / {serviceIntegrations.length} total
                </span>
              </div>

              <form onSubmit={(e) => void handleConnectService(e)} className="grid gap-3 md:grid-cols-12">
                <select
                  value={intProvider}
                  onChange={(e) => setIntProvider(e.target.value as IntegrationProviderId)}
                  className="atlas-input md:col-span-2"
                  aria-label="Service provider"
                >
                  <option value="website">Website</option>
                  <option value="api">API</option>
                  <option value="github">GitHub</option>
                  <option value="vercel">Vercel</option>
                  <option value="firebase">Firebase</option>
                  <option value="cloud">Cloud Service</option>
                  <option value="custom">Custom</option>
                </select>
                <input
                  required
                  value={intLabel}
                  onChange={(e) => setIntLabel(e.target.value)}
                  placeholder="Service name (e.g. Storefront)"
                  className="atlas-input md:col-span-3"
                />
                <input
                  required
                  value={intTarget}
                  onChange={(e) => setIntTarget(e.target.value)}
                  placeholder={
                    intProvider === 'github'
                      ? 'owner/repo or GitHub URL'
                      : intProvider === 'vercel'
                        ? 'Vercel project name (or all)'
                        : intProvider === 'firebase'
                          ? 'Firebase project ID'
                          : 'https://example.com/health'
                  }
                  className="atlas-input md:col-span-4"
                />
                <select
                  value={intInterval}
                  onChange={(e) => setIntInterval(Number(e.target.value) as MonitoringIntervalMinutes)}
                  className="atlas-input md:col-span-1"
                  aria-label="Monitoring interval"
                >
                  <option value={5}>5m</option>
                  <option value={15}>15m</option>
                  <option value={30}>30m</option>
                  <option value={60}>60m</option>
                  <option value={360}>6h</option>
                </select>
                <button type="submit" disabled={busy} className="btn btn--sm md:col-span-2">
                  Verify &amp; Connect
                </button>
              </form>

              {catalog.length > 0 && (
                <div className="flex flex-wrap gap-2 text-[10px] font-[var(--mono)] uppercase tracking-wider text-[#555555]">
                  {catalog.map((desc) => (
                    <span key={desc.id} className="border border-[rgba(17,17,17,0.14)] px-2 py-1">
                      {desc.name}: {desc.configuredOnServer ? 'Ready' : `Needs ${desc.requiredEnvVars.join(', ')}`}
                    </span>
                  ))}
                </div>
              )}

              {/* Per-user OAuth Account Connections (GitHub & Vercel) */}
              <div className="flex flex-wrap items-center gap-2 border-t border-[rgba(17,17,17,0.12)] pt-3 text-xs">
                {(['github', 'vercel'] as const).map((provider) => {
                  const st = oauthState[provider]
                  const label = provider === 'github' ? 'GitHub' : 'Vercel'
                  return (
                    <div key={provider} className="flex flex-wrap items-center gap-2 pr-4">
                      <span className="font-[var(--mono)] text-[10px] uppercase tracking-wider text-[#555555]">
                        {label} Account: {st?.connected ? st.accountLabel || 'Connected' : st?.configuredOnServer ? 'Not connected' : 'OAuth unconfigured'}
                      </span>
                      {st?.connected ? (
                        <button
                          type="button"
                          disabled={oauthBusy !== null}
                          onClick={() => void handleDisconnectOAuth(provider)}
                          className="btn btn--outline btn--sm"
                        >
                          {oauthBusy === provider ? 'Disconnecting…' : `Disconnect ${label}`}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={oauthBusy !== null}
                          onClick={() => void handleStartOAuth(provider)}
                          className="btn btn--outline btn--sm"
                        >
                          {oauthBusy === provider ? 'Connecting…' : `Connect ${label}`}
                        </button>
                      )}
                    </div>
                  )
                })}
                {!oauthState.encryptionKeyPersistent && (
                  <span className="text-[11px] text-[#B02A18]">
                    Set TOKEN_ENCRYPTION_KEY in server secrets so OAuth sessions persist across server restarts.
                  </span>
                )}
              </div>

              <ul className="divide-y divide-[rgba(17,17,17,0.12)] border-t border-[rgba(17,17,17,0.12)] text-xs">
                {serviceIntegrations.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <strong className="text-[#111111]">{item.label}</strong>
                      <span className="ml-2 font-[var(--mono)] text-[10px] uppercase text-[#B02A18]">
                        {item.provider} · {item.status} · {item.dataOrigin}
                      </span>
                      <p className="mt-0.5 truncate text-[#555555]">
                        {item.target}
                        {typeof item.lastStatusCode === 'number' ? ` · HTTP ${item.lastStatusCode}` : ''}
                        {typeof item.lastLatencyMs === 'number' ? ` · ${item.lastLatencyMs}ms` : ''}
                        {typeof item.lastSslDaysRemaining === 'number'
                          ? ` · SSL ${item.lastSslDaysRemaining}d left`
                          : ''}
                        {` · Every ${item.intervalMinutes}m`}
                      </p>
                      {item.lastError && (
                        <p className="mt-0.5 text-[11px] text-[#B02A18]">{item.lastError}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {onRunMonitoringCheck && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true)
                            try {
                              const r = await onRunMonitoringCheck(item)
                              setFeedback(r.message)
                            } finally {
                              setBusy(false)
                            }
                          }}
                          className="btn btn--outline btn--sm"
                        >
                          Run Check
                        </button>
                      )}
                      {onToggleIntegrationMonitoring && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onToggleIntegrationMonitoring(item)}
                          className="btn btn--outline btn--sm"
                        >
                          {item.monitoringEnabled ? 'Pause' : 'Resume'}
                        </button>
                      )}
                      {onDisconnectIntegration && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onDisconnectIntegration(item.id)}
                          className="font-[var(--mono)] text-[10px] uppercase text-[#B02A18] underline"
                        >
                          Disconnect
                        </button>
                      )}
                    </div>
                  </li>
                ))}
                {serviceIntegrations.length === 0 && (
                  <li className="py-3 text-[#555555]">
                    No connected services yet. Add a public website, API, GitHub repository, or Vercel project above to start live monitoring.
                  </li>
                )}
              </ul>
            </div>
          )}

          {/* Early Warnings & Monitoring History */}
          {onEvaluateEarlyWarnings && (
            <div className="atlas-frame p-7 space-y-5 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="atlas-kicker atlas-kicker--red">Early Warning System &amp; Monitoring History</span>
                  <p className="mt-1 text-xs text-[#555555]">
                    Warnings are generated strictly from recorded monitoring checks, deployments, and incidents. Not every problem can be predicted in advance.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      const res = await onEvaluateEarlyWarnings()
                      setFeedback(res.message)
                    } finally {
                      setBusy(false)
                    }
                  }}
                  className="btn btn--sm"
                >
                  Evaluate Signals
                </button>
              </div>

              <div className="space-y-3">
                {earlyWarnings.slice(0, 8).map((w) => (
                  <div key={w.id} className="border border-[rgba(17,17,17,0.18)] p-4 text-xs space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <strong className="text-[#111111]">{w.title}</strong>
                      <span className="font-[var(--mono)] text-[10px] uppercase text-[#B02A18]">
                        {w.severity} · {w.status} · {w.dataOrigin}
                      </span>
                    </div>
                    <p><strong className="text-[#111111]">Detected:</strong> <span className="text-[#555555]">{w.whatDetected}</span></p>
                    <p><strong className="text-[#111111]">Why it might happen:</strong> <span className="text-[#555555]">{w.whyItMightHappen}</span></p>
                    {w.supportingEvidence.length > 0 && (
                      <p><strong className="text-[#111111]">Evidence:</strong> <span className="text-[#555555]">{w.supportingEvidence.join(' · ')}</span></p>
                    )}
                    <p><strong className="text-[#111111]">If ignored:</strong> <span className="text-[#555555]">{w.impactIfIgnored}</span></p>
                    {w.whatToDoNow.length > 0 && (
                      <p><strong className="text-[#111111]">What to do now:</strong> <span className="text-[#555555]">{w.whatToDoNow[0]}</span></p>
                    )}
                    {w.howToPrevent.length > 0 && (
                      <p><strong className="text-[#111111]">How to prevent:</strong> <span className="text-[#555555]">{w.howToPrevent[0]}</span></p>
                    )}
                    {onUpdateWarningStatus && w.status !== 'resolved' && (
                      <div className="flex gap-2 pt-1">
                        {w.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => void onUpdateWarningStatus(w.id, 'acknowledged')}
                            className="btn btn--outline btn--sm"
                          >
                            Acknowledge
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void onUpdateWarningStatus(w.id, 'resolved')}
                          className="btn btn--outline btn--sm"
                        >
                          Mark Resolved
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {earlyWarnings.length === 0 && (
                  <p className="text-xs text-[#555555]">
                    No active early warnings recorded. Run monitoring checks and click Evaluate Signals.
                  </p>
                )}
              </div>

              {monitoringChecks.length > 0 && (
                <ul className="divide-y divide-[rgba(17,17,17,0.12)] border-t border-[rgba(17,17,17,0.12)] text-xs max-h-[180px] overflow-y-auto">
                  {monitoringChecks.slice(0, 12).map((chk) => (
                    <li key={chk.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                      <span className="text-[#111111]">
                        <strong>{chk.label}</strong> · {chk.signalSummary}
                      </span>
                      <span className="font-[var(--mono)] text-[10px] uppercase text-[#555555]">
                        {chk.ok ? 'OK' : 'FAIL'} · {chk.dataOrigin} · {new Date(chk.checkedAtIso).toLocaleTimeString()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Proactive Notifications & Privacy Controls */}
          {onSaveNotificationPrefs && (
            <div className="atlas-frame p-7 space-y-4 lg:col-span-2">
              <span className="atlas-kicker atlas-kicker--red">Notifications &amp; Privacy Controls</span>
              <div className="grid gap-4 md:grid-cols-3 text-xs">
                <div className="border border-[rgba(17,17,17,0.14)] p-3.5">
                  <strong className="block text-[#111111]">Email Alerts</strong>
                  <span className="text-[#555555]">
                    {emailChannelConfigured === true
                      ? 'Resend configured on server'
                      : emailChannelConfigured === false
                        ? 'Unconfigured (set RESEND_API_KEY & NOTIFICATION_FROM_EMAIL)'
                        : 'Checking channel status…'}
                  </span>
                  <label className="mt-2 flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draftPrefs.emailEnabled}
                      onChange={(e) => setDraftPrefs((p) => ({ ...p, emailEnabled: e.target.checked }))}
                    />
                    Enable email alerts
                  </label>
                </div>
                <div className="border border-[rgba(17,17,17,0.14)] p-3.5">
                  <strong className="block text-[#111111]">Browser Alerts</strong>
                  <span className="text-[#555555]">Permission: {browserPerm}</span>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draftPrefs.browserEnabled}
                        onChange={(e) => setDraftPrefs((p) => ({ ...p, browserEnabled: e.target.checked }))}
                      />
                      Enabled
                    </label>
                    {browserPerm !== 'granted' && browserPerm !== 'unsupported' && (
                      <button
                        type="button"
                        onClick={async () => {
                          const perm = await requestBrowserNotificationPermission()
                          setBrowserPerm(perm)
                          setFeedback(`Browser notification permission: ${perm}.`)
                        }}
                        className="font-[var(--mono)] text-[10px] uppercase underline text-[#B02A18]"
                      >
                        Request Permission
                      </button>
                    )}
                  </div>
                </div>
                <div className="border border-[rgba(17,17,17,0.14)] p-3.5">
                  <strong className="block text-[#111111]">Mobile Push</strong>
                  <span className="text-[#555555]">Reserved for future setup (not configured yet).</span>
                  <div className="mt-2 grid gap-1">
                    <select
                      value={draftPrefs.minSeverity}
                      onChange={(e) =>
                        setDraftPrefs((p) => ({
                          ...p,
                          minSeverity: e.target.value as NotificationPreferences['minSeverity'],
                        }))
                      }
                      className="atlas-input"
                      aria-label="Minimum alert severity"
                    >
                      <option value="warning">Min severity: Warning</option>
                      <option value="high">Min severity: High</option>
                      <option value="critical">Min severity: Critical</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <label className="flex items-center gap-2 text-xs text-[#555555] mr-2">
                  Cooldown (min):
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    value={draftPrefs.cooldownMinutes}
                    onChange={(e) =>
                      setDraftPrefs((p) => ({
                        ...p,
                        cooldownMinutes: Math.max(5, Math.min(1440, Number(e.target.value) || 60)),
                      }))
                    }
                    className="atlas-input w-20"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs text-[#555555] mr-2">
                  <input
                    type="checkbox"
                    checked={draftPrefs.notifyOnRecovery}
                    onChange={(e) => setDraftPrefs((p) => ({ ...p, notifyOnRecovery: e.target.checked }))}
                  />
                  Notify on recovery
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    await onSaveNotificationPrefs(draftPrefs)
                    setFeedback('Notification preferences saved.')
                  }}
                  className="btn btn--sm"
                >
                  Save Alert Rules
                </button>
                {onSendTestNotification && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true)
                      try {
                        const r = await onSendTestNotification(draftPrefs)
                        setFeedback(`Test alert (${r.status}): ${r.detail}`)
                      } finally {
                        setBusy(false)
                      }
                    }}
                    className="btn btn--outline btn--sm"
                  >
                    Test Alert Delivery
                  </button>
                )}
                {onExportUserData && (
                  <button type="button" onClick={onExportUserData} className="btn btn--outline btn--sm">
                    Export My Data (JSON)
                  </button>
                )}
                {onClearMonitoringHistory && !confirmClearMonitoring && (
                  <button
                    type="button"
                    onClick={() => setConfirmClearMonitoring(true)}
                    className="font-[var(--mono)] text-[10px] uppercase underline text-[#B02A18]"
                  >
                    Clear Monitoring History
                  </button>
                )}
                {onClearMonitoringHistory && confirmClearMonitoring && (
                  <span className="flex items-center gap-2 text-xs">
                    <span className="text-[#B02A18]">Confirm delete checks/warnings/alerts?</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        await onClearMonitoringHistory()
                        setConfirmClearMonitoring(false)
                        setFeedback('Monitoring history deleted.')
                      }}
                      className="btn btn--sm"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearMonitoring(false)}
                      className="btn btn--outline btn--sm"
                    >
                      Cancel
                    </button>
                  </span>
                )}
              </div>

              {notifications.length > 0 && (
                <ul className="divide-y divide-[rgba(17,17,17,0.12)] border-t border-[rgba(17,17,17,0.12)] text-xs max-h-[140px] overflow-y-auto">
                  {notifications.slice(0, 8).map((n) => (
                    <li key={n.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                      <span className="text-[#111111]">
                        <strong className="uppercase">{n.channel}</strong> · {n.title}
                        {n.deliveryDetail ? <span className="ml-1.5 text-[#555555]">{n.deliveryDetail}</span> : null}
                      </span>
                      <span className="font-[var(--mono)] text-[10px] uppercase text-[#555555]">
                        {n.deliveryStatus}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
