import { useMemo, useRef, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useReveal, useScrollProgress } from '../atlas/hooks'
import { scrollToTarget } from '../atlas/lenis'
import Odometer from './atlas/Odometer'
import type {
  DeploymentRecord,
  IncidentRecord,
  IntegrationStatus,
  MemoryLogRecord,
} from '../../shared/types.ts'

interface OverviewViewProps {
  deployments: DeploymentRecord[]
  incidents: IncidentRecord[]
  memoryLogs: MemoryLogRecord[]
  integrations: IntegrationStatus | null
  onOpenGuidedDemo: () => void
  onSeedDemo: () => Promise<void>
  seeding: boolean
  hasSynthetic: boolean
  projectsCount?: number
  savedAnalysesCount?: number
  activityCount?: number
  showOnboarding?: boolean
  onDismissOnboarding?: () => void
}

export function OverviewView({
  deployments,
  incidents,
  memoryLogs,
  integrations,
  onOpenGuidedDemo,
  onSeedDemo,
  seeding,
  hasSynthetic,
  projectsCount = 0,
  savedAnalysesCount = 0,
  activityCount = 0,
  showOnboarding = false,
  onDismissOnboarding,
}: OverviewViewProps) {
  const stmtRef = useRef<HTMLParagraphElement>(null)
  const [countOn, setCountOn] = useState(false)
  const [kpiRef, kpiInView] = useReveal<HTMLDListElement>({ threshold: 0.2 })

  const stats = useMemo(() => {
    const total = deployments.length
    const succeeded = deployments.filter((d) => d.status === 'succeeded').length
    const failed = deployments.filter(
      (d) => d.status === 'failed' || d.status === 'rolled_back'
    ).length
    const highRiskUpcoming = deployments.filter(
      (d) =>
        (d.status === 'planned' || d.status === 'running') &&
        (d.riskLevel === 'high' || d.riskLevel === 'critical' || (d.riskScore ?? 0) >= 60)
    ).length
    const retainedCount =
      memoryLogs.filter((m) => m.operation === 'retain').length ||
      deployments.filter((d) => d.retainedInHindsight).length
    const openIncidents = incidents.filter((i) => i.status !== 'resolved').length
    const resolvedIncidents = incidents.filter((i) => i.status === 'resolved').length
    const completed = succeeded + failed
    const health = completed > 0 ? Math.round((succeeded / completed) * 100) : total > 0 ? 100 : 0
    return { total, succeeded, failed, highRiskUpcoming, retainedCount, health, openIncidents, resolvedIncidents }
  }, [deployments, incidents, memoryLogs])

  const trendData = useMemo(() => {
    const groups = new Map<string, { label: string; succeeded: number; failed: number; planned: number }>()
    const sorted = [...deployments].reverse()
    for (const d of sorted) {
      const label = d.service.split('-')[0] || d.service.slice(0, 8)
      const cur = groups.get(label) || { label, succeeded: 0, failed: 0, planned: 0 }
      if (d.status === 'succeeded') cur.succeeded += 1
      else if (d.status === 'failed' || d.status === 'rolled_back') cur.failed += 1
      else cur.planned += 1
      groups.set(label, cur)
    }
    return Array.from(groups.values()).slice(0, 7)
  }, [deployments])

  const statementTokens = useMemo(
    () => [
      'Teams',
      'repeat',
      'outages',
      'when',
      'pipelines',
      'forget',
      'why',
      'releases',
      'broke.',
      '__CHIP__',
      'NEXOPS',
      'retains',
      'every',
      'failure,',
      '__COUNT__',
      'memories',
      'indexed',
      'to',
      'warn',
      'before',
      'production.',
    ],
    []
  )

  useScrollProgress(
    stmtRef,
    (p) => {
      if (!stmtRef.current) return
      const lit = Math.min(1, Math.max(0, (p - 0.1) / 0.45)) * statementTokens.length
      stmtRef.current.querySelectorAll<HTMLElement>('[data-t]').forEach((el, i) => {
        el.style.setProperty('--o', Math.min(1, Math.max(0.28, lit - i)))
      })
      if (lit > 10 && !countOn) setCountOn(true)
    },
    [countOn, statementTokens.length]
  )

  const recentIncidents = incidents.slice(0, 4)
  const recentInfra = deployments
    .filter((d) => d.infraChanges || d.configChanges)
    .slice(0, 4)
  const topUpcoming = deployments.find(
    (d) =>
      (d.status === 'planned' || d.status === 'running') &&
      ((d.riskScore ?? 0) >= 50 || d.riskLevel === 'high' || d.riskLevel === 'critical')
  )

  return (
    <section className="why" id="overview">
      {/* Vermilion Plate Statement (verbatim Umbra Why pattern) */}
      <div className="why__statement wrap">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <span className="atlas-kicker atlas-kicker--inv">
            01 / Pipeline Memory Overview
            {hasSynthetic ? ' · Synthetic demo dataset' : ''}
          </span>
          <div className="flex flex-wrap items-center gap-2.5">
            {deployments.length === 0 && (
              <button
                type="button"
                onClick={() => void onSeedDemo()}
                disabled={seeding}
                className="btn btn--inv btn--sm"
              >
                {seeding ? 'Seeding…' : 'Load synthetic demo'} <span>→</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenGuidedDemo}
              className="btn btn--inv-outline btn--sm"
            >
              Before vs After Memory <span>→</span>
            </button>
          </div>
        </div>

        <p className="why__text" ref={stmtRef}>
          {statementTokens.map((tok, i) => {
            if (tok === '__CHIP__') {
              return (
                <span data-t key={i} className="w">
                  <span className="why__chip">
                    {integrations?.hindsight.connected ? 'HINDSIGHT LIVE' : 'DEMO MEMORY'}
                  </span>{' '}
                </span>
              )
            }
            if (tok === '__COUNT__') {
              return (
                <span data-t key={i} className="w w--count">
                  <Odometer value={String(stats.retainedCount).padStart(3, '0')} active={countOn || kpiInView} />{' '}
                </span>
              )
            }
            return (
              <span data-t key={i} className="w">
                {tok}{' '}
              </span>
            )
          })}
        </p>

        <dl className="why__kpis" ref={kpiRef}>
          <div className="why__kpi">
            <dt>Total deployments</dt>
            <dd>
              <Odometer value={String(stats.total).padStart(2, '0')} active={kpiInView} />
            </dd>
          </div>
          <div className="why__kpi">
            <dt>Succeeded</dt>
            <dd>
              <Odometer value={String(stats.succeeded).padStart(2, '0')} active={kpiInView} />
            </dd>
          </div>
          <div className="why__kpi">
            <dt>Failed / rolled back</dt>
            <dd>
              <Odometer value={String(stats.failed).padStart(2, '0')} active={kpiInView} />
            </dd>
          </div>
          <div className="why__kpi">
            <dt>High-risk upcoming</dt>
            <dd>
              <Odometer value={String(stats.highRiskUpcoming).padStart(2, '0')} active={kpiInView} />
            </dd>
          </div>
          <div className="why__kpi">
            <dt>Pipeline health</dt>
            <dd>
              <Odometer value={`${stats.health}%`} active={kpiInView} />
            </dd>
          </div>
        </dl>
      </div>

      {/* Crisp White Hairline Analytics Band */}
      <div className="overview-paper">
        <div className="wrap">
          {showOnboarding && (
            <div className="mb-8 atlas-frame p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[rgba(17,17,17,0.14)] pb-4">
                <div>
                  <span className="atlas-kicker atlas-kicker--red">Quick Start Guide</span>
                  <h3 className="mt-1.5 font-[var(--display)] text-xl font-extrabold uppercase tracking-tight text-[#111111]">
                    Welcome to NEXOPS — Analyze. Remember. Prevent.
                  </h3>
                </div>
                {onDismissOnboarding && (
                  <button
                    type="button"
                    onClick={onDismissOnboarding}
                    className="btn btn--outline btn--sm"
                  >
                    Skip for now
                  </button>
                )}
              </div>
              <div className="mt-4 grid gap-4 text-xs leading-relaxed text-[#555555] sm:grid-cols-2 lg:grid-cols-4">
                <div className="atlas-rule p-3.5">
                  <strong className="block text-[#111111]">1. Analyze any problem</strong>
                  <p className="mt-1">Paste error logs, a public URL, or a GitHub repo link in Problem Analyzer and toggle Beginner or Advanced mode.</p>
                </div>
                <div className="atlas-rule p-3.5">
                  <strong className="block text-[#111111]">2. Understand risk scores</strong>
                  <p className="mt-1">Risk Ledger scores upcoming releases (0–100) from real change signals, prior failures, and recalled memory.</p>
                </div>
                <div className="atlas-rule p-3.5">
                  <strong className="block text-[#111111]">3. Retain team memory</strong>
                  <p className="mt-1">Hindsight stores root causes and verified fixes privately for your account so future deploys warn you early.</p>
                </div>
                <div className="atlas-rule p-3.5">
                  <strong className="block text-[#111111]">4. Learn &amp; revisit reports</strong>
                  <p className="mt-1">Ask the AI DevOps Agent follow-up questions, save reports to Firestore, and export them as Markdown anytime.</p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2.5">
                <button type="button" onClick={() => scrollToTarget('#analyzer')} className="btn btn--red btn--sm">
                  Open Problem Analyzer →
                </button>
                <button type="button" onClick={() => scrollToTarget('#agent')} className="btn btn--outline btn--sm">
                  Ask Learning Assistant
                </button>
              </div>
            </div>
          )}

          <div className="grid gap-10 lg:grid-cols-12">
            {/* Risk insight callout + bar chart */}
            <div className="lg:col-span-7">
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-4 border-b border-[rgba(17,17,17,0.18)] pb-3">
                <span className="atlas-kicker">
                  Deployment outcomes · {projectsCount} projects · {stats.openIncidents} open / {stats.resolvedIncidents} resolved · {savedAnalysesCount} analyses · {activityCount} events
                </span>
                <span className="atlas-kicker atlas-kicker--red">
                  Ink = passed · Vermilion = failed
                </span>
              </div>

              <div className="atlas-rule h-[280px] p-4">
                {trendData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={trendData} barGap={3}>
                      <CartesianGrid stroke="rgba(17,17,17,0.08)" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#555555', fontSize: 11, fontFamily: 'Inter Variable, sans-serif' }}
                        axisLine={{ stroke: 'rgba(17,17,17,0.18)' }}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fill: '#555555', fontSize: 11, fontFamily: 'Inter Variable, sans-serif' }}
                        axisLine={false}
                        tickLine={false}
                        width={26}
                      />
                      <Tooltip
                        cursor={{ fill: 'rgba(17,17,17,0.04)' }}
                        contentStyle={{
                          background: '#ffffff',
                          border: '1px solid #111111',
                          borderRadius: 0,
                          fontSize: 12,
                          color: '#111111',
                          boxShadow: 'none',
                        }}
                      />
                      <Bar dataKey="succeeded" name="Succeeded" fill="#111111" radius={0} />
                      <Bar dataKey="failed" name="Failed" fill="#C8321E" radius={0} />
                      <Bar dataKey="planned" name="Planned" fill="#BDBDBD" radius={0} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
                    <p className="text-sm text-[#555555]">
                      No deployment records yet. Load the synthetic demo workspace or record a release below.
                    </p>
                    <button
                      type="button"
                      onClick={() => void onSeedDemo()}
                      disabled={seeding}
                      className="btn btn--sm"
                    >
                      {seeding ? 'Seeding…' : 'Load synthetic demo'} <span>→</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Evidence-based insight */}
              <div className="mt-6 border border-[#111111] p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="atlas-kicker atlas-kicker--red">Pre-deployment risk signal</span>
                  <button
                    type="button"
                    onClick={() => scrollToTarget('#risk')}
                    className="atlas-kicker underline underline-offset-4 hover:text-[#111111]"
                  >
                    Open risk ledger →
                  </button>
                </div>
                {topUpcoming ? (
                  <>
                    <h3 className="mt-3 font-[var(--display)] text-2xl font-extrabold uppercase tracking-tight">
                      {topUpcoming.service} {topUpcoming.version}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-[#555555]">
                      {topUpcoming.infraChanges || topUpcoming.configChanges || topUpcoming.summary || 'Configuration and infrastructure changes detected ahead of production.'}
                    </p>
                    <div className="mt-4 flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={() => scrollToTarget('#risk')}
                        className="btn btn--red btn--sm"
                      >
                        Run memory-aware check <span>→</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => scrollToTarget('#agent')}
                        className="btn btn--outline btn--sm"
                      >
                        Ask DevOps Agent
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="mt-3 text-sm text-[#555555]">
                    All upcoming releases currently show low baseline risk. Record a planned deployment with database, pool, or timeout changes to inspect historical failure matches.
                  </p>
                )}
              </div>
            </div>

            {/* Right column: Recent Incidents & Infrastructure Changes on hairline rules */}
            <div className="space-y-8 lg:col-span-5">
              <div>
                <div className="mb-3 flex items-baseline justify-between border-b border-[rgba(17,17,17,0.18)] pb-3">
                  <span className="atlas-kicker">Recent incidents</span>
                  <button
                    type="button"
                    onClick={() => scrollToTarget('#incidents')}
                    className="atlas-kicker underline underline-offset-4 hover:text-[#111111]"
                  >
                    Inspect wheel →
                  </button>
                </div>
                <ul className="divide-y divide-[rgba(17,17,17,0.14)] border-b border-[rgba(17,17,17,0.14)]">
                  {recentIncidents.length > 0 ? (
                    recentIncidents.map((inc) => (
                      <li key={inc.id} className="flex items-start justify-between gap-4 py-4">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[#111111]">
                            {inc.title}
                          </p>
                          <p className="mt-1 text-xs text-[#555555]">
                            {inc.service} · {inc.environment} ·{' '}
                            {inc.retainedInHindsight ? 'Retained in memory' : 'Pending retain'}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 font-[var(--mono)] text-[10px] font-semibold uppercase tracking-widest ${
                            inc.severity === 'critical' || inc.severity === 'high'
                              ? 'text-[#B02A18]'
                              : 'text-[#555555]'
                          }`}
                        >
                          {inc.severity}
                        </span>
                      </li>
                    ))
                  ) : (
                    <li className="py-6 text-sm text-[#555555]">No incidents logged yet.</li>
                  )}
                </ul>
              </div>

              <div>
                <div className="mb-3 flex items-baseline justify-between border-b border-[rgba(17,17,17,0.18)] pb-3">
                  <span className="atlas-kicker">Recent infrastructure changes</span>
                  <button
                    type="button"
                    onClick={() => scrollToTarget('#deployments')}
                    className="atlas-kicker underline underline-offset-4 hover:text-[#111111]"
                  >
                    All releases →
                  </button>
                </div>
                <ul className="divide-y divide-[rgba(17,17,17,0.14)] border-b border-[rgba(17,17,17,0.14)]">
                  {recentInfra.length > 0 ? (
                    recentInfra.map((d) => (
                      <li key={d.id} className="py-4">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-sm font-semibold text-[#111111]">
                            {d.service} {d.version}
                          </span>
                          <span className="font-[var(--mono)] text-[10px] uppercase tracking-wider text-[#555555]">
                            {d.status.replace('_', ' ')}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs text-[#555555]">
                          {d.infraChanges || d.configChanges}
                        </p>
                      </li>
                    ))
                  ) : (
                    <li className="py-6 text-sm text-[#555555]">
                      No infrastructure or configuration changes recorded yet.
                    </li>
                  )}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
