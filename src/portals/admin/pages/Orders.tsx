import {
  data,
  Await,
  Form,
  Link,
  useFetcher,
  useLoaderData,
  useLocation,
  useNavigate,
  useNavigation,
  useRevalidator,
  useSearchParams,
  type ShouldRevalidateFunctionArgs,
} from 'react-router'
import { Suspense, useEffect, useRef, useState } from 'react'
import { waitUntil } from '@vercel/functions'
import type postgres from 'postgres'
import { ChevronLeft, ChevronRight, LoaderCircle, RefreshCw, SlidersHorizontal, X } from 'lucide-react'
import type { Route } from './+types/Orders'
import { MultiSortManager, SortColumnHeader } from '../../../components/admin/MultiSortControls'
import { AdminPageLoadError, AdminTablePageSkeleton } from '../../../components/admin/AdminPageSkeleton'
import { requireRole } from '../../../lib/auth.server'
import { getInitialReceivedCounts } from '../../../lib/order-counts'
import { sql } from '../../../lib/db.server'
import { toast } from '../../../lib/toast'
import { isReadyForDispatch, isReadyForFinalDelivery } from '../../../lib/orderLifecycle'
import { sendCustomerNotification } from '../../../lib/notifications.server'
import { issueReferralRewards, sendReferralRewardNotifications } from '../../../lib/wallet.server'
import { loadAdminOrders, type OrdersData } from '../../../lib/admin-orders.server'
import { applyRetroactiveSubscriptionOrders, RetroactiveSubscriptionError } from '../../../lib/retroactive-subscription.server'
import {
  applyAvailableSubscriptionCreditsToOrder,
  SubscriptionCreditAdjustmentError,
} from '../../../lib/subscription-credit-adjustment.server'
import { calculateSubscriptionBilling } from '../../../lib/subscription-billing'
import { cancelAdminOrder, OrderCancellationError } from '../../../lib/order-cancellation.server'
import { RefundAccountingError } from '../../../lib/order-cancellation'
import {
  calculateSubscriptionAllowance,
  calculateWeeklyBackdatedAllowance,
  getSubscriptionWeekStart,
} from '../../../lib/subscription-week'
import { getHistoricalAllowanceUsage } from '../../../lib/subscription-usage.server'

type AdminOrder = {
  id: string
  public_order_number: string
  created_at: string
  picked_up_date: string | null
  delivery_date: string | null
  pickup_otp?: string | null
  delivery_otp?: string | null
  order_type: 'wash' | 'wash_iron' | 'mixed'
  status: 'pending_pickup' | 'picked_up' | 'at_vendor' | 'invoiced' | 'paid' | 'out_for_delivery' | 'delivered' | 'cancelled'
  clothes_count_customer: number
  item_count: number
  clothes_count_vendor: number | null
  notes: string | null
  is_subscription_order: boolean
  delivery_fee_amount: number | null
  subscription_id: string | null
  subscription_units_applied: number | null
  retroactive_subscription_id: string | null
  subscription_coverage?: { wash: boolean; iron: boolean } | null
  customer: { id: string; name: string | null; qaffy_id: string | null; email: string | null; phone: string | null } | null
  location: { name: string } | null
  items: Array<{
    id: string
    quantity: number
    confirmed_quantity: number | null
    service: 'wash' | 'iron' | 'wash_iron'
    unit_price: number
    subscription_units_snapshot: number | null
    current_subscription_units: number | null
    regular_wash_price_snapshot: number | null
    regular_iron_price_snapshot: number | null
    category: { name: string } | null
  }>
  invoice: {
    amount: number
    status: 'unpaid' | 'paid' | 'void' | 'refunded'
    payment_method: 'wallet' | 'offline' | 'subscription_units' | null
    paid_at: string | null
    billing_breakdown: BillingBreakdown | null
  } | null
  cancellation: {
    reason: string
    refund_requested: boolean
    refund_amount: number
    include_in_vendor_settlement: boolean
    created_at: string
  } | null
  settlement: {
    status: 'pending' | 'paid' | 'cancelled'
    transfer_status: 'queued' | 'processing' | 'success' | 'failed' | 'reversed' | 'rejected' | null
  } | null
  mismatches: Array<{ id: string; details: unknown }>
  handoff_events: Array<{
    id: string
    event_type: 'picked_up' | 'delivered'
    created_at: string
    actor_type: 'logistics' | 'admin' | 'unknown'
    actor_name: string | null
    actor_email: string | null
  }>
  vendor_claim: {
    business_name: string
    claimant_name: string | null
    claimant_email: string | null
    claimed_at: string | null
  } | null
}
type BillingBreakdown = {
  coveredUnits: number
  subscriberAmount: number
  regularAmount: number
  items?: Array<{ itemId: string; creditsUsed: number }>
}
type SortColumn =
  'created' | 'order' | 'pickup' | 'delivery' | 'customer' | 'qaffy_id' | 'order_type' | 'location' | 'items' | 'payment' | 'status'
type SortRule = { column: SortColumn; direction: 'asc' | 'desc' }

const sortableColumns: Array<{ value: SortColumn; label: string }> = [
  { value: 'created', label: 'Created' },
  { value: 'order', label: 'Order ID' },
  { value: 'pickup', label: 'Pickup' },
  { value: 'delivery', label: 'Delivery' },
  { value: 'customer', label: 'Customer' },
  { value: 'qaffy_id', label: 'Qaffy ID' },
  { value: 'order_type', label: 'Order type' },
  { value: 'location', label: 'Location' },
  { value: 'items', label: 'Items' },
  { value: 'payment', label: 'Payment' },
  { value: 'status', label: 'Status' },
]

type OfflinePaymentCalculation = {
  amount: number
  coveredUnits: number
  borrowedUnits: number
  allowanceSubscriptionId: string | null
  retroactiveUnitsApplied: number
  currentUnitsAvailable: number
  futureUnitsAvailable: number
  eligibleOrderUnits: number
  billedExtraAmount: number
  billingBreakdown: BillingBreakdown | null
  mismatchItems: Array<{
    itemId: string
    category: string
    service: string
    originalQuantity: number
    confirmedQuantity: number
    difference: number
    unitPrice: number
    extraAmount: number
  }>
}

class OfflinePaymentCalculationError extends Error {}

type OfflinePaymentOrderRow = {
  invoice_id: string
  amount: number | string
  delivery_fee_amount: number | string | null
  order_id: string
  customer_id: string
  public_order_number: string
  order_status: string
  is_subscription_order: boolean
  subscription_id: string | null
}

type OfflinePaymentSubscriptionRow = {
  id: string
  weekly_limit_snapshot: number
  semester_weeks_snapshot: number | null
  retroactive_allowance_units: number
  covers_wash_snapshot: boolean
  covers_iron_snapshot: boolean
  start_date: string | Date
  end_date: string | Date | null
  created_at: string | Date
}

type OfflinePaymentItemRow = {
  id: string
  quantity: number
  confirmed_quantity: number | null
  service: 'wash' | 'iron' | 'wash_iron'
  unit_price: number | string
  subscription_units_snapshot: number | null
  regular_wash_price_snapshot: number | string | null
  regular_iron_price_snapshot: number | string | null
  regular_wash_iron_price_snapshot: number | string | null
  subscriber_wash_price_snapshot: number | string | null
  subscriber_iron_price_snapshot: number | string | null
  subscriber_wash_iron_price_snapshot: number | string | null
  category_name: string
}

type AdminTransaction = postgres.TransactionSql

function asDateOnly(value: string | Date) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10)
}

function asTimestamp(value: string | Date) {
  return value instanceof Date ? value.toISOString() : value
}

function roundCurrency(value: number) {
  return Math.round(value * 100) / 100
}

async function getOfflinePaymentCalculation(
  tx: AdminTransaction,
  orderId: string,
  applySubscriptionAllowance: boolean,
): Promise<{ order: OfflinePaymentOrderRow; calculation: OfflinePaymentCalculation } | null> {
  const [order] = await tx<OfflinePaymentOrderRow[]>`
    select i.id as invoice_id, i.amount, o.delivery_fee_amount, o.id as order_id, o.customer_id,
      o.public_order_number, o.status::text as order_status, o.is_subscription_order, o.subscription_id
    from orders o
    join invoices i on i.order_id = o.id
    where o.id = ${orderId}
      and o.status in ('invoiced', 'out_for_delivery')
      and o.clothes_count_vendor is not null
      and i.status = 'unpaid'
    for update of o, i
  `
  if (!order) return null

  const unchangedCalculation: OfflinePaymentCalculation = {
    amount: Number(order.amount),
    coveredUnits: 0,
    borrowedUnits: 0,
    allowanceSubscriptionId: null,
    retroactiveUnitsApplied: 0,
    currentUnitsAvailable: 0,
    futureUnitsAvailable: 0,
    eligibleOrderUnits: 0,
    billedExtraAmount: 0,
    billingBreakdown: null,
    mismatchItems: [],
  }
  if (!applySubscriptionAllowance) return { order, calculation: unchangedCalculation }
  if (!order.is_subscription_order) {
    throw new OfflinePaymentCalculationError('Subscription allowance can only be applied to subscription orders.')
  }

  const [subscription] = await tx<OfflinePaymentSubscriptionRow[]>`
    select id, weekly_limit_snapshot, semester_weeks_snapshot, covers_wash_snapshot, covers_iron_snapshot, start_date, end_date, created_at, retroactive_allowance_units
    from subscriptions
    where customer_id = ${order.customer_id}
      and status = 'active'
      and (end_date is null or end_date >= current_date)
    order by created_at desc
    limit 1
    for update
  `
  if (!subscription) {
    throw new OfflinePaymentCalculationError('The customer does not have an active subscription to apply.')
  }

  const items = await tx<OfflinePaymentItemRow[]>`
    select
      oi.id, oi.quantity, oi.confirmed_quantity, oi.service, oi.unit_price, oi.subscription_units_snapshot,
      oi.regular_wash_price_snapshot, oi.regular_iron_price_snapshot, oi.regular_wash_iron_price_snapshot,
      oi.subscriber_wash_price_snapshot, oi.subscriber_iron_price_snapshot, oi.subscriber_wash_iron_price_snapshot,
      category.name as category_name
    from order_items oi
    join cloth_categories category on category.id = oi.category_id
    where oi.order_id = ${orderId}
    order by oi.id
  `
  if (
    items.length === 0 ||
    items.some(
      (item) =>
        item.confirmed_quantity === null ||
        !Number.isSafeInteger(item.confirmed_quantity) ||
        item.confirmed_quantity < 0 ||
        !Number.isSafeInteger(item.subscription_units_snapshot) ||
        Number(item.subscription_units_snapshot) <= 0 ||
        [
          item.unit_price,
          item.regular_wash_price_snapshot,
          item.regular_iron_price_snapshot,
          item.regular_wash_iron_price_snapshot,
          item.subscriber_wash_price_snapshot,
          item.subscriber_iron_price_snapshot,
          item.subscriber_wash_iron_price_snapshot,
        ].some((value) => value === null || !Number.isFinite(Number(value)) || Number(value) < 0),
    )
  ) {
    throw new OfflinePaymentCalculationError('Saved item counts or subscription rates are missing; allowance cannot be safely applied.')
  }

  const [clock] = await tx<{ now: Date | string }[]>`select now() as now`
  const now = new Date(clock.now)
  const startDate = asDateOnly(subscription.start_date)
  const endDate = subscription.end_date ? asDateOnly(subscription.end_date) : null
  const startAt = asTimestamp(subscription.created_at)
  const [usage] = await tx<{ used_units: number | string }[]>`
    select coalesce(sum(greatest(0, subscription_units_applied - coalesce(retroactive_units_applied, 0))), 0) as used_units
    from orders
    where customer_id = ${order.customer_id}
      and (
        is_subscription_order = true
        or subscription_allowance_subscription_id is not null
      )
      and subscription_units_applied is not null
      and clothes_count_vendor is not null
      and status <> 'cancelled'
      and id <> ${orderId}
      and (
        subscription_allowance_subscription_id = ${subscription.id}
        or (
          subscription_allowance_subscription_id is null
          and (
            subscription_id = ${subscription.id}
            or (
              subscription_id is not null
              and subscription_id <> ${subscription.id}
              and subscription_units_applied_at >= ${getSubscriptionWeekStart(now)}
            )
            or (
              subscription_id is null
              and (created_at at time zone 'Africa/Lagos')::date >= ${startDate}::date
              and (${endDate}::date is null or (created_at at time zone 'Africa/Lagos')::date <= ${endDate}::date)
            )
          )
        )
      )
  `
  const usedUnits = Number(usage?.used_units ?? 0)
  const allowanceInput = {
    weeklyLimit: Number(subscription.weekly_limit_snapshot),
    semesterWeeks: subscription.semester_weeks_snapshot,
    startDate,
    startAt,
    endDate,
    usedUnits,
    retroactiveUnits: Number(subscription.retroactive_allowance_units),
  }
  const allowanceAccruedNow = calculateSubscriptionAllowance(allowanceInput, now)
  const historicalUsage = await getHistoricalAllowanceUsage(
    tx,
    { customerId: order.customer_id, subscriptionId: subscription.id, excludeOrderId: orderId },
    now,
  )
  const backdatedUnits = calculateWeeklyBackdatedAllowance(
    {
      weeklyLimit: allowanceInput.weeklyLimit,
      startDate,
      startAt,
      retroactiveUnits: allowanceInput.retroactiveUnits,
      historicalUsed: historicalUsage.historicalUsed,
      historicalUsedThisWeek: historicalUsage.historicalUsedThisWeek,
    },
    now,
  ).availableUnits
  const allowanceForConfirmation = allowanceAccruedNow.unitsAvailableForConfirmation + backdatedUnits
  const billingItems = items.map((item) => ({
    id: item.id,
    service: item.service,
    quantity: Number(item.confirmed_quantity),
    unitsPerItem: Number(item.subscription_units_snapshot),
    regularPrice: Number(item.unit_price),
    regularWashPrice: Number(item.regular_wash_price_snapshot),
    regularIronPrice: Number(item.regular_iron_price_snapshot),
    regularWashIronPrice: Number(item.regular_wash_iron_price_snapshot),
    subscriberWashPrice: Number(item.subscriber_wash_price_snapshot),
    subscriberIronPrice: Number(item.subscriber_iron_price_snapshot),
    subscriberWashIronPrice: Number(item.subscriber_wash_iron_price_snapshot),
  }))
  const coverage = {
    wash: subscription.covers_wash_snapshot,
    iron: subscription.covers_iron_snapshot,
  }
  const billing = calculateSubscriptionBilling(billingItems, coverage, allowanceForConfirmation)
  const eligibleOrderUnits = billingItems.reduce((total, item) => {
    const isCovered =
      (item.service === 'wash' && coverage.wash) ||
      (item.service === 'iron' && coverage.iron) ||
      (item.service === 'wash_iron' && (coverage.wash || coverage.iron))
    return total + (isCovered ? item.quantity * item.unitsPerItem : 0)
  }, 0)
  const originalBilling = calculateSubscriptionBilling(
    billingItems.map((item, index) => ({ ...item, quantity: items[index].quantity })),
    coverage,
    allowanceForConfirmation,
  )
  const originalLineAmounts = new Map(originalBilling.lines.map((line) => [line.id, line.totalAmount]))
  const mismatchItems = items
    .map((item, index) => {
      const originalQuantity = Number(item.quantity)
      const confirmedQuantity = Number(item.confirmed_quantity)
      const difference = confirmedQuantity - originalQuantity
      return {
        itemId: item.id,
        category: item.category_name,
        service: item.service,
        originalQuantity,
        confirmedQuantity,
        difference,
        unitPrice: Number(item.unit_price),
        extraAmount: Math.max(0, roundCurrency(billing.lines[index].totalAmount - (originalLineAmounts.get(item.id) ?? 0))),
      }
    })
    .filter((item) => item.difference !== 0)
  const amount = roundCurrency(billing.totalAmount + Number(order.delivery_fee_amount ?? 0))
  const currentlyAvailable = Math.max(0, allowanceAccruedNow.balance) + backdatedUnits
  const totalAvailable = allowanceForConfirmation
  const futureAvailable = Math.max(0, totalAvailable - currentlyAvailable)

  return {
    order,
    calculation: {
      amount,
      coveredUnits: billing.coveredUnits,
      borrowedUnits: Math.max(0, billing.coveredUnits - currentlyAvailable),
      allowanceSubscriptionId: subscription.id,
      retroactiveUnitsApplied: Math.min(backdatedUnits, billing.coveredUnits),
      currentUnitsAvailable: currentlyAvailable,
      futureUnitsAvailable: futureAvailable,
      eligibleOrderUnits,
      billedExtraAmount: Math.max(0, roundCurrency(billing.totalAmount - originalBilling.totalAmount)),
      billingBreakdown: {
        coveredUnits: billing.coveredUnits,
        subscriberAmount: roundCurrency(billing.subscriberAmount),
        regularAmount: roundCurrency(billing.regularAmount),
        items: billing.lines.map((line) => ({ itemId: line.id, creditsUsed: line.coveredUnits })),
      },
      mismatchItems,
    },
  }
}

// eslint-disable-next-line react-refresh/only-export-components
export async function action({ request }: Route.ActionArgs) {
  const auth = await requireRole(request, 'admin')
  if (!auth) return data({ ok: false, message: 'Please sign in again.' }, { status: 401 })

  const formData = await request.formData()
  const intent = String(formData.get('intent') ?? '')
  const orderId = String(formData.get('orderId') ?? '')
  const orderActions = [
    'cancel-order',
    'mark-picked-up',
    'dispatch-order',
    'mark-delivered',
    'preview-offline-payment',
    'record-offline-payment-and-complete',
    'apply-backdated-units',
    'apply-available-subscription-credits',
  ] as const
  if (
    !orderActions.includes(intent as (typeof orderActions)[number]) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)
  ) {
    return data({ ok: false, intent, orderId, message: 'Invalid order action.' }, { status: 400, headers: auth.headers })
  }

  try {
    if (intent === 'preview-offline-payment') {
      const previewId = String(formData.get('previewId') ?? '')
      if (!/^[\w-]{1,80}$/.test(previewId)) {
        return data({ ok: false, intent, orderId, message: 'Invalid payment preview request.' }, { status: 400, headers: auth.headers })
      }
      try {
        const result = await sql.begin((tx) => getOfflinePaymentCalculation(tx, orderId, true))
        if (!result) {
          return data(
            { ok: false, intent, orderId, previewId, message: 'This order is no longer awaiting offline payment.' },
            { status: 409, headers: auth.headers },
          )
        }
        return data(
          {
            ok: true,
            intent,
            orderId,
            previewId,
            amount: result.calculation.amount,
            coveredUnits: result.calculation.coveredUnits,
            borrowedUnits: result.calculation.borrowedUnits,
            currentUnitsAvailable: result.calculation.currentUnitsAvailable,
            futureUnitsAvailable: result.calculation.futureUnitsAvailable,
            eligibleOrderUnits: result.calculation.eligibleOrderUnits,
          },
          { headers: auth.headers },
        )
      } catch (error) {
        if (error instanceof OfflinePaymentCalculationError) {
          return data({ ok: false, intent, orderId, previewId, message: error.message }, { status: 409, headers: auth.headers })
        }
        throw error
      }
    }

    if (intent === 'apply-backdated-units') {
      const subscriptionId = String(formData.get('subscriptionId') ?? '')
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(subscriptionId)) {
        return data({ ok: false, intent, orderId, message: 'Invalid backdated subscription.' }, { status: 400, headers: auth.headers })
      }
      const applied = await sql.begin(async (tx) => {
        const [order] = await tx`
          select customer_id
          from orders
          where id = ${orderId}::uuid
        `
        if (!order) return null
        const [invoice] = await applyRetroactiveSubscriptionOrders(tx, {
          customerId: order.customer_id,
          subscriptionId,
          orderIds: [orderId],
        })
        return invoice ? { invoice, customerId: order.customer_id } : null
      })
      if (!applied) {
        return data({ ok: false, intent, orderId, message: 'This order is no longer eligible for backdated units.' }, { status: 409, headers: auth.headers })
      }
      const { invoice, customerId } = applied
      scheduleAdminOrderNotification(
        sendCustomerNotification({
          eventKey: `invoice:${invoice.invoiceId}:retroactive:${subscriptionId}`,
          customerId,
          notificationType: invoice.paid ? 'payment_confirmed' : 'subscription_units_applied',
          orderId,
          subscriptionId,
          payload: {
            title: invoice.paid ? 'Order paid with subscription units' : 'Subscription units applied',
            body: invoice.paid
              ? `Your backdated subscription covered the amount due for order ${invoice.publicOrderNumber}.`
              : `${invoice.coveredUnits} subscription units were applied to order ${invoice.publicOrderNumber}. ${money(invoice.amount)} remains due.`,
            details: [
              `Order: ${invoice.publicOrderNumber}`,
              `Subscription units applied: ${invoice.coveredUnits}`,
              invoice.paid ? 'The invoice is paid.' : `Amount still due: ${money(invoice.amount)}`,
            ],
            url: `/orders?order=${encodeURIComponent(invoice.publicOrderNumber)}`,
            tag: `order:${orderId}:retroactive-subscription`,
          },
        }),
      )
      return data(
        {
          ok: true,
          intent,
          orderId,
          paid: invoice.paid,
          amount: invoice.amount,
          coveredUnits: invoice.coveredUnits,
          historicalUnits: invoice.historicalUnits,
          currentUnits: invoice.currentUnits,
        },
        { headers: auth.headers },
      )
    }

    if (intent === 'apply-available-subscription-credits') {
      const result = await sql.begin((tx) =>
        applyAvailableSubscriptionCreditsToOrder(tx, {
          orderId,
          actor: { type: 'admin', profileId: auth.profile.id },
        }),
      )
      scheduleAdminOrderNotification(
        sendCustomerNotification({
          eventKey: `invoice:${result.invoiceId}:subscription-credits:${result.totalAppliedUnits}`,
          customerId: result.customerId,
          notificationType: result.paid ? 'payment_confirmed' : 'subscription_units_applied',
          orderId: result.orderId,
          subscriptionId: result.subscriptionId,
          payload: {
            title: result.paid ? 'Invoice covered by subscription credits' : 'Subscription credits applied',
            body: result.paid
              ? `Your available subscription credits covered the amount due for order ${result.publicOrderNumber}.`
              : `${result.newlyAppliedUnits} subscription credits were applied to order ${result.publicOrderNumber}. ${money(result.amount)} remains due.`,
            details: [
              `Order: ${result.publicOrderNumber}`,
              `New credits applied: ${result.newlyAppliedUnits}`,
              `Total credits applied to this order: ${result.totalAppliedUnits}`,
              result.paid ? 'The invoice is paid.' : `Amount still due: ${money(result.amount)}`,
            ],
            url: `/orders?order=${encodeURIComponent(result.publicOrderNumber)}`,
            tag: `order:${result.orderId}:subscription-credits`,
          },
        }),
      )
      return data(
        {
          ok: true,
          intent,
          orderId,
          paid: result.paid,
          amount: result.amount,
          newlyAppliedUnits: result.newlyAppliedUnits,
          totalAppliedUnits: result.totalAppliedUnits,
        },
        { headers: auth.headers },
      )
    }

    if (intent === 'cancel-order') {
      const reason = String(formData.get('reason') ?? '')
      const refundValue = String(formData.get('refundRequested') ?? '')
      const settlementValue = formData.get('includeVendorSettlement')
      if (refundValue !== 'true' && refundValue !== 'false') {
        return data({ ok: false, intent, orderId, message: 'Choose whether to refund the customer.' }, { status: 400, headers: auth.headers })
      }
      if (settlementValue !== null && settlementValue !== 'include' && settlementValue !== 'exclude') {
        return data({ ok: false, intent, orderId, message: 'Choose a valid vendor settlement option.' }, { status: 400, headers: auth.headers })
      }

      try {
        const result = await cancelAdminOrder({
          orderId,
          adminProfileId: auth.profile.id,
          reason,
          refundRequested: refundValue === 'true',
          settlementChoice: settlementValue === 'include' || settlementValue === 'exclude' ? settlementValue : null,
        })
        const body =
          result.refundRequested && result.refundAmount > 0
            ? `Order ${result.publicOrderNumber} was cancelled and ₦${result.refundAmount.toLocaleString()} was returned to your wallet.`
            : result.refundRequested
              ? `Order ${result.publicOrderNumber} was cancelled. No wallet payment was due; eligible subscription units have been restored.`
              : `Order ${result.publicOrderNumber} was cancelled. No wallet refund was issued.`
        scheduleAdminOrderNotification(
          sendCustomerNotification({
            eventKey: `order:${result.orderId}:cancelled`,
            customerId: result.customerId,
            notificationType: 'order_cancelled',
            orderId: result.orderId,
            payload: {
              title: 'Your order was cancelled',
              body,
              details: [
                `Order: ${result.publicOrderNumber}`,
                `Reason: ${result.reason}`,
                ...(result.refundRequested && result.refundAmount > 0
                  ? [`Wallet refund: ₦${result.refundAmount.toLocaleString()}`]
                  : []),
                ...(result.includeInVendorSettlement ? ['The vendor settlement decision does not change your refund.'] : []),
              ],
              url: `/orders?order=${encodeURIComponent(result.publicOrderNumber)}`,
              tag: `order:${result.orderId}:cancelled`,
            },
          }),
        )
        return data(
          {
            ok: true,
            intent,
            orderId,
            refundAmount: result.refundAmount,
            refundRequested: result.refundRequested,
            includeInVendorSettlement: result.includeInVendorSettlement,
            alreadyCancelled: result.alreadyCancelled,
          },
          { headers: auth.headers },
        )
      } catch (error) {
        if (error instanceof OrderCancellationError) {
          return data({ ok: false, intent, orderId, message: error.message }, { status: error.status, headers: auth.headers })
        }
        if (error instanceof RefundAccountingError) {
          return data({ ok: false, intent, orderId, message: error.message }, { status: 409, headers: auth.headers })
        }
        throw error
      }
    }

    if (intent === 'mark-picked-up') {
      const [order] = await sql`
        with updated_order as (
          update orders
          set status = 'picked_up',
              picked = true,
              picked_up_date = now(),
              pickup_otp = null
          where id = ${orderId}
            and status = 'pending_pickup'
            and picked = false
          returning id, customer_id, public_order_number
        ),
        handoff_event as (
          insert into order_logistics_events (order_id, agent_profile_id, event_type)
          select id, null, 'picked_up'
          from updated_order
          returning order_id
        ),
        audit_event as (
          insert into admin_audit_events (admin_profile_id, action, entity_type, entity_id, metadata)
          select ${auth.profile.id}, 'admin_order_marked_picked_up', 'order', id,
            jsonb_build_object('from_status', 'pending_pickup', 'to_status', 'picked_up')
          from updated_order
          returning entity_id
        )
        select updated_order.id, updated_order.customer_id, updated_order.public_order_number
        from updated_order
        join handoff_event on handoff_event.order_id = updated_order.id
        join audit_event on audit_event.entity_id = updated_order.id
      `
      if (!order) {
        return data(
          { ok: false, intent, orderId, message: 'This order is no longer awaiting pickup.' },
          { status: 409, headers: auth.headers },
        )
      }

      scheduleAdminOrderNotification(
        sendCustomerNotification({
          eventKey: `pickup:${order.id}:confirmed`,
          customerId: order.customer_id,
          notificationType: 'order_picked_up',
          orderId: order.id,
          payload: {
            title: 'Your order was picked up',
            body: 'Qaffy has collected your laundry.',
            details: [`Order: ${order.public_order_number}`, 'Your laundry is now with Qaffy.'],
            url: `/orders?order=${encodeURIComponent(order.public_order_number)}`,
            tag: `order:${order.id}:pickup`,
          },
        }),
      )
      return data({ ok: true, intent, orderId }, { headers: auth.headers })
    }

    if (intent === 'dispatch-order') {
      const [order] = await sql`
        with updated_order as (
          update orders
          set status = 'out_for_delivery'
          where id = ${orderId}
            and (
              (status = 'paid' and exists (
                select 1 from invoices
                where invoices.order_id = orders.id and invoices.status = 'paid'
              ))
              or
              (status = 'invoiced' and exists (
                select 1 from invoices
                where invoices.order_id = orders.id and invoices.status = 'unpaid'
              ))
            )
          returning id, customer_id, public_order_number
        ),
        audit_event as (
          insert into admin_audit_events (admin_profile_id, action, entity_type, entity_id, metadata)
          select ${auth.profile.id}, 'admin_order_dispatched', 'order', updated_order.id,
            jsonb_build_object('from_status', case when invoice.status = 'paid' then 'paid' else 'invoiced' end,
              'to_status', 'out_for_delivery', 'invoice_status', invoice.status)
          from updated_order
          join invoices invoice on invoice.order_id = updated_order.id
          returning entity_id
        )
        select updated_order.id, updated_order.customer_id, updated_order.public_order_number,
          invoice.status::text as invoice_status
        from updated_order
        join audit_event on audit_event.entity_id = updated_order.id
        join invoices invoice on invoice.order_id = updated_order.id
      `
      if (!order) {
        return data(
          { ok: false, intent, orderId, message: 'This order is not ready for dispatch.' },
          { status: 409, headers: auth.headers },
        )
      }

      const isPaid = order.invoice_status === 'paid'
      scheduleAdminOrderNotification(
        sendCustomerNotification({
          eventKey: `order:${order.id}:ready-for-delivery`,
          customerId: order.customer_id,
          notificationType: 'order_ready_for_delivery',
          orderId: order.id,
          payload: {
            title: isPaid ? 'Your order is ready for delivery' : 'Your order has been dispatched',
            body: isPaid
              ? `Your clean laundry is on the way for ${order.public_order_number}.`
              : `Your order ${order.public_order_number} has been dispatched. Payment is required before handoff.`,
            details: isPaid
              ? [`Order: ${order.public_order_number}`, 'Payment has been confirmed.', 'Your laundry is on its way to you.']
              : [`Order: ${order.public_order_number}`, 'Your laundry has been dispatched.', 'Please pay the invoice before handoff.'],
            url: `/orders?order=${encodeURIComponent(order.public_order_number)}`,
            tag: `order:${order.id}:delivery`,
          },
        }),
      )
      return data({ ok: true, intent, orderId }, { headers: auth.headers })
    }

    if (intent === 'mark-delivered') {
      const [order] = await sql`
        with updated_order as (
          update orders
          set status = 'delivered',
              delivery_otp = null
          where id = ${orderId}
            and status = 'out_for_delivery'
            and exists (
              select 1 from invoices
              where invoices.order_id = orders.id and invoices.status = 'paid'
            )
          returning id, customer_id, public_order_number
        ),
        handoff_event as (
          insert into order_logistics_events (order_id, agent_profile_id, event_type)
          select id, null, 'delivered'
          from updated_order
          returning order_id
        ),
        audit_event as (
          insert into admin_audit_events (admin_profile_id, action, entity_type, entity_id, metadata)
          select ${auth.profile.id}, 'admin_order_marked_delivered', 'order', id,
            jsonb_build_object('from_status', 'out_for_delivery', 'to_status', 'delivered')
          from updated_order
          returning entity_id
        )
        select updated_order.id, updated_order.customer_id, updated_order.public_order_number
        from updated_order
        join handoff_event on handoff_event.order_id = updated_order.id
        join audit_event on audit_event.entity_id = updated_order.id
      `
      if (!order) {
        return data(
          { ok: false, intent, orderId, message: 'This order must be dispatched and fully paid before it can be marked delivered.' },
          { status: 409, headers: auth.headers },
        )
      }

      scheduleAdminOrderNotification(
        sendCustomerNotification({
          eventKey: `delivery:${order.id}:confirmed`,
          customerId: order.customer_id,
          notificationType: 'order_delivered',
          orderId: order.id,
          payload: {
            title: 'Your order was delivered',
            body: 'Your Qaffy laundry order has been delivered.',
            details: [`Order: ${order.public_order_number}`, 'Your laundry has been handed back to you.'],
            url: `/orders?order=${encodeURIComponent(order.public_order_number)}`,
            tag: `order:${order.id}:delivery`,
          },
        }),
      )
      return data({ ok: true, intent, orderId }, { headers: auth.headers })
    }

    if (intent === 'record-offline-payment-and-complete') {
      const applySubscriptionAllowance = formData.get('applySubscriptionAllowance') === 'true'
      const expectedAmountValue = formData.get('expectedAmount')
      const expectedAmount = Number(expectedAmountValue)
      if (
        typeof expectedAmountValue !== 'string' ||
        expectedAmountValue.trim() === '' ||
        !Number.isFinite(expectedAmount) ||
        expectedAmount < 0
      ) {
        return data(
          { ok: false, intent, orderId, message: 'A valid confirmed payment amount is required.' },
          { status: 400, headers: auth.headers },
        )
      }

      const result = await sql.begin(async (tx) => {
        const payment = await getOfflinePaymentCalculation(tx, orderId, applySubscriptionAllowance)
        if (!payment) return { kind: 'not-ready' as const }

        const { order, calculation } = payment
        if (Math.round(expectedAmount * 100) !== Math.round(calculation.amount * 100)) {
          return { kind: 'amount-changed' as const, amount: calculation.amount }
        }

        const [paidInvoice] = applySubscriptionAllowance
          ? await tx`
              update invoices
              set amount = ${calculation.amount},
                  billing_breakdown = ${tx.json(calculation.billingBreakdown)},
                  status = 'paid',
                  payment_method = 'offline',
                  paid_at = now()
              where id = ${order.invoice_id} and status = 'unpaid'
              returning id
            `
          : await tx`
              update invoices
              set status = 'paid', payment_method = 'offline', paid_at = now()
              where id = ${order.invoice_id} and status = 'unpaid'
              returning id
            `
        if (!paidInvoice) return { kind: 'not-ready' as const }

        if (applySubscriptionAllowance) {
          await tx`
                update orders
                set subscription_units_applied = ${calculation.coveredUnits},
                    subscription_units_applied_at = now(),
                    subscription_allowance_subscription_id = ${calculation.allowanceSubscriptionId},
                    retroactive_subscription_id = ${calculation.retroactiveUnitsApplied > 0 ? calculation.allowanceSubscriptionId : null},
                    retroactive_units_applied = ${calculation.retroactiveUnitsApplied > 0 ? calculation.retroactiveUnitsApplied : null},
                    billed_extra_amount = ${calculation.billedExtraAmount}
                where id = ${order.order_id}
              `
          await tx`
                update mismatches
                set details = ${tx.json(calculation.mismatchItems)}
                where order_id = ${order.order_id}
              `
        }

        const [deliveredOrder] = await tx`
          update orders
          set status = 'delivered', delivery_otp = null
          where id = ${order.order_id} and status = ${order.order_status}
          returning id
        `
        if (!deliveredOrder) throw new Error('Order status changed while completing offline payment.')

        await tx`
          insert into order_logistics_events (order_id, agent_profile_id, event_type)
          values (${order.order_id}, null, 'delivered')
        `
        await tx`
          insert into admin_audit_events (admin_profile_id, action, entity_type, entity_id, metadata)
          values (
            ${auth.profile.id},
            'admin_offline_order_payment_recorded',
            'order',
            ${order.order_id},
            ${tx.json({
              fromStatus: order.order_status,
              toStatus: 'delivered',
              paymentMethod: 'offline',
              invoiceId: order.invoice_id,
              amount: calculation.amount,
              subscriptionAllowanceApplied: applySubscriptionAllowance,
              subscriptionUnitsApplied: applySubscriptionAllowance ? calculation.coveredUnits : null,
              subscriptionUnitsBorrowed: applySubscriptionAllowance ? calculation.borrowedUnits : null,
            })}
          )
        `
        const referralRewardRecipients = await issueReferralRewards(tx, order.customer_id, order.order_id, calculation.amount)

        return {
          kind: 'success' as const,
          id: order.order_id,
          invoiceId: order.invoice_id,
          customerId: order.customer_id,
          publicOrderNumber: order.public_order_number,
          amount: calculation.amount,
          applySubscriptionAllowance,
          coveredUnits: calculation.coveredUnits,
          borrowedUnits: calculation.borrowedUnits,
          referralRewardRecipients,
        }
      })

      if (result.kind === 'amount-changed') {
        return data(
          {
            ok: false,
            intent,
            orderId,
            amountChanged: true,
            amount: result.amount,
            message: 'The invoice amount changed while confirming. Review the updated amount before recording payment.',
          },
          { status: 409, headers: auth.headers },
        )
      }

      if (result.kind === 'not-ready') {
        return data(
          {
            ok: false,
            intent,
            orderId,
            message: 'This order needs an unpaid invoice and confirmed vendor counts before offline payment can be recorded.',
          },
          { status: 409, headers: auth.headers },
        )
      }

      scheduleAdminOrderNotification(
        Promise.all([
          sendCustomerNotification({
            eventKey: `invoice:${result.invoiceId}:offline-payment-recorded`,
            customerId: result.customerId,
            notificationType: 'payment_confirmed',
            orderId: result.id,
            payload: {
              title: 'Offline payment recorded',
              body: `An offline payment of ${money(result.amount)} was recorded for order ${result.publicOrderNumber}.`,
              details: [
                `Amount recorded: ${money(result.amount)}`,
                `Order: ${result.publicOrderNumber}`,
                'This payment was handled outside Qaffy; no wallet balance was used.',
                ...(result.applySubscriptionAllowance
                  ? [
                      `Subscription allowance applied: ${result.coveredUnits} units.`,
                      ...(result.borrowedUnits > 0
                        ? [`${result.borrowedUnits} units were borrowed from future weekly credits in this subscription month.`]
                        : []),
                    ]
                  : []),
              ],
              url: `/orders?order=${encodeURIComponent(result.publicOrderNumber)}`,
              tag: `order:${result.id}:offline-payment`,
            },
          }),
          sendCustomerNotification({
            eventKey: `delivery:${result.id}:confirmed`,
            customerId: result.customerId,
            notificationType: 'order_delivered',
            orderId: result.id,
            payload: {
              title: 'Your order was delivered',
              body: 'Your Qaffy laundry order has been delivered.',
              details: [`Order: ${result.publicOrderNumber}`, 'Your laundry has been handed back to you.'],
              url: `/orders?order=${encodeURIComponent(result.publicOrderNumber)}`,
              tag: `order:${result.id}:delivery`,
            },
          }),
          sendReferralRewardNotifications(result.referralRewardRecipients),
        ]),
      )
      return data({ ok: true, intent, orderId }, { headers: auth.headers })
    }

    return data({ ok: false, intent, orderId, message: 'Invalid order action.' }, { status: 400, headers: auth.headers })
  } catch (error) {
    if (error instanceof RetroactiveSubscriptionError) {
      return data({ ok: false, intent, orderId, message: error.message }, { status: 409, headers: auth.headers })
    }
    if (error instanceof OfflinePaymentCalculationError) {
      return data({ ok: false, intent, orderId, message: error.message }, { status: 409, headers: auth.headers })
    }
    if (error instanceof SubscriptionCreditAdjustmentError) {
      return data({ ok: false, intent, orderId, message: error.message }, { status: 409, headers: auth.headers })
    }
    console.error('[admin-orders] Order action failed', error)
    return data(
      {
        ok: false,
        intent,
        orderId,
        message:
          intent === 'cancel-order'
            ? 'The order could not be cancelled. Please try again.'
            : 'The order update could not be completed. Please try again.',
      },
      { status: 500, headers: auth.headers },
    )
  }
}

function scheduleAdminOrderNotification(notification: Promise<unknown>) {
  try {
    waitUntil(notification)
  } catch (error) {
    console.error('[admin-orders] Background notification scheduling failed', error)
    void notification.catch((notificationError) => {
      console.error('[admin-orders] Notification dispatch failed', notificationError)
    })
  }
}

// eslint-disable-next-line react-refresh/only-export-components
export async function loader({ request }: Route.LoaderArgs) {
  const auth = await requireRole(request, 'admin')
  const ordersData = loadAdminOrders(request, auth).then((result) => {
    if (result instanceof Response) throw new Error('Orders loader returned an unexpected response.')
    return result.data
  })
  return data({ ordersData }, { headers: auth?.headers })
}

function searchWithoutOrderId(url: URL) {
  const params = new URLSearchParams(url.searchParams)
  params.delete('orderId')
  return params.toString()
}

function getOrderDetailsReturnPath(state: unknown) {
  if (!state || typeof state !== 'object' || !('returnTo' in state) || typeof state.returnTo !== 'string') return null
  return /^\/admin\/(?:users\/[^/?#]+|partners\/vendor\/[^/?#]+)(?:\?[^#]*)?$/.test(state.returnTo) ? state.returnTo : null
}

// eslint-disable-next-line react-refresh/only-export-components
export function shouldRevalidate({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  const onlyOrderSelectionChanged =
    !formMethod &&
    currentUrl.pathname === '/admin/orders' &&
    nextUrl.pathname === '/admin/orders' &&
    currentUrl.searchParams.get('orderId') !== nextUrl.searchParams.get('orderId') &&
    searchWithoutOrderId(currentUrl) === searchWithoutOrderId(nextUrl)

  return onlyOrderSelectionChanged ? false : defaultShouldRevalidate
}

const statusLabels: Record<AdminOrder['status'], string> = {
  pending_pickup: 'Pending pickup',
  picked_up: 'Picked up',
  at_vendor: 'At vendor',
  invoiced: 'Awaiting review',
  paid: 'Paid',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
}
const statusStyles: Record<AdminOrder['status'], string> = {
  pending_pickup: 'bg-amber-50 text-amber-700',
  picked_up: 'bg-sky-50 text-sky-700',
  at_vendor: 'bg-brand-soft text-brand-primary',
  invoiced: 'bg-violet-50 text-violet-700',
  paid: 'bg-emerald-50 text-emerald-700',
  out_for_delivery: 'bg-cyan-50 text-cyan-700',
  delivered: 'bg-emerald-50 text-emerald-700',
  cancelled: 'bg-red-50 text-red-700',
}
const orderTypeLabels = { wash: 'Wash only', wash_iron: 'Wash + Iron', mixed: 'Mixed service' }
const serviceLabels = { wash: 'Wash', iron: 'Iron', wash_iron: 'Wash + Iron' }
const paymentStatusLabel = (order: AdminOrder) =>
  order.invoice?.status === 'paid'
    ? 'Paid'
    : order.invoice?.status === 'refunded'
      ? 'Refunded'
      : order.invoice?.status === 'void'
        ? 'Voided'
        : order.invoice
          ? 'Pending'
          : 'No invoice'
const getCustomerItemCount = (order: AdminOrder) => order.items.reduce((total, item) => total + item.quantity, 0)
const formatDate = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Not recorded'
const formatClaimTime = (value: string) =>
  new Date(value).toLocaleString('en-GB', {
      timeZone: 'Africa/Lagos',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
  })
const money = (value: number) => `\u20A6${value.toLocaleString()}`
const inputDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

function Detail({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <p className="text-[10px] font-semibold capitalize tracking-[0.14em] text-slate-500">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold text-slate-900">{value}</p>
    </div>
  )
}

function OrderDetails({
  order,
  backdatedSubscriptionId,
  onClose,
}: {
  order: AdminOrder
  backdatedSubscriptionId: string | null
  onClose: () => void
}) {
  const cancelFetcher = useFetcher<typeof action>()
  const handledCancelResponse = useRef<typeof cancelFetcher.data>(null)
  const workflowFetcher = useFetcher<typeof action>()
  const handledWorkflowResponse = useRef<typeof workflowFetcher.data>(null)
  const backdatedFetcher = useFetcher<typeof action>()
  const handledBackdatedResponse = useRef<typeof backdatedFetcher.data>(null)
  const subscriptionCreditsFetcher = useFetcher<typeof action>()
  const handledSubscriptionCreditsResponse = useRef<typeof subscriptionCreditsFetcher.data>(null)
  const allowancePreviewFetcher = useFetcher<typeof action>()
  const allowancePreviewSequence = useRef(0)
  const location = useLocation()
  const { revalidate } = useRevalidator()
  const [confirmOfflinePayment, setConfirmOfflinePayment] = useState(false)
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [cancellationReason, setCancellationReason] = useState('')
  const [refundCustomer, setRefundCustomer] = useState(false)
  const [settlementChoice, setSettlementChoice] = useState<'include' | 'exclude' | ''>('')
  const [applySubscriptionAllowance, setApplySubscriptionAllowance] = useState(false)
  const [activeAllowancePreviewId, setActiveAllowancePreviewId] = useState<string | null>(null)
  const [paymentSubmitted, setPaymentSubmitted] = useState(false)
  const receivedCounts = getInitialReceivedCounts(
    order.items.map((item) => ({
      id: item.id,
      name: item.category?.name ?? 'Laundry item',
      service: item.service,
      quantity: item.quantity,
      confirmedQuantity: item.confirmed_quantity,
    })),
    order.mismatches.map((mismatch) => ({ id: mismatch.id, lines: mismatch.details })),
    order.clothes_count_vendor,
  )
  const hasCompleteReceivedCounts = order.items.every((item) => receivedCounts[item.id] !== undefined)
  const itemCreditBreakdown = order.invoice?.billing_breakdown?.items
  const creditsUsedByItem = new Map((itemCreditBreakdown ?? []).map((item) => [item.itemId, item.creditsUsed]))
  const subscriptionCoverage = order.subscription_coverage
  const showComponentRates =
    order.is_subscription_order &&
    subscriptionCoverage !== null &&
    subscriptionCoverage !== undefined &&
    subscriptionCoverage.wash !== subscriptionCoverage.iron
  const legacySingleItemCreditUnits =
    itemCreditBreakdown === undefined && order.items.length === 1 && order.invoice?.billing_breakdown
      ? order.invoice.billing_breakdown.coveredUnits
      : null
  const componentRateCell = (
    item: (typeof order.items)[number],
    component: 'wash' | 'iron',
    confirmedQuantity: number | undefined,
    creditsUsed: number | null,
  ) => {
    if (item.service !== component && item.service !== 'wash_iron') return <span>—</span>

    const rate = component === 'wash' ? item.regular_wash_price_snapshot : item.regular_iron_price_snapshot
    if (rate === null) return <span>Not recorded</span>

    const componentCovered = subscriptionCoverage?.[component] === true
    const unitsPerItem = item.subscription_units_snapshot
    const fullyCovered =
      componentCovered &&
      confirmedQuantity !== undefined &&
      unitsPerItem !== null &&
      creditsUsed !== null &&
      creditsUsed >= confirmedQuantity * unitsPerItem
    const detail = componentCovered
      ? fullyCovered
        ? 'Covered by plan'
        : creditsUsed === null
          ? 'Credit allocation not recorded'
          : creditsUsed > 0
            ? 'Partially covered'
            : 'No credits applied'
      : confirmedQuantity === undefined
        ? 'Confirmed count not recorded'
        : `${money(rate)} × ${confirmedQuantity} = ${money(rate * confirmedQuantity)}`

    return (
      <div className="min-w-[112px]">
        <p>{money(rate)} / item</p>
        <p className="mt-1 text-[10px] text-slate-400">{detail}</p>
      </div>
    )
  }
  const washOnlyCoverage = subscriptionCoverage?.wash === true && subscriptionCoverage.iron === false
  const ironOnlyCoverage = subscriptionCoverage?.iron === true && subscriptionCoverage.wash === false
  const coveredUnitsLabel = washOnlyCoverage
    ? 'Wash covered by plan'
    : ironOnlyCoverage
      ? 'Iron covered by plan'
      : 'Covered units'
  const regularRateLabel = washOnlyCoverage
    ? 'Iron charges (not covered)'
    : ironOnlyCoverage
      ? 'Wash charges (not covered)'
      : 'Regular-rate charges'
  const oneTimeInvoiceLineTotal =
    !order.is_subscription_order && hasCompleteReceivedCounts
      ? order.items.reduce((total, item) => total + Number(receivedCounts[item.id]) * item.unit_price, 0)
      : null

  useEffect(() => {
    const result = cancelFetcher.data
    if (cancelFetcher.state !== 'idle' || !result || handledCancelResponse.current === result) return
    handledCancelResponse.current = result

    if (result.ok) {
      const refundAmount = 'refundAmount' in result && typeof result.refundAmount === 'number' ? result.refundAmount : 0
      toast.success(refundAmount > 0 ? `Order cancelled and ${money(refundAmount)} refunded.` : 'Order cancelled.')
      onClose()
      return
    }

    toast.error('message' in result && typeof result.message === 'string' ? result.message : 'The order could not be cancelled.')
  }, [cancelFetcher.data, cancelFetcher.state, onClose])

  useEffect(() => {
    const result = workflowFetcher.data
    if (workflowFetcher.state !== 'idle' || !result || handledWorkflowResponse.current === result) return
    handledWorkflowResponse.current = result

    if (!result.ok) {
      toast.error('message' in result && typeof result.message === 'string' ? result.message : 'The order update could not be completed.')
      return
    }

    const successMessages: Record<string, string> = {
      'mark-picked-up': 'Order marked as picked up.',
      'dispatch-order': 'Order dispatched.',
      'mark-delivered': 'Order marked as delivered.',
      'record-offline-payment-and-complete': 'Offline payment recorded and order completed.',
    }
    const completedIntent = 'intent' in result ? result.intent : ''
    if (completedIntent === 'record-offline-payment-and-complete') onClose()
    toast.success(successMessages[completedIntent] ?? 'Order updated.')
    revalidate()
  }, [workflowFetcher.data, workflowFetcher.state, onClose, revalidate])

  useEffect(() => {
    const result = backdatedFetcher.data
    if (backdatedFetcher.state !== 'idle' || !result || handledBackdatedResponse.current === result) return
    handledBackdatedResponse.current = result
    if (!result.ok) {
      toast.error('message' in result && typeof result.message === 'string' ? result.message : 'Backdated units could not be applied.')
      return
    }
    toast.success('Backdated units applied to the order.')
    revalidate()
  }, [backdatedFetcher.data, backdatedFetcher.state, revalidate])

  useEffect(() => {
    const result = subscriptionCreditsFetcher.data
    if (subscriptionCreditsFetcher.state !== 'idle' || !result || handledSubscriptionCreditsResponse.current === result) return
    handledSubscriptionCreditsResponse.current = result
    if (!result.ok) {
      toast.error('message' in result && typeof result.message === 'string' ? result.message : 'Subscription credits could not be applied.')
      return
    }
    const newlyAppliedUnits =
      'newlyAppliedUnits' in result && typeof result.newlyAppliedUnits === 'number' ? result.newlyAppliedUnits : 0
    const paid = 'paid' in result && result.paid === true
    const amount = 'amount' in result && typeof result.amount === 'number' ? result.amount : 0
    toast.success(
      paid
        ? `${newlyAppliedUnits} subscription credits applied. Invoice paid.`
        : `${newlyAppliedUnits} subscription credits applied. ${money(amount)} remains due.`,
    )
    revalidate()
  }, [subscriptionCreditsFetcher.data, subscriptionCreditsFetcher.state, revalidate])

  const submitWorkflowAction = (intent: 'mark-picked-up' | 'dispatch-order' | 'mark-delivered') => {
    if (intent === 'dispatch-order' && confirmOfflinePayment) {
      setConfirmOfflinePayment(false)
      setActiveAllowancePreviewId(null)
    }
    workflowFetcher.submit({ intent, orderId: order.id }, { method: 'post' })
  }
  const submitOfflinePaymentAction = () => {
    if (confirmOfflinePayment) {
      setConfirmOfflinePayment(false)
      setActiveAllowancePreviewId(null)
      return
    }
    setApplySubscriptionAllowance(false)
    setActiveAllowancePreviewId(null)
    setPaymentSubmitted(false)
    setConfirmOfflinePayment(true)
  }
  const updateAllowanceChoice = (checked: boolean) => {
    setApplySubscriptionAllowance(checked)
    setPaymentSubmitted(false)
    if (!checked) {
      setActiveAllowancePreviewId(null)
      return
    }
    const previewId = `${Date.now()}-${++allowancePreviewSequence.current}`
    setActiveAllowancePreviewId(previewId)
    allowancePreviewFetcher.submit({ intent: 'preview-offline-payment', orderId: order.id, previewId }, { method: 'post' })
  }
  const previewResponse = allowancePreviewFetcher.data
  const matchingPreview =
    previewResponse &&
    'intent' in previewResponse &&
    previewResponse.intent === 'preview-offline-payment' &&
    'previewId' in previewResponse &&
    typeof previewResponse.previewId === 'string' &&
    previewResponse.previewId === activeAllowancePreviewId
      ? previewResponse
      : null
  const allowancePreview =
    matchingPreview?.ok &&
    'amount' in matchingPreview &&
    typeof matchingPreview.amount === 'number' &&
    'coveredUnits' in matchingPreview &&
    typeof matchingPreview.coveredUnits === 'number'
      ? {
          amount: matchingPreview.amount,
          coveredUnits: matchingPreview.coveredUnits,
          currentUnitsAvailable:
            'currentUnitsAvailable' in matchingPreview && typeof matchingPreview.currentUnitsAvailable === 'number'
              ? matchingPreview.currentUnitsAvailable
              : 0,
          futureUnitsAvailable:
            'futureUnitsAvailable' in matchingPreview && typeof matchingPreview.futureUnitsAvailable === 'number'
              ? matchingPreview.futureUnitsAvailable
              : 0,
          eligibleOrderUnits:
            'eligibleOrderUnits' in matchingPreview && typeof matchingPreview.eligibleOrderUnits === 'number'
              ? matchingPreview.eligibleOrderUnits
              : 0,
          borrowedUnits:
            'borrowedUnits' in matchingPreview && typeof matchingPreview.borrowedUnits === 'number' ? matchingPreview.borrowedUnits : 0,
        }
      : null
  const workflowResponse = workflowFetcher.data
  const paymentAmountChanged =
    paymentSubmitted &&
    workflowFetcher.state === 'idle' &&
    workflowResponse !== undefined &&
    !workflowResponse.ok &&
    'intent' in workflowResponse &&
    workflowResponse.intent === 'record-offline-payment-and-complete' &&
    'amountChanged' in workflowResponse &&
    workflowResponse.amountChanged === true
  const paymentAmountChangedValue =
    paymentAmountChanged && workflowResponse && 'amount' in workflowResponse && typeof workflowResponse.amount === 'number'
      ? workflowResponse.amount
      : null
  const allowancePreviewError =
    matchingPreview && !matchingPreview.ok && 'message' in matchingPreview && typeof matchingPreview.message === 'string'
      ? matchingPreview.message
      : paymentAmountChanged && applySubscriptionAllowance
        ? 'The invoice changed. Recalculate the allowance amount before trying again.'
        : paymentAmountChanged
          ? 'The invoice amount changed. Confirm the updated amount was received before trying again.'
          : null
  const canAdjustSubscriptionAllowance = order.is_subscription_order
  const allowancePreviewPending =
    applySubscriptionAllowance &&
    (allowancePreviewFetcher.state !== 'idle' || (activeAllowancePreviewId !== null && matchingPreview === null))
  const canConfirmAllowancePreview =
    !applySubscriptionAllowance ||
    (allowancePreview !== null && !allowancePreviewPending && allowancePreviewError === null && !paymentAmountChanged)
  const offlinePaymentAmount = applySubscriptionAllowance
    ? (allowancePreview?.amount ?? null)
    : (paymentAmountChangedValue ?? Number(order.invoice?.amount ?? 0))
  const confirmOfflinePaymentAndComplete = () => {
    if (offlinePaymentAmount === null) return
    setPaymentSubmitted(true)
    if (applySubscriptionAllowance) setActiveAllowancePreviewId(null)
    workflowFetcher.submit(
      {
        intent: 'record-offline-payment-and-complete',
        orderId: order.id,
        applySubscriptionAllowance: String(applySubscriptionAllowance),
        expectedAmount: String(offlinePaymentAmount),
      },
      { method: 'post' },
    )
  }
  const workflowActionPending = workflowFetcher.state !== 'idle'
  const backdatedActionPending = backdatedFetcher.state !== 'idle'
  const pendingWorkflowIntent = workflowActionPending ? String(workflowFetcher.formData?.get('intent') ?? '') : ''
  const canDispatch = isReadyForDispatch(order.status, order.invoice?.status)
  const canDeliver = isReadyForFinalDelivery(order.status, order.invoice?.status)
  const canRecordOfflinePayment =
    order.invoice?.status === 'unpaid' && order.clothes_count_vendor !== null && ['invoiced', 'out_for_delivery'].includes(order.status)
  const canApplyBackdatedUnits =
    Boolean(backdatedSubscriptionId) &&
    canRecordOfflinePayment &&
    order.items.length > 0 &&
    order.items.every((item) => item.confirmed_quantity !== null) &&
    !order.retroactive_subscription_id
  const canApplyAvailableSubscriptionCredits =
    canRecordOfflinePayment &&
    order.is_subscription_order &&
    Boolean(order.subscription_id) &&
    Number(order.subscription_units_applied ?? 0) === 0 &&
    !order.retroactive_subscription_id &&
    order.items.length > 0 &&
    order.items.every((item) => item.confirmed_quantity !== null)
  const subscriptionCreditsPending = subscriptionCreditsFetcher.state !== 'idle'
  const paymentLabel =
    order.invoice?.status === 'paid'
      ? order.invoice.payment_method === 'offline'
        ? 'Paid offline'
        : 'Paid'
      : order.invoice?.status === 'refunded'
        ? 'Refunded'
        : order.invoice?.status === 'void'
          ? 'Voided'
          : 'Pending'
  const settlementEligible = order.invoice?.status === 'paid' && order.clothes_count_vendor !== null
  const settlementLocked =
    order.settlement?.status === 'paid' ||
    order.settlement?.transfer_status === 'success' ||
    order.settlement?.transfer_status === 'queued' ||
    order.settlement?.transfer_status === 'processing'
  const effectiveSettlementChoice = settlementLocked ? 'include' : settlementChoice
  const cancellationCanSubmit =
    cancellationReason.trim().length > 0 &&
    (!settlementEligible || effectiveSettlementChoice !== '') &&
    cancelFetcher.state === 'idle'
  const workflowGuidance =
    order.status === 'pending_pickup'
      ? 'Confirm the order has been collected, then mark it as picked up.'
      : canRecordOfflinePayment
        ? canDispatch
          ? 'Choose the normal dispatch flow or record payment if the order was already paid and delivered outside Qaffy.'
          : 'If the customer has already paid and received the order outside Qaffy, record it as complete.'
        : canDispatch
          ? order.invoice?.status === 'paid'
            ? 'This order is ready to go out for delivery.'
            : 'This order can be dispatched now. Delivery can be completed after the invoice is paid.'
          : canDeliver
            ? 'Confirm the handoff to the customer to complete this order.'
            : null

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center overflow-y-auto bg-slate-950/40 p-0 sm:items-center sm:p-4">
      <div className="max-h-[calc(100vh-1rem)] w-full max-w-3xl overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:max-h-[calc(100vh-2rem)] sm:rounded-3xl sm:p-8">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-2xl font-bold text-slate-900">{order.customer?.name ?? 'Customer'}</h3>
            <p className="mt-1 text-sm text-slate-500">
              {order.public_order_number} {'\u00B7'} {statusLabels[order.status]}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close order details"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 text-xl text-slate-400"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        {canApplyAvailableSubscriptionCredits && (
          <section className="mt-5 rounded-2xl border border-brand-border bg-brand-soft/60 p-4">
            <h4 className="font-bold text-slate-900">Apply available subscription credits</h4>
            <p className="mt-2 text-sm text-slate-600">
              Uses available credits only—no borrowing. Any remaining balance stays due.
            </p>
            <button
              type="button"
              onClick={() =>
                subscriptionCreditsFetcher.submit(
                  { intent: 'apply-available-subscription-credits', orderId: order.id },
                  { method: 'post' },
                )
              }
              disabled={subscriptionCreditsPending}
              className="mt-3 inline-flex items-center gap-2 rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {subscriptionCreditsPending && <LoaderCircle size={15} className="animate-spin" />}
              {subscriptionCreditsPending ? 'Applying...' : 'Apply credits'}
            </button>
          </section>
        )}
        {backdatedSubscriptionId && canRecordOfflinePayment && (
          <section className="mt-5 rounded-2xl border border-brand-border bg-brand-soft/60 p-4">
            <h4 className="font-bold text-slate-900">Backdated subscription units</h4>
            {order.retroactive_subscription_id ? (
              <p className="mt-2 text-sm text-slate-600">Backdated units have already been applied to this order.</p>
            ) : (
              <>
                <p className="mt-2 text-sm text-slate-600">
                  Recalculate this invoice using the selected subscription. Backdated units are used first, followed by any available current units; any remaining balance stays unpaid.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    backdatedFetcher.submit(
                      { intent: 'apply-backdated-units', orderId: order.id, subscriptionId: backdatedSubscriptionId },
                      { method: 'post' },
                    )
                  }
                  disabled={!canApplyBackdatedUnits || backdatedActionPending}
                  className="mt-3 inline-flex items-center gap-2 rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {backdatedActionPending && <LoaderCircle size={15} className="animate-spin" />}
                  {backdatedActionPending ? 'Applying units...' : 'Apply backdated units'}
                </button>
              </>
            )}
          </section>
        )}
        {workflowGuidance && (
          <section className="mt-5 rounded-2xl border border-brand-primary/20 bg-brand-primary/5 p-4" aria-label="Next order action">
            {canRecordOfflinePayment ? (
              <>
                <h4 className="font-bold text-slate-900">Choose next step</h4>
                {order.is_subscription_order && !order.subscription_id && (
                  <p className="mt-2 text-sm text-amber-800">
                    This order has no saved subscription link. The adjustment will use the customer’s current active plan.
                  </p>
                )}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {canDispatch && (
                    <div className="flex flex-col items-start rounded-xl border border-slate-200 bg-white p-4">
                      <p className="font-semibold text-slate-900">Dispatch order</p>
                      <p className="mt-1 flex-1 text-sm text-slate-600">Payment remains due at handoff.</p>
                      <button
                        type="button"
                        onClick={() => submitWorkflowAction('dispatch-order')}
                        disabled={workflowActionPending || cancelFetcher.state !== 'idle'}
                        className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {pendingWorkflowIntent === 'dispatch-order' && <LoaderCircle size={15} className="animate-spin" />}
                        {pendingWorkflowIntent === 'dispatch-order' ? 'Saving...' : 'Dispatch order'}
                      </button>
                    </div>
                  )}
                  <div className="flex flex-col items-start rounded-xl border border-brand-border bg-brand-soft/60 p-4">
                    <p className="font-semibold text-slate-900">Already paid and delivered?</p>
                    <p className="mt-1 flex-1 text-sm text-slate-600">Record the offline payment and confirm the amount received.</p>
                    <button
                      type="button"
                      onClick={submitOfflinePaymentAction}
                      disabled={workflowActionPending || cancelFetcher.state !== 'idle'}
                      className="mt-4 inline-flex items-center gap-2 rounded-lg border border-brand-primary/40 bg-white px-4 py-2 text-sm font-semibold text-brand-primary hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {confirmOfflinePayment ? 'Hide payment details' : 'Record offline payment'}
                    </button>
                  </div>
                </div>
                {confirmOfflinePayment && (
                  <section
                    className="mt-4 rounded-xl border border-brand-border bg-white p-4"
                    aria-labelledby="offline-payment-confirm-title"
                  >
                    <h5 id="offline-payment-confirm-title" className="font-bold text-slate-900">
                      Record offline payment
                    </h5>
                    <p className="mt-1 text-sm text-slate-600">
                      Confirm the amount received for {order.public_order_number}, then complete the order.
                    </p>
                    {canAdjustSubscriptionAllowance && (
                      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-left">
                        <input
                          type="checkbox"
                          checked={applySubscriptionAllowance}
                          onChange={(event) => updateAllowanceChoice(event.target.checked)}
                          disabled={workflowActionPending || allowancePreviewPending}
                          className="mt-1 h-4 w-4 accent-brand-primary"
                        />
                        <span>
                          <span className="block text-sm font-semibold text-slate-900">
                            Apply current plan allowance
                            {allowancePreview
                              ? ` (${allowancePreview.currentUnitsAvailable + allowancePreview.futureUnitsAvailable} units available)`
                              : ''}
                          </span>
                          <span className="mt-1 block text-xs leading-5 text-slate-600">
                            Use current plan credits and, when eligible, borrow from one upcoming weekly credit. Uncovered services are charged normally.
                          </span>
                        </span>
                      </label>
                    )}
                    <div className="mt-4 rounded-xl bg-slate-50 p-3 text-left">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Amount to confirm received</p>
                      <p className="mt-1 text-lg font-bold text-slate-900">
                        {offlinePaymentAmount === null
                          ? allowancePreviewPending
                            ? 'Calculating amount…'
                            : null
                          : money(offlinePaymentAmount)}
                      </p>
                      {applySubscriptionAllowance && allowancePreview && (
                        <div className="mt-2 space-y-1 text-xs text-slate-600">
                          <p>
                            {allowancePreview.currentUnitsAvailable} current + {allowancePreview.futureUnitsAvailable} from next weekly credit ={' '}
                            {allowancePreview.currentUnitsAvailable + allowancePreview.futureUnitsAvailable} units available.
                          </p>
                          <p>
                            {allowancePreview.eligibleOrderUnits} eligible order units − {allowancePreview.coveredUnits} applied ={' '}
                            {Math.max(0, allowancePreview.eligibleOrderUnits - allowancePreview.coveredUnits)} units billed at subscriber
                            rates.
                          </p>
                        </div>
                      )}
                      {allowancePreviewError && (
                        <div className="mt-2">
                          <p className="text-xs font-medium text-rose-700">{allowancePreviewError}</p>
                          {applySubscriptionAllowance && (
                            <button
                              type="button"
                              onClick={() => updateAllowanceChoice(true)}
                              disabled={allowancePreviewPending}
                              className="mt-2 text-xs font-semibold text-brand-primary underline disabled:opacity-50"
                            >
                              Recalculate allowance amount
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="mt-4 flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmOfflinePayment(false)
                          setActiveAllowancePreviewId(null)
                        }}
                        disabled={workflowActionPending}
                        className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={confirmOfflinePaymentAndComplete}
                        disabled={workflowActionPending || !canConfirmAllowancePreview || offlinePaymentAmount === null}
                        className="inline-flex items-center gap-2 rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {workflowActionPending && <LoaderCircle size={15} className="animate-spin" />}
                        {workflowActionPending
                          ? 'Recording…'
                          : offlinePaymentAmount === null
                            ? 'Confirm payment'
                            : 'Confirm payment & complete'}
                      </button>
                    </div>
                  </section>
                )}
              </>
            ) : (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h4 className="font-bold text-slate-900">Next step</h4>
                  <p className="mt-1 text-sm text-slate-600">{workflowGuidance}</p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {order.status === 'pending_pickup' && (
                    <button
                      type="button"
                      onClick={() => submitWorkflowAction('mark-picked-up')}
                      disabled={workflowActionPending || cancelFetcher.state !== 'idle'}
                      className="inline-flex items-center gap-2 rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {pendingWorkflowIntent === 'mark-picked-up' && <LoaderCircle size={15} className="animate-spin" />}
                      {pendingWorkflowIntent === 'mark-picked-up' ? 'Saving...' : 'Mark picked up'}
                    </button>
                  )}
                  {canDispatch && (
                    <button
                      type="button"
                      onClick={() => submitWorkflowAction('dispatch-order')}
                      disabled={workflowActionPending || cancelFetcher.state !== 'idle'}
                      className="inline-flex items-center gap-2 rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {pendingWorkflowIntent === 'dispatch-order' && <LoaderCircle size={15} className="animate-spin" />}
                      {pendingWorkflowIntent === 'dispatch-order' ? 'Saving...' : 'Dispatch order'}
                    </button>
                  )}
                  {canDeliver && (
                    <button
                      type="button"
                      onClick={() => submitWorkflowAction('mark-delivered')}
                      disabled={workflowActionPending || cancelFetcher.state !== 'idle'}
                      className="inline-flex items-center gap-2 rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {pendingWorkflowIntent === 'mark-delivered' && <LoaderCircle size={15} className="animate-spin" />}
                      {pendingWorkflowIntent === 'mark-delivered' ? 'Saving...' : 'Mark delivered'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        )}
        <section className="mt-6 grid gap-4 rounded-2xl bg-slate-50 p-4 sm:grid-cols-4">
          <div>
            <p className="text-[10px] font-semibold capitalize tracking-[0.14em] text-slate-500">Customer ID</p>
            {order.customer?.id ? (
              <Link
                to={`/admin/users/${encodeURIComponent(order.customer.id)}`}
                state={{ returnTo: `${location.pathname}${location.search}` }}
                className="mt-1 inline-block break-words text-sm font-semibold text-brand-primary hover:underline"
              >
                {order.customer.qaffy_id ?? 'Unavailable'}
              </Link>
            ) : (
              <p className="mt-1 break-words text-sm font-semibold text-slate-900">{order.customer?.qaffy_id ?? 'Unavailable'}</p>
            )}
          </div>
          <Detail label="Order type" value={orderTypeLabels[order.order_type]} />
          <Detail label="Created" value={formatDate(order.created_at)} />
          <Detail label="Location" value={order.location?.name ?? 'Location pending'} />
        </section>
        <section className="mt-4 rounded-2xl border border-slate-200 p-4">
          <h4 className="font-bold text-slate-900">Handoff and claim history</h4>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {([
              ['picked_up', 'Pickup'],
              ['delivered', 'Delivery'],
            ] as const).map(([eventType, label]) => {
              const events = order.handoff_events.filter((event) => event.event_type === eventType)
              return (
                <div key={eventType} className="rounded-xl bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-500">{label}</p>
                  {events.length > 0 ? (
                    <div className="mt-2 space-y-3">
                      {events.map((event) => (
                        <div key={event.id}>
                          <p className="text-sm font-semibold text-slate-900">
                            {event.actor_type === 'logistics'
                              ? 'Logistics handoff'
                              : event.actor_type === 'admin'
                                ? 'Admin override'
                                : 'Source unavailable'}
                          </p>
                          {event.actor_type !== 'unknown' && (
                            <p className="mt-0.5 break-words text-xs text-slate-600">
                              {event.actor_name ?? event.actor_email ?? 'Name unavailable'}
                              {event.actor_email && event.actor_name ? ` · ${event.actor_email}` : ''}
                            </p>
                          )}
                          <p className="mt-1 text-xs text-slate-500">{formatDate(event.created_at)}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-sm text-slate-500">No event recorded</p>
                  )}
                </div>
              )
            })}
            <div className="rounded-xl bg-slate-50 p-3">
              <p className="text-xs font-semibold text-slate-500">Vendor claim</p>
              {order.vendor_claim ? (
                <>
                  <p className="mt-2 break-words text-sm font-semibold text-slate-900">{order.vendor_claim.business_name}</p>
                  <p className="mt-0.5 break-words text-xs text-slate-600">
                    {order.vendor_claim.claimant_name ?? order.vendor_claim.claimant_email ?? 'Claimant name unavailable'}
                    {order.vendor_claim.claimant_email && order.vendor_claim.claimant_name
                      ? ` · ${order.vendor_claim.claimant_email}`
                      : ''}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {order.vendor_claim.claimed_at
                      ? `Claimed at ${formatClaimTime(order.vendor_claim.claimed_at)}`
                      : 'Claim time not recorded'}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-sm text-slate-500">Not claimed</p>
              )}
            </div>
          </div>
        </section>
        <section className="mt-4 grid gap-3 sm:grid-cols-2" aria-label="Order OTPs">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Pickup OTP</p>
            <p
              className={`mt-2 text-slate-900 ${order.pickup_otp ? 'font-mono text-2xl font-bold tracking-[0.2em]' : 'text-sm font-medium'}`}
            >
              {order.pickup_otp ?? (order.status === 'pending_pickup' ? 'Not available' : 'Pickup confirmed')}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Delivery OTP</p>
            <p
              className={`mt-2 text-slate-900 ${order.delivery_otp ? 'font-mono text-2xl font-bold tracking-[0.2em]' : 'text-sm font-medium'}`}
            >
              {order.delivery_otp ??
                (order.status === 'delivered'
                  ? 'Delivery confirmed'
                  : order.status === 'cancelled'
                    ? 'Not available'
                    : 'Not generated yet')}
            </p>
          </div>
        </section>
        <section className="mt-5 rounded-2xl border border-slate-200 p-4">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-slate-900">Items</h4>
            <div className="text-right text-xs text-slate-500 sm:text-sm">
              <p>Customer count: {order.items.length > 0 ? getCustomerItemCount(order) : 'Not recorded'}</p>
              <p>Vendor count: {order.clothes_count_vendor ?? 'Not confirmed'}</p>
            </div>
          </div>
          <div className="mt-4 overflow-x-auto">
            {order.items.length === 0 ? (
              <p className="text-sm text-slate-500">No item details recorded.</p>
            ) : (
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="px-2 py-2 font-semibold">Item / service</th>
                    <th className="px-2 py-2 text-right font-semibold">Customer</th>
                    <th className="px-2 py-2 text-right font-semibold">Vendor received</th>
                    {order.is_subscription_order ? (
                      <>
                        {showComponentRates ? (
                          <>
                            <th className="px-2 py-2 text-right font-semibold">Wash rate</th>
                            <th className="px-2 py-2 text-right font-semibold">Iron rate</th>
                          </>
                        ) : (
                          <th className="px-2 py-2 text-right font-semibold">Unit price</th>
                        )}
                        <th className="px-2 py-2 text-right font-semibold">Credits / unit</th>
                        <th className="px-2 py-2 text-right font-semibold">Credits used</th>
                      </>
                    ) : (
                      <>
                        <th className="px-2 py-2 text-right font-semibold">Unit price</th>
                        <th className="px-2 py-2 text-right font-semibold">Invoice line</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((item) => {
                    const confirmedQuantity = receivedCounts[item.id]
                    const unitCredits = item.subscription_units_snapshot ?? item.current_subscription_units
                    const isCurrentUnitRate =
                      item.subscription_units_snapshot === null && item.current_subscription_units !== null
                    const creditsUsed =
                      itemCreditBreakdown !== undefined
                        ? (creditsUsedByItem.get(item.id) ?? 0)
                        : order.invoice?.billing_breakdown?.coveredUnits === 0
                          ? 0
                          : legacySingleItemCreditUnits
                    const lineAmount =
                      order.is_subscription_order || confirmedQuantity === undefined ? null : confirmedQuantity * item.unit_price
                    return (
                      <tr key={item.id} className="border-b border-slate-100 last:border-0">
                        <td className="px-2 py-3 font-semibold text-slate-800">
                          {item.category?.name ?? 'Laundry item'} {'\u00B7'} {serviceLabels[item.service]}
                        </td>
                        <td className="px-2 py-3 text-right text-slate-600">{item.quantity}</td>
                        <td className="px-2 py-3 text-right font-semibold text-slate-800">{confirmedQuantity ?? 'Not recorded'}</td>
                        {order.is_subscription_order ? (
                          <>
                            {showComponentRates ? (
                              <>
                                <td className="px-2 py-3 text-right text-slate-600">
                                  {componentRateCell(item, 'wash', confirmedQuantity, creditsUsed)}
                                </td>
                                <td className="px-2 py-3 text-right text-slate-600">
                                  {componentRateCell(item, 'iron', confirmedQuantity, creditsUsed)}
                                </td>
                              </>
                            ) : (
                              <td className="px-2 py-3 text-right text-slate-600">{money(item.unit_price)}</td>
                            )}
                            <td className="px-2 py-3 text-right text-slate-600">
                              {typeof unitCredits === 'number' && Number.isFinite(unitCredits) && unitCredits >= 0 ? (
                                <>
                                  {unitCredits} {unitCredits === 1 ? 'credit' : 'credits'}
                                  {isCurrentUnitRate && <span className="mt-1 block text-[10px] text-slate-400">Current rate</span>}
                                </>
                              ) : (
                                'Not recorded'
                              )}
                            </td>
                            <td className="px-2 py-3 text-right text-slate-600">
                              {creditsUsed === null
                                ? 'Not recorded'
                                : `${creditsUsed} ${creditsUsed === 1 ? 'credit' : 'credits'}`}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="px-2 py-3 text-right text-slate-600">{money(item.unit_price)}</td>
                            <td className="px-2 py-3 text-right font-semibold text-slate-800">
                              {lineAmount === null ? 'Not available' : money(lineAmount)}
                            </td>
                          </>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
                {!order.is_subscription_order && oneTimeInvoiceLineTotal !== null && (
                  <tfoot>
                    <tr className="border-t border-slate-200">
                      <th colSpan={4} className="px-2 pt-3 text-right text-sm font-bold text-slate-700">
                        Calculated invoice total
                      </th>
                      <td className="px-2 pt-3 text-right text-sm font-bold text-slate-900">{money(oneTimeInvoiceLineTotal)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            )}
          </div>
        </section>
        <section className="mt-5 grid gap-4 rounded-2xl border border-violet-100 bg-violet-50 p-4 sm:grid-cols-5">
          <Detail label="Vendor count" value={order.clothes_count_vendor ?? 'Not confirmed'} />
          <Detail label="Invoice" value={order.invoice ? money(Number(order.invoice.amount)) : 'Not created'} />
          <Detail
            label="Delivery fee"
            value={
              order.delivery_fee_amount === null
                ? order.is_subscription_order
                  ? 'Not charged'
                  : 'Not recorded'
                : money(Number(order.delivery_fee_amount))
            }
          />
          <Detail label="Payment" value={paymentLabel} />
          <Detail label="Service mode" value={order.is_subscription_order ? 'Subscription' : 'One-time'} />
        </section>
        {order.is_subscription_order && order.invoice?.billing_breakdown && (
          <section className="mt-3 grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-3">
            <Detail
              label={coveredUnitsLabel}
              value={`${order.invoice.billing_breakdown.coveredUnits} ${
                order.invoice.billing_breakdown.coveredUnits === 1 ? 'credit' : 'credits'
              }`}
            />
            <Detail label="Subscriber-rate charges" value={money(order.invoice.billing_breakdown.subscriberAmount)} />
            <Detail label={regularRateLabel} value={money(order.invoice.billing_breakdown.regularAmount)} />
            {(washOnlyCoverage || ironOnlyCoverage) && (
              <p className="text-xs text-slate-500 sm:col-span-3">
                {washOnlyCoverage
                  ? 'Wash was covered by subscription credits. Iron was charged at the per-item rates shown above.'
                  : 'Iron was covered by subscription credits. Wash was charged at the per-item rates shown above.'}
              </p>
            )}
          </section>
        )}
        {order.is_subscription_order && order.invoice && !order.invoice.billing_breakdown && (
          <p className="mt-3 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500">
            A detailed subscription billing breakdown is not available for this invoice.
          </p>
        )}
        <section className="mt-5 rounded-2xl border border-slate-200 p-4">
          <h4 className="font-bold text-slate-900">Notes</h4>
          <p className="mt-2 text-sm text-slate-600">{order.notes || 'No notes recorded.'}</p>
        </section>
        {order.cancellation && (
          <section className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 p-4">
            <h4 className="font-bold text-rose-900">Cancellation record</h4>
            <p className="mt-2 text-sm text-rose-800">{order.cancellation.reason}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Detail
                label="Refund"
                value={
                  order.cancellation.refund_amount > 0
                    ? `${money(order.cancellation.refund_amount)} to wallet`
                    : order.cancellation.refund_requested
                      ? 'No wallet payment due'
                      : 'Not issued'
                }
              />
              <Detail label="Vendor settlement" value={order.cancellation.include_in_vendor_settlement ? 'Included' : 'Excluded'} />
              <Detail label="Cancelled" value={formatDate(order.cancellation.created_at)} />
            </div>
          </section>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          {order.status !== 'delivered' && order.status !== 'cancelled' ? (
            <button
              type="button"
              onClick={() => {
                setCancellationReason('')
                setRefundCustomer(false)
                setSettlementChoice('')
                setCancelDialogOpen(true)
              }}
              disabled={cancelFetcher.state !== 'idle'}
              className="rounded-lg border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
            >
              Cancel order
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>
      </div>
      {cancelDialogOpen && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4">
          <cancelFetcher.Form
            method="post"
            onSubmit={(event) => {
              if (!cancellationCanSubmit) event.preventDefault()
            }}
            className="max-h-[calc(100vh-1rem)] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:max-h-[calc(100vh-2rem)] sm:rounded-3xl sm:p-6"
          >
            <input type="hidden" name="intent" value="cancel-order" />
            <input type="hidden" name="orderId" value={order.id} />
            <input type="hidden" name="refundRequested" value={String(refundCustomer)} />
            {settlementEligible && effectiveSettlementChoice !== '' && (
              <input type="hidden" name="includeVendorSettlement" value={effectiveSettlementChoice} />
            )}
            <header>
              <h3 className="text-xl font-bold text-slate-900">Cancel {order.public_order_number}?</h3>
              <p className="mt-1 text-sm text-slate-600">
                Cancellation is immediate. Delivered orders cannot be cancelled.
              </p>
              {order.status === 'out_for_delivery' && (
                <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm leading-5 text-amber-900">
                  Contact Logistics separately to recover the laundry. Cancelling here does not recall the courier.
                </p>
              )}
            </header>

            <label className="mt-5 block">
              <span className="mb-2 block text-sm font-semibold text-slate-700">Reason for cancellation</span>
              <textarea
                name="reason"
                value={cancellationReason}
                onChange={(event) => setCancellationReason(event.target.value)}
                maxLength={1000}
                required
                rows={3}
                className="w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
                placeholder="Add a customer-readable reason"
              />
            </label>

            <section className="mt-4 rounded-xl border border-slate-200 p-4">
              <h4 className="text-sm font-bold text-slate-900">Customer wallet</h4>
              {order.invoice?.status === 'paid' && Number(order.invoice.amount) > 0 ? (
                <label className="mt-3 flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={refundCustomer}
                    onChange={(event) => setRefundCustomer(event.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-primary focus:ring-brand-primary"
                  />
                  <span>
                    <span className="block text-sm font-semibold text-slate-800">
                      Refund {money(Number(order.invoice.amount))} to the customer’s wallet
                    </span>
                    <span className="mt-1 block text-xs leading-5 text-slate-500">
                      This restores the original wallet sources. Promotional credit remains promotional. Any vendor payout
                      already sent cannot be reversed.
                    </span>
                  </span>
                </label>
              ) : order.invoice?.status === 'paid' ? (
                <p className="mt-2 text-sm text-slate-600">
                  No wallet payment was due. Any subscription units used by this order will be restored automatically.
                </p>
              ) : order.invoice?.status === 'unpaid' ? (
                <p className="mt-2 text-sm text-slate-600">The unpaid invoice will be voided. No wallet refund is available.</p>
              ) : (
                <p className="mt-2 text-sm text-slate-600">
                  No paid invoice is available. Any eligible subscription usage will be restored automatically.
                </p>
              )}
            </section>

            {settlementEligible ? (
              <fieldset className="mt-4 rounded-xl border border-slate-200 p-4">
                <legend className="px-1 text-sm font-bold text-slate-900">Vendor settlement</legend>
                {settlementLocked ? (
                  <>
                    <p className="mt-1 text-sm leading-5 text-amber-800">
                      {order.settlement?.status === 'paid' || order.settlement?.transfer_status === 'success'
                        ? 'This vendor payout has already been paid and cannot be reversed. If you refund the customer, Qaffy absorbs that cost.'
                        : 'A vendor payout is already in progress and cannot be safely stopped. This order must remain included.'}
                    </p>
                  </>
                ) : (
                  <div className="mt-2 space-y-3">
                    <label className="flex cursor-pointer items-start gap-3 rounded-lg bg-slate-50 p-3">
                      <input
                        type="radio"
                        name="settlementChoice"
                        value="include"
                        checked={settlementChoice === 'include'}
                        onChange={() => setSettlementChoice('include')}
                        className="mt-0.5 h-4 w-4 border-slate-300 text-brand-primary focus:ring-brand-primary"
                      />
                      <span>
                        <span className="block text-sm font-semibold text-slate-800">Include in vendor settlement</span>
                        <span className="mt-1 block text-xs text-slate-500">The vendor is paid under the saved settlement rates.</span>
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-3 rounded-lg bg-slate-50 p-3">
                      <input
                        type="radio"
                        name="settlementChoice"
                        value="exclude"
                        checked={settlementChoice === 'exclude'}
                        onChange={() => setSettlementChoice('exclude')}
                        className="mt-0.5 h-4 w-4 border-slate-300 text-brand-primary focus:ring-brand-primary"
                      />
                      <span>
                        <span className="block text-sm font-semibold text-slate-800">Exclude from vendor settlement</span>
                        <span className="mt-1 block text-xs text-slate-500">
                          Any unpaid batch membership will be removed. Qaffy will not fund this order’s vendor payout.
                        </span>
                      </span>
                    </label>
                  </div>
                )}
              </fieldset>
            ) : (
              <p className="mt-4 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">
                This order cannot be included in vendor settlement unless its invoice is paid and the vendor has confirmed
                the received count.
              </p>
            )}

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setCancelDialogOpen(false)}
                disabled={cancelFetcher.state !== 'idle'}
                className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Keep order
              </button>
              <button
                type="submit"
                disabled={!cancellationCanSubmit}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {cancelFetcher.state !== 'idle' && <LoaderCircle size={15} className="animate-spin" />}
                {cancelFetcher.state !== 'idle' ? 'Cancelling…' : 'Confirm cancellation'}
              </button>
            </div>
          </cancelFetcher.Form>
        </div>
      )}
    </div>
  )
}

function OrderFilterDrawer({
  isOpen,
  onClose,
  onApply,
  onClear,
  statusFilter,
  setStatusFilter,
  paymentFilter,
  setPaymentFilter,
  billingMode,
  setBillingMode,
  planFilter,
  setPlanFilter,
  planOptions,
  dateType,
  setDateType,
  dateMode,
  setDateMode,
  startDate,
  setStartDate,
  endDate,
  setEndDate,
}: {
  isOpen: boolean
  onClose: () => void
  onApply: () => void
  onClear: () => void
  statusFilter: string
  setStatusFilter: (value: string) => void
  paymentFilter: 'all' | 'pending' | 'paid'
  setPaymentFilter: (value: 'all' | 'pending' | 'paid') => void
  billingMode: 'all' | 'subscription' | 'one-time'
  setBillingMode: (value: 'all' | 'subscription' | 'one-time') => void
  planFilter: string
  setPlanFilter: (value: string) => void
  planOptions: Array<{ id: string; name: string; type: 'monthly' | 'semester'; price: number; weekly_limit: number }>
  dateType: 'created' | 'pickup' | 'delivery'
  setDateType: (value: 'created' | 'pickup' | 'delivery') => void
  dateMode: 'all' | 'today' | 'this_month' | 'last_month' | 'custom'
  setDateMode: (value: 'all' | 'today' | 'this_month' | 'last_month' | 'custom') => void
  startDate: string
  setStartDate: (value: string) => void
  endDate: string
  setEndDate: (value: string) => void
}) {
  if (!isOpen) return null
  return (
    <>
      <div className="fixed inset-0 z-40 bg-slate-950/35" role="presentation" onMouseDown={onClose}>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onClose()
          }}
          aria-label="Cancel filters"
          className="absolute top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-500 shadow-md transition hover:text-slate-900"
          style={{ right: 'min(572px, calc(100vw - 36px))' }}
        >
          <X size={17} />
        </button>
      </div>
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-filter-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="fixed inset-y-0 right-0 z-50 flex w-[calc(100vw-48px)] max-w-[560px] flex-col overflow-y-auto border-l border-slate-200 bg-white shadow-2xl"
      >
        <header className="border-b border-slate-100 px-6 py-5 sm:px-7">
          <div className="flex items-center justify-between gap-4">
            <h2 id="order-filter-title" className="text-xl font-bold text-slate-900">
              Filter orders
            </h2>
            <button
              type="button"
              onClick={onClear}
              className="whitespace-nowrap text-sm font-semibold text-brand-primary hover:text-brand-primary-hover"
            >
              Clear filters
            </button>
          </div>
        </header>
        <div className="flex min-h-[calc(100vh-81px)] flex-1 flex-col px-6 py-6 sm:px-8">
          <div className="space-y-6">
            <label className="block">
              <span className="mb-2.5 block text-xs font-semibold text-slate-500">Status</span>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
              >
                <option value="all">All statuses</option>
                {Object.entries(statusLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-2.5 block text-xs font-semibold text-slate-500">Payment status</span>
              <select
                value={paymentFilter}
                onChange={(event) => setPaymentFilter(event.target.value as typeof paymentFilter)}
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
              >
                <option value="all">All payment statuses</option>
                <option value="pending">Pending</option>
                <option value="paid">Paid</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-2.5 block text-xs font-semibold text-slate-500">Billing mode</span>
              <select
                value={billingMode}
                onChange={(event) => setBillingMode(event.target.value as typeof billingMode)}
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
              >
                <option value="all">All billing modes</option>
                <option value="subscription">Subscription orders</option>
                <option value="one-time">One-time orders</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-2.5 block text-xs font-semibold text-slate-500">Subscription plan</span>
              <select
                value={planFilter}
                onChange={(event) => setPlanFilter(event.target.value)}
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
              >
                <option value="all">All plans</option>
                {planOptions.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.name} · {plan.type === 'semester' ? 'Semester' : 'Monthly'} · {money(plan.price)} ·{' '}
                    {plan.weekly_limit} credits/week
                  </option>
                ))}
              </select>
              <span className="mt-1.5 block text-xs text-slate-400">Shows orders associated with the selected plan.</span>
            </label>
            <label className="block">
              <span className="mb-2.5 block text-xs font-semibold text-slate-500">Date applies to</span>
              <select
                value={dateType}
                onChange={(event) => setDateType(event.target.value as typeof dateType)}
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
              >
                <option value="created">Order created</option>
                <option value="pickup">Pickup date</option>
                <option value="delivery">Delivery date</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-2.5 block text-xs font-semibold text-slate-500">Date range</span>
              <select
                value={dateMode}
                onChange={(event) => setDateMode(event.target.value as typeof dateMode)}
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
              >
                <option value="all">All time</option>
                <option value="today">Today</option>
                <option value="this_month">This month</option>
                <option value="last_month">Last month</option>
                <option value="custom">Custom</option>
              </select>
            </label>
            {dateMode === 'custom' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2.5 block text-xs font-semibold text-slate-500">From</span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                    className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
                  />
                </label>
                <label className="block">
                  <span className="mb-2.5 block text-xs font-semibold text-slate-500">To</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(event) => setEndDate(event.target.value)}
                    className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
                  />
                </label>
              </div>
            )}
          </div>
          <div className="sticky bottom-0 mt-auto flex gap-3 border-t border-slate-100 bg-white pt-6">
            <button
              type="button"
              onClick={onClose}
              className="h-11 flex-1 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onApply}
              className="h-11 flex-1 rounded-xl bg-brand-primary px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-primary-hover"
            >
              Apply filters
            </button>
          </div>
        </div>
      </aside>
    </>
  )
}

export default function Orders() {
  const { ordersData } = useLoaderData<typeof loader>()
  return (
    <Suspense fallback={<AdminTablePageSkeleton columns={12} />}>
      <Await resolve={ordersData} errorElement={<AdminPageLoadError page="Orders" />}>
        {(pageData) => <OrdersPage pageData={pageData} />}
      </Await>
    </Suspense>
  )
}

function OrdersPage({ pageData }: { pageData: OrdersData }) {
  const {
    orders,
    selectedOrder: loadedSelectedOrder,
    page,
    pageSize,
    total,
    query,
    statusFilter,
    paymentFilter,
    billingMode,
    planFilter,
    planOptions,
    dateType,
    sortRules,
    dateMode,
    startDate,
    endDate,
  } = pageData
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const navigation = useNavigation()
  const { revalidate, state: revalidationState } = useRevalidator()
  const location = useLocation()
  const [isFilterOpen, setIsFilterOpen] = useState(false)
  const [draftStatusFilter, setDraftStatusFilter] = useState(statusFilter)
  const [draftPaymentFilter, setDraftPaymentFilter] = useState(paymentFilter)
  const [draftBillingMode, setDraftBillingMode] = useState(billingMode)
  const [draftPlanFilter, setDraftPlanFilter] = useState(planFilter)
  const [draftDateType, setDraftDateType] = useState(dateType)
  const [draftDateMode, setDraftDateMode] = useState(dateMode)
  const [draftStartDate, setDraftStartDate] = useState(startDate)
  const [draftEndDate, setDraftEndDate] = useState(endDate)
  const requestedOrderId = searchParams.get('orderId')
  const backdatedSubscriptionId = searchParams.get('backdatedSubscriptionId')
  const orderDetailsReturnPath = getOrderDetailsReturnPath(location.state)
  const selectedOrder =
    requestedOrderId && loadedSelectedOrder?.id === requestedOrderId
      ? loadedSelectedOrder
      : requestedOrderId
        ? (orders.find((order) => order.id === requestedOrderId) ?? null)
        : null
  const isOnlyOrderSelectionNavigation =
    navigation.location?.pathname === '/admin/orders' &&
    location.pathname === '/admin/orders' &&
    navigation.location.search !== location.search &&
    searchWithoutOrderId(new URL(`${location.pathname}${location.search}`, 'http://localhost')) ===
      searchWithoutOrderId(new URL(`${navigation.location.pathname}${navigation.location.search}`, 'http://localhost'))
  const isLoadingPage =
    navigation.state === 'loading' && navigation.location?.pathname === '/admin/orders' && !isOnlyOrderSelectionNavigation
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const buildSearch = (values: {
    page: number
    query?: string
    statusFilter?: string
    paymentFilter?: typeof paymentFilter
    billingMode?: typeof billingMode
    planFilter?: string
    dateType?: typeof dateType
    sortRules?: SortRule[]
    dateMode?: typeof dateMode
    startDate?: string
    endDate?: string
  }) => {
    const params = new URLSearchParams()
    if (values.page > 1) params.set('page', String(values.page))
    if (values.query) params.set('q', values.query)
    if (values.statusFilter && values.statusFilter !== 'all') params.set('status', values.statusFilter)
    if (values.paymentFilter && values.paymentFilter !== 'all') params.set('payment', values.paymentFilter)
    if (values.billingMode && values.billingMode !== 'all') params.set('billingMode', values.billingMode)
    if (values.planFilter && values.planFilter !== 'all') params.set('planId', values.planFilter)
    if (values.dateType && values.dateType !== 'created') params.set('dateType', values.dateType)
    if (values.sortRules) {
      if (values.sortRules.length === 0) {
        params.set('sort', '')
      } else if (values.sortRules.length !== 1 || values.sortRules[0].column !== 'created' || values.sortRules[0].direction !== 'desc') {
        params.set('sort', values.sortRules.map((rule) => `${rule.column}:${rule.direction}`).join(','))
      }
    }
    if (values.dateMode && values.dateMode !== 'all') params.set('date', values.dateMode)
    if (values.startDate) params.set('from', values.startDate)
    if (values.endDate) params.set('to', values.endDate)
    return `?${params.toString()}`
  }
  const updateFilters = (filters: {
    statusFilter?: string
    paymentFilter?: typeof paymentFilter
    billingMode?: typeof billingMode
    planFilter?: string
    dateType?: typeof dateType
    dateMode?: typeof dateMode
    startDate?: string
    endDate?: string
  }) => {
    navigate(
      buildSearch({
        page: 1,
        query,
        statusFilter: filters.statusFilter ?? statusFilter,
        paymentFilter: filters.paymentFilter ?? paymentFilter,
        billingMode: filters.billingMode ?? billingMode,
        planFilter: filters.planFilter ?? planFilter,
        dateType: filters.dateType ?? dateType,
        sortRules,
        dateMode: filters.dateMode ?? dateMode,
        startDate: filters.startDate !== undefined ? filters.startDate : startDate,
        endDate: filters.endDate !== undefined ? filters.endDate : endDate,
      }),
    )
  }
  const changeColumnSort = (column: SortColumn, direction: SortRule['direction']) => {
    const updatedRules = [{ column, direction }, ...sortRules.filter((rule) => rule.column !== column)]
    navigate(
      buildSearch({
        page: 1,
        query,
        statusFilter,
        paymentFilter,
        billingMode,
        planFilter,
        dateType,
        sortRules: updatedRules,
        dateMode,
        startDate,
        endDate,
      }),
    )
  }
  const renderSortHeader = (column: SortColumn, label: string) => {
    const activeRule = sortRules.find((rule) => rule.column === column)
    return (
      <SortColumnHeader
        label={label}
        direction={activeRule?.direction ?? null}
        onSort={(direction) => changeColumnSort(column, direction)}
      />
    )
  }
  const updateDraftDateMode = (value: typeof dateMode) => {
    const today = new Date()
    setDraftDateMode(value)
    if (value === 'today') {
      const todayDate = inputDate(today)
      setDraftStartDate(todayDate)
      setDraftEndDate(todayDate)
    } else if (value === 'this_month') {
      setDraftStartDate(inputDate(new Date(today.getFullYear(), today.getMonth(), 1)))
      setDraftEndDate(inputDate(new Date(today.getFullYear(), today.getMonth() + 1, 0)))
    } else if (value === 'last_month') {
      setDraftStartDate(inputDate(new Date(today.getFullYear(), today.getMonth() - 1, 1)))
      setDraftEndDate(inputDate(new Date(today.getFullYear(), today.getMonth(), 0)))
    } else if (value === 'all' || value === 'custom') {
      setDraftStartDate('')
      setDraftEndDate('')
    }
  }
  const openFilterDrawer = () => {
    setDraftStatusFilter(statusFilter)
    setDraftPaymentFilter(paymentFilter)
    setDraftBillingMode(billingMode)
    setDraftPlanFilter(planFilter)
    setDraftDateType(dateType)
    setDraftDateMode(dateMode)
    setDraftStartDate(startDate)
    setDraftEndDate(endDate)
    setIsFilterOpen(true)
  }
  const applyDraftFilters = () => {
    updateFilters({
      statusFilter: draftStatusFilter,
      paymentFilter: draftPaymentFilter,
      billingMode: draftBillingMode,
      planFilter: draftPlanFilter,
      dateType: draftDateType,
      dateMode: draftDateMode,
      startDate: draftStartDate,
      endDate: draftEndDate,
    })
    setIsFilterOpen(false)
  }
  const clearDraftFilters = () => {
    setDraftStatusFilter('all')
    setDraftPaymentFilter('all')
    setDraftBillingMode('all')
    setDraftPlanFilter('all')
    setDraftDateType('created')
    setDraftDateMode('all')
    setDraftStartDate('')
    setDraftEndDate('')
  }
  const applySortRules = (nextSortRules: SortRule[]) => {
    navigate(
      buildSearch({
        page: 1,
        query,
        statusFilter,
        paymentFilter,
        billingMode,
        planFilter,
        dateType,
        sortRules: nextSortRules,
        dateMode,
        startDate,
        endDate,
      }),
    )
  }
  const exportParams = new URLSearchParams(location.search)
  exportParams.delete('page')
  exportParams.delete('orderId')
  const csvExportUrl = `/admin/orders/export?${exportParams.toString()}`

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <Form method="get" className="w-full lg:min-w-0 lg:flex-1">
              <input type="hidden" name="status" value={statusFilter} />
              <input type="hidden" name="payment" value={paymentFilter} />
              <input type="hidden" name="billingMode" value={billingMode} />
              <input type="hidden" name="planId" value={planFilter === 'all' ? '' : planFilter} />
              <input type="hidden" name="dateType" value={dateType} />
              <input type="hidden" name="sort" value={sortRules.map((rule) => `${rule.column}:${rule.direction}`).join(',')} />
              <input type="hidden" name="date" value={dateMode} />
              <input type="hidden" name="from" value={startDate} />
              <input type="hidden" name="to" value={endDate} />
              <input
                key={query}
                name="q"
                defaultValue={query}
                placeholder="Search order, customer, Qaffy ID, email, or phone"
                aria-label="Search orders"
                className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-brand-primary"
              />
            </Form>
            <div className="flex flex-wrap items-center justify-end gap-2 self-end lg:shrink-0 lg:flex-nowrap lg:self-auto">
              <MultiSortManager columns={sortableColumns} rules={sortRules} onApply={applySortRules} />
              <button
                type="button"
                onClick={openFilterDrawer}
                aria-label="Open order filters"
                title="Filter orders"
                className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 text-slate-600 hover:border-brand-primary hover:text-brand-primary"
              >
                <SlidersHorizontal className="h-4 w-4" />
                {(statusFilter !== 'all' ||
                  paymentFilter !== 'all' ||
                  billingMode !== 'all' ||
                  planFilter !== 'all' ||
                  dateMode !== 'all' ||
                  dateType !== 'created') && (
                  <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-brand-primary" aria-label="Filters active" />
                )}
              </button>
              <button
                type="button"
                onClick={() => revalidate()}
                disabled={revalidationState !== 'idle'}
                aria-label="Refresh orders"
                title="Refresh orders"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 text-slate-600 transition hover:border-brand-primary hover:text-brand-primary disabled:cursor-wait disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${revalidationState !== 'idle' ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  const link = document.createElement('a')
                  link.href = csvExportUrl
                  link.download = 'qaffy-admin-orders.csv'
                  link.click()
                }}
                disabled={total === 0 || navigation.state !== 'idle'}
                title={
                  navigation.state !== 'idle' ? 'Wait for the current filters to finish applying.' : `Export all ${total} filtered orders`
                }
                className="inline-flex h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-brand-primary px-5 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                Export CSV
              </button>
            </div>
          </div>
        </div>
        <div className="overflow-x-auto p-4 md:p-5">
          <table className="w-full min-w-[1520px] table-fixed text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[10px] capitalize tracking-[0.12em] text-slate-500">
                <th className="w-40 px-4 py-3 font-semibold">{renderSortHeader('created', 'Created')}</th>
                <th className="w-36 px-4 py-3 font-semibold">{renderSortHeader('order', 'Order ID')}</th>
                <th className="w-40 px-4 py-3 font-semibold">{renderSortHeader('pickup', 'Pickup')}</th>
                <th className="w-40 px-4 py-3 font-semibold">{renderSortHeader('delivery', 'Delivery')}</th>
                <th className="w-48 px-4 py-3 font-semibold">{renderSortHeader('customer', 'Customer')}</th>
                <th className="w-36 px-4 py-3 font-semibold">{renderSortHeader('qaffy_id', 'Qaffy ID')}</th>
                <th className="w-36 px-4 py-3 font-semibold">{renderSortHeader('order_type', 'Order type')}</th>
                <th className="w-40 px-4 py-3 font-semibold">{renderSortHeader('location', 'Location')}</th>
                <th className="w-24 px-4 py-3 font-semibold">{renderSortHeader('items', 'Items')}</th>
                <th className="w-40 px-4 py-3 font-semibold">{renderSortHeader('payment', 'Payment')}</th>
                <th className="w-36 px-4 py-3 font-semibold">{renderSortHeader('status', 'Status')}</th>
                <th className="w-28 px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody>
              {isLoadingPage ? (
                <tr>
                  <td colSpan={12} className="px-4 py-12">
                    <div className="flex items-center justify-center gap-2 text-sm text-slate-500" role="status">
                      <LoaderCircle size={18} className="animate-spin text-brand-primary" />
                      Loading orders…
                    </div>
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-4 py-8 text-center text-sm text-slate-500">
                    No orders found.
                  </td>
                </tr>
              ) : (
                orders.map((order) => (
                  <tr key={order.id} className="border-b border-slate-100 align-top last:border-0">
                    <td className="px-4 py-4 text-sm text-slate-700">{formatDate(order.created_at)}</td>
                    <td className="px-4 py-4 text-sm font-semibold text-slate-700">{order.public_order_number}</td>
                    <td className="px-4 py-4 text-sm text-slate-700">{formatDate(order.picked_up_date)}</td>
                    <td className="px-4 py-4 text-sm text-slate-700">{formatDate(order.delivery_date)}</td>
                    <td className="px-4 py-4">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">{order.customer?.name ?? 'Customer'}</p>
                        <p className="truncate text-xs text-slate-500">{order.customer?.phone ?? 'Phone unavailable'}</p>
                      </div>
                    </td>
                    <td className="px-4 py-4 text-sm text-slate-700">{order.customer?.qaffy_id ?? 'Unavailable'}</td>
                    <td className="px-4 py-4 text-sm text-slate-700">{orderTypeLabels[order.order_type]}</td>
                    <td className="px-4 py-4 text-sm text-slate-700">{order.location?.name ?? 'Location pending'}</td>
                    <td className="px-4 py-4 text-sm text-slate-700">
                      {order.items.length > 0 ? getCustomerItemCount(order) : 'Not recorded'}
                    </td>
                    <td className="px-4 py-4 text-sm text-slate-700">{paymentStatusLabel(order)}</td>
                    <td className="px-4 py-4">
                      <span
                        className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-semibold capitalize tracking-[0.12em] ${statusStyles[order.status]}`}
                      >
                        {statusLabels[order.status]}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSearchParams((current) => {
                            const next = new URLSearchParams(current)
                            next.set('orderId', order.id)
                            return next
                          })
                        }}
                        className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
      <OrderFilterDrawer
        isOpen={isFilterOpen}
        onClose={() => setIsFilterOpen(false)}
        onApply={applyDraftFilters}
        onClear={clearDraftFilters}
        statusFilter={draftStatusFilter}
        setStatusFilter={setDraftStatusFilter}
        paymentFilter={draftPaymentFilter}
        setPaymentFilter={setDraftPaymentFilter}
        billingMode={draftBillingMode}
        setBillingMode={setDraftBillingMode}
        planFilter={draftPlanFilter}
        setPlanFilter={setDraftPlanFilter}
        planOptions={planOptions}
        dateType={draftDateType}
        setDateType={setDraftDateType}
        dateMode={draftDateMode}
        setDateMode={updateDraftDateMode}
        startDate={draftStartDate}
        setStartDate={(value) => {
          setDraftDateMode('custom')
          setDraftStartDate(value)
        }}
        endDate={draftEndDate}
        setEndDate={(value) => {
          setDraftDateMode('custom')
          setDraftEndDate(value)
        }}
      />
      {total > 0 && (
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-500">
            Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total.toLocaleString()} orders
          </p>
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <button
              type="button"
              onClick={() =>
                navigate(
                  buildSearch({ page: page - 1, query, statusFilter, paymentFilter, billingMode, planFilter, dateType, sortRules, dateMode, startDate, endDate }),
                )
              }
              disabled={page === 1 || isLoadingPage}
              className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft size={16} />
              Previous
            </button>
            <span className="whitespace-nowrap text-sm text-slate-600">
              Page {page} of {pageCount}
            </span>
            <button
              type="button"
              onClick={() =>
                navigate(
                  buildSearch({ page: page + 1, query, statusFilter, paymentFilter, billingMode, planFilter, dateType, sortRules, dateMode, startDate, endDate }),
                )
              }
              disabled={page === pageCount || isLoadingPage}
              className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}
      {selectedOrder && (
        <OrderDetails
          order={selectedOrder}
          backdatedSubscriptionId={backdatedSubscriptionId}
          onClose={() => {
            if (orderDetailsReturnPath) {
              navigate(orderDetailsReturnPath)
              return
            }
            setSearchParams((current) => {
              const next = new URLSearchParams(current)
              next.delete('orderId')
              next.delete('backdatedSubscriptionId')
              return next
            })
          }}
        />
      )}
    </div>
  )
}
