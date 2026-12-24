import { useEffect, useRef, useState } from 'react'
import NewOrder from './NewOrder'
import OrderDetailModal from './OrderDetailModal'
import CopyableOrderId from '../../../components/CopyableOrderId'
import ProtectedOtp from '../../../components/ProtectedOtp'
import DeliveryOtpPaywall from '../../../components/DeliveryOtpPaywall'
import DeliveryOtpStatus from '../../../components/DeliveryOtpStatus'
import RecoverableError from '../../../components/RecoverableError'
import {
  CUSTOMER_MAX_UNPICKED_ORDERS,
  CUSTOMER_UNPICKED_ORDER_CAP_MESSAGE,
  type CustomerOrder,
} from '../customer-store'
import { useCustomerStore } from '../customer-store-hook'
import { data, useFetcher, useNavigate, useSearchParams } from 'react-router'
import type { Route } from './+types/Orders'
import { getSupabaseServerClient, isSupabaseServerConfigured } from '../../../lib/supabase.server'
import { sql } from '../../../lib/db.server'
import { createCustomerOrder, CustomerOrderCreateError } from '../../../lib/customer-order-create.server'
import { CustomerOrderEditError, updateCustomerOrder } from '../../../lib/customer-order-edit.server'
import { chargeSubscriptionInvoice, debitOneOffInvoice, InsufficientBalanceError } from '../../../lib/wallet.server'
import { sendCustomerNotification, walletInvoicePaidNotification } from '../../../lib/notifications.server'
import {
  applyAvailableSubscriptionCreditsToOrder,
  SubscriptionCreditAdjustmentError,
} from '../../../lib/subscription-credit-adjustment.server'
import { toast } from '../../../lib/toast'
import { CustomerInlineSkeleton, CustomerOrderListSkeleton } from '../../../components/customer/CustomerDataSkeleton'

// eslint-disable-next-line react-refresh/only-export-components
export async function action({ request }: Route.ActionArgs) {
  if (!isSupabaseServerConfigured) return data({ ok: false, message: 'Supabase is not configured.' }, { status: 500 })

  const { supabase: serverSupabase, headers } = getSupabaseServerClient(request)
  const { data: userData } = await serverSupabase.auth.getUser()
  if (!userData.user) return data({ ok: false, message: 'Please sign in again.' }, { status: 401, headers })

  const formData = await request.formData()
  const intent = String(formData.get('intent') ?? '')
  if (intent === 'create-order') {
    let items: unknown
    try {
      items = JSON.parse(String(formData.get('items') ?? ''))
    } catch {
      return data({ ok: false, intent, message: 'Order items are invalid.' }, { status: 400, headers })
    }

    try {
      const order = await createCustomerOrder({
        customerId: userData.user.id,
        pickupLocationId: String(formData.get('pickupLocationId') ?? ''),
        notes: String(formData.get('notes') ?? ''),
        subscriptionBorrowConsentUnits: Number(formData.get('subscriptionBorrowConsentUnits') ?? 0),
        expectedDeliveryFeeAmount: String(formData.get('expectedDeliveryFeeAmount') ?? ''),
        items,
      })
      return data({ ok: true, intent, orderId: order.orderId, publicOrderNumber: order.publicOrderNumber }, { headers })
    } catch (error) {
      if (error instanceof CustomerOrderCreateError) {
        return data({ ok: false, intent, message: error.message }, { status: error.status, headers })
      }
      console.error('[orders] Customer order creation failed', error)
      return data(
        { ok: false, intent, message: 'The order could not be saved. Please try again.' },
        { status: 500, headers },
      )
    }
  }

  if (intent === 'update-order') {
    const orderId = String(formData.get('orderId') ?? '')
    const pickupLocationId = String(formData.get('pickupLocationId') ?? '')
    const notes = String(formData.get('notes') ?? '')
    let items: unknown
    try {
      items = JSON.parse(String(formData.get('items') ?? ''))
    } catch {
      return data({ ok: false, intent, orderId, message: 'Order items are invalid.' }, { status: 400, headers })
    }

    try {
      await updateCustomerOrder({ customerId: userData.user.id, orderId, pickupLocationId, notes, items })
      return data({ ok: true, intent, orderId }, { headers })
    } catch (error) {
      if (error instanceof CustomerOrderEditError) {
        return data({ ok: false, intent, orderId, message: error.message }, { status: error.status, headers })
      }
      console.error('[orders] Customer order edit failed', error)
      return data({ ok: false, intent, orderId, message: 'The order could not be updated. Please try again.' }, { status: 500, headers })
    }
  }

  if (intent === 'cancel-order') {
    const orderId = String(formData.get('orderId') ?? '')
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
      return data({ ok: false, intent, orderId, message: 'Invalid order.' }, { status: 400, headers })
    }

    try {
      const [cancelledOrder] = await sql`
        update orders
        set status = 'cancelled'
        where id = ${orderId}
          and customer_id = ${userData.user.id}
          and status = 'pending_pickup'
          and picked = false
        returning id
      `
      if (!cancelledOrder) {
        return data(
          { ok: false, intent, orderId, message: 'This order is no longer awaiting pickup and cannot be cancelled.' },
          { status: 409, headers },
        )
      }
      return data({ ok: true, intent, orderId }, { headers })
    } catch (error) {
      console.error('[orders] Customer cancellation failed', error)
      return data({ ok: false, intent, orderId, message: 'The order could not be cancelled. Please try again.' }, { status: 500, headers })
    }
  }

  if (intent === 'preview-subscription-credits' || intent === 'apply-subscription-credits') {
    const orderId = String(formData.get('orderId') ?? '')
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
      return data({ ok: false, intent, orderId, message: 'Invalid order.' }, { status: 400, headers })
    }

    try {
      const expectedCredits = Number(formData.get('expectedCredits'))
      const expectedAmountAfter = Number(formData.get('expectedAmountAfter'))
      if (
        intent === 'apply-subscription-credits' &&
        (!Number.isSafeInteger(expectedCredits) ||
          expectedCredits <= 0 ||
          !Number.isFinite(expectedAmountAfter) ||
          expectedAmountAfter < 0)
      ) {
        return data({ ok: false, intent, orderId, message: 'Please review the credit preview before confirming.' }, { status: 400, headers })
      }
      const result = await sql.begin((tx) =>
        applyAvailableSubscriptionCreditsToOrder(tx, {
          orderId,
          actor: { type: 'customer', customerId: userData.user.id },
          previewOnly: intent === 'preview-subscription-credits',
          ...(intent === 'apply-subscription-credits'
            ? { expectedPreview: { credits: expectedCredits, amountAfter: expectedAmountAfter } }
            : {}),
        }),
      )
      if (intent === 'preview-subscription-credits') {
        return data(
          {
            ok: true,
            intent,
            orderId,
            creditsToApply: result.newlyAppliedUnits,
            amountBefore: result.amountBefore,
            amountAfter: result.amount,
          },
          { headers },
        )
      }

      await sendCustomerNotification({
        eventKey: `invoice:${result.invoiceId}:customer-subscription-credits`,
        customerId: userData.user.id,
        notificationType: result.paid ? 'payment_confirmed' : 'subscription_units_applied',
        orderId: result.orderId,
        subscriptionId: result.subscriptionId,
        payload: {
          title: result.paid ? 'Invoice covered by subscription credits' : 'Subscription credits applied',
          body: result.paid
            ? `Your available subscription credits covered the amount due for order ${result.publicOrderNumber}.`
            : `${result.newlyAppliedUnits} subscription credits were applied to order ${result.publicOrderNumber}. ₦${result.amount.toLocaleString()} remains due.`,
          details: [
            `Order: ${result.publicOrderNumber}`,
            `Subscription credits applied: ${result.newlyAppliedUnits}`,
            result.paid ? 'The invoice is paid.' : `Amount still due: ₦${result.amount.toLocaleString()}`,
          ],
          url: `/orders?order=${encodeURIComponent(result.publicOrderNumber)}`,
          tag: `order:${result.orderId}:subscription-credits`,
        },
      })
      return data(
        {
          ok: true,
          intent,
          orderId,
          paid: result.paid,
          amount: result.amount,
          creditsApplied: result.newlyAppliedUnits,
        },
        { headers },
      )
    } catch (error) {
      if (error instanceof SubscriptionCreditAdjustmentError) {
        return data({ ok: false, intent, orderId, message: error.message }, { status: 409, headers })
      }
      console.error('[orders] Customer subscription credit application failed', error)
      return data(
        { ok: false, intent, orderId, message: 'Subscription credits could not be applied. Please try again.' },
        { status: 500, headers },
      )
    }
  }

  const invoiceId = String(formData.get('invoiceId') ?? '')
  const balanceType = String(formData.get('balanceType') ?? 'subscription')
  if (!invoiceId) return data({ ok: false, message: 'Invoice is missing.' }, { status: 400, headers })

  try {
    if (balanceType === 'one_off') {
      await debitOneOffInvoice(userData.user.id, invoiceId)
      return data({ ok: true }, { headers })
    }
    const result = await chargeSubscriptionInvoice(userData.user.id, invoiceId)
    if (!result.alreadyPaid) {
      await sendCustomerNotification({
        eventKey: `invoice:${invoiceId}:paid`,
        customerId: userData.user.id,
        notificationType: 'payment_confirmed',
        orderId: result.orderId,
        payload: walletInvoicePaidNotification(result.amount, result.publicOrderNumber, result.orderId),
      })
    }
    return data({ ok: true }, { headers })
  } catch (error) {
    if (error instanceof InsufficientBalanceError)
      return data({ ok: false, message: 'Your subscription balance is too low for the extra units.' }, { status: 402, headers })
    const message = error instanceof Error ? error.message : 'Unknown wallet error'
    return data({ ok: false, message: `The extra charge could not be paid from your wallet: ${message}` }, { status: 500, headers })
  }
}

export default function Orders() {
  const { orders, balance, invoices, unpickedOrderCount, isDataLoading, dataLoadError, ordersPagination, retryDataLoad } =
    useCustomerStore()
  const cancelFetcher = useFetcher<typeof action>()
  const handledCancelResponse = useRef<typeof cancelFetcher.data>(null)
  const [isOrderModalOpen, setIsOrderModalOpen] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState<CustomerOrder | null>(null)
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const filterParam = searchParams.get('filter') ?? 'All orders'
  const activeFilter = ['All orders', 'Active', 'Delivered', 'Pending payment', 'Needs attention'].includes(filterParam)
    ? filterParam
    : 'All orders'
  const pageOrders = ordersPagination
    ? ordersPagination.pageOrderIds.flatMap((id) => {
        const order = orders.find((candidate) => candidate.id === id)
        return order ? [order] : []
      })
    : orders
  const visibleOrders = pageOrders.filter((order) => order.status !== 'Cancelled')
  const requestedOrderId = searchParams.get('order')
  const returnTo = searchParams.get('returnTo') ?? '/orders'
  const requestedOrder = requestedOrderId
    ? (orders.find((order) => order.publicOrderNumber === requestedOrderId || order.id === requestedOrderId) ?? null)
    : null
  const currentSelectedOrder = selectedOrder ? (orders.find((order) => order.id === selectedOrder.id) ?? null) : null
  const orderDetails = requestedOrder ?? currentSelectedOrder

  const closeOrderDetails = () => {
    setSelectedOrder(null)

    if (searchParams.has('returnTo')) {
      const target = returnTo
      const nextParams = new URLSearchParams(searchParams)
      nextParams.delete('order')
      nextParams.delete('returnTo')

      if (target === '/') {
        navigate(target, { replace: true })
        return
      }

      navigate({ pathname: target, search: nextParams.toString() ? `?${nextParams.toString()}` : '' }, { replace: true })
      return
    }

    if (searchParams.has('order')) {
      const nextParams = new URLSearchParams(searchParams)
      nextParams.delete('order')
      nextParams.delete('returnTo')
      setSearchParams(nextParams, { replace: true })
    }
  }

  const filteredOrders = visibleOrders

  const stats = [
    { label: 'Total orders', value: String(ordersPagination?.totalCount ?? visibleOrders.length), helper: 'In your history' },
    {
      label: 'Active',
      value: String(ordersPagination?.activeCount ?? visibleOrders.filter((order) => order.status !== 'Delivered').length).padStart(2, '0'),
      helper: 'In progress',
    },
    {
      label: 'Delivered',
      value: String(ordersPagination?.deliveredCount ?? visibleOrders.filter((order) => order.status === 'Delivered').length),
      helper: 'Completed',
    },
  ]

  const updateOrdersUrl = (updates: { filter?: string; page?: number }) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (updates.filter !== undefined) {
        if (updates.filter === 'All orders') next.delete('filter')
        else next.set('filter', updates.filter)
        next.delete('page')
      }
      if (updates.page !== undefined) next.set('page', String(updates.page))
      return next
    })
  }
  const clearOrderFilters = () => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('filter')
      next.delete('page')
      next.delete('search')
      return next
    })
  }

  const getAmountLabel = (order: (typeof orders)[number]) => {
    if (order.status === 'Awaiting pickup') return 'Pickup OTP pending'
    if (order.paymentStatus === 'Pending' && order.total > 0) return `Payment due · ₦${order.total.toLocaleString()}`
    if (order.total > 0) return `₦${order.total.toLocaleString()}`
    if (order.status === 'In progress') return 'Final billing pending'
    if (order.isSubscriptionOrder && ['Ready for delivery', 'Out for delivery', 'Delivered'].includes(order.status)) return 'Covered by plan'
    return 'No charge yet'
  }
  const getVisibleOtp = (order: (typeof orders)[number]) => {
    if (order.status === 'Awaiting pickup') return order.pickupOtp
    if (order.paymentStatus === 'Paid' && order.status !== 'Delivered') return order.deliveryOtp ?? ''
    return ''
  }

  useEffect(() => {
    const result = cancelFetcher.data
    if (cancelFetcher.state !== 'idle' || !result || handledCancelResponse.current === result) return
    handledCancelResponse.current = result

    if (result.ok) {
      toast.success('Order cancelled.')
      return
    }

    toast.error('message' in result && typeof result.message === 'string' ? result.message : 'The order could not be cancelled.')
  }, [cancelFetcher.data, cancelFetcher.state])

  return (
    <div className="space-y-6 pb-8">
      <header className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-[#121212] lg:hidden">Orders</h2>
        </div>
        <button
          type="button"
          onClick={() => {
            if (unpickedOrderCount >= CUSTOMER_MAX_UNPICKED_ORDERS) {
              toast.info(CUSTOMER_UNPICKED_ORDER_CAP_MESSAGE)
              return
            }
            setIsOrderModalOpen(true)
          }}
          disabled={isDataLoading || Boolean(dataLoadError)}
          className="rounded-lg bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          New order
        </button>
      </header>
      {unpickedOrderCount >= CUSTOMER_MAX_UNPICKED_ORDERS && (
        <p role="status" className="-mt-4 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-700">
          {CUSTOMER_UNPICKED_ORDER_CAP_MESSAGE}
        </p>
      )}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-2xl border border-[#e7e7e7] bg-white p-4">
            <p className="text-[10px] font-semibold capitalize tracking-[0.16em] text-slate-400">{stat.label}</p>
            <p className="mt-3 text-2xl font-semibold text-slate-900">
              {isDataLoading && !dataLoadError && !ordersPagination ? (
                <CustomerInlineSkeleton className="w-12" />
              ) : dataLoadError && !ordersPagination ? (
                '—'
              ) : (
                stat.value
              )}
            </p>
            <p className="mt-1 text-sm text-slate-500">{stat.helper}</p>
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-[#e7e7e7] bg-white p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-3 border-b border-slate-100 pb-4">
          <div className="scrollbar-hidden flex flex-nowrap gap-2 overflow-x-auto pb-1">
            {['All orders', 'Active', 'Delivered', 'Pending payment', 'Needs attention'].map((filter) => (
              <button
                key={filter}
                type="button"
                onClick={() => updateOrdersUrl({ filter })}
                aria-pressed={activeFilter === filter}
                className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition ${
                  activeFilter === filter
                    ? 'border-brand-primary text-brand-primary'
                    : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-900'
                }`}
              >
                {activeFilter === filter && <span className="h-1.5 w-1.5 rounded-full bg-brand-primary" aria-hidden="true" />}
                {filter}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          {dataLoadError ? (
            <RecoverableError
              title={ordersPagination ? 'Couldn’t refresh your orders' : 'We couldn’t load your orders'}
              description={
                ordersPagination
                  ? 'You’re seeing your previously loaded orders. Check your connection and try again.'
                  : 'Your orders are safe. Check your connection and try again.'
              }
              onRetry={retryDataLoad}
              retrying={isDataLoading}
            />
          ) : null}
          {!dataLoadError && isDataLoading && !ordersPagination ? (
            <CustomerOrderListSkeleton rows={3} />
          ) : !dataLoadError || ordersPagination ? (
            filteredOrders.map((order) => (
              <article key={order.id} className="border-b border-[#eeeeee] bg-white p-4 last:border-b-0">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 sm:pr-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-lg font-semibold text-slate-900">
                        <CopyableOrderId id={order.publicOrderNumber} />
                      </p>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-semibold ${order.statusTone}`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden="true" />
                        {order.status}
                      </span>
                    </div>
                    <p className="mt-2 text-sm font-medium text-slate-700">{order.title}</p>
                    <p className="mt-1 text-xs text-slate-500">{order.date}</p>
                    {order.mismatch && (
                      <div className="mt-3 min-w-0 overflow-hidden rounded-xl border border-amber-200 bg-amber-50 p-3 text-left">
                        <p className="text-xs font-semibold text-amber-800">
                          {order.mismatch.direction === 'over' ? 'Extra items confirmed' : 'Fewer items confirmed'}
                        </p>
                        <p className="mt-1 min-w-0 truncate text-xs text-amber-700" title={order.mismatch.detail}>
                          {order.mismatch.detail}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="shrink-0 sm:ml-2">
                    {order.status !== 'Awaiting pickup' && order.paymentStatus === 'Pending' && order.total > 0 ? (
                      <DeliveryOtpPaywall
                        amount={order.total}
                        walletBalance={balance}
                        invoiceId={invoices.find((invoice) => invoice.orderId === order.id && invoice.status === 'Awaiting payment')?.id}
                        onClick={(suggestedAmount) => navigate(`/?topup=1&amount=${suggestedAmount}`)}
                      />
                    ) : order.status !== 'Awaiting pickup' && order.paymentStatus === 'Paid' && order.status !== 'Delivered' && !order.deliveryOtp ? (
                      <DeliveryOtpStatus />
                    ) : getVisibleOtp(order) ? (
                      <div className="flex items-start gap-3 sm:flex-col sm:items-end">
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold capitalize tracking-[0.16em] text-brand-primary">
                            {order.status === 'Awaiting pickup' ? 'Pickup OTP' : 'Delivery OTP'}
                          </p>
                          <div className="mt-2">
                            <ProtectedOtp value={getVisibleOtp(order)} />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="text-left sm:text-right">
                        <p className="max-w-40 text-sm font-bold text-slate-900">{getAmountLabel(order)}</p>
                        <p className="mt-1 text-xs text-slate-500">{order.items} clothes</p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex flex-row flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
                  <p
                    className={
                      ['Out for delivery', 'Delivered'].includes(order.status)
                        ? 'text-sm font-bold text-slate-800'
                        : 'text-sm text-slate-600'
                    }
                  >
                    {order.status === 'Delivered' ? 'Order delivered' : order.pickup}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {order.status === 'Awaiting pickup' && (
                      <cancelFetcher.Form
                        method="post"
                        onSubmit={(event) => {
                          if (!window.confirm('Are you sure you want to cancel this order?')) event.preventDefault()
                        }}
                      >
                        <input type="hidden" name="intent" value="cancel-order" />
                        <input type="hidden" name="orderId" value={order.id} />
                        <button
                          type="submit"
                          disabled={cancelFetcher.state !== 'idle'}
                          className="rounded-lg border border-rose-200 bg-white px-3.5 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          {cancelFetcher.state !== 'idle' && cancelFetcher.formData?.get('orderId') === order.id
                            ? 'Cancelling…'
                            : 'Cancel order'}
                        </button>
                      </cancelFetcher.Form>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedOrder(order)}
                      disabled={cancelFetcher.state !== 'idle' && cancelFetcher.formData?.get('orderId') === order.id}
                      className="rounded-lg border border-brand-border bg-white px-3.5 py-2 text-sm font-semibold text-brand-primary hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {order.action}
                    </button>
                  </div>
                </div>
              </article>
            ))
          ) : null}
          {!isDataLoading && !dataLoadError && filteredOrders.length === 0 && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center">
              <p className="text-sm font-semibold text-slate-900">
                {ordersPagination?.totalCount === 0 ? 'You haven’t placed an order yet.' : 'No orders match this filter.'}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {ordersPagination?.totalCount === 0
                  ? 'Place your first laundry order and it will appear here.'
                  : 'Try another filter or view all of your orders.'}
              </p>
              {ordersPagination?.totalCount === 0 ? (
                <button
                  type="button"
                  onClick={() => setIsOrderModalOpen(true)}
                  className="mt-4 rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-primary-hover"
                >
                  Place an order
                </button>
              ) : (
                <button
                  type="button"
                  onClick={clearOrderFilters}
                  className="mt-4 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
                >
                  View all orders
                </button>
              )}
            </div>
          )}
        </div>
        {ordersPagination && ordersPagination.filteredCount > ordersPagination.pageSize && (
          <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-slate-500">
              Showing {(ordersPagination.page - 1) * ordersPagination.pageSize + 1}–
              {Math.min(ordersPagination.page * ordersPagination.pageSize, ordersPagination.filteredCount)} of{' '}
              {ordersPagination.filteredCount.toLocaleString()} orders
            </p>
            <div className="flex items-center justify-between gap-3 sm:justify-end">
              <button
                type="button"
                onClick={() => updateOrdersUrl({ page: ordersPagination.page - 1 })}
                disabled={ordersPagination.page <= 1 || isDataLoading}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Previous
              </button>
              <span className="whitespace-nowrap text-sm text-slate-600">
                Page {ordersPagination.page} of {Math.ceil(ordersPagination.filteredCount / ordersPagination.pageSize)}
              </span>
              <button
                type="button"
                onClick={() => updateOrdersUrl({ page: ordersPagination.page + 1 })}
                disabled={ordersPagination.page >= Math.ceil(ordersPagination.filteredCount / ordersPagination.pageSize) || isDataLoading}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {isOrderModalOpen && <NewOrder onClose={() => setIsOrderModalOpen(false)} />}
      {orderDetails && <OrderDetailModal order={orderDetails} onClose={closeOrderDetails} />}
    </div>
  )
}
