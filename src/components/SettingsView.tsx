import { useState, type FormEvent } from 'react'
import { EmailAuthProvider, linkWithCredential, linkWithPopup } from 'firebase/auth'
import { auth, googleProvider } from '../lib/firebase'
import { mapFirebaseAuthError, validateConfirmPassword, validateStrongPassword } from '../lib/authValidation'
import { apiPost } from '../lib/api'
import type {
  ActivityLogRecord,
  AuthProviderType,
  Environment,
  ExplanationMode,
  GroqModelId,
  IntegrationStatus,
  ProjectRecord,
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
  onSavePreferences: (bankId: string, model: GroqModelId, explanationMode: ExplanationMode) => Promise<void>
  onCreateProject?: (payload: Omit<ProjectRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>) => Promise<void>
  onDeleteProject?: (id: string) => Promise<void>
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
  onSavePreferences,
  onCreateProject,
  onDeleteProject,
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
  const [draftMode, setDraftMode] = useState<ExplanationMode>(explanationMode)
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
            <label className="grid gap-1.5 text-xs font-medium text-[#555555]">
              Default explanation mode
              <select
                value={draftMode}
                onChange={(e) => setDraftMode(e.target.value as ExplanationMode)}
                className="atlas-input"
              >
                <option value="beginner">Beginner (simple English &amp; step-by-step)</option>
                <option value="advanced">Advanced (technical &amp; architecture-level)</option>
              </select>
            </label>
            <div className="flex flex-wrap gap-2.5 pt-2">
              <button
                type="button"
                onClick={async () => {
                  await onSavePreferences(
                    draftBank.trim() || 'nexops-pipeline-agent',
                    draftModel,
                    draftMode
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
        </div>
      </div>
    </section>
  )
}
