import type { TransactionSql } from 'postgres'
import { calculateAvailableSubscriptionCreditBilling } from './subscription-credit-adjustment'
import { calculateSubscriptionBilling } from './subscription-billing'
import { calculateSubscriptionAllowance, getSubscriptionWeekStart } from './subscription-week'
import { generateFourDigitOtp } from './order-otp.server'

type CreditAdjustmentOrder = {
  id: string
  public_order_number: string
  customer_id: string
  created_date: string
  status: 'invoiced' | 'out_for_delivery'
  subscription_id: string | null
  subscription_allowance_subscription_id: string | null
  is_subscription_order: boolean
  delivery_otp: string | null
  delivery_fee_amount: number | string | null
  subscription_units_applied: number | null
  retroactive_subscription_id: string | null
  invoice_id: string
  invoice_amount: number | string
}

type CreditAdjustmentSubscription = {
  id: string
  status: string
  start_date: string
  end_date: string | null
  created_at: Date | string
  weekly_limit_snapshot: number
  semester_weeks_snapshot: number | null
  covers_wash_snapshot: boolean
  covers_iron_snapshot: boolean
  retroactive_allowance_units: number
  today: string
}

type CreditAdjustmentItem = {
  id: string
  category_name: string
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
}

export class SubscriptionCreditAdjustmentError extends Error {}

function roundCurrency(value: number) {
  return Math.round(value * 100) / 100
}

export async function applyAvailableSubscriptionCreditsToOrder(
  tx: TransactionSql,
  input: {
    orderId: string
    actor: { type: 'admin'; profileId: string } | { type: 'customer'; customerId: string }
    previewOnly?: boolean
    expectedPreview?: { credits: number; amountAfter: number }
  },
) {
  const [order] = await tx<CreditAdjustmentOrder[]>`
    select
      order_row.id,
      order_row.public_order_number,
      order_row.customer_id,
      (order_row.created_at at time zone 'Africa/Lagos')::date::text as created_date,
      order_row.status::text as status,
      order_row.subscription_id,
      order_row.subscription_allowance_subscription_id,
      order_row.is_subscription_order,
      order_row.delivery_otp,
      order_row.delivery_fee_amount,
      order_row.subscription_units_applied,
      order_row.retroactive_subscription_id,
      invoice.id as invoice_id,
      invoice.amount as invoice_amount
    from orders order_row
    join invoices invoice on invoice.order_id = order_row.id
    where order_row.id = ${input.orderId}::uuid
      and invoice.status = 'unpaid'
      and order_row.status in ('invoiced', 'out_for_delivery')
      and order_row.clothes_count_vendor is not null
      and order_row.is_subscription_order = true
      and order_row.subscription_id is not null
      and (
        ${input.actor.type === 'admin'}
        or order_row.customer_id = ${input.actor.type === 'customer' ? input.actor.customerId : null}::uuid
      )
      and not exists (
        select 1
        from order_items incomplete
        where incomplete.order_id = order_row.id
          and incomplete.confirmed_quantity is null
      )
    for update of order_row, invoice
  `
  if (!order) throw new SubscriptionCreditAdjustmentError('This order is not eligible for subscription credits.')
  if (order.retroactive_subscription_id) {
    throw new SubscriptionCreditAdjustmentError('Backdated credits have already been applied to this order.')
  }
  if (
    order.subscription_allowance_subscription_id &&
    order.subscription_allowance_subscription_id !== order.subscription_id
  ) {
    throw new SubscriptionCreditAdjustmentError('This order’s existing credits belong to a different subscription.')
  }
  if (Number(order.subscription_units_applied ?? 0) > 0) {
    throw new SubscriptionCreditAdjustmentError('Subscription credits have already been applied to this order.')
  }
  if (order.subscription_id === null) {
    throw new SubscriptionCreditAdjustmentError('This order has no saved subscription to apply.')
  }

  const [subscription] = await tx<CreditAdjustmentSubscription[]>`
    select
      id,
      status,
      start_date::text as start_date,
      end_date::text as end_date,
      created_at,
      weekly_limit_snapshot,
      semester_weeks_snapshot,
      covers_wash_snapshot,
      covers_iron_snapshot,
      retroactive_allowance_units,
      (now() at time zone 'Africa/Lagos')::date::text as today
    from subscriptions
    where id = ${order.subscription_id}::uuid
      and customer_id = ${order.customer_id}::uuid
    for update
  `
  if (!subscription) {
    throw new SubscriptionCreditAdjustmentError('The subscription linked to this order could not be found.')
  }
  if (
    subscription.status !== 'active' ||
    subscription.start_date > subscription.today ||
    (subscription.end_date !== null && subscription.end_date < subscription.today)
  ) {
    throw new SubscriptionCreditAdjustmentError('The linked subscription is not currently active.')
  }
  if (
    order.created_date < subscription.start_date ||
    (subscription.end_date !== null && order.created_date > subscription.end_date)
  ) {
    throw new SubscriptionCreditAdjustmentError('This order was created outside the linked subscription term.')
  }

  const items = await tx<CreditAdjustmentItem[]>`
    select
      item.id,
      coalesce(category.name, 'Laundry item') as category_name,
      item.quantity,
      item.confirmed_quantity,
      item.service::text as service,
      item.unit_price,
      item.subscription_units_snapshot,
      item.regular_wash_price_snapshot,
      item.regular_iron_price_snapshot,
      item.regular_wash_iron_price_snapshot,
      item.subscriber_wash_price_snapshot,
      item.subscriber_iron_price_snapshot,
      item.subscriber_wash_iron_price_snapshot
    from order_items item
    left join cloth_categories category on category.id = item.category_id
    where item.order_id = ${order.id}::uuid
    order by item.id
    for update of item
  `
  if (items.length === 0 || items.some((item) => item.confirmed_quantity === null)) {
    throw new SubscriptionCreditAdjustmentError('The vendor-confirmed item quantities are incomplete.')
  }

  const invalidItem = items.some((item) => {
    const units = Number(item.subscription_units_snapshot)
    const prices = [
      item.unit_price,
      item.regular_wash_price_snapshot,
      item.regular_iron_price_snapshot,
      item.regular_wash_iron_price_snapshot,
      item.subscriber_wash_price_snapshot,
      item.subscriber_iron_price_snapshot,
      item.subscriber_wash_iron_price_snapshot,
    ]
    return (
      !Number.isSafeInteger(units) ||
      units <= 0 ||
      !Number.isSafeInteger(item.confirmed_quantity) ||
      Number(item.confirmed_quantity) < 0 ||
      prices.some((price) => price === null || !Number.isFinite(Number(price)) || Number(price) < 0)
    )
  })
  if (invalidItem) {
    throw new SubscriptionCreditAdjustmentError('Saved item prices or credit weights are missing; credits cannot be applied safely.')
  }

  const [clock] = await tx<{ now: Date | string }[]>`select now() as now`
  const now = new Date(clock.now)
  const currentWeekStart = getSubscriptionWeekStart(now)
  const [usage] = await tx<{ used_units: number | string }[]>`
    select coalesce(
      sum(greatest(0, order_row.subscription_units_applied - coalesce(order_row.retroactive_units_applied, 0))),
      0
    )::int as used_units
    from orders order_row
    where order_row.customer_id = ${order.customer_id}::uuid
      and (
        order_row.is_subscription_order = true
        or order_row.subscription_allowance_subscription_id is not null
      )
      and order_row.subscription_units_applied is not null
      and order_row.clothes_count_vendor is not null
      and order_row.status <> 'cancelled'
      and order_row.id <> ${order.id}::uuid
      and (
        order_row.subscription_allowance_subscription_id = ${subscription.id}::uuid
        or (
          order_row.subscription_allowance_subscription_id is null
          and (
            order_row.subscription_id = ${subscription.id}::uuid
            or (
              order_row.subscription_id is not null
              and order_row.subscription_id <> ${subscription.id}::uuid
              and order_row.subscription_units_applied_at >= ${currentWeekStart}
            )
            or (
              order_row.subscription_id is null
              and (order_row.created_at at time zone 'Africa/Lagos')::date >= ${subscription.start_date}::date
              and (
                ${subscription.end_date}::date is null
                or (order_row.created_at at time zone 'Africa/Lagos')::date <= ${subscription.end_date}::date
              )
            )
          )
        )
      )
  `
  const allowance = calculateSubscriptionAllowance(
    {
      weeklyLimit: Number(subscription.weekly_limit_snapshot),
      semesterWeeks: subscription.semester_weeks_snapshot,
      startDate: subscription.start_date,
      startAt: subscription.created_at instanceof Date ? subscription.created_at.toISOString() : String(subscription.created_at),
      endDate: subscription.end_date,
      usedUnits: Number(usage?.used_units ?? 0),
      retroactiveUnits: Number(subscription.retroactive_allowance_units),
    },
    now,
  )
  const currentBalance = allowance.balance
  const billingItems = items.map((item) => ({
    id: item.id,
    service: item.service,
    quantity: Number(item.confirmed_quantity),
    unitsPerItem: Number(item.subscription_units_snapshot),
    regularPrice: Number(item.unit_price),
    regularWashPrice: Number(item.regular_wash_price_snapshot),
    regularIronPrice: Number(item.regular_iron_price_snapshot),
    subscriberWashPrice: Number(item.subscriber_wash_price_snapshot),
    subscriberIronPrice: Number(item.subscriber_iron_price_snapshot),
    subscriberWashIronPrice: Number(item.subscriber_wash_iron_price_snapshot),
  }))
  const coverage = {
    wash: subscription.covers_wash_snapshot,
    iron: subscription.covers_iron_snapshot,
  }
  const application = calculateAvailableSubscriptionCreditBilling({
    items: billingItems,
    coverage,
    currentBalance,
    deliveryFeeAmount: Number(order.delivery_fee_amount ?? 0),
  })
  const { billing, availableUnits, newlyAppliedUnits: additionalUnits, amount, paid } = application
  if (
    input.expectedPreview &&
    (input.expectedPreview.credits !== additionalUnits ||
      Math.round(input.expectedPreview.amountAfter * 100) !== Math.round(amount * 100))
  ) {
    throw new SubscriptionCreditAdjustmentError('Your invoice or available credits changed. Review the updated preview and try again.')
  }
  if (additionalUnits <= 0) {
    throw new SubscriptionCreditAdjustmentError(
      availableUnits > 0
        ? 'No additional available subscription credits cover this order.'
        : 'No currently available subscription credits can be applied.',
    )
  }

  const originalBilling = calculateSubscriptionBilling(
    billingItems.map((item, index) => ({ ...item, quantity: items[index].quantity })),
    coverage,
    availableUnits,
  )
  const deliveryOtp =
    !input.previewOnly && paid && !order.delivery_otp ? await generateFourDigitOtp(tx) : order.delivery_otp
  const mismatchItems = items
    .map((item, index) => ({
      itemId: item.id,
      category: item.category_name,
      service: item.service,
      originalQuantity: item.quantity,
      confirmedQuantity: Number(item.confirmed_quantity),
      difference: Number(item.confirmed_quantity) - item.quantity,
      unitPrice: Number(item.unit_price),
      extraAmount: Math.max(
        0,
        roundCurrency(billing.lines[index].totalAmount - originalBilling.lines[index].totalAmount),
      ),
    }))
    .filter((item) => item.difference !== 0)
  const billingBreakdown = {
    coveredUnits: billing.coveredUnits,
    subscriberAmount: roundCurrency(billing.subscriberAmount),
    regularAmount: roundCurrency(billing.regularAmount),
    items: billing.lines.map((line) => ({ itemId: line.id, creditsUsed: line.coveredUnits })),
  }
  const billedExtraAmount = Math.max(0, roundCurrency(billing.totalAmount - originalBilling.totalAmount))

  if (!input.previewOnly) {
    const [updatedOrder] = await tx`
      update orders
      set subscription_units_applied = ${billing.coveredUnits},
          subscription_units_applied_at = now(),
          subscription_allowance_subscription_id = ${subscription.id},
          billed_extra_amount = ${billedExtraAmount},
          status = case when ${paid} and status <> 'out_for_delivery' then 'paid' else status end,
          delivery_otp = case when ${paid} then ${deliveryOtp} else delivery_otp end
      where id = ${order.id}::uuid
        and subscription_units_applied is not distinct from ${order.subscription_units_applied}
      returning id
    `
    if (!updatedOrder) throw new SubscriptionCreditAdjustmentError('This order changed while credits were being applied. Refresh and try again.')

    const [updatedInvoice] = await tx`
      update invoices
      set amount = ${amount},
          status = case when ${paid} then 'paid'::public.invoice_status else 'unpaid'::public.invoice_status end,
          payment_method = case when ${paid} then 'subscription_units' else null end,
          paid_at = case when ${paid} then now() else null end,
          billing_breakdown = ${tx.json(billingBreakdown)}::jsonb
      where id = ${order.invoice_id}::uuid
        and status = 'unpaid'
      returning id
    `
    if (!updatedInvoice) throw new SubscriptionCreditAdjustmentError('The invoice changed while credits were being applied. Refresh and try again.')

    await tx`
      update mismatches
      set details = ${tx.json(mismatchItems)}::jsonb
      where order_id = ${order.id}::uuid
    `

    if (input.actor.type === 'admin') {
      await tx`
        insert into admin_audit_events (admin_profile_id, action, entity_type, entity_id, metadata)
        values (
          ${input.actor.profileId}::uuid,
          'admin_subscription_credits_applied',
          'order',
          ${order.id}::uuid,
          ${tx.json({
            subscriptionId: subscription.id,
            invoiceId: order.invoice_id,
            amountBefore: Number(order.invoice_amount),
            amountAfter: amount,
            previouslyAppliedUnits: 0,
            totalAppliedUnits: billing.coveredUnits,
            newlyAppliedUnits: additionalUnits,
          })}
        )
      `
    }
  }

  return {
    orderId: order.id,
    customerId: order.customer_id,
    publicOrderNumber: order.public_order_number,
    invoiceId: order.invoice_id,
    subscriptionId: subscription.id,
    amount,
    amountBefore: Number(order.invoice_amount),
    paid,
    newlyAppliedUnits: additionalUnits,
    totalAppliedUnits: billing.coveredUnits,
  }
}
