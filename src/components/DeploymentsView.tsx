import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { useReveal } from '../atlas/hooks'
import StarDisk from './atlas/StarDisk'
import Odometer from './atlas/Odometer'
import type { DeploymentRecord, DeploymentStatus, Environment, PipelineStage } from '../../shared/types.ts'

interface DeploymentsViewProps {
  deployments: DeploymentRecord[]
  onCreateDeployment: (
    payload: Omit<DeploymentRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
  ) => Promise<void>
  onUpdateDeployment: (id: string, updates: Partial<DeploymentRecord>) => Promise<void>
  onRetainDeployment: (dep: DeploymentRecord) => Promise<void>
  onAnalyzeRisk: (dep: DeploymentRecord) => void
  onAskAgent: (dep: DeploymentRecord) => void
}

function defaultStages(status: DeploymentStatus): PipelineStage[] {
  if (status === 'succeeded') {
    return [
      { name: 'Build', state: 'passed', durationSec: 42 },
      { name: 'Test', state: 'passed', durationSec: 94 },
      { name: 'Staging', state: 'passed', durationSec: 61 },
      { name: 'Production', state: 'passed', durationSec: 38 },
    ]
  }
  if (status === 'failed' || status === 'rolled_back') {
    return [
      { name: 'Build', state: 'passed', durationSec: 45 },
      { name: 'Test', state: 'passed', durationSec: 88 },
      { name: 'Staging', state: 'passed', durationSec: 59 },
      { name: 'Production', state: 'failed', durationSec: 17 },
    ]
  }
  return [
    { name: 'Build', state: 'passed', durationSec: 40 },
    { name: 'Test', state: 'passed', durationSec: 85 },
    { name: 'Staging', state: 'pending' },
    { name: 'Production', state: 'pending' },
  ]
}

function seedFromString(str: string): number {
  let h = 11
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 997
  return h || 17
}

export function DeploymentsView({
  deployments,
  onCreateDeployment,
  onUpdateDeployment,
  onRetainDeployment,
  onAnalyzeRisk,
  onAskAgent,
}: DeploymentsViewProps) {
  const [envFilter, setEnvFilter] = useState<'all' | Environment>('all')
  const [search, setSearch] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [out, setOut] = useState(true)
  const swapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [showCreate, setShowCreate] = useState(false)
  const [outcomeTarget, setOutcomeTarget] = useState<DeploymentRecord | null>(null)
  const [compareIds, setCompareIds] = useState<string[]>([])
  const [showCompare, setShowCompare] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [secRef, inView] = useReveal<HTMLElement>({ threshold: 0.12 })

  // Create form
  const [service, setService] = useState('')
  const [version, setVersion] = useState('')
  const [environment, setEnvironment] = useState<Environment>('production')
  const [status, setStatus] = useState<DeploymentStatus>('planned')
  const [infraChanges, setInfraChanges] = useState('')
  const [configChanges, setConfigChanges] = useState('')
  const [summary, setSummary] = useState('')
  const [branch, setBranch] = useState('')
  const [commitRef, setCommitRef] = useState('')
  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  // Outcome modal fields
  const [outStatus, setOutStatus] = useState<DeploymentStatus>('failed')
  const [outError, setOutError] = useState('')
  const [outLog, setOutLog] = useState('')
  const [outRootCause, setOutRootCause] = useState('')
  const [outResolution, setOutResolution] = useState('')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return deployments.filter((d) => {
      if (envFilter !== 'all' && d.environment !== envFilter) return false
      if (!q) return true
      return (
        d.service.toLowerCase().includes(q) ||
        d.version.toLowerCase().includes(q) ||
        (d.infraChanges || '').toLowerCase().includes(q) ||
        (d.configChanges || '').toLowerCase().includes(q)
      )
    })
  }, [deployments, envFilter, search])

  const selected =
    filtered.find((d) => d.id === activeId) || filtered[0] || deployments[0] || null

  const pick = (id: string) => {
    if (selected?.id === id) return
    setOut(false)
    clearTimeout(swapTimer.current)
    swapTimer.current = setTimeout(() => {
      setActiveId(id)
      requestAnimationFrame(() => setOut(true))
    }, 280)
  }

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault()
    if (!service.trim() || !version.trim()) return
    setCreating(true)
    setFormError(null)
    try {
      await onCreateDeployment({
        service: service.trim(),
        version: version.trim(),
        environment,
        status,
        branch: branch.trim() || undefined,
        commitRef: commitRef.trim() || undefined,
        infraChanges: infraChanges.trim() || undefined,
        configChanges: configChanges.trim() || undefined,
        summary: summary.trim() || undefined,
        stages: defaultStages(status),
        isSynthetic: false,
        retainedInHindsight: false,
      })
      setService('')
      setVersion('')
      setBranch('')
      setCommitRef('')
      setInfraChanges('')
      setConfigChanges('')
      setSummary('')
      setShowCreate(false)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save deployment.')
    } finally {
      setCreating(false)
    }
  }

  const handleSaveOutcome = async (e: FormEvent) => {
    e.preventDefault()
    if (!outcomeTarget) return
    setBusyId(outcomeTarget.id)
    try {
      await onUpdateDeployment(outcomeTarget.id, {
        status: outStatus,
        stages: defaultStages(outStatus),
        errorMessage: outError.trim() || undefined,
        failureLog: outLog.trim() || undefined,
        rootCause: outRootCause.trim() || undefined,
        resolution: outResolution.trim() || undefined,
      })
      setOutcomeTarget(null)
    } finally {
      setBusyId(null)
    }
  }

  const toggleCompare = (id: string) => {
    setCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 2 ? [prev[1], id] : [...prev, id]
    )
  }

  const comparePair = compareIds
    .map((id) => deployments.find((d) => d.id === id))
    .filter((d): d is DeploymentRecord => Boolean(d))

  const stages = selected ? selected.stages || defaultStages(selected.status) : []
  const passedStages = stages.filter((st) => st.state === 'passed').length

  return (
    <section className="skies" id="deployments" ref={secRef}>
      <div className="wrap">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <span className="atlas-kicker atlas-kicker--red">02 / Deployment Intelligence</span>
            <h2 className="display mt-3">
              Releases<br /><em>tracked</em>
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {comparePair.length === 2 && (
              <button
                type="button"
                onClick={() => setShowCompare(true)}
                className="btn btn--outline btn--sm"
              >
                Compare selected (2)
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="btn btn--sm"
            >
              <Plus className="h-3.5 w-3.5" /> Record deployment
            </button>
          </div>
        </div>

        {/* Service / deployment chips (Umbra Skies tab strip) */}
        <div className="chips" role="tablist" aria-label="Deployments">
          {filtered.slice(0, 8).map((d) => (
            <button
              key={d.id}
              role="tab"
              aria-selected={selected?.id === d.id}
              className={`chip ${selected?.id === d.id ? 'is-on' : ''}`}
              onClick={() => pick(d.id)}
            >
              {d.service} {d.version}
            </button>
          ))}
        </div>

        {/* Umbra Skies featured stage with rotating StarDisk */}
        {selected ? (
          <div className={`sky ${out && inView ? 'is-out' : ''}`}>
            <div className="sky__stage">
              <div className="sky__disk">
                <StarDisk seed={seedFromString(selected.service + selected.version)} name={selected.service} />
              </div>
              <div className="sky__img">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="atlas-kicker">
                      {selected.environment} · {selected.isSynthetic ? 'synthetic' : 'live'}
                    </span>
                    <span
                      className={`font-[var(--mono)] text-[10px] font-semibold uppercase tracking-widest ${
                        selected.status === 'failed' || selected.status === 'rolled_back'
                          ? 'text-[#B02A18]'
                          : 'text-[#111111]'
                      }`}
                    >
                      {selected.status.replace('_', ' ')}
                    </span>
                  </div>
                  <h3 className="mt-4 font-[var(--display)] text-2xl font-extrabold uppercase tracking-tight">
                    {selected.version}
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-[#555555]">
                    {selected.summary || selected.infraChanges || selected.configChanges || 'Deployment change record ready for pipeline verification and memory indexing.'}
                  </p>
                </div>

                {/* Pipeline stages */}
                <div className="mt-6 grid grid-cols-4 border-t border-l border-[rgba(17,17,17,0.18)]">
                  {stages.map((st) => (
                    <div
                      key={st.name}
                      className="border-r border-b border-[rgba(17,17,17,0.18)] p-2.5"
                    >
                      <span className="block font-[var(--mono)] text-[10px] uppercase tracking-wider text-[#555555]">
                        {st.name}
                      </span>
                      <span
                        className={`mt-1 block text-xs font-semibold uppercase ${
                          st.state === 'failed'
                            ? 'text-[#B02A18]'
                            : st.state === 'passed'
                              ? 'text-[#111111]'
                              : 'text-[#888888]'
                        }`}
                      >
                        {st.state}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="sky__info">
              <h3 className="sky__name">{selected.service}</h3>
              {selected.infraChanges && (
                <p className="mt-4 text-sm leading-relaxed text-[#555555]">
                  <strong className="text-[#111111]">Infra:</strong> {selected.infraChanges}
                </p>
              )}
              {selected.configChanges && (
                <p className="mt-2 text-sm leading-relaxed text-[#555555]">
                  <strong className="text-[#111111]">Config:</strong> {selected.configChanges}
                </p>
              )}
              {selected.rootCause && (
                <p className="mt-3 border-l-2 border-[#C8321E] pl-3 text-sm text-[#111111]">
                  {selected.rootCause}
                </p>
              )}

              <dl className="sky__stats">
                <div>
                  <dt>Risk score</dt>
                  <dd>
                    <Odometer
                      value={selected.riskScore != null ? `${selected.riskScore}/100` : '—'}
                      active={inView}
                    />
                  </dd>
                </div>
                <div>
                  <dt>Stages passed</dt>
                  <dd>
                    <Odometer value={`${passedStages}/4`} active={inView} />
                  </dd>
                </div>
                <div>
                  <dt>Environment</dt>
                  <dd className="text-xl uppercase tracking-tight">{selected.environment}</dd>
                </div>
                <div>
                  <dt>Memory status</dt>
                  <dd className="text-xl uppercase tracking-tight">
                    {selected.retainedInHindsight ? 'Retained' : 'Unindexed'}
                  </dd>
                </div>
              </dl>

              <div className="mt-6 flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => onAnalyzeRisk(selected)}
                  className="btn btn--red btn--sm"
                >
                  Predict risk <span>→</span>
                </button>
                <button
                  type="button"
                  onClick={() => onAskAgent(selected)}
                  className="btn btn--sm"
                >
                  Ask agent
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOutcomeTarget(selected)
                    setOutStatus(selected.status === 'succeeded' ? 'succeeded' : 'failed')
                    setOutError(selected.errorMessage || '')
                    setOutLog(selected.failureLog || '')
                    setOutRootCause(selected.rootCause || '')
                    setOutResolution(selected.resolution || '')
                  }}
                  className="btn btn--outline btn--sm"
                >
                  Record outcome
                </button>
                <button
                  type="button"
                  disabled={busyId === selected.id}
                  onClick={async () => {
                    setBusyId(selected.id)
                    try {
                      await onRetainDeployment(selected)
                    } finally {
                      setBusyId(null)
                    }
                  }}
                  className="btn btn--outline btn--sm"
                >
                  {busyId === selected.id
                    ? 'Retaining…'
                    : selected.retainedInHindsight
                      ? 'Re-retain memory'
                      : 'Retain to Hindsight'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="atlas-rule p-12 text-center">
            <p className="text-sm text-[#555555]">No deployments recorded yet.</p>
          </div>
        )}

        {/* Filterable full hairline history list */}
        <div className="mt-16">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-4 border-b border-[rgba(17,17,17,0.18)] pb-4">
            <div className="flex flex-wrap gap-2">
              {(['all', 'production', 'staging', 'development'] as const).map((env) => (
                <button
                  key={env}
                  type="button"
                  className={`chip ${envFilter === env ? 'is-on' : ''}`}
                  onClick={() => setEnvFilter(env)}
                >
                  {env}
                </button>
              ))}
            </div>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter service, version, config…"
              className="atlas-input max-w-xs"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[rgba(17,17,17,0.18)] font-[var(--mono)] text-[10px] uppercase tracking-widest text-[#555555]">
                  <th className="py-3 pr-4">Cmp</th>
                  <th className="py-3 pr-4">Service</th>
                  <th className="py-3 pr-4">Version</th>
                  <th className="py-3 pr-4">Env</th>
                  <th className="py-3 pr-4">Status</th>
                  <th className="py-3 pr-4">Risk</th>
                  <th className="py-3">Memory</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[rgba(17,17,17,0.12)]">
                {filtered.map((d) => (
                  <tr
                    key={d.id}
                    className={`cursor-pointer transition-colors hover:bg-[rgba(17,17,17,0.03)] ${
                      selected?.id === d.id ? 'bg-[rgba(17,17,17,0.04)]' : ''
                    }`}
                    onClick={() => pick(d.id)}
                  >
                    <td className="py-3.5 pr-4" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={compareIds.includes(d.id)}
                        onChange={() => toggleCompare(d.id)}
                        aria-label={`Select ${d.service} ${d.version} to compare`}
                      />
                    </td>
                    <td className="py-3.5 pr-4 font-semibold text-[#111111]">{d.service}</td>
                    <td className="py-3.5 pr-4 font-[var(--mono)] text-xs">{d.version}</td>
                    <td className="py-3.5 pr-4 uppercase text-xs text-[#555555]">{d.environment}</td>
                    <td
                      className={`py-3.5 pr-4 font-[var(--mono)] text-xs uppercase ${
                        d.status === 'failed' || d.status === 'rolled_back'
                          ? 'font-semibold text-[#B02A18]'
                          : 'text-[#111111]'
                      }`}
                    >
                      {d.status.replace('_', ' ')}
                    </td>
                    <td className="py-3.5 pr-4 font-[var(--mono)] text-xs">
                      {d.riskScore != null ? `${d.riskScore}/100` : '—'}
                    </td>
                    <td className="py-3.5 font-[var(--mono)] text-xs text-[#555555]">
                      {d.retainedInHindsight ? 'Retained' : 'Pending'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Create Deployment Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleCreate}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto border border-[#111111] bg-white p-7"
          >
            <div className="mb-6 flex items-center justify-between border-b border-[rgba(17,17,17,0.18)] pb-4">
              <div>
                <span className="atlas-kicker atlas-kicker--red">New Release</span>
                <h3 className="mt-1 font-[var(--display)] text-2xl font-extrabold uppercase">
                  Record deployment
                </h3>
              </div>
              <button type="button" onClick={() => setShowCreate(false)} aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-1.5 text-xs font-medium text-[#555555]">
                Service name
                <input
                  required
                  value={service}
                  onChange={(e) => setService(e.target.value)}
                  placeholder="payments-api"
                  className="atlas-input"
                />
              </label>
              <label className="grid gap-1.5 text-xs font-medium text-[#555555]">
                Version
                <input
                  required
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                  placeholder="v2.15.0"
                  className="atlas-input"
                />
              </label>
              <label className="grid gap-1.5 text-xs font-medium text-[#555555]">
                Environment
                <select
                  value={environment}
                  onChange={(e) => setEnvironment(e.target.value as Environment)}
                  className="atlas-input"
                >
                  <option value="development">development</option>
                  <option value="staging">staging</option>
                  <option value="production">production</option>
                </select>
              </label>
              <label className="grid gap-1.5 text-xs font-medium text-[#555555]">
                Status
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as DeploymentStatus)}
                  className="atlas-input"
                >
                  <option value="planned">planned</option>
                  <option value="running">running</option>
                  <option value="succeeded">succeeded</option>
                  <option value="failed">failed</option>
                  <option value="rolled_back">rolled_back</option>
                </select>
              </label>
            </div>
            <label className="mt-4 grid gap-1.5 text-xs font-medium text-[#555555]">
              Infrastructure changes
              <textarea
                value={infraChanges}
                onChange={(e) => setInfraChanges(e.target.value)}
                placeholder="e.g. Increased PostgreSQL pool from 20 to 80, added migration 042"
                className="atlas-input atlas-textarea"
              />
            </label>
            <label className="mt-4 grid gap-1.5 text-xs font-medium text-[#555555]">
              Configuration changes
              <textarea
                value={configChanges}
                onChange={(e) => setConfigChanges(e.target.value)}
                placeholder="e.g. REQUEST_TIMEOUT_MS=3000, RETRY_LIMIT=4"
                className="atlas-input atlas-textarea"
              />
            </label>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5 text-xs font-medium text-[#555555]">
                Branch (optional)
                <input
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="main"
                  className="atlas-input"
                />
              </label>
              <label className="grid gap-1.5 text-xs font-medium text-[#555555]">
                Commit ref (optional)
                <input
                  value={commitRef}
                  onChange={(e) => setCommitRef(e.target.value)}
                  placeholder="a1b2c3d"
                  className="atlas-input"
                />
              </label>
            </div>
            <label className="mt-4 grid gap-1.5 text-xs font-medium text-[#555555]">
              Summary
              <input
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Short release note"
                className="atlas-input"
              />
            </label>
            {formError && (
              <p className="mt-3 text-xs font-medium text-[#B02A18]">{formError}</p>
            )}
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="btn btn--outline btn--sm"
              >
                Cancel
              </button>
              <button type="submit" disabled={creating} className="btn btn--sm">
                {creating ? 'Saving…' : 'Save deployment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Outcome Modal */}
      {outcomeTarget && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveOutcome}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto border border-[#111111] bg-white p-7"
          >
            <div className="mb-6 flex items-center justify-between border-b border-[rgba(17,17,17,0.18)] pb-4">
              <div>
                <span className="atlas-kicker atlas-kicker--red">Pipeline Outcome</span>
                <h3 className="mt-1 font-[var(--display)] text-2xl font-extrabold uppercase">
                  {outcomeTarget.service} {outcomeTarget.version}
                </h3>
              </div>
              <button type="button" onClick={() => setOutcomeTarget(null)} aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <label className="grid gap-1.5 text-xs font-medium text-[#555555]">
              Result
              <select
                value={outStatus}
                onChange={(e) => setOutStatus(e.target.value as DeploymentStatus)}
                className="atlas-input"
              >
                <option value="succeeded">succeeded</option>
                <option value="failed">failed</option>
                <option value="rolled_back">rolled_back</option>
              </select>
            </label>
            <label className="mt-4 grid gap-1.5 text-xs font-medium text-[#555555]">
              Error message
              <input
                value={outError}
                onChange={(e) => setOutError(e.target.value)}
                placeholder="ConnectionError: pool exhausted"
                className="atlas-input"
              />
            </label>
            <label className="mt-4 grid gap-1.5 text-xs font-medium text-[#555555]">
              Failure logs
              <textarea
                value={outLog}
                onChange={(e) => setOutLog(e.target.value)}
                placeholder="Paste relevant stack trace or deploy stderr..."
                className="atlas-input atlas-textarea"
              />
            </label>
            <label className="mt-4 grid gap-1.5 text-xs font-medium text-[#555555]">
              Root cause
              <textarea
                value={outRootCause}
                onChange={(e) => setOutRootCause(e.target.value)}
                placeholder="What triggered the failure?"
                className="atlas-input atlas-textarea"
              />
            </label>
            <label className="mt-4 grid gap-1.5 text-xs font-medium text-[#555555]">
              Resolution / mitigation
              <textarea
                value={outResolution}
                onChange={(e) => setOutResolution(e.target.value)}
                placeholder="How was it fixed or prevented?"
                className="atlas-input atlas-textarea"
              />
            </label>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setOutcomeTarget(null)}
                className="btn btn--outline btn--sm"
              >
                Cancel
              </button>
              <button type="submit" disabled={busyId === outcomeTarget.id} className="btn btn--red btn--sm">
                Save outcome
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Side-by-side Compare Modal */}
      {showCompare && comparePair.length === 2 && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto border border-[#111111] bg-white p-7">
            <div className="mb-6 flex items-center justify-between border-b border-[rgba(17,17,17,0.18)] pb-4">
              <h3 className="font-[var(--display)] text-2xl font-extrabold uppercase">
                Deployment comparison
              </h3>
              <button type="button" onClick={() => setShowCompare(false)} aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-6 md:grid-cols-2">
              {comparePair.map((d) => (
                <div key={d.id} className="border border-[rgba(17,17,17,0.18)] p-5">
                  <span className="atlas-kicker atlas-kicker--red">{d.environment}</span>
                  <h4 className="mt-1 font-[var(--display)] text-xl font-bold uppercase">
                    {d.service} {d.version}
                  </h4>
                  <dl className="mt-4 space-y-3 text-xs">
                    <div className="border-t border-[rgba(17,17,17,0.12)] pt-2">
                      <dt className="text-[#555555]">Status / Risk</dt>
                      <dd className="mt-0.5 font-semibold uppercase">
                        {d.status} · {d.riskScore != null ? `${d.riskScore}/100` : 'Unscored'}
                      </dd>
                    </div>
                    <div className="border-t border-[rgba(17,17,17,0.12)] pt-2">
                      <dt className="text-[#555555]">Infra changes</dt>
                      <dd className="mt-0.5 text-[#111111]">{d.infraChanges || 'None recorded'}</dd>
                    </div>
                    <div className="border-t border-[rgba(17,17,17,0.12)] pt-2">
                      <dt className="text-[#555555]">Config changes</dt>
                      <dd className="mt-0.5 text-[#111111]">{d.configChanges || 'None recorded'}</dd>
                    </div>
                    <div className="border-t border-[rgba(17,17,17,0.12)] pt-2">
                      <dt className="text-[#555555]">Root cause</dt>
                      <dd className="mt-0.5 text-[#111111]">{d.rootCause || '—'}</dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
