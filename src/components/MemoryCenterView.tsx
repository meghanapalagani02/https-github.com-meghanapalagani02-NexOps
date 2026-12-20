import { useState, type FormEvent } from 'react'
import { apiPost } from '../lib/api'
import type {
  IntegrationStatus,
  MemoryLogRecord,
  MemorySource,
  RecalledMemoryItem,
} from '../../shared/types.ts'

interface MemoryCenterViewProps {
  bankId: string
  integrations: IntegrationStatus | null
  memoryLogs: MemoryLogRecord[]
  onLogMemory: (
    payload: Omit<MemoryLogRecord, 'id' | 'ownerId' | 'createdAtIso'>
  ) => Promise<void>
  onRefreshStatus: () => Promise<void>
}

const LOOP_STEPS = [
  { n: '01', title: 'Outcome logged', text: 'Failed build, timeout, migration lock, or rollback captured from CI/CD.' },
  { n: '02', title: 'RETAIN to Hindsight', text: 'Root cause, config diff, and verified mitigation indexed inside the agent bank.' },
  { n: '03', title: 'New release staged', text: 'An upcoming deployment modifies connection pools, env flags, or schemas.' },
  { n: '04', title: 'RECALL evidence', text: 'Semantic retrieval surfaces matching historical incidents before production.' },
  { n: '05', title: 'REFLECT & prevent', text: 'Cross-incident synthesis highlights recurring failure patterns and mitigations.' },
]

export function MemoryCenterView({
  bankId,
  integrations,
  memoryLogs,
  onLogMemory,
  onRefreshStatus,
}: MemoryCenterViewProps) {
  const [activeStep, setActiveStep] = useState(1)
  const [tab, setTab] = useState<'retain' | 'recall' | 'reflect'>('retain')
  const [busy, setBusy] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  // RETAIN
  const [rService, setRService] = useState('payments-api')
  const [rVersion, setRVersion] = useState('v2.15.0')
  const [rEnv, setREnv] = useState<'development' | 'staging' | 'production'>('production')
  const [rSummary, setRSummary] = useState('')
  const [rRootCause, setRRootCause] = useState('')
  const [rResolution, setRResolution] = useState('')

  // RECALL
  const [recallQuery, setRecallQuery] = useState('PostgreSQL connection pool exhaustion timeout')
  const [recalled, setRecalled] = useState<RecalledMemoryItem[]>([])
  const [recallSource, setRecallSource] = useState<MemorySource | null>(null)

  // REFLECT
  const [reflectQuery, setReflectQuery] = useState('What recurring failure patterns affect production database changes?')
  const [reflection, setReflection] = useState<string | null>(null)
  const [reflectSource, setReflectSource] = useState<MemorySource | null>(null)

  const handleEnsureBank = async () => {
    setBusy(true)
    setStatusMsg(null)
    try {
      const res = await apiPost<{ ok: boolean; bankId: string; mode: string; error?: string }>(
        '/api/hindsight/ensure-bank',
        { bankId }
      )
      setStatusMsg(
        res.ok
          ? `Bank "${res.bankId}" verified (${res.mode}).`
          : res.error || `Unable to initialize bank "${res.bankId}".`
      )
      await onRefreshStatus()
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to verify bank.')
    } finally {
      setBusy(false)
    }
  }

  const handleRetain = async (e: FormEvent) => {
    e.preventDefault()
    if (!rSummary.trim()) return
    setBusy(true)
    setStatusMsg(null)
    try {
      const summary = rSummary.trim()
      const content = [
        `Service: ${rService} ${rVersion} (${rEnv})`,
        `Summary: ${summary}`,
        rRootCause ? `Root Cause: ${rRootCause}` : '',
        rResolution ? `Resolution: ${rResolution}` : '',
      ]
        .filter(Boolean)
        .join('\n')
      const res = await apiPost<{
        ok: boolean
        connected?: boolean
        source: MemorySource
        documentId?: string
        liveError?: string
      }>('/api/hindsight/retain', {
        bankId,
        service: rService.trim() || 'general',
        version: rVersion.trim() || undefined,
        environment: rEnv,
        outcome: 'note',
        summary,
        rootCause: rRootCause.trim() || undefined,
        resolution: rResolution.trim() || undefined,
        tags: [rService.trim() || 'general', rEnv, 'manual-retain'],
      })
      await onLogMemory({
        operation: 'retain',
        bankId,
        source: res.source,
        service: rService,
        version: rVersion,
        environment: rEnv,
        summary,
        content,
        rootCause: rRootCause.trim() || undefined,
        resolution: rResolution.trim() || undefined,
        hindsightDocumentId: res.documentId,
        isSynthetic: false,
      })
      setActiveStep(1)
      setRSummary('')
      setRRootCause('')
      setRResolution('')
      setStatusMsg(
        res.connected && res.source !== 'local-demo'
          ? `Retained to live Hindsight (${res.source}).`
          : res.liveError || 'Saved locally in Firestore mirror (Hindsight Cloud not connected).'
      )
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Retain failed.')
    } finally {
      setBusy(false)
    }
  }

  const handleRecall = async (e: FormEvent) => {
    e.preventDefault()
    if (!recallQuery.trim()) return
    setBusy(true)
    setStatusMsg(null)
    try {
      const localMemories = memoryLogs.filter((m) => m.operation === 'retain')
      const res = await apiPost<{
        items: RecalledMemoryItem[]
        connected?: boolean
        source: MemorySource
        notice?: string
      }>('/api/hindsight/recall', { bankId, query: recallQuery.trim(), localMemories })
      const matches = res.items || []
      setRecalled(matches)
      setRecallSource(res.source)
      setActiveStep(3)
      if (res.notice) setStatusMsg(res.notice)
      await onLogMemory({
        operation: 'recall',
        bankId,
        source: res.source,
        summary: `Recall query: ${recallQuery.trim()}`,
        content: `Returned ${matches.length} matching memories.`,
        isSynthetic: false,
      })
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Recall failed.')
    } finally {
      setBusy(false)
    }
  }

  const handleReflect = async (e: FormEvent) => {
    e.preventDefault()
    if (!reflectQuery.trim()) return
    setBusy(true)
    setStatusMsg(null)
    try {
      const localMemories = memoryLogs.filter((m) => m.operation === 'retain')
      const res = await apiPost<{
        text: string
        connected?: boolean
        source: MemorySource
        notice?: string
      }>('/api/hindsight/reflect', { bankId, query: reflectQuery.trim(), localMemories })
      const output = res.text || ''
      setReflection(output)
      setReflectSource(res.source)
      setActiveStep(4)
      if (res.notice) setStatusMsg(res.notice)
      await onLogMemory({
        operation: 'reflect',
        bankId,
        source: res.source,
        summary: `Reflection: ${reflectQuery.trim()}`,
        content: output.slice(0, 1000),
        isSynthetic: false,
      })
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Reflect failed.')
    } finally {
      setBusy(false)
    }
  }

  const filteredLogs = memoryLogs.filter((m) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      m.summary.toLowerCase().includes(q) ||
      (m.service || '').toLowerCase().includes(q) ||
      m.operation.toLowerCase().includes(q)
    )
  })

  return (
    <section className="week" id="memory">
      <div className="wrap">
        <div className="mb-12 flex flex-wrap items-end justify-between gap-6">
          <div>
            <span className="atlas-kicker atlas-kicker--red">03 / Hindsight Memory Center</span>
            <h2 className="display display--sm mt-3">
              From failure to <em>foresight</em>
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="atlas-kicker">
              {integrations?.hindsight.connected
                ? `Hindsight Connected · ${bankId}`
                : `Demo Fallback Mode · Local Memory`}
            </span>
            <button type="button" onClick={handleEnsureBank} disabled={busy} className="btn btn--outline btn--sm">
              Initialize Bank
            </button>
          </div>
        </div>

        <div className="grid gap-10 lg:grid-cols-12">
          {/* Left: Umbra Week sticky frame with vermilion corner brackets */}
          <div className="lg:col-span-5">
            <div className="shot p-7">
              <span className="atlas-kicker atlas-kicker--red">Memory lifecycle</span>
              <h3 className="mt-2 font-[var(--display)] text-2xl font-extrabold uppercase">
                {LOOP_STEPS[activeStep].title}
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-[#555555]">
                {LOOP_STEPS[activeStep].text}
              </p>
              <ol className="mt-6 space-y-2">
                {LOOP_STEPS.map((st, idx) => (
                  <li
                    key={st.n}
                    className={`step cursor-pointer py-3 px-4 ${idx === activeStep ? 'is-on' : ''}`}
                    onClick={() => setActiveStep(idx)}
                  >
                    <div className="flex items-baseline gap-3">
                      <span className="step__n">{st.n}</span>
                      <span className="text-sm font-semibold">{st.title}</span>
                    </div>
                    <i className="br br--tl" />
                    <i className="br br--tr" />
                    <i className="br br--bl" />
                    <i className="br br--br" />
                  </li>
                ))}
              </ol>
              <span className="shot__n">{LOOP_STEPS[activeStep].n}</span>
            </div>
          </div>

          {/* Right: RETAIN / RECALL / REFLECT Workbench */}
          <div className="lg:col-span-7">
            <div className="mb-6 flex flex-wrap gap-2">
              {(['retain', 'recall', 'reflect'] as const).map((op) => (
                <button
                  key={op}
                  type="button"
                  onClick={() => {
                    setTab(op)
                    setActiveStep(op === 'retain' ? 1 : op === 'recall' ? 3 : 4)
                  }}
                  className={`chip uppercase ${tab === op ? 'is-on' : ''}`}
                >
                  {op}
                </button>
              ))}
            </div>

            {statusMsg && (
              <div className="mb-5 border-l-2 border-[#C8321E] bg-white px-4 py-3 text-xs font-medium text-[#111111]">
                {statusMsg}
              </div>
            )}

            <div className="atlas-frame p-7">
              {tab === 'retain' && (
                <form onSubmit={handleRetain} className="space-y-4">
                  <span className="atlas-kicker atlas-kicker--red">Store incident knowledge</span>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <input
                      value={rService}
                      onChange={(e) => setRService(e.target.value)}
                      placeholder="service"
                      className="atlas-input"
                    />
                    <input
                      value={rVersion}
                      onChange={(e) => setRVersion(e.target.value)}
                      placeholder="version"
                      className="atlas-input"
                    />
                    <select
                      value={rEnv}
                      onChange={(e) => setREnv(e.target.value as 'development' | 'staging' | 'production')}
                      className="atlas-input"
                    >
                      <option value="production">production</option>
                      <option value="staging">staging</option>
                      <option value="development">development</option>
                    </select>
                  </div>
                  <textarea
                    required
                    value={rSummary}
                    onChange={(e) => setRSummary(e.target.value)}
                    placeholder="What happened during deployment?"
                    className="atlas-input atlas-textarea"
                  />
                  <textarea
                    value={rRootCause}
                    onChange={(e) => setRRootCause(e.target.value)}
                    placeholder="Verified root cause"
                    className="atlas-input atlas-textarea"
                  />
                  <textarea
                    value={rResolution}
                    onChange={(e) => setRResolution(e.target.value)}
                    placeholder="Resolution or preventive guardrail"
                    className="atlas-input atlas-textarea"
                  />
                  <button type="submit" disabled={busy} className="btn btn--red btn--sm">
                    {busy ? 'Retaining…' : 'RETAIN memory'} <span>→</span>
                  </button>
                </form>
              )}

              {tab === 'recall' && (
                <form onSubmit={handleRecall} className="space-y-4">
                  <span className="atlas-kicker atlas-kicker--red">Semantic incident retrieval</span>
                  <textarea
                    required
                    value={recallQuery}
                    onChange={(e) => setRecallQuery(e.target.value)}
                    className="atlas-input atlas-textarea"
                  />
                  <button type="submit" disabled={busy} className="btn btn--sm">
                    {busy ? 'Searching…' : 'RECALL evidence'} <span>→</span>
                  </button>

                  {recalled.length > 0 && (
                    <div className="mt-6 space-y-3 border-t border-[rgba(17,17,17,0.18)] pt-5">
                      <span className="atlas-kicker">
                        {recalled.length} matches via {recallSource}
                      </span>
                      {recalled.map((m) => (
                        <div key={m.id} className="border border-[rgba(17,17,17,0.18)] p-4">
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="font-[var(--mono)] text-[10px] font-semibold uppercase tracking-wider text-[#B02A18]">
                              {m.relevanceLabel} · {Math.round(m.score * 100)}%
                            </span>
                            <span className="text-xs text-[#555555]">{m.service || 'general'}</span>
                          </div>
                          <p className="mt-2 text-sm text-[#111111]">{m.text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </form>
              )}

              {tab === 'reflect' && (
                <form onSubmit={handleReflect} className="space-y-4">
                  <span className="atlas-kicker atlas-kicker--red">Cross-incident pattern synthesis</span>
                  <textarea
                    required
                    value={reflectQuery}
                    onChange={(e) => setReflectQuery(e.target.value)}
                    className="atlas-input atlas-textarea"
                  />
                  <button type="submit" disabled={busy} className="btn btn--sm">
                    {busy ? 'Reflecting…' : 'REFLECT across memories'} <span>→</span>
                  </button>

                  {reflection && (
                    <div className="mt-6 border-t border-[rgba(17,17,17,0.18)] pt-5">
                      <span className="atlas-kicker">Source: {reflectSource}</span>
                      <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-[#111111]">
                        {reflection}
                      </p>
                    </div>
                  )}
                </form>
              )}
            </div>

            {/* Searchable Memory History Log */}
            <div className="mt-10">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(17,17,17,0.18)] pb-3">
                <span className="atlas-kicker">Indexed memory log ({filteredLogs.length})</span>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search memories…"
                  className="atlas-input max-w-[220px]"
                />
              </div>
              <ul className="divide-y divide-[rgba(17,17,17,0.14)] border-b border-[rgba(17,17,17,0.14)]">
                {filteredLogs.slice(0, 8).map((log) => (
                  <li key={log.id} className="py-3.5">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-[var(--mono)] text-[10px] font-semibold uppercase tracking-widest text-[#B02A18]">
                        {log.operation} · {log.source}
                      </span>
                      <span className="text-xs text-[#555555]">
                        {log.service || log.bankId}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-[#111111]">{log.summary}</p>
                  </li>
                ))}
                {filteredLogs.length === 0 && (
                  <li className="py-6 text-sm text-[#555555]">No memory entries recorded yet.</li>
                )}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
