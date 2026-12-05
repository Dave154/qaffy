import { Loader2 } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { data, useFetcher, useLoaderData } from 'react-router'
import type { Route } from './+types/DeliveryFee'
import { requireRole } from '../../../lib/auth.server'
import { MAX_DELIVERY_FEE_AMOUNT, parseDeliveryFeeAmount } from '../../../lib/delivery-fee'
import { toast } from '../../../lib/toast'

type DeliveryFeeData = { amount: number; loadError: string | null }

// eslint-disable-next-line react-refresh/only-export-components
export async function loader({ request }: Route.LoaderArgs) {
  const auth = await requireRole(request, 'admin')
  if (!auth) return data<DeliveryFeeData>({ amount: 0, loadError: 'Admin access required.' }, { status: 403 })

  const { data: setting, error } = await auth.supabase
    .from('app_settings')
    .select('delivery_fee_amount')
    .eq('key', 'delivery_fee')
    .maybeSingle()
  if (error || !setting) {
    console.error('Delivery fee settings could not be loaded:', error ?? 'Delivery fee setting is missing.')
    return data<DeliveryFeeData>(
      { amount: 0, loadError: 'Delivery fee settings could not be loaded. Please try again.' },
      { headers: auth.headers, status: 500 },
    )
  }

  return data<DeliveryFeeData>({ amount: Number(setting.delivery_fee_amount), loadError: null }, { headers: auth.headers })
}

// eslint-disable-next-line react-refresh/only-export-components
export async function action({ request }: Route.ActionArgs) {
  const auth = await requireRole(request, 'admin')
  if (!auth) return data({ ok: false, error: 'Admin access required.' }, { status: 403 })

  const formData = await request.formData()
  const amountValue = String(formData.get('amount') ?? '')
  const amount = parseDeliveryFeeAmount(amountValue)
  if (amount === null || amount > MAX_DELIVERY_FEE_AMOUNT) {
    return data(
      { ok: false, error: 'Enter a non-negative delivery fee with no more than two decimal places.' },
      { headers: auth.headers, status: 400 },
    )
  }

  const { error } = await auth.supabase
    .from('app_settings')
    .upsert({ key: 'delivery_fee', delivery_fee_amount: amount, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) {
    console.error('Delivery fee settings could not be saved:', error)
    return data({ ok: false, error: 'Delivery fee could not be saved. Please try again.' }, { headers: auth.headers, status: 500 })
  }

  return data({ ok: true, amount }, { headers: auth.headers })
}

function money(amount: number) {
  return `₦${amount.toLocaleString()}`
}

export default function DeliveryFee() {
  const { amount, loadError } = useLoaderData<typeof loader>()
  const fetcher = useFetcher<typeof action>()
  const handledSaveResponse = useRef<typeof fetcher.data>(null)
  const savedAmount = fetcher.data?.ok && 'amount' in fetcher.data ? fetcher.data.amount : amount
  const isSaving = fetcher.state !== 'idle'

  useEffect(() => {
    const result = fetcher.data
    if (fetcher.state !== 'idle' || !result || handledSaveResponse.current === result) return
    handledSaveResponse.current = result
    if (result.ok) toast.success('Delivery fee saved.')
  }, [fetcher.data, fetcher.state])

  return (
    <div className="space-y-4">
      {loadError && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {loadError}
        </div>
      )}
      {fetcher.data && !fetcher.data.ok && 'error' in fetcher.data && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {fetcher.data.error}
        </div>
      )}
      <section className="grid max-w-3xl overflow-hidden rounded-xl border border-slate-200 bg-white sm:grid-cols-[0.8fr_1.2fr]">
        <div className="flex flex-col justify-center border-b border-slate-200 bg-slate-50 p-5 sm:border-b-0 sm:border-r sm:p-6">
          <p className="text-sm font-medium text-slate-500">Current fee</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900" aria-live="polite">
            {savedAmount === 0 ? 'Free' : money(savedAmount)}
          </p>
        </div>
        <fetcher.Form method="post" className="flex flex-col justify-center gap-3 p-5 sm:p-6">
          <label className="block min-w-0">
            <span className="mb-1.5 block text-sm font-medium text-slate-700">Set delivery fee (NGN)</span>
            <input
              key={savedAmount}
              name="amount"
              type="number"
              min="0"
              max={MAX_DELIVERY_FEE_AMOUNT}
              step="50"
              required
              defaultValue={savedAmount}
              disabled={Boolean(loadError) || isSaving}
              aria-describedby="delivery-fee-help"
              className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-brand-primary focus:ring-2 focus:ring-brand-focus disabled:bg-slate-50"
            />
            <span id="delivery-fee-help" className="mt-1 block text-xs text-slate-500">
              Enter 0 for Free.
            </span>
          </label>
          <button
            type="submit"
            disabled={Boolean(loadError) || isSaving}
            className="inline-flex h-10 shrink-0 items-center justify-center self-start rounded-lg bg-brand-primary px-4 text-sm font-medium text-white transition hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSaving && <Loader2 size={16} className="mr-2 animate-spin" />}
            {isSaving ? 'Saving…' : 'Save'}
          </button>
        </fetcher.Form>
      </section>
    </div>
  )
}
