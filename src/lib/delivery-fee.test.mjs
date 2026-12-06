import assert from 'node:assert/strict'
import test from 'node:test'
import { addDeliveryFeeToInvoiceAmount, getDeliveryFeeSnapshot, parseDeliveryFeeAmount } from './delivery-fee.ts'

test('delivery fee snapshots are zero for active subscribers', () => {
  assert.equal(getDeliveryFeeSnapshot(1250, true), null)
})

test('one-time order snapshots preserve the configured amount, including zero', () => {
  assert.equal(getDeliveryFeeSnapshot(1250.5, false), 1250.5)
  assert.equal(getDeliveryFeeSnapshot(0, false), 0)
})

test('delivery fees are added to the invoice total independently of laundry charges', () => {
  assert.equal(addDeliveryFeeToInvoiceAmount(5500, 500), 6000)
  assert.equal(addDeliveryFeeToInvoiceAmount(5500, '500'), 6000)
  assert.equal(addDeliveryFeeToInvoiceAmount(5500, 0), 5500)
  assert.equal(addDeliveryFeeToInvoiceAmount(5500, null), 5500)
})

test('delivery fee setting accepts non-negative amounts with at most two decimals', () => {
  assert.equal(parseDeliveryFeeAmount('1250'), 1250)
  assert.equal(parseDeliveryFeeAmount('1250.50'), 1250.5)
  assert.equal(parseDeliveryFeeAmount('0'), 0)
  assert.equal(parseDeliveryFeeAmount('-1'), null)
  assert.equal(parseDeliveryFeeAmount('1.234'), null)
  assert.equal(parseDeliveryFeeAmount('1e3'), null)
  assert.equal(parseDeliveryFeeAmount('100000000'), null)
})

test('invalid configured delivery fees are rejected', () => {
  assert.throws(() => getDeliveryFeeSnapshot(-1, false), /configured delivery fee is invalid/i)
  assert.throws(() => getDeliveryFeeSnapshot(Number.NaN, false), /configured delivery fee is invalid/i)
  assert.throws(() => addDeliveryFeeToInvoiceAmount(-1, 500), /invoice or delivery fee amount is invalid/i)
  assert.throws(() => addDeliveryFeeToInvoiceAmount(5500, -1), /invoice or delivery fee amount is invalid/i)
})
