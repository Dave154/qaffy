import { calculateSubscriptionBilling, type SubscriptionBillingItem, type SubscriptionCoverage } from './subscription-billing.ts'

export function calculateAvailableSubscriptionCreditBilling(input: {
  items: readonly SubscriptionBillingItem[]
  coverage: SubscriptionCoverage
  currentBalance: number
  deliveryFeeAmount?: number
}) {
  const availableUnits = Math.max(0, Math.floor(input.currentBalance))
  const billing = calculateSubscriptionBilling(input.items, input.coverage, availableUnits)
  const amount = Math.round((billing.totalAmount + (input.deliveryFeeAmount ?? 0)) * 100) / 100

  return {
    billing,
    availableUnits,
    newlyAppliedUnits: billing.coveredUnits,
    amount,
    paid: amount === 0,
  }
}
