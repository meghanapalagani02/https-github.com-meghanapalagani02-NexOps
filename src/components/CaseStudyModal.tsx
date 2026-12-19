import { useState } from 'react'
import { X } from 'lucide-react'

interface CaseStudyModalProps {
  open: boolean
  onClose: () => void
  onOpenRisk: () => void
  onOpenMemory: () => void
}

const STAGES = [
  {
    n: '01',
    title: 'Prior failure — payments-api v2.11.4',
    label: 'Retained in Hindsight',
    body: 'A previous production rollout raised PostgreSQL pool size from 20 to 80 without increasing PgBouncer max_client_conn. Checkout APIs saturated connections 14 minutes after promotion.',
    detail: 'Stored inside Hindsight with root cause, config diff, downtime impact, and verified fix.',
  },
  {
    n: '02',
    title: 'Without memory — blind inspection',
    label: 'Standard Pipeline',
    body: 'Without historical recall, payments-api v2.14.0 appears to be a routine performance tuning patch. Baseline checks miss the proxy ceiling mismatch.',
    detail: 'Missed signal: Zero correlation with the earlier connection pool rollback.',
  },
  {
    n: '03',
    title: 'NEXOPS recalls prior incident evidence',
    label: 'Memory Activated',
    body: 'Before promotion, NEXOPS queries Hindsight for matching config diffs, service names, and failure signatures across past deployments and incidents.',
    detail: 'Retrieved evidence surfaces the exact PgBouncer ceiling mismatch prior to production.',
  },
  {
    n: '04',
    title: 'Preventive action before release',
    label: 'Production Protected',
    body: 'Risk rises with concrete historical evidence and recommended mitigations: raise PgBouncer max_client_conn first, cap pool size, and run a staging load test.',
    detail: 'Outcome: Repeat outage prevented before reaching users.',
  },
]

export function CaseStudyModal({ open, onClose, onOpenRisk, onOpenMemory }: CaseStudyModalProps) {
  const [step, setStep] = useState(0)
  if (!open) return null
  const cur = STAGES[step]

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="case-study-title"
    >
      <div className="w-full max-w-2xl border border-[#111111] bg-white p-8 text-[#111111]">
        <div className="flex items-start justify-between border-b border-[rgba(17,17,17,0.18)] pb-4">
          <div>
            <span className="atlas-kicker atlas-kicker--red">
              Case Study · Before vs After Memory
            </span>
            <h3
              id="case-study-title"
              className="mt-1 font-[var(--display)] text-2xl font-extrabold uppercase"
            >
              {cur.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="border-0 bg-transparent p-1 text-[#111111] hover:text-[#B02A18]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-6 flex gap-2">
          {STAGES.map((st, idx) => (
            <button
              key={st.n}
              type="button"
              onClick={() => setStep(idx)}
              className={`chip ${idx === step ? 'is-on' : ''}`}
            >
              {st.n}
            </button>
          ))}
        </div>

        <div className="mt-6 border border-[#111111] p-6">
          <span className="font-[var(--mono)] text-[11px] font-semibold uppercase tracking-widest text-[#B02A18]">
            {cur.label}
          </span>
          <p className="mt-3 text-base leading-relaxed text-[#111111]">{cur.body}</p>
          <p className="mt-4 border-t border-[rgba(17,17,17,0.14)] pt-3 text-sm text-[#555555]">
            {cur.detail}
          </p>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                onClose()
                onOpenMemory()
              }}
              className="btn btn--outline btn--sm"
            >
              Open Memory Center
            </button>
            <button
              type="button"
              onClick={() => {
                onClose()
                onOpenRisk()
              }}
              className="btn btn--red btn--sm"
            >
              Open Risk Ledger <span>→</span>
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={step === 0}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              className="btn btn--outline btn--sm"
            >
              ← Prev
            </button>
            <button
              type="button"
              onClick={() => (step < STAGES.length - 1 ? setStep(step + 1) : onClose())}
              className="btn btn--sm"
            >
              {step < STAGES.length - 1 ? 'Next →' : 'Done'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
