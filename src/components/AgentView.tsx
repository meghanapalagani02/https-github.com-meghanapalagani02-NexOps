import { useState, type FormEvent } from 'react'
import { apiPost } from '../lib/api'
import type {
  AgentChatMessage,
  DeploymentRecord,
  ExplanationMode,
  GroqModelId,
  IntegrationStatus,
  MemoryLogRecord,
  MemorySource,
  ProblemAnalysisResult,
  RecalledMemoryItem,
} from '../../shared/types.ts'

interface AgentViewProps {
  bankId: string
  preferredModel: GroqModelId
  explanationMode?: ExplanationMode
  integrations: IntegrationStatus | null
  deployments: DeploymentRecord[]
  memoryLogs: MemoryLogRecord[]
  messages: AgentChatMessage[]
  selectedDeployment: DeploymentRecord | null
  analysisContext?: ProblemAnalysisResult | null
  onChangeExplanationMode?: (mode: ExplanationMode) => void
  onClearAnalysisContext?: () => void
  onSaveMessage: (
    msg: Pick<AgentChatMessage, 'role' | 'content' | 'modelUsed' | 'source'>
  ) => Promise<void>
  onRetainNote: (summary: string, service?: string) => Promise<void>
}

export function AgentView({
  bankId,
  preferredModel,
  explanationMode = 'beginner',
  integrations,
  deployments,
  memoryLogs,
  messages,
  selectedDeployment,
  analysisContext,
  onChangeExplanationMode,
  onClearAnalysisContext,
  onSaveMessage,
  onRetainNote,
}: AgentViewProps) {
  const [input, setInput] = useState('')
  const [contextId, setContextId] = useState(selectedDeployment?.id || deployments[0]?.id || '')
  const [localMode, setLocalMode] = useState<ExplanationMode>(explanationMode)
  const [busy, setBusy] = useState(false)
  const [evidence, setEvidence] = useState<RecalledMemoryItem[]>([])
  const [evidenceSource, setEvidenceSource] = useState<MemorySource | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)

  const activeMode = onChangeExplanationMode ? explanationMode : localMode
  const setMode = (next: ExplanationMode) => {
    setLocalMode(next)
    onChangeExplanationMode?.(next)
  }

  const attached = deployments.find((d) => d.id === contextId) || selectedDeployment || null

  const send = async (e: FormEvent, overridePrompt?: string) => {
    e.preventDefault()
    const text = (overridePrompt ?? input).trim()
    if (!text || busy) return
    setBusy(true)
    setLocalError(null)
    if (!overridePrompt) setInput('')
    try {
      await onSaveMessage({ role: 'user', content: text })
      const localMemories = memoryLogs.filter((m) => m.operation === 'retain')
      const history = messages.slice(-6).map((m) => ({ role: m.role, content: m.content.slice(0, 3000) }))
      const res = await apiPost<{
        content: string
        modelUsed?: string
        provider?: string
        memorySource: MemorySource
        memoryEvidence: RecalledMemoryItem[]
      }>('/api/agent/chat', {
        message: text,
        bankId,
        model: preferredModel,
        explanationMode: activeMode,
        history,
        analysisContext: analysisContext
          ? {
              title: analysisContext.title,
              summary: analysisContext.problemSummary,
              severity: analysisContext.severity,
              rootCause: analysisContext.sections.rootCauseSummary,
              confirmedEvidence: analysisContext.sections.confirmedEvidence.slice(0, 6),
            }
          : undefined,
        deploymentContext: attached
          ? {
              service: attached.service,
              version: attached.version,
              environment: attached.environment,
              infraChanges: attached.infraChanges,
              configChanges: attached.configChanges,
              failureLog: attached.failureLog,
            }
          : undefined,
        localMemories,
      })
      setEvidence(res.memoryEvidence || [])
      setEvidenceSource(res.memorySource)
      await onSaveMessage({
        role: 'assistant',
        content: res.content,
        modelUsed: res.modelUsed,
        source: res.provider || res.memorySource,
      })
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Agent request failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="overview-paper" id="agent">
      <div className="wrap">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-6 border-b border-[rgba(17,17,17,0.18)] pb-6">
          <div>
            <span className="atlas-kicker atlas-kicker--red">05 / AI DevOps Agent</span>
            <h2 className="display display--sm mt-3">
              Memory-backed <em>reasoning</em>
            </h2>
          </div>
          <span className="atlas-kicker">
            {integrations?.groq.configured
              ? `Groq live · ${preferredModel}`
              : 'Deterministic fallback · Add GROQ_API_KEY for live LLM'}
          </span>
        </div>

        <div className="grid gap-8 lg:grid-cols-12">
          {/* Conversation column */}
          <div className="lg:col-span-8">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <label className="atlas-kicker" htmlFor="agent-deploy-ctx">
                  Context:
                </label>
                <select
                  id="agent-deploy-ctx"
                  value={contextId}
                  onChange={(e) => setContextId(e.target.value)}
                  className="atlas-input max-w-xs"
                >
                  <option value="">No specific deployment</option>
                  {deployments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.service} {d.version} ({d.environment})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode('beginner')}
                  className={`chip ${activeMode === 'beginner' ? 'border-[#111111] font-semibold text-[#111111]' : ''}`}
                >
                  Beginner
                </button>
                <button
                  type="button"
                  onClick={() => setMode('advanced')}
                  className={`chip ${activeMode === 'advanced' ? 'border-[#111111] font-semibold text-[#111111]' : ''}`}
                >
                  Advanced
                </button>
              </div>
            </div>

            {analysisContext && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-l-2 border-[#C8321E] bg-white px-4 py-2 text-xs">
                <span>
                  <strong className="uppercase text-[#B02A18]">Report attached:</strong>{' '}
                  {analysisContext.title}
                </span>
                {onClearAnalysisContext && (
                  <button
                    type="button"
                    onClick={onClearAnalysisContext}
                    className="font-[var(--mono)] text-[10px] uppercase underline text-[#555555]"
                  >
                    Detach
                  </button>
                )}
              </div>
            )}

            <div className="atlas-frame flex min-h-[380px] flex-col">
              <div className="flex-1 space-y-5 overflow-y-auto p-6 max-h-[460px]">
                {messages.length === 0 ? (
                  <div className="space-y-4">
                    <p className="text-sm leading-relaxed text-[#555555]">
                      {activeMode === 'beginner'
                        ? 'Ask a DevOps or coding concept question in plain English, or describe an error you want explained step by step.'
                        : 'Ask NEXOPS to inspect a deployment, correlate failure logs against Hindsight memory, and recommend concrete preventive guardrails.'}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {(activeMode === 'beginner'
                        ? [
                            'What is DevOps?',
                            'What is CI/CD?',
                            'What is an API?',
                            'What are environment variables?',
                            'What is a build error?',
                            'What is persistent AI memory?',
                          ]
                        : [
                            'Is payments-api v2.14.0 safe to deploy based on past incidents?',
                            'Which database configuration changes caused prior rollbacks?',
                            'Suggest preventive checks before promoting to production.',
                          ]
                      ).map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={(e) => void send(e, q)}
                          className="chip text-left"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`border-l-2 pl-4 ${
                        m.role === 'assistant' ? 'border-[#C8321E]' : 'border-[#111111]'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-[var(--mono)] text-[10px] font-semibold uppercase tracking-widest text-[#555555]">
                          {m.role === 'assistant'
                            ? `NEXOPS Agent${m.modelUsed ? ` · ${m.modelUsed}` : ''}`
                            : 'Operator'}
                        </span>
                        {m.role === 'assistant' && (
                          <button
                            type="button"
                            onClick={() => void onRetainNote(m.content.slice(0, 600), attached?.service)}
                            className="font-[var(--mono)] text-[10px] uppercase tracking-wider text-[#B02A18] underline underline-offset-2"
                          >
                            Retain insight
                          </button>
                        )}
                      </div>
                      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[#111111]">
                        {m.content}
                      </p>
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={(e) => void send(e)}
                className="flex gap-3 border-t border-[rgba(17,17,17,0.18)] p-4"
              >
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Describe a deployment, error log, or config diff…"
                  className="atlas-input flex-1"
                />
                <button type="submit" disabled={busy} className="btn btn--sm shrink-0">
                  {busy ? 'Thinking…' : 'Send →'}
                </button>
              </form>
            </div>

            {localError && (
              <p className="mt-3 text-xs font-medium text-[#B02A18]">{localError}</p>
            )}
          </div>

          {/* Recalled Memory Evidence sidebar */}
          <div className="lg:col-span-4">
            <div className="border-b border-[rgba(17,17,17,0.18)] pb-3">
              <span className="atlas-kicker atlas-kicker--red">Recalled Memory Evidence</span>
              {evidenceSource && (
                <span className="ml-2 font-[var(--mono)] text-[10px] text-[#555555]">
                  ({evidenceSource})
                </span>
              )}
            </div>
            <div className="mt-4 space-y-3">
              {evidence.length > 0 ? (
                evidence.map((item) => (
                  <div key={item.id} className="border border-[rgba(17,17,17,0.18)] p-4">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-[var(--mono)] text-[10px] font-semibold uppercase tracking-wider text-[#B02A18]">
                        {item.relevanceLabel}
                      </span>
                      <span className="font-[var(--mono)] text-[10px] text-[#555555]">
                        {Math.round(item.score * 100)}%
                      </span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-[#111111]">{item.text}</p>
                  </div>
                ))
              ) : (
                <div className="border border-[rgba(17,17,17,0.12)] p-5 text-xs leading-relaxed text-[#555555]">
                  Ask a question or attach a deployment to inspect the exact historical incidents retrieved from Hindsight.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
