import { useState } from 'react'
import { apiPost } from '../lib/api'
import MoonIcon from './atlas/MoonIcon'
import type {
  DeploymentRecord,
  GroqModelId,
  MemoryLogRecord,
  RiskAssessmentResult,
} from '../../shared/types.ts'

interface RiskAnalysisViewProps {
  bankId: string
  preferredModel: GroqModelId
  deployments: DeploymentRecord[]
  memoryLogs: MemoryLogRecord[]
  onSaveRiskScore: (id: string, score: number, level: RiskAssessmentResult['riskLevel']) => Promise<void>
}

export function RiskAnalysisView({
  bankId,
  preferredModel,
  deployments,
  memoryLogs,
  onSaveRiskScore,
}: RiskAnalysisViewProps) {
  const [selectedId, setSelectedId] = useState<string>(deployments[0]?.id || '')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<RiskAssessmentResult | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)

  const runAssessment = async (dep: DeploymentRecord) => {
    setSelectedId(dep.id)
    setBusy(true)
    setErrMsg(null)
    try {
      const localMemories = memoryLogs.filter((m) => m.operation === 'retain')
      const res = await apiPost<RiskAssessmentResult>('/api/risk/assess', {
        bankId,
        model: preferredModel,
        includeWithoutMemoryComparison: true,
        deployment: {
          service: dep.service,
          version: dep.version,
          environment: dep.environment,
          infraChanges: dep.infraChanges,
          configChanges: dep.configChanges,
          summary: dep.summary,
          failureLog: dep.failureLog,
        },
        localMemories,
      })
      setResult(res)
      await onSaveRiskScore(dep.id, res.evidenceScore, res.riskLevel)
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Risk assessment failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="deps" id="risk">
      <div className="wrap">
        <div className="mb-12">
          <span className="atlas-kicker atlas-kicker--red">06 / Pre-Deployment Risk Ledger</span>
          <h2 className="display display--sm mt-3">
            Every release <em>scored by memory</em>
          </h2>
          <p className="mt-4 max-w-xl text-sm text-[#555555]">
            Heuristic evidence score (0–100, not a calibrated outage probability) contrasting baseline inspection against historical Hindsight recall.
          </p>
        </div>
      </div>

      {/* Full-width Umbra Departures Ledger Table */}
      <ul className="deps__list">
        <li className="deps__row deps__row--head" aria-hidden>
          <span>Release</span>
          <span>Change scope</span>
          <span>Risk phase</span>
          <span>Level</span>
          <span />
        </li>
        {deployments.map((d) => {
          const score = d.riskScore ?? 20
          const isHigh = score >= 60 || d.riskLevel === 'high' || d.riskLevel === 'critical'
          return (
            <li
              key={d.id}
              className={`deps__row ${selectedId === d.id ? 'is-hover' : ''}`}
            >
              <span className="deps__date">
                {d.service} {d.version}
              </span>
              <span className="deps__site">
                {d.environment.toUpperCase()}
                <small className="line-clamp-1">
                  {d.infraChanges || d.configChanges || d.summary || 'Routine release'}
                </small>
              </span>
              <span className="deps__moon">
                <MoonIcon phase={Math.min(0.95, Math.max(0.05, score / 100))} size={24} />
                {score}%
              </span>
              <span
                className={`font-[var(--mono)] text-xs font-semibold uppercase tracking-widest ${
                  isHigh ? 'text-[#B02A18]' : 'text-[#555555]'
                }`}
              >
                {d.riskLevel || (score >= 70 ? 'critical' : score >= 50 ? 'high' : 'low')}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAssessment(d)}
                className="deps__go"
              >
                {busy && selectedId === d.id ? 'Analyzing…' : 'Assess'} <span>→</span>
              </button>
            </li>
          )
        })}
        {deployments.length === 0 && (
          <li className="deps__row">
            <span className="text-sm text-[#555555]">No deployments available to assess yet.</span>
          </li>
        )}
      </ul>

      {errMsg && (
        <div className="wrap mt-6">
          <p className="text-sm font-medium text-[#B02A18]">{errMsg}</p>
        </div>
      )}

      {/* Detailed Assessment Plate */}
      {result && (
        <div className="wrap mt-12">
          <div className="atlas-frame p-8">
            <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-[rgba(17,17,17,0.18)] pb-5">
              <div>
                <span className="atlas-kicker atlas-kicker--red">
                  {result.aiProvider} · {result.memorySource}
                </span>
                <h3 className="mt-2 font-[var(--display)] text-3xl font-extrabold uppercase tracking-tight">
                  {result.headline}
                </h3>
              </div>
              <div className="flex items-center gap-3">
                <MoonIcon phase={result.evidenceScore / 100} size={32} />
                <span className="font-[var(--display)] text-4xl font-extrabold">
                  {result.evidenceScore}%
                </span>
              </div>
            </div>

            <p className="mt-5 text-sm leading-relaxed text-[#111111]">
              {result.reasoningSummary}
            </p>
            <p className="mt-2 text-xs text-[#555555]">{result.scoreDisclaimer}</p>

            {/* Without Memory vs With Memory comparison */}
            {result.withoutMemoryComparison && (
              <div className="mt-8 grid gap-6 md:grid-cols-2">
                <div className="border border-[rgba(17,17,17,0.18)] p-5">
                  <span className="atlas-kicker">Without Hindsight Memory</span>
                  <div className="mt-2 font-[var(--display)] text-3xl font-extrabold text-[#555555]">
                    {result.withoutMemoryComparison.evidenceScore}% ·{' '}
                    {result.withoutMemoryComparison.riskLevel.toUpperCase()}
                  </div>
                  <p className="mt-2 text-sm text-[#555555]">
                    {result.withoutMemoryComparison.summary}
                  </p>
                </div>
                <div className="border border-[#C8321E] bg-[#C8321E] p-5 text-white">
                  <span className="atlas-kicker atlas-kicker--inv">With Hindsight Memory</span>
                  <div className="mt-2 font-[var(--display)] text-3xl font-extrabold">
                    {result.evidenceScore}% · {result.riskLevel.toUpperCase()}
                  </div>
                  <p className="mt-2 text-sm text-[#FFF4F1]">
                    Surfaced {result.memoryUsedCount} supporting historical memory matches prior to production.
                  </p>
                </div>
              </div>
            )}

            {/* Mitigations */}
            {result.mitigations.length > 0 && (
              <div className="mt-8 border-t border-[rgba(17,17,17,0.18)] pt-6">
                <span className="atlas-kicker atlas-kicker--red">Recommended Preventive Actions</span>
                <ul className="mt-4 divide-y divide-[rgba(17,17,17,0.12)]">
                  {result.mitigations.map((m, idx) => (
                    <li key={idx} className="py-3.5">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm font-semibold text-[#111111]">{m.action}</span>
                        <span className="font-[var(--mono)] text-[10px] uppercase tracking-widest text-[#B02A18]">
                          {m.priority}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#555555]">{m.whyItMatters}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
