// ============================================================
// /pay/return — where Paystack sends the customer after checkout.
//
// Public (no login): the customer is not a CRM user. The page shows
// nothing it is told by the URL; it asks Paystack about the reference
// (confirmPayment → GET /transaction/verify) and shows that result.
// Confirming here is the primary path, because the account's single
// Paystack webhook URL may belong to another site.
// ============================================================

import type { Metadata } from 'next'
import { CheckCircle2, Clock, XCircle } from 'lucide-react'
import { confirmPayment } from '@/lib/payments/confirm'
import { formatMinor } from "@/lib/payments/format"

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Payment',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

type Search = Promise<{ reference?: string | string[]; trxref?: string | string[] }>

function first(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? ''
}

export default async function PayReturnPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams
  const reference = first(sp.reference) || first(sp.trxref)

  let outcome: Awaited<ReturnType<typeof confirmPayment>> = { state: 'unknown' }
  if (/^wcr_[a-f0-9]{18}$/.test(reference)) {
    try {
      outcome = await confirmPayment(reference)
    } catch (err) {
      console.error('[pay/return] confirm failed:', err)
      outcome = { state: 'unknown' }
    }
  }

  const view =
    outcome.state === 'paid'
      ? {
          Icon: CheckCircle2,
          tone: 'text-emerald-400',
          title: 'Payment received',
          body: `${formatMinor(Number(outcome.request.amount_minor), outcome.request.currency)} for ${outcome.request.description}. A receipt has been sent to you on WhatsApp.`,
        }
      : outcome.state === 'pending'
        ? {
            Icon: Clock,
            tone: 'text-amber-400',
            title: 'Payment not confirmed yet',
            body: 'Paystack has not confirmed this payment yet. Mobile Money can take a minute. If you approved it, you will get a WhatsApp receipt as soon as it clears. You can close this page.',
          }
        : {
            Icon: XCircle,
            tone: 'text-rose-400',
            title: outcome.state === 'unknown' ? 'Payment not found' : 'Payment not completed',
            body: 'We could not find a completed payment for this link. Reply in the WhatsApp chat and we will help you.',
          }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-950 p-6 text-slate-100">
      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center">
        <view.Icon className={`mx-auto size-12 ${view.tone}`} aria-hidden />
        <h1 className="mt-4 text-xl font-semibold text-balance">{view.title}</h1>
        <p className="mt-2 text-sm text-pretty text-slate-400">{view.body}</p>
        {reference && <p className="mt-6 font-mono text-xs text-slate-500">Ref {reference}</p>}
      </div>
    </main>
  )
}
