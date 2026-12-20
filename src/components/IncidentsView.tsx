import { useMemo, useState, type FormEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { rng } from '../atlas/rng'
import type { Environment, IncidentRecord, IncidentSeverity } from '../../shared/types.ts'

interface IncidentsViewProps {
  incidents: IncidentRecord[]
  onCreateIncident: (
    payload: Omit<IncidentRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
  ) => Promise<void>
  onRetainIncident: (inc: IncidentRecord) => Promise<void>
  onUpdateIncident?: (id: string, updates: Partial<IncidentRecord>) => Promise<void>
}

function Constellation({ seed }: { seed: number }) {
  const { pts, path } = useMemo(() => {
    const r = rng(seed * 97 + 5)
    const pts = Array.from({ length: 5 + Math.floor(r() * 3) }, () => ({
      x: 14 + r() * 72,
      y: 14 + r() * 72,
      s: 1 + r() * 2.2,
    }))
    const sorted = [...pts].sort((a, b) => a.x - b.x)
    return {
      pts,
      path: sorted
        .slice(0, 4 + Math.floor(r() * 2))
        .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
        .join(' '),
    }
  }, [seed])

  return (
    <svg viewBox="0 0 100 100" aria-hidden>
      <path d="M0 25H100M0 50H100M0 75H100M25 0V100M50 0V100M75 0V100" className="sky__grid" />
      <circle cx="50" cy="50" r="38" className="sky__ring" />
      <polyline points={path} className="sky__line" />
      {pts.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={p.s} className="sky__star" />
      ))}
    </svg>
  )
}

const pad = (v: number) => String(v).padStart(2, '0')

export function IncidentsView({
  incidents,
  onCreateIncident,
  onRetainIncident,
  onUpdateIncident,
}: IncidentsViewProps) {
  const [index, setIndex] = useState(0)
  const [showCreate, setShowCreate] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [title, setTitle] = useState('')
  const [service, setService] = useState('')
  const [env, setEnv] = useState<Environment>('production')
  const [severity, setSeverity] = useState<IncidentSeverity>('high')
  const [rootCause, setRootCause] = useState('')
  const [resolution, setResolution] = useState('')
  const [lessonsLearned, setLessonsLearned] = useState('')

  const safeIdx = incidents.length > 0 ? Math.min(index, incidents.length - 1) : 0
  const active = incidents[safeIdx] || null

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault()
    if (!title.trim() || !service.trim()) return
    await onCreateIncident({
      title: title.trim(),
      service: service.trim(),
      environment: env,
      severity,
      rootCause: rootCause.trim() || undefined,
      resolution: resolution.trim() || undefined,
      lessonsLearned: lessonsLearned.trim() || undefined,
      isSynthetic: false,
      retainedInHindsight: false,
    })
    setTitle('')
    setService('')
    setRootCause('')
    setResolution('')
    setLessonsLearned('')
    setShowCreate(false)
    setIndex(0)
  }

  return (
    <section className="notes-plate" id="incidents">
      <p className="notes__ghost" aria-hidden>
        INCIDENTS
      </p>

      <div className="wrap relative z-10">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <span className="atlas-kicker atlas-kicker--inv">
              04 / Incidents &amp; Root Cause Analysis
            </span>
            <h2 className="display display--sm mt-3 text-white">
              Recorded failures
            </h2>
          </div>
          <div className="flex items-center gap-3">
            <div className="notes-ctrl flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous incident"
                disabled={safeIdx === 0}
                onClick={() => setIndex((i) => Math.max(0, i - 1))}
              >
                ←
              </button>
              <button
                type="button"
                aria-label="Next incident"
                disabled={safeIdx >= incidents.length - 1}
                onClick={() => setIndex((i) => Math.min(incidents.length - 1, i + 1))}
              >
                →
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="btn btn--inv btn--sm"
            >
              <Plus className="h-3.5 w-3.5" /> Log incident
            </button>
          </div>
        </div>

        {/* Active Quote / Incident Head */}
        {active ? (
          <div className="mt-10 grid gap-8 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-3">
              <div className="font-[var(--display)] text-6xl font-extrabold leading-none tracking-tight text-white">
                {pad(safeIdx + 1)}
              </div>
              <div className="mt-2 font-[var(--mono)] text-xs uppercase tracking-widest text-[#FFF4F1]">
                of {pad(incidents.length)} · {active.severity}
              </div>
            </div>
            <div className="lg:col-span-9">
              <blockquote className="m-0">
                <p className="font-[var(--display)] text-[clamp(24px,3.2vw,46px)] font-bold leading-[1.04] tracking-tight text-white">
                  “{active.title}”
                </p>
                <footer className="mt-4 flex flex-wrap items-center gap-4 text-sm text-[#FFF4F1]">
                  <span>
                    {active.service} {active.version || ''} · {active.environment} ·{' '}
                    {(active.status || (active.resolution ? 'resolved' : 'open')).toUpperCase()}
                  </span>
                  {onUpdateIncident && (
                    <button
                      type="button"
                      disabled={busyId === active.id}
                      onClick={async () => {
                        setBusyId(active.id)
                        try {
                          const nextStatus = active.status === 'resolved' ? 'open' : 'resolved'
                          await onUpdateIncident(active.id, { status: nextStatus })
                        } finally {
                          setBusyId(null)
                        }
                      }}
                      className="btn btn--inv-outline btn--sm"
                    >
                      {active.status === 'resolved' ? 'Reopen' : 'Mark resolved'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyId === active.id}
                    onClick={async () => {
                      setBusyId(active.id)
                      try {
                        await onRetainIncident(active)
                      } finally {
                        setBusyId(null)
                      }
                    }}
                    className="btn btn--inv-outline btn--sm"
                  >
                    {busyId === active.id
                      ? 'Retaining…'
                      : active.retainedInHindsight
                        ? 'Re-retain RCA'
                        : 'Retain lesson to Hindsight'}
                  </button>
                </footer>
              </blockquote>
            </div>
          </div>
        ) : (
          <div className="mt-10 border border-white/40 p-8 text-sm text-[#FFF4F1]">
            No incidents logged yet. Load synthetic demo data or log an incident manually.
          </div>
        )}

        {/* Constellation Card Strip (Umbra Notes Wheel cards) */}
        {incidents.length > 0 && (
          <div className="mt-12 flex gap-5 overflow-x-auto pb-4 pt-3">
            {incidents.map((inc, k) => (
              <button
                key={inc.id}
                type="button"
                className={`wcard ${k === safeIdx ? 'is-on' : ''}`}
                onClick={() => setIndex(k)}
              >
                <span className="wcard__sky">
                  <Constellation seed={k + 1} />
                </span>
                <span className="wcard__foot">
                  <b>No. {pad(k + 1)}</b>
                  <span>{inc.service}</span>
                </span>
              </button>
            ))}
          </div>
        )}

        {/* White paper RCA Detail Plate */}
        {active && (
          <div className="mt-8 grid gap-6 border border-[#111111] bg-white p-7 text-[#111111] md:grid-cols-3">
            <div>
              <span className="atlas-kicker atlas-kicker--red">Root Cause</span>
              <p className="mt-2 text-sm leading-relaxed text-[#111111]">
                {active.rootCause || active.errorSummary || 'Not yet recorded.'}
              </p>
            </div>
            <div className="border-t border-[rgba(17,17,17,0.14)] pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-6">
              <span className="atlas-kicker">Resolution</span>
              <p className="mt-2 text-sm leading-relaxed text-[#111111]">
                {active.resolution || 'Not yet recorded.'}
              </p>
            </div>
            <div className="border-t border-[rgba(17,17,17,0.14)] pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-6">
              <span className="atlas-kicker">Lessons Learned</span>
              <p className="mt-2 text-sm leading-relaxed text-[#111111]">
                {active.lessonsLearned || 'Retain this incident to protect future releases.'}
              </p>
            </div>
          </div>
        )}
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4 text-[#111111]">
          <form
            onSubmit={handleCreate}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto border border-[#111111] bg-white p-7"
          >
            <div className="mb-5 flex items-center justify-between border-b border-[rgba(17,17,17,0.18)] pb-4">
              <h3 className="font-[var(--display)] text-2xl font-extrabold uppercase">
                Log incident
              </h3>
              <button type="button" onClick={() => setShowCreate(false)} aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <label className="grid gap-1.5 text-xs font-medium text-[#555555]">
              Title
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="PgBouncer pool exhaustion during deploy"
                className="atlas-input"
              />
            </label>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <input
                required
                value={service}
                onChange={(e) => setService(e.target.value)}
                placeholder="service"
                className="atlas-input"
              />
              <select
                value={env}
                onChange={(e) => setEnv(e.target.value as Environment)}
                className="atlas-input"
              >
                <option value="production">production</option>
                <option value="staging">staging</option>
                <option value="development">development</option>
              </select>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as IncidentSeverity)}
                className="atlas-input"
              >
                <option value="critical">critical</option>
                <option value="high">high</option>
                <option value="medium">medium</option>
                <option value="low">low</option>
              </select>
            </div>
            <textarea
              value={rootCause}
              onChange={(e) => setRootCause(e.target.value)}
              placeholder="Root cause"
              className="atlas-input atlas-textarea mt-4"
            />
            <textarea
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
              placeholder="Resolution"
              className="atlas-input atlas-textarea mt-4"
            />
            <textarea
              value={lessonsLearned}
              onChange={(e) => setLessonsLearned(e.target.value)}
              placeholder="Preventive lesson for future deploys"
              className="atlas-input atlas-textarea mt-4"
            />
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="btn btn--outline btn--sm"
              >
                Cancel
              </button>
              <button type="submit" className="btn btn--red btn--sm">
                Save incident
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  )
}
