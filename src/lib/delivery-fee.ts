export const MAX_DELIVERY_FEE_AMOUNT = 99_999_999.99

export function getDeliveryFeeSnapshot(configuredAmount: number, hasActiveSubscription: boolean) {
  if (!Number.isFinite(configuredAmount) || configuredAmount < 0 || configuredAmount > MAX_DELIVERY_FEE_AMOUNT) {
    throw new Error('The configured delivery fee is invalid.')
  }
  if (hasActiveSubscription) return null
  return Math.round(configuredAmount * 100) / 100
}

export function addDeliveryFeeToInvoiceAmount(
  invoiceAmount: number,
  deliveryFeeAmount: number | string | null | undefined,
) {
  const fee = deliveryFeeAmount == null ? 0 : Number(deliveryFeeAmount)
  if (!Number.isFinite(invoiceAmount) || invoiceAmount < 0 || !Number.isFinite(fee) || fee < 0) {
    throw new Error('The invoice or delivery fee amount is invalid.')
  }
  return Math.round((invoiceAmount + fee) * 100) / 100
}

export function parseDeliveryFeeAmount(value: string) {
  const normalized = value.trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null
  const amount = Number(normalized)
  return Number.isFinite(amount) && amount <= MAX_DELIVERY_FEE_AMOUNT ? amount : null
}
