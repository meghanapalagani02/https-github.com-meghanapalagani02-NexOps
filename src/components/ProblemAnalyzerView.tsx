import { useMemo, useState, type FormEvent } from 'react'
import { Download, ExternalLink, Trash2 } from 'lucide-react'
import { apiPost } from '../lib/api'
import type {
  ExplanationMode,
  GroqModelId,
  MemoryLogRecord,
  MemorySource,
  ProblemAnalysisRecord,
  ProblemAnalysisResult,
} from '../../shared/types.ts'

interface ProblemAnalyzerViewProps {
  bankId: string
  preferredModel: GroqModelId
  explanationMode?: ExplanationMode
  memoryLogs: MemoryLogRecord[]
  savedAnalyses: ProblemAnalysisRecord[]
  onChangeExplanationMode?: (mode: ExplanationMode) => void
  onAskAssistant?: (analysis: ProblemAnalysisResult) => void
  onSaveAnalysis: (
    payload: Omit<ProblemAnalysisRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
  ) => Promise<string | undefined>
  onDeleteAnalysis: (id: string) => Promise<void>
  onRetainAnalysis: (
    analysis: ProblemAnalysisResult,
    savedId?: string
  ) => Promise<{ source: MemorySource; documentId?: string; connected?: boolean; message?: string }>
}

function downloadMarkdownReport(report: ProblemAnalysisResult) {
  const lines = [
    `# ${report.title}`,
    `- **Severity:** ${report.severity}`,
    `- **Domain:** ${report.domainLabel}`,
    `- **Provider:** ${report.aiProvider}${report.modelUsed ? ` (${report.modelUsed})` : ''}`,
    `- **Memory Source:** ${report.memorySource}`,
    `- **Generated:** ${report.generatedAtIso}`,
    '',
    '## Summary',
    report.problemSummary,
    '',
    '## Confirmed Evidence',
    ...report.sections.confirmedEvidence.map((e) => `- ${e}`),
    '',
    '## Possible Causes (Unconfirmed)',
    ...report.sections.possibleCauses.map((e) => `- ${e}`),
    '',
    '## Recommended Solution',
    ...report.sections.howCanItBeSolved.map((s, i) => `${i + 1}. ${s}`),
    '',
    '## Prevention Strategy',
    ...report.sections.howCanItBePrevented.map((p) => `- ${p}`),
  ]
  if (report.beginnerExplanation) {
    lines.push(
      '',
      '## Beginner Explanation',
      report.beginnerExplanation.simpleSummary,
      '',
      `**Example:** ${report.beginnerExplanation.practicalExample}`,
      `**Next Step:** ${report.beginnerExplanation.whatToDoNext}`
    )
  }
  if (report.advancedExplanation) {
    lines.push(
      '',
      '## Advanced Technical Summary',
      report.advancedExplanation.technicalSummary,
      '',
      `**Architecture:** ${report.advancedExplanation.architectureNotes}`,
      `**Risks:** ${report.advancedExplanation.riskNotes}`
    )
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = `${report.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'nexops-report'}.md`
  a.click()
  URL.revokeObjectURL(href)
}

function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function ProblemAnalyzerView({
  bankId,
  preferredModel,
  explanationMode = 'beginner',
  memoryLogs,
  savedAnalyses,
  onChangeExplanationMode,
  onAskAssistant,
  onSaveAnalysis,
  onDeleteAnalysis,
  onRetainAnalysis,
}: ProblemAnalyzerViewProps) {
  const [url, setUrl] = useState('')
  const [githubUrl, setGithubUrl] = useState('')
  const [text, setText] = useState('')
  const [errorLog, setErrorLog] = useState('')
  const [localMode, setLocalMode] = useState<ExplanationMode>(explanationMode)
  const [reportSearch, setReportSearch] = useState('')
  const [severityFilter, setSeverityFilter] = useState<'all' | 'low' | 'medium' | 'high' | 'critical'>('all')

  const activeMode = onChangeExplanationMode ? explanationMode : localMode
  const setMode = (next: ExplanationMode) => {
    setLocalMode(next)
    onChangeExplanationMode?.(next)
  }

  const filteredReports = useMemo(() => {
    const q = reportSearch.trim().toLowerCase()
    return savedAnalyses.filter((item) => {
      if (severityFilter !== 'all' && item.severity !== severityFilter) return false
      if (!q) return true
      return (
        item.title.toLowerCase().includes(q) ||
        item.problemSummary.toLowerCase().includes(q) ||
        item.domainLabel.toLowerCase().includes(q) ||
        (item.suggestedService || '').toLowerCase().includes(q)
      )
    })
  }, [savedAnalyses, reportSearch, severityFilter])

  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [retaining, setRetaining] = useState(false)

  const [fetchWarning, setFetchWarning] = useState<{
    message: string
    fetchStatus?: string
    sourceUrl?: string
  } | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [statusNote, setStatusNote] = useState<string | null>(null)

  const [activeResult, setActiveResult] = useState<ProblemAnalysisResult | null>(null)
  const [activeSavedId, setActiveSavedId] = useState<string | undefined>(undefined)
  const [activeRetained, setActiveRetained] = useState(false)

  const handleAnalyze = async (e: FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)
    setFetchWarning(null)
    setStatusNote(null)

    const trimmedUrl = url.trim()
    const trimmedGh = githubUrl.trim()
    const trimmedText = text.trim()
    const trimmedLog = errorLog.trim()

    if (!trimmedUrl && !trimmedGh && !trimmedText && !trimmedLog) {
      setErrorMessage(
        'Enter a public website URL, a public GitHub repository link, a problem statement, or an error log.'
      )
      return
    }

    setBusy(true)
    try {
      const localMemories = memoryLogs
        .filter((m) => m.operation === 'retain')
        .slice(0, 40)
        .map((m) => ({
          id: m.id,
          service: m.service,
          environment: m.environment,
          summary: m.summary,
          content: m.content,
          rootCause: m.rootCause,
          resolution: m.resolution,
          tags: m.tags,
          operation: m.operation,
          createdAtIso: m.createdAtIso,
        }))

      const res = await apiPost<ProblemAnalysisResult>('/api/problem/analyze', {
        url: trimmedUrl || undefined,
        githubUrl: trimmedGh || undefined,
        text: trimmedText || undefined,
        errorLog: trimmedLog || undefined,
        bankId,
        model: preferredModel,
        explanationMode: activeMode,
        localMemories,
      })

      setActiveResult(res)
      setActiveSavedId(undefined)
      setActiveRetained(false)

      if (
        res.sourceMeta.fetchStatus !== 'ok' &&
        res.sourceMeta.fetchStatus !== 'not_requested' &&
        res.sourceMeta.fetchMessage
      ) {
        setFetchWarning({
          message: res.sourceMeta.fetchMessage,
          fetchStatus: res.sourceMeta.fetchStatus,
          sourceUrl: res.sourceMeta.sourceUrl,
        })
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not analyze this problem. Please check your input and try again.'
      if (/sign-in|login|blocked|bot|captcha|rate-limit|could not reach|could not read|private|http \d+/i.test(msg)) {
        setFetchWarning({
          message: msg,
          sourceUrl: trimmedGh || trimmedUrl || undefined,
        })
      } else {
        setErrorMessage(msg)
      }
    } finally {
      setBusy(false)
    }
  }

  const handleClear = () => {
    setUrl('')
    setGithubUrl('')
    setText('')
    setErrorLog('')
    setErrorMessage(null)
    setFetchWarning(null)
    setStatusNote(null)
  }

  const handleSave = async () => {
    if (!activeResult || activeSavedId) return
    setSaving(true)
    setStatusNote(null)
    try {
      const newId = await onSaveAnalysis({
        ...activeResult,
        submittedUrl: url.trim() || undefined,
        submittedGithubUrl: githubUrl.trim() || undefined,
        submittedTextPreview: text.trim().slice(0, 600) || undefined,
        submittedErrorLogPreview: errorLog.trim().slice(0, 600) || undefined,
        retainedInHindsight: activeRetained,
      })
      if (newId) setActiveSavedId(newId)
      setStatusNote('Saved to your workspace history in Cloud Firestore.')
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save analysis.')
    } finally {
      setSaving(false)
    }
  }

  const handleRetain = async () => {
    if (!activeResult) return
    setRetaining(true)
    setStatusNote(null)
    setErrorMessage(null)
    try {
      const res = await onRetainAnalysis(activeResult, activeSavedId)
      if (res.source === 'local-demo') {
        setStatusNote(
          res.message ||
            'Recorded in local workspace memory. Hindsight API is not currently connected, so nothing was claimed as stored in Hindsight Cloud.'
        )
      } else {
        setActiveRetained(true)
        setStatusNote(`Retained verified incident knowledge in Hindsight (${res.source}).`)
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to retain this analysis in memory.'
      )
    } finally {
      setRetaining(false)
    }
  }

  const openSaved = (record: ProblemAnalysisRecord) => {
    setActiveResult(record)
    setActiveSavedId(record.id)
    setActiveRetained(record.retainedInHindsight)
    setFetchWarning(
      record.sourceMeta.fetchStatus !== 'ok' &&
        record.sourceMeta.fetchStatus !== 'not_requested' &&
        record.sourceMeta.fetchMessage
        ? {
            message: record.sourceMeta.fetchMessage,
            fetchStatus: record.sourceMeta.fetchStatus,
            sourceUrl: record.sourceMeta.sourceUrl,
          }
        : null
    )
    setErrorMessage(null)
    setStatusNote(`Viewing saved analysis from ${formatDate(record.createdAtIso)}.`)
  }

  const severityTone = (sev: ProblemAnalysisResult['severity']) => {
    if (sev === 'critical' || sev === 'high') {
      return 'border-[#C8321E] bg-[#C8321E] text-white'
    }
    if (sev === 'medium') {
      return 'border-[#C8321E] bg-[#FFF4F1] text-[#B02A18]'
    }
    return 'border-[#111111] bg-white text-[#111111]'
  }

  return (
    <section className="overview-paper" id="analyzer">
      <div className="wrap space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-6 border-b border-[rgba(17,17,17,0.18)] pb-6">
          <div>
            <span className="atlas-kicker atlas-kicker--red">
              Problem Analyzer · Live URL &amp; Repository Reader
            </span>
            <h2 className="display display--sm mt-3">
              Understand <em>any issue</em>
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#555555]">
              Paste a public webpage URL, a public GitHub repository link, a problem statement, or build/deployment error logs. NEXOPS reads public content securely on the server, recalls matching historical incidents from memory, and explains what happened in plain language.
            </p>
          </div>
        <div className="flex flex-col items-end gap-2 text-right font-[var(--mono)] text-[11px] uppercase tracking-wider text-[#555555] tabular-nums">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setMode('beginner')}
              className={`btn btn--sm ${activeMode === 'beginner' ? '' : 'btn--outline'}`}
            >
              Beginner
            </button>
            <button
              type="button"
              onClick={() => setMode('advanced')}
              className={`btn btn--sm ${activeMode === 'advanced' ? '' : 'btn--outline'}`}
            >
              Advanced
            </button>
          </div>
          <div>Saved analyses: {savedAnalyses.length} · Model: {preferredModel}</div>
        </div>
      </div>

      {/* Input Form */}
      <form onSubmit={(e) => void handleAnalyze(e)} className="atlas-frame p-6 md:p-8">
        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <label htmlFor="analyzer-url" className="atlas-kicker mb-2 block">
              Public Website URL (Optional)
            </label>
            <input
              id="analyzer-url"
              type="url"
              className="atlas-input"
              placeholder="https://docs.example.com/incident-report"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={busy}
            />
          </div>

          <div>
            <label htmlFor="analyzer-github" className="atlas-kicker mb-2 block">
              Public GitHub Repo or Issue URL (Optional)
            </label>
            <input
              id="analyzer-github"
              type="url"
              className="atlas-input"
              placeholder="https://github.com/owner/repository"
              value={githubUrl}
              onChange={(e) => setGithubUrl(e.target.value)}
              disabled={busy}
            />
          </div>
        </div>

        <div className="mt-5 grid gap-5 md:grid-cols-2">
          <div>
            <label htmlFor="analyzer-text" className="atlas-kicker mb-2 block">
              Problem Statement Text (Optional)
            </label>
            <textarea
              id="analyzer-text"
              className="atlas-input atlas-textarea min-h-[128px]"
              placeholder="Describe the problem or paste text copied from a webpage that blocks automated reading..."
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={busy}
            />
          </div>

          <div>
            <label htmlFor="analyzer-log" className="atlas-kicker mb-2 block">
              Deployment / Build Error Logs (Optional)
            </label>
            <textarea
              id="analyzer-log"
              className="atlas-input atlas-textarea min-h-[128px]"
              placeholder="Paste CI/CD logs, stack traces, container errors, or HTTP 502/503 outputs..."
              value={errorLog}
              onChange={(e) => setErrorLog(e.target.value)}
              disabled={busy}
            />
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[rgba(17,17,17,0.18)] pt-5">
          <p className="max-w-lg text-xs text-[#555555]">
            Links are fetched safely server-side (public http/https only). Private, login-gated, or bot-protected pages cannot be read automatically — paste their text instead.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn btn--outline btn--sm"
              onClick={handleClear}
              disabled={busy}
            >
              Clear
            </button>
            <button
              type="submit"
              className="btn btn--red btn--sm"
              disabled={busy}
            >
              {busy ? 'Analyzing…' : 'Analyze Problem'} <span aria-hidden>→</span>
            </button>
          </div>
        </div>
      </form>

      {/* Honest Fetch Limitation Banner */}
      {fetchWarning && (
        <div
          role="alert"
          className="border border-[#C8321E] bg-[#FFF4F1] p-5 text-sm text-[#111111]"
        >
          <span className="block font-[var(--mono)] text-[11px] font-semibold uppercase tracking-wider text-[#B02A18]">
            Website Access Limitation
          </span>
          <p className="mt-2 leading-relaxed">{fetchWarning.message}</p>
          <p className="mt-2 text-xs text-[#555555]">
            Copy the visible text or error details from that page and paste them into the Problem Statement Text box above, then run Analyze Problem again. NEXOPS never guesses or pretends to read blocked content.
          </p>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="border border-[#C8321E] bg-[#FFF4F1] p-4 text-sm text-[#B02A18]"
        >
          {errorMessage}
        </div>
      )}

      {statusNote && (
        <div
          role="status"
          className="border border-[#111111] bg-white p-4 text-xs font-medium text-[#111111]"
        >
          {statusNote}
        </div>
      )}

      {/* Analysis Results */}
      {activeResult && (
        <div className="atlas-frame p-6 md:p-8">
          <div className="flex flex-wrap items-start justify-between gap-6 border-b border-[rgba(17,17,17,0.18)] pb-6">
            <div className="max-w-3xl">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`border px-2.5 py-1 font-[var(--mono)] text-[10px] font-semibold uppercase tracking-wider ${severityTone(
                    activeResult.severity
                  )}`}
                >
                  Severity: {activeResult.severity}
                </span>
                <span className="font-[var(--mono)] text-[11px] uppercase tracking-wider text-[#555555]">
                  · {activeResult.domainLabel} ·{' '}
                  {activeResult.aiProvider === 'groq'
                    ? `Groq (${activeResult.modelUsed || preferredModel})`
                    : 'Local Fallback (No Groq Key)'}{' '}
                  · Memory:{' '}
                  {activeResult.memorySource === 'local-demo'
                    ? 'Local Workspace'
                    : activeResult.memorySource}
                </span>
              </div>

              <h3 className="mt-4 font-[var(--display)] text-2xl font-extrabold uppercase tracking-tight text-[#111111] md:text-3xl">
                {activeResult.title}
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-[#555555]">
                {activeResult.problemSummary}
              </p>

              {isSafeHttpUrl(activeResult.sourceMeta.sourceUrl) && (
                <a
                  href={activeResult.sourceMeta.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 font-[var(--mono)] text-xs text-[#B02A18] underline underline-offset-4 hover:text-[#111111]"
                >
                  {activeResult.sourceMeta.sourceTitle || activeResult.sourceMeta.sourceUrl}
                  <ExternalLink size={12} aria-hidden />
                </a>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {onAskAssistant && (
                <button
                  type="button"
                  className="btn btn--outline btn--sm"
                  onClick={() => onAskAssistant(activeResult)}
                >
                  Ask Assistant
                </button>
              )}
              <button
                type="button"
                className="btn btn--outline btn--sm"
                onClick={() => downloadMarkdownReport(activeResult)}
              >
                <Download size={13} aria-hidden /> Export .md
              </button>
              <button
                type="button"
                className="btn btn--outline btn--sm"
                disabled={saving || Boolean(activeSavedId)}
                onClick={() => void handleSave()}
              >
                {activeSavedId ? 'Saved' : saving ? 'Saving…' : 'Save Analysis'}
              </button>
              <button
                type="button"
                className="btn btn--red btn--sm"
                disabled={retaining || activeRetained}
                onClick={() => void handleRetain()}
              >
                {activeRetained
                  ? 'Retained in Hindsight'
                  : retaining
                    ? 'Retaining…'
                    : 'Retain to Hindsight'}
              </button>
            </div>
          </div>

          {/* Explanation Mode Card (Beginner vs Advanced) */}
          {(activeResult.beginnerExplanation || activeResult.advancedExplanation) && (
            <div className="mt-6 border border-[#111111] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(17,17,17,0.14)] pb-3">
                <span className="atlas-kicker atlas-kicker--red">
                  {activeMode === 'beginner'
                    ? 'Beginner Explanation (Simple English)'
                    : 'Advanced Technical Explanation'}
                </span>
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
              {activeMode === 'beginner' && activeResult.beginnerExplanation ? (
                <div className="mt-4 space-y-3 text-sm leading-relaxed text-[#111111]">
                  <p>{activeResult.beginnerExplanation.simpleSummary}</p>
                  {activeResult.beginnerExplanation.keyTerms.length > 0 && (
                    <div className="grid gap-2 pt-1 sm:grid-cols-2">
                      {activeResult.beginnerExplanation.keyTerms.map((k, i) => (
                        <div key={i} className="atlas-rule p-3 text-xs">
                          <strong className="uppercase text-[#B02A18]">{k.term}:</strong>{' '}
                          <span className="text-[#555555]">{k.meaning}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {activeResult.beginnerExplanation.stepByStep.length > 0 && (
                    <div className="atlas-rule p-3.5 text-xs">
                      <span className="atlas-kicker">Step-by-step walkthrough</span>
                      <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-[#111111]">
                        {activeResult.beginnerExplanation.stepByStep.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    </div>
                  )}
                  <p className="text-xs text-[#555555]">
                    <strong className="text-[#111111]">Example:</strong>{' '}
                    {activeResult.beginnerExplanation.practicalExample}
                  </p>
                  <p className="text-xs text-[#555555]">
                    <strong className="text-[#111111]">What to do next:</strong>{' '}
                    {activeResult.beginnerExplanation.whatToDoNext}
                  </p>
                </div>
              ) : activeResult.advancedExplanation ? (
                <div className="mt-4 grid gap-3 text-xs leading-relaxed md:grid-cols-2">
                  <div className="atlas-rule p-3.5">
                    <span className="atlas-kicker">Architecture &amp; Scope</span>
                    <p className="mt-1.5 text-[#111111]">{activeResult.advancedExplanation.architectureNotes}</p>
                  </div>
                  <div className="atlas-rule p-3.5">
                    <span className="atlas-kicker">Config &amp; Infra Notes</span>
                    <p className="mt-1.5 text-[#111111]">{activeResult.advancedExplanation.configAndInfraNotes}</p>
                  </div>
                  <div className="atlas-rule p-3.5 md:col-span-2">
                    <span className="atlas-kicker">Technical Recommendations</span>
                    <ul className="mt-1.5 space-y-1 text-[#111111]">
                      {activeResult.advancedExplanation.technicalRecommendations.map((r, i) => (
                        <li key={i}>• {r}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* Source & Technical Details Strip */}
          <div className="mt-6 grid gap-4 border-b border-[rgba(17,17,17,0.18)] pb-6 md:grid-cols-3">
            <div className="atlas-rule p-4">
              <span className="atlas-kicker">Newly Submitted Source</span>
              <p className="mt-2 font-[var(--mono)] text-xs font-semibold text-[#111111]">
                {activeResult.sourceMeta.inputTypes.join(' · ').toUpperCase()}
              </p>
              <p className="mt-1 text-xs text-[#555555] tabular-nums">
                {activeResult.sourceMeta.extractedCharCount.toLocaleString()} characters analyzed
                {activeResult.sourceMeta.truncated ? ' (safely truncated)' : ''}
              </p>
            </div>

            <div className="atlas-rule p-4 md:col-span-2">
              <span className="atlas-kicker">Extracted Technical Signals</span>
              <div className="mt-2 flex flex-wrap gap-2">
                {activeResult.sourceMeta.technicalDetails &&
                activeResult.sourceMeta.technicalDetails.length > 0 ? (
                  <span className="font-[var(--mono)] text-xs text-[#B02A18]">
                    {activeResult.sourceMeta.technicalDetails.join(' · ')}
                  </span>
                ) : (
                  <span className="text-xs text-[#555555]">
                    No specific error codes or infrastructure tags detected in the source text.
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 8 Plain-Language Sections */}
          <div className="mt-8 grid gap-5 md:grid-cols-2">
            <div className="atlas-rule p-5">
              <span className="atlas-kicker atlas-kicker--red">1. What is the problem?</span>
              <p className="mt-2.5 text-sm leading-relaxed text-[#111111]">
                {activeResult.sections.whatIsTheProblem}
              </p>
            </div>

            <div className="atlas-rule p-5">
              <span className="atlas-kicker atlas-kicker--red">2. Why does it happen?</span>
              <p className="mt-2.5 text-sm leading-relaxed text-[#111111]">
                {activeResult.sections.whyDoesItHappen}
              </p>
            </div>

            <div className="atlas-rule p-5">
              <span className="atlas-kicker atlas-kicker--red">3. Where does it happen?</span>
              <p className="mt-2.5 text-sm leading-relaxed text-[#111111]">
                {activeResult.sections.whereDoesItHappen}
              </p>
            </div>

            <div className="atlas-rule p-5">
              <span className="atlas-kicker atlas-kicker--red">4. What is the impact?</span>
              <p className="mt-2.5 text-sm leading-relaxed text-[#111111]">
                {activeResult.sections.whatIsTheImpact}
              </p>
            </div>
          </div>

          {/* Section 5: Root Cause separating Confirmed Evidence vs Possible Causes */}
          <div className="mt-6 atlas-frame p-6">
            <span className="atlas-kicker atlas-kicker--red">5. What is the root cause?</span>
            <p className="mt-2 text-sm leading-relaxed text-[#111111]">
              {activeResult.sections.rootCauseSummary}
            </p>

            <div className="mt-5 grid gap-5 md:grid-cols-3">
              <div className="border-t-2 border-[#111111] pt-3">
                <span className="font-[var(--mono)] text-[10px] font-semibold uppercase tracking-wider text-[#111111]">
                  Confirmed Evidence
                </span>
                <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-[#111111]">
                  {activeResult.sections.confirmedEvidence.map((item, idx) => (
                    <li key={idx}>• {item}</li>
                  ))}
                </ul>
              </div>

              <div className="border-t-2 border-[#C8321E] pt-3">
                <span className="font-[var(--mono)] text-[10px] font-semibold uppercase tracking-wider text-[#B02A18]">
                  Possible Causes (Unconfirmed)
                </span>
                <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-[#111111]">
                  {activeResult.sections.possibleCauses.map((item, idx) => (
                    <li key={idx}>• {item}</li>
                  ))}
                </ul>
              </div>

              <div className="border-t-2 border-[rgba(17,17,17,0.28)] pt-3">
                <span className="font-[var(--mono)] text-[10px] font-semibold uppercase tracking-wider text-[#555555]">
                  Assumptions &amp; Gaps
                </span>
                <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-[#555555]">
                  {activeResult.sections.assumptionsAndGaps.map((item, idx) => (
                    <li key={idx}>• {item}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {/* Sections 6 & 7: Solution & Prevention */}
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <div className="atlas-rule p-5">
              <span className="atlas-kicker atlas-kicker--red">6. How can it be solved?</span>
              <ol className="mt-3 space-y-2.5 text-sm leading-relaxed text-[#111111]">
                {activeResult.sections.howCanItBeSolved.map((step, idx) => (
                  <li key={idx} className="flex gap-3">
                    <span className="font-[var(--mono)] text-xs font-semibold text-[#B02A18]">
                      0{idx + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="atlas-rule p-5">
              <span className="atlas-kicker atlas-kicker--red">7. How can it be prevented?</span>
              <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-[#111111]">
                {activeResult.sections.howCanItBePrevented.map((item, idx) => (
                  <li key={idx}>• {item}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Section 8: Flat vermilion plate */}
          <div className="mt-6 bg-[#C8321E] p-6 text-white">
            <span className="font-[var(--mono)] text-[11px] font-semibold uppercase tracking-wider text-[#FFF4F1]">
              8. How does NEXOPS help?
            </span>
            <p className="mt-2.5 text-sm leading-relaxed text-white">
              {activeResult.sections.howDoesNexopsHelp}
            </p>
          </div>

          {/* Conditional DevOps Breakdown */}
          {activeResult.isDevOpsRelated && activeResult.devopsDetails && (
            <div className="mt-8 border-t border-[rgba(17,17,17,0.18)] pt-6">
              <span className="atlas-kicker atlas-kicker--red">
                DevOps Pipeline Breakdown
              </span>
              <div className="mt-4 grid gap-4 md:grid-cols-3">
                <div className="atlas-rule p-4">
                  <span className="atlas-kicker">Pipeline Stage Affected</span>
                  <p className="mt-2 text-sm font-semibold text-[#111111]">
                    {activeResult.devopsDetails.pipelineStage || 'Not specified'}
                  </p>
                </div>
                <div className="atlas-rule p-4">
                  <span className="atlas-kicker">Failed Build / Test / Deploy</span>
                  <p className="mt-2 text-xs leading-relaxed text-[#555555]">
                    {activeResult.devopsDetails.failedDetails || 'Not specified in source.'}
                  </p>
                </div>
                <div className="atlas-rule p-4">
                  <span className="atlas-kicker">Config / Infra Changes</span>
                  <p className="mt-2 text-xs leading-relaxed text-[#555555]">
                    {activeResult.devopsDetails.configOrInfraChanges || 'None explicitly identified.'}
                  </p>
                </div>
              </div>

              {activeResult.devopsDetails.potentialProductionRisks.length > 0 && (
                <div className="mt-4 atlas-rule p-4">
                  <span className="atlas-kicker">Potential Production Risks</span>
                  <ul className="mt-2 space-y-1.5 text-xs text-[#111111]">
                    {activeResult.devopsDetails.potentialProductionRisks.map((risk, idx) => (
                      <li key={idx}>• {risk}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* GitHub Repository Intelligence Snapshot (when repo URL analyzed) */}
          {activeResult.githubReport && (
            <div className="mt-8 border-t border-[rgba(17,17,17,0.18)] pt-6">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <span className="atlas-kicker atlas-kicker--red">
                  GitHub Repository Intelligence ({activeResult.githubReport.fullName})
                </span>
                <span className="font-[var(--mono)] text-[10px] uppercase tracking-wider text-[#555555]">
                  branch: {activeResult.githubReport.defaultBranch || 'main'} ·{' '}
                  {activeResult.githubReport.languages.slice(0, 3).join(', ') || 'n/a'}
                </span>
              </div>
              <div className="mt-4 grid gap-4 md:grid-cols-3">
                <div className="atlas-rule p-4">
                  <span className="atlas-kicker">Stack &amp; Frameworks</span>
                  <p className="mt-2 text-xs text-[#111111]">
                    {activeResult.githubReport.detectedFrameworks.join(', ') || 'Not detected'}
                  </p>
                </div>
                <div className="atlas-rule p-4">
                  <span className="atlas-kicker">Manifests &amp; Configs</span>
                  <p className="mt-2 text-xs text-[#111111]">
                    {[...activeResult.githubReport.manifestFiles, ...activeResult.githubReport.configFiles]
                      .slice(0, 8)
                      .join(', ') || 'None detected'}
                  </p>
                </div>
                <div className="atlas-rule p-4">
                  <span className="atlas-kicker">CI/CD Workflows</span>
                  <p className="mt-2 text-xs text-[#111111]">
                    {activeResult.githubReport.ciWorkflows.length > 0
                      ? activeResult.githubReport.ciWorkflows.join(', ')
                      : 'None found under .github/workflows/'}
                  </p>
                </div>
              </div>
              {activeResult.githubReport.configRisks.length > 0 && (
                <div className="mt-4 atlas-rule p-4">
                  <span className="atlas-kicker atlas-kicker--red">Repository Config / CI Risks</span>
                  <ul className="mt-2 space-y-1.5 text-xs text-[#111111]">
                    {activeResult.githubReport.configRisks.map((risk, idx) => (
                      <li key={idx}>• {risk}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Hindsight Historical Memory Comparison */}
          <div className="mt-8 border-t border-[rgba(17,17,17,0.18)] pt-6">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <span className="atlas-kicker atlas-kicker--red">
                Related Historical Memories (Separate from New Input)
              </span>
              <span className="font-[var(--mono)] text-[10px] uppercase tracking-wider text-[#555555]">
                Source:{' '}
                {activeResult.memorySource === 'local-demo'
                  ? 'Local Workspace Memory (Hindsight not connected)'
                  : activeResult.memorySource}
              </span>
            </div>

            {activeResult.relatedMemories.length > 0 ? (
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                {activeResult.relatedMemories.map((mem) => {
                  const note = activeResult.memoryRelevanceNotes.find(
                    (n) => n.memoryId === mem.id
                  )
                  return (
                    <div key={mem.id} className="atlas-rule p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#111111]">
                          {mem.service || 'Recorded Incident'}
                          {mem.environment ? ` · ${mem.environment}` : ''}
                        </span>
                        <span className="font-[var(--mono)] text-[10px] uppercase tracking-wider text-[#B02A18]">
                          {mem.relevanceLabel}
                        </span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-[#555555]">
                        {mem.context || mem.text.slice(0, 220)}
                      </p>
                      {mem.rootCause && (
                        <p className="mt-2 text-xs text-[#111111]">
                          <strong>Past root cause:</strong> {mem.rootCause}
                        </p>
                      )}
                      {note && (
                        <p className="mt-2 border-t border-[rgba(17,17,17,0.12)] pt-2 text-[11px] text-[#555555]">
                          <strong>Why relevant:</strong> {note.whyRelevant}
                        </p>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className="mt-3 text-sm text-[#555555]">
                No closely matching historical incidents were found in memory for this submission yet. Once you verify a fix, you can retain it to Hindsight above.
              </p>
            )}
          </div>

          {activeResult.limitations.length > 0 && (
            <div className="mt-6 border-t border-[rgba(17,17,17,0.18)] pt-4">
              <span className="atlas-kicker">Notes &amp; Limitations</span>
              <ul className="mt-2 space-y-1 text-xs text-[#555555]">
                {activeResult.limitations.map((lim, i) => (
                  <li key={i}>• {lim}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Saved Analyses History */}
      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <span className="atlas-kicker">Saved Problem Analyses (Cloud Firestore)</span>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={reportSearch}
              onChange={(e) => setReportSearch(e.target.value)}
              placeholder="Search reports…"
              className="atlas-input w-48"
            />
            <select
              value={severityFilter}
              onChange={(e) =>
                setSeverityFilter(e.target.value as 'all' | 'low' | 'medium' | 'high' | 'critical')
              }
              className="atlas-input w-32"
            >
              <option value="all">All severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            <span className="font-[var(--mono)] text-[11px] text-[#555555] tabular-nums">
              {filteredReports.length} / {savedAnalyses.length}
            </span>
          </div>
        </div>

        {filteredReports.length > 0 ? (
          <ul className="divide-y divide-[rgba(17,17,17,0.18)] border border-[#111111] bg-white">
            {filteredReports.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <button
                  type="button"
                  onClick={() => openSaved(item)}
                  className="flex-1 bg-transparent border-0 p-0 text-left transition-opacity hover:opacity-75"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#111111]">
                      {item.title}
                    </span>
                    <span className="font-[var(--mono)] text-[11px] uppercase text-[#555555]">
                      · {item.severity} · {item.domainLabel}
                      {item.retainedInHindsight ? ' · Retained' : ''}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-1 text-xs text-[#555555]">
                    {item.problemSummary}
                  </p>
                </button>

                <div className="flex items-center gap-3">
                  <span className="font-[var(--mono)] text-[11px] text-[#555555] tabular-nums">
                    {formatDate(item.createdAtIso)}
                  </span>
                  <button
                    type="button"
                    onClick={() => openSaved(item)}
                    className="btn btn--outline btn--sm"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete saved analysis ${item.title}`}
                    onClick={() => {
                      void onDeleteAnalysis(item.id).then(() => {
                        if (activeSavedId === item.id) {
                          setActiveSavedId(undefined)
                        }
                      })
                    }}
                    className="bg-transparent border-0 p-2 text-[#555555] hover:text-[#B02A18]"
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="border border-dashed border-[rgba(17,17,17,0.3)] bg-white p-6 text-sm text-[#555555]">
            No saved analyses yet. Analyze a URL, GitHub repository, problem statement, or error log above and click <strong className="text-[#111111]">Save Analysis</strong> to revisit it later.
          </div>
        )}
      </div>
      </div>
    </section>
  )
}
