export const MAX_DELIVERY_FEE_AMOUNT = 99_999_999.99

export function getDeliveryFeeSnapshot(configuredAmount: number, hasActiveSubscription: boolean) {
  if (!Number.isFinite(configuredAmount) || configuredAmount < 0 || configuredAmount > MAX_DELIVERY_FEE_AMOUNT) {
    throw new Error('The configured delivery fee is invalid.')
  }
  if (hasActiveSubscription) return null
  return Math.round(configuredAmount * 100) / 100
}

export function parseDeliveryFeeAmount(value: string) {
  const normalized = value.trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null
  const amount = Number(normalized)
  return Number.isFinite(amount) && amount <= MAX_DELIVERY_FEE_AMOUNT ? amount : null
}
