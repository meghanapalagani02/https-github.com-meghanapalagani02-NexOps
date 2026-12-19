import { useState } from 'react'
import { apiPost } from '../lib/api'
import type { GroqModelId, IntegrationStatus } from '../../shared/types.ts'

interface SettingsViewProps {
  bankId: string
  preferredModel: GroqModelId
  integrations: IntegrationStatus | null
  userEmail?: string | null
  onSavePreferences: (bankId: string, model: GroqModelId) => Promise<void>
  onRefreshStatus: () => Promise<void>
  onSeedDemo: () => Promise<void>
  onClearDemo: () => Promise<void>
  onReplayIntro: () => void
  onSignOut: () => void
}

export function SettingsView({
  bankId,
  preferredModel,
  integrations,
  userEmail,
  onSavePreferences,
  onRefreshStatus,
  onSeedDemo,
  onClearDemo,
  onReplayIntro,
  onSignOut,
}: SettingsViewProps) {
  const [draftBank, setDraftBank] = useState(bankId)
  const [draftModel, setDraftModel] = useState<GroqModelId>(preferredModel)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const testHindsight = async () => {
    setBusy(true)
    setFeedback(null)
    try {
      const res = await apiPost<{ ok: boolean; message?: string }>('/api/integrations/hindsight/test', {
        bankId: draftBank,
      })
      setFeedback(res.message || (res.ok ? 'Hindsight reachable.' : 'Hindsight unavailable.'))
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
      const res = await apiPost<{ ok: boolean; message?: string }>('/api/integrations/groq/test', {
        model: draftModel,
      })
      setFeedback(res.message || (res.ok ? 'Groq reachable.' : 'Groq unavailable.'))
      await onRefreshStatus()
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Test failed.')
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
          {/* Status cards */}
          <div className="atlas-frame p-7 space-y-5">
            <span className="atlas-kicker atlas-kicker--red">Connection health (server-side)</span>
            <dl className="divide-y divide-[rgba(17,17,17,0.14)] text-sm">
              <div className="flex items-center justify-between py-3.5">
                <dt>
                  <strong className="block">Hindsight Memory</strong>
                  <span className="text-xs text-[#555555]">
                    {integrations?.hindsight.connected ? 'Live API connected' : 'Local demo fallback'}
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
                    {integrations?.groq.configured ? `Configured (${integrations.groq.activeModel})` : 'Fallback engine active'}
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
                    {integrations?.firebase.projectId || 'Connected'}
                  </span>
                </dt>
                <span className="font-[var(--mono)] text-[10px] font-semibold uppercase tracking-widest text-[#111111]">
                  Active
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
                  await onSavePreferences(draftBank.trim() || 'nexops-pipeline-agent', draftModel)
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
        </div>
      </div>
    </section>
  )
}
