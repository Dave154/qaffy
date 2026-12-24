import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useFetcher, useRevalidator } from 'react-router'
import { ChevronDown, LoaderCircle, Minus, Plus, Trash2 } from 'lucide-react'
import type { CustomerOrder, OrderLine, PickupLocationOption } from '../customer-store'
import { useCustomerStore } from '../customer-store-hook'
import { supabase } from '../../../lib/supabase.client'
import BubblyBackground from '../../../components/BubblyBackground'
import CopyableOrderId from '../../../components/CopyableOrderId'
import ProtectedOtp from '../../../components/ProtectedOtp'
import DeliveryOtpStatus from '../../../components/DeliveryOtpStatus'
import { toast } from '../../../lib/toast'
import { calculateSubscriptionBilling, type SubscriptionBillingItem } from '../../../lib/subscription-billing'
import { addOrIncrementOrderLine } from '../../../lib/order-lines'
import {
  getMixedServiceGroups,
  hasMinimumMixedServiceInstructions,
  MIN_MIXED_SERVICE_INSTRUCTION_LENGTH,
} from '../../../lib/mixed-service-orders'

type Category = {
  id: string
  name: string
  isMain: boolean
  subscriptionUnits: number
  rates: Record<string, number>
  subscriberRates: Record<string, number>
  description: string
}

const services = [
  { name: 'Wash', description: 'Clean and fold' },
  { name: 'Iron', description: 'Pressed and ready' },
  { name: 'Wash + Iron', description: 'Clean, pressed and folded' },
]

function getDefaultService(plan: { covers_wash: boolean; covers_iron: boolean } | null) {
  if (!plan || (plan.covers_wash && plan.covers_iron)) return services[2]
  return plan.covers_wash ? services[0] : services[1]
}

type NewOrderProps = { onClose: () => void; order?: CustomerOrder }
type SubscriptionCreditActionData = {
  ok: boolean
  intent?: string
  orderId?: string
  creditsToApply?: number
  amountBefore?: number
  amountAfter?: number
  paid?: boolean
  amount?: number
  creditsApplied?: number
  message?: string
}

const parsePositiveQuantity = (value: string) => {
  if (!/^\d+$/.test(value)) return null
  const quantity = Number(value)
  return Number.isSafeInteger(quantity) && quantity > 0 ? quantity : null
}

const getOrderLineKey = (item: Pick<OrderLine, 'category' | 'service'>) => `${item.category}\u0000${item.service}`

export default function NewOrder({ onClose, order }: NewOrderProps) {
  const {
    activePlan,
    activeSubscriptionId,
    deliveryFeeAmount: configuredDeliveryFeeAmount,
    dataLoadError,
    invoices,
    removeOptimisticOrder,
    pickupLocations,
    pickupLocationsCatalogLoaded,
    preferredPickupLocationId,
    preferredPickupLocationName,
    subscription,
    subscriptionAvailableUnits,
    subscriptionBorrowableUnits,
    subscriptionBorrowedUnits,
    subscriptionNextBalanceAfterCredit,
    isSubscriptionAllowanceLoading,
    subscriptionAllowanceError,
    retrySubscriptionAllowance,
  } = useCustomerStore()
  const [categories, setCategories] = useState<Category[]>([])
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'empty' | 'error'>(order ? 'ready' : 'loading')
  const [catalogError, setCatalogError] = useState('')
  const [category, setCategory] = useState<Category | null>(null)
  const [service, setService] = useState(() => getDefaultService(activePlan))
  const [quantity, setQuantity] = useState(1)
  const [quantityInput, setQuantityInput] = useState<string | null>(null)
  const [items, setItems] = useState<OrderLine[]>([])
  const [itemsError, setItemsError] = useState('')
  const [borrowConsentKey, setBorrowConsentKey] = useState<string | null>(null)
  const [borrowConsentError, setBorrowConsentError] = useState('')
  const itemsSectionRef = useRef<HTMLElement | null>(null)
  const [itemQuantityInputs, setItemQuantityInputs] = useState<Record<string, string>>({})
  const [pickupLocation, setPickupLocation] = useState(preferredPickupLocationName ?? '')
  const [availablePickupLocations, setAvailablePickupLocations] = useState<PickupLocationOption[]>(pickupLocations)
  const [pickupLocationsLoading, setPickupLocationsLoading] = useState(!pickupLocationsCatalogLoaded)
  const [pickupLocationsLoadError, setPickupLocationsLoadError] = useState('')
  const [editPickupLocationId, setEditPickupLocationId] = useState(order?.pickupLocationId ?? '')
  const [isEditing, setIsEditing] = useState(false)
  const [notes, setNotes] = useState('')
  const [notesError, setNotesError] = useState('')
  const [pickupLocationError, setPickupLocationError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [dismissedSubscriptionCreditPreview, setDismissedSubscriptionCreditPreview] =
    useState<SubscriptionCreditActionData | null>(null)
  const { revalidate } = useRevalidator()
  const createFetcher = useFetcher<{ ok: boolean; intent?: string; orderId?: string; message?: string }>()
  const handledCreateResponse = useRef<typeof createFetcher.data>(null)
  const editFetcher = useFetcher<{ ok: boolean; intent?: string; orderId?: string; message?: string }>()
  const handledEditResponse = useRef<typeof editFetcher.data>(null)
  const invoicePaymentFetcher = useFetcher<{ ok: boolean; message?: string }>()
  const subscriptionCreditsFetcher = useFetcher<SubscriptionCreditActionData>()
  const handledSubscriptionCreditsResponse = useRef<SubscriptionCreditActionData | null>(null)
  const cancelFetcher = useFetcher<{ ok: boolean; orderId?: string; message?: string }>()
  const handledCancelResponse = useRef<typeof cancelFetcher.data>(null)
  const isReadOnly = Boolean(order && !isEditing)
  const canEditOrder = Boolean(order && order.status === 'Awaiting pickup' && !order.pickedUp)
  const preferredLocation = availablePickupLocations.find((location) => location.id === preferredPickupLocationId)
  const hasAvailablePreferredLocation = Boolean(preferredPickupLocationId && preferredLocation)
  const payableInvoice = order
    ? invoices.find((invoice) => invoice.orderId === order.id && invoice.status === 'Awaiting payment')
    : undefined
  const canApplySubscriptionCredits = Boolean(
    order &&
      payableInvoice &&
      order.isSubscriptionOrder &&
      order.subscriptionId &&
      order.subscriptionId === activeSubscriptionId &&
      order.vendorConfirmed &&
      order.paymentStatus === 'Pending' &&
      (order.subscriptionUnitsApplied ?? 0) === 0 &&
      !order.retroactiveSubscriptionId &&
      order.status !== 'Delivered' &&
      (subscriptionAvailableUnits ?? 0) > 0,
  )
  const subscriptionCreditResponse =
    subscriptionCreditsFetcher.data?.orderId === order?.id ? subscriptionCreditsFetcher.data : null
  const subscriptionCreditPreview =
    subscriptionCreditResponse?.intent === 'preview-subscription-credits' &&
    subscriptionCreditResponse.ok &&
    subscriptionCreditResponse !== dismissedSubscriptionCreditPreview &&
    typeof subscriptionCreditResponse.creditsToApply === 'number' &&
    typeof subscriptionCreditResponse.amountBefore === 'number' &&
    typeof subscriptionCreditResponse.amountAfter === 'number'
      ? {
          orderId: subscriptionCreditResponse.orderId ?? '',
          credits: subscriptionCreditResponse.creditsToApply,
          amountBefore: subscriptionCreditResponse.amountBefore,
          amountAfter: subscriptionCreditResponse.amountAfter,
        }
      : null
  const subscriptionCreditError =
    subscriptionCreditsFetcher.state === 'idle' &&
    subscriptionCreditResponse &&
    !subscriptionCreditResponse.ok &&
    (subscriptionCreditResponse.intent === 'preview-subscription-credits' ||
      subscriptionCreditResponse.intent === 'apply-subscription-credits')
      ? subscriptionCreditResponse.message ?? 'Subscription credits could not be applied.'
      : ''

  useEffect(() => {
    const result = subscriptionCreditsFetcher.data
    if (
      subscriptionCreditsFetcher.state !== 'idle' ||
      !result ||
      handledSubscriptionCreditsResponse.current === result
    ) {
      return
    }
    if (result.orderId && result.orderId !== order?.id) return
    handledSubscriptionCreditsResponse.current = result
    if (result.intent !== 'apply-subscription-credits') return
    if (!result.ok) {
      return
    }
    const creditsApplied = result.creditsApplied ?? 0
    toast.success(
      result.paid
        ? `${creditsApplied} subscription credits applied. Invoice paid.`
        : `${creditsApplied} subscription credits applied. ₦${(result.amount ?? 0).toLocaleString()} remains due.`,
    )
    revalidate()
  }, [subscriptionCreditsFetcher.data, subscriptionCreditsFetcher.state, revalidate, order?.id])

  useEffect(() => {
    if (isReadOnly) return
    let cancelled = false
    const loadCatalog = async () => {
      if (!supabase) {
        setCatalogError('Laundry services are unavailable right now.')
        setCatalogState('error')
        return
      }
      const { data: categoryRows, error: categoryError } = await supabase
        .from('cloth_categories')
        .select('id, name, active, is_main')
        .eq('active', true)
        .order('name')
      if (categoryError) {
        if (!cancelled) {
          setCatalogError('Laundry categories could not be loaded. Please try again.')
          setCatalogState('error')
        }
        return
      }
      const categoryIds = (categoryRows ?? []).map((row) => row.id)
      const { data: rateRows, error: rateError } =
        categoryIds.length > 0
          ? await supabase
              .from('cloth_category_rates')
              .select(
                'category_id, wash_price, iron_price, wash_iron_price, subscriber_wash_price, subscriber_iron_price, subscriber_wash_iron_price, subscription_units',
              )
              .in('category_id', categoryIds)
          : { data: [], error: null }
      if (rateError) {
        if (!cancelled) {
          setCatalogError('Laundry prices could not be loaded. Please try again.')
          setCatalogState('error')
        }
        return
      }
      const ratesByCategory = new Map((rateRows ?? []).map((row) => [row.category_id, row]))
      const liveCategories = (categoryRows ?? [])
        .flatMap((row) => {
          const rate = ratesByCategory.get(row.id)
          if (!rate) return []
          return [
            {
              id: row.id,
              name: row.name,
              isMain: Boolean(row.is_main),
              subscriptionUnits: Number(rate.subscription_units),
              rates: { Wash: Number(rate.wash_price), Iron: Number(rate.iron_price), 'Wash + Iron': Number(rate.wash_iron_price) },
              subscriberRates: {
                Wash: Number(rate.subscriber_wash_price),
                Iron: Number(rate.subscriber_iron_price),
                'Wash + Iron': Number(rate.subscriber_wash_iron_price),
              },
              description: 'Live pricing and subscription units from Qaffy rates.',
            },
          ]
        })
        .filter((row) => row.subscriptionUnits > 0 && Object.values(row.rates).every((price) => price > 0))
      if (!cancelled) {
        setCategories(liveCategories)
        setCategory(liveCategories.find((item) => item.isMain) ?? liveCategories[0] ?? null)
        setCatalogState(liveCategories.length > 0 ? 'ready' : 'empty')
      }
    }
    void loadCatalog()
    return () => {
      cancelled = true
    }
  }, [isReadOnly])

  useEffect(() => {
    if (pickupLocationsCatalogLoaded) return
    let cancelled = false
    const loadPickupLocations = async () => {
      if (!supabase) {
        setPickupLocationsLoadError('Pickup locations are unavailable right now.')
        setPickupLocationsLoading(false)
        return
      }
      const { data: locations, error } = await supabase
        .from('pickup_locations')
        .select('id, name, address')
        .eq('active', true)
        .order('name')
      if (cancelled) return
      if (error) {
        setPickupLocationsLoadError('Pickup locations could not be loaded. Please try again.')
        setPickupLocationsLoading(false)
        return
      }
      const loadedLocations = (locations ?? []) as PickupLocationOption[]
      setAvailablePickupLocations(loadedLocations)
      setPickupLocationsLoading(false)
      setPickupLocationsLoadError('')
      const preferredLocation = loadedLocations.find((location) => location.id === preferredPickupLocationId)
      setPickupLocation(preferredLocation?.name ?? '')
    }
    void loadPickupLocations()
    return () => {
      cancelled = true
    }
  }, [pickupLocationsCatalogLoaded, preferredPickupLocationId])

  useEffect(() => {
    const result = createFetcher.data
    if (createFetcher.state !== 'idle' || !result || handledCreateResponse.current === result) return
    handledCreateResponse.current = result
    setIsSaving(false)

    if (result.ok) {
      onClose()
      return
    }

    toast.error(result.message ?? 'Order could not be saved. Please try again.')
  }, [createFetcher.data, createFetcher.state, onClose])

  useEffect(() => {
    const result = cancelFetcher.data
    if (cancelFetcher.state !== 'idle' || !result || handledCancelResponse.current === result) return
    handledCancelResponse.current = result

    if (result.ok) {
      toast.success('Order cancelled.')
      if (result.orderId) removeOptimisticOrder(result.orderId)
      onClose()
      return
    }

    toast.error(result.message ?? 'The order could not be cancelled.')
  }, [cancelFetcher.data, cancelFetcher.state, onClose, removeOptimisticOrder])

  useEffect(() => {
    const result = editFetcher.data
    if (editFetcher.state !== 'idle' || !result || result.intent !== 'update-order' || handledEditResponse.current === result) return
    handledEditResponse.current = result

    if (result.ok) {
      toast.success('Order updated.')
      onClose()
      return
    }

    toast.error(result.message ?? 'The order could not be updated.')
  }, [editFetcher.data, editFetcher.state, onClose])

  const draftLine: OrderLine | null = category
    ? {
        categoryId: category.id,
        category: category.name,
        service: service.name,
        quantity,
        unitPrice: category.rates[service.name],
        subscriptionUnits: category.subscriptionUnits,
      }
    : null
  const displayItems = isReadOnly
    ? (order?.lines ?? [
          {
            category: order?.service ?? '',
            service: order?.service ?? '',
            quantity: order?.items ?? 0,
            unitPrice: order?.items ? (order?.total ?? 0) / order.items : (order?.total ?? 0),
          },
        ])
    : items
  const mixedServiceGroups = getMixedServiceGroups(displayItems)
  const total = isReadOnly ? order?.total ?? 0 : items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
  const feeQuote = order ? order.deliveryFeeAmount : activePlan ? null : configuredDeliveryFeeAmount
  const showDeliveryFee = order ? order.deliveryFeeAmount !== null : !activePlan
  const estimatedTotal = total + (feeQuote ?? 0)
  const itemCount = isReadOnly
    ? displayItems.reduce((sum, item) => sum + item.quantity, 0)
    : items.reduce((sum, item) => sum + item.quantity, 0)
  const totalSubscriptionUnits = items.reduce((sum, item) => sum + item.quantity * (item.subscriptionUnits ?? 1), 0)
  const availableCategories = categories
  const subscriptionBillingPreviews = useMemo(() => {
    if (!activePlan || order || isSubscriptionAllowanceLoading || subscriptionAllowanceError) return null
    const billingItems = items.map<SubscriptionBillingItem>((item, index) => {
        const categoryRow = categories.find((candidate) => candidate.name.trim().toLowerCase() === item.category.trim().toLowerCase())
        const regularWashPrice = categoryRow?.rates.Wash ?? item.unitPrice
        const regularIronPrice = categoryRow?.rates.Iron ?? item.unitPrice
        return {
          id: `${item.category}:${item.service}:${index}`,
          service: item.service === 'Wash + Iron' ? 'wash_iron' : item.service === 'Iron' ? 'iron' : 'wash',
          quantity: item.quantity,
          unitsPerItem: item.subscriptionUnits ?? 1,
          regularPrice: item.unitPrice,
          regularWashPrice,
          regularIronPrice,
          subscriberWashPrice: categoryRow?.subscriberRates.Wash ?? regularWashPrice,
          subscriberIronPrice: categoryRow?.subscriberRates.Iron ?? regularIronPrice,
          subscriberWashIronPrice: categoryRow?.subscriberRates['Wash + Iron'] ?? item.unitPrice,
        }
      })
    const coverage = { wash: activePlan.covers_wash, iron: activePlan.covers_iron }
    const availableUnits = Math.max(0, subscriptionAvailableUnits ?? 0)
    const regularAllowancePreview = calculateSubscriptionBilling(billingItems, coverage, availableUnits)
    const borrowAllowancePreview = calculateSubscriptionBilling(
      billingItems,
      coverage,
      availableUnits + subscriptionBorrowableUnits,
    )
    return {
      regularAllowancePreview,
      borrowAllowancePreview,
      borrowUnitsNeeded: Math.max(0, borrowAllowancePreview.coveredUnits - regularAllowancePreview.coveredUnits),
    }
  }, [
    activePlan,
    categories,
    items,
    isSubscriptionAllowanceLoading,
    order,
    subscriptionAllowanceError,
    subscriptionAvailableUnits,
    subscriptionBorrowableUnits,
  ])
  const borrowEstimateKey = JSON.stringify({
    items: items.map((item) => [item.category, item.service, item.quantity, item.subscriptionUnits]),
    availableUnits: subscriptionAvailableUnits,
    borrowableUnits: subscriptionBorrowableUnits,
    borrowUnitsNeeded: subscriptionBillingPreviews?.borrowUnitsNeeded ?? 0,
  })
  const hasBorrowConsent = borrowConsentKey === borrowEstimateKey
  const subscriptionBillingPreview =
    hasBorrowConsent && subscriptionBillingPreviews?.borrowUnitsNeeded
      ? subscriptionBillingPreviews.borrowAllowancePreview
      : subscriptionBillingPreviews?.regularAllowancePreview
  const pickupDetailsFields = (
    <>
      <label>
        <span className="mb-1.5 block text-sm font-medium text-slate-600">
          {mixedServiceGroups.length > 0 ? 'Mixed order instructions' : 'Pickup instructions'}
          {!isReadOnly &&
            (mixedServiceGroups.length > 0 ? (
              <span className="text-rose-600"> *</span>
            ) : (
              <span className="font-normal text-slate-400"> (optional)</span>
            ))}
        </span>
        <textarea
          rows={3}
          maxLength={2000}
          placeholder={
            mixedServiceGroups.length > 0
              ? 'Kindly specify which are for washing and which are for washing and ironing'
              : 'Separate whites, handle silk carefully...'
          }
          value={isReadOnly ? order?.notes ?? '' : notes}
          onChange={(event) => {
            setNotes(event.target.value)
            setNotesError('')
          }}
          readOnly={isReadOnly}
          minLength={mixedServiceGroups.length > 0 ? MIN_MIXED_SERVICE_INSTRUCTION_LENGTH : undefined}
          required={!isReadOnly && mixedServiceGroups.length > 0}
          aria-invalid={Boolean(notesError)}
          aria-describedby={notesError ? 'pickup-instructions-error' : undefined}
          className={`w-full resize-none rounded-2xl border bg-white px-3 py-3 text-base text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-focus read-only:cursor-default read-only:bg-slate-50 ${
            notesError ? 'border-rose-500 focus:border-rose-500' : 'border-slate-200 focus:border-brand-primary'
          }`}
        />
        {mixedServiceGroups.length > 0 && !isReadOnly && notes.trim().length < MIN_MIXED_SERVICE_INSTRUCTION_LENGTH && (
          <span className="mt-1 block text-right text-xs text-slate-500" aria-live="polite">
            {notes.trim().length}/{MIN_MIXED_SERVICE_INSTRUCTION_LENGTH} characters required
          </span>
        )}
        {notesError && (
          <span id="pickup-instructions-error" className="mt-1.5 block text-sm text-rose-600" role="alert">
            {notesError}
          </span>
        )}
      </label>
      {(!hasAvailablePreferredLocation || isReadOnly || isEditing) && (
        <label className="mt-4 block">
          <span className="mb-1.5 block text-sm font-medium text-slate-600">
            Pickup location <span className="text-rose-600">*</span>
          </span>
          <select
            value={isEditing ? editPickupLocationId : order ? (order.pickupLocationId ?? '') : pickupLocation}
            onChange={(event) => {
              if (isEditing) setEditPickupLocationId(event.target.value)
              else setPickupLocation(event.target.value)
              setPickupLocationError('')
            }}
            disabled={isReadOnly || pickupLocationsLoading}
            required={!isReadOnly}
            aria-invalid={Boolean(pickupLocationError)}
            className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-3 text-base text-slate-900 focus:border-brand-primary focus:ring-2 focus:ring-brand-focus disabled:cursor-default disabled:bg-slate-50 disabled:opacity-100"
          >
            {!order && <option value="">Select a pickup location</option>}
            {availablePickupLocations.map((location) => (
              <option key={location.id} value={order ? location.id : location.name}>
                {location.name}
                {location.address ? ` (${location.address})` : ''}
              </option>
            ))}
            {order &&
              order.pickupLocationId &&
              !availablePickupLocations.some((location) => location.id === order.pickupLocationId) && (
                <option value={order.pickupLocationId}>{order.pickupLocation} (current)</option>
            )}
          </select>
          {pickupLocationsLoading && (
            <span className="mt-1.5 block text-xs text-slate-500" role="status">
              Loading pickup locations...
            </span>
          )}
          {pickupLocationsLoadError && (
            <span className="mt-1.5 block text-sm text-rose-600" role="alert">
              {pickupLocationsLoadError}
            </span>
          )}
          {pickupLocationError && (
            <span className="mt-1.5 block text-sm text-rose-600" role="alert">
              {pickupLocationError}
            </span>
          )}
        </label>
      )}
      {hasAvailablePreferredLocation && !isReadOnly && !isEditing && !order && (
        <p className="mt-4 rounded-2xl bg-brand-soft p-3 text-sm text-brand-strong">
          Pickup location <span className="text-rose-600">*</span>: {preferredLocation?.name}
        </p>
      )}
    </>
  )
  const addItem = () => {
    if (!draftLine) return
    setItems((currentItems) => addOrIncrementOrderLine(currentItems, draftLine))
    setItemsError('')
    setBorrowConsentError('')
    setCategory(category)
    setQuantity(1)
    setQuantityInput(null)
  }

  const startEditingOrder = () => {
    if (!order || !canEditOrder) return
    setCatalogState('loading')
    setItems(order.lines?.map((item) => ({ ...item })) ?? [])
    setNotes(order.notes)
    setEditPickupLocationId(order.pickupLocationId ?? '')
    setItemsError('')
    setNotesError('')
    setPickupLocationError('')
    setBorrowConsentError('')
    setIsEditing(true)
  }

  const handleSaveOrderEdit = () => {
    if (!order || !canEditOrder) return
    if (items.length === 0) {
      setItemsError('Please keep at least one item in the order.')
      itemsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    if (items.some((item) => !item.categoryId || !parsePositiveQuantity(String(item.quantity)))) {
      setItemsError('Check that each item has a valid category and quantity.')
      return
    }
    setItemsError('')
    if (getMixedServiceGroups(items).length > 0 && !hasMinimumMixedServiceInstructions(notes)) {
      setNotesError(
        `Please provide at least ${MIN_MIXED_SERVICE_INSTRUCTION_LENGTH} characters explaining which items are for each service.`,
      )
      return
    }
    setNotesError('')
    if (!editPickupLocationId) {
      setPickupLocationError('Please select a pickup location before saving.')
      return
    }
    setPickupLocationError('')
    editFetcher.submit(
      {
        intent: 'update-order',
        orderId: order.id,
        pickupLocationId: editPickupLocationId,
        notes,
        items: JSON.stringify(
          items.map((item) => ({
            itemId: item.itemId,
            categoryId: item.categoryId,
            service: item.service === 'Wash + Iron' ? 'wash_iron' : item.service === 'Iron' ? 'iron' : 'wash',
            quantity: item.quantity,
          })),
        ),
      },
      { method: 'post', action: '/orders' },
    )
  }

  const handleCreateOrder = () => {
    if (isSubscriptionAllowanceLoading) {
      setItemsError('Please wait for your subscription allowance to load.')
      return
    }
    if (subscriptionAllowanceError) {
      setItemsError('Reload your subscription allowance before placing this order.')
      return
    }
    if (items.length === 0) {
      setItemsError('Please add at least one item before continuing to pickup details.')
      itemsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    setItemsError('')
    if (subscriptionBillingPreviews && subscriptionBillingPreviews.borrowUnitsNeeded > 0 && !hasBorrowConsent) {
      setBorrowConsentError('Please confirm whether you agree to borrow the displayed units from next week.')
      return
    }
    setBorrowConsentError('')
    if (mixedServiceGroups.length > 0 && !hasMinimumMixedServiceInstructions(notes)) {
      setNotesError(
        `Please provide at least ${MIN_MIXED_SERVICE_INSTRUCTION_LENGTH} characters explaining which items are for each service.`,
      )
      return
    }
    setNotesError('')
    if (!pickupLocation) {
      setPickupLocationError('Please select a pickup location before continuing.')
      return
    }
    const selectedLocation = availablePickupLocations.find((location) => location.name === pickupLocation)
    if (!selectedLocation) {
      setPickupLocationError('Select an available pickup location before continuing.')
      return
    }
    setPickupLocationError('')
    if (items.some((item) => !item.categoryId)) {
      setItemsError('One or more selected categories are no longer available. Please refresh the order form.')
      return
    }
    if (!order && !activePlan && configuredDeliveryFeeAmount === null) return
    setIsSaving(true)
    createFetcher.submit(
      {
        intent: 'create-order',
        pickupLocationId: selectedLocation.id,
        notes,
        subscriptionBorrowConsentUnits: String(
          subscriptionBillingPreviews && hasBorrowConsent ? subscriptionBillingPreviews.borrowUnitsNeeded : 0,
        ),
        expectedDeliveryFeeAmount:
          !activePlan && configuredDeliveryFeeAmount !== null ? String(configuredDeliveryFeeAmount) : '',
        items: JSON.stringify(
          items.map((item) => ({
            categoryId: item.categoryId,
            service: item.service === 'Wash + Iron' ? 'wash_iron' : item.service === 'Iron' ? 'iron' : 'wash',
            quantity: item.quantity,
          })),
        ),
      },
      { method: 'post', action: '/orders' },
    )
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-4"
      role="presentation"
      onMouseDown={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-order-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="relative max-h-[94vh] w-full overflow-y-auto rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl sm:max-w-3xl sm:p-8"
      >
        <BubblyBackground contained centered count={4} scale={7} opacity={0.38} color="var(--color-brand-primary)" />
        <header className="flex items-start justify-between gap-4">
          <div>
            <h2 id="new-order-title" className="text-2xl font-bold tracking-tight text-[#121212]">
              {isEditing ? 'Edit order' : isReadOnly ? 'Order details' : 'Create an order'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-500">
              {order ? (
                <>
                  <CopyableOrderId id={order?.publicOrderNumber ?? ''} /> · {order?.status}
                </>
              ) : (
                'Add each type of item and choose how you want it cared for.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={order ? 'Close order details' : 'Close new order'}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-slate-200 bg-white text-xl text-slate-400 shadow-sm transition hover:border-slate-300 hover:text-slate-600 hover:shadow-md"
          >
            ×
          </button>
        </header>

        {subscription && isSubscriptionAllowanceLoading && (
          <p role="status" className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
            Loading your subscription allowance before calculating this order...
          </p>
        )}
        {subscription && subscriptionAllowanceError && (
          <p role="alert" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Your subscription allowance could not be loaded.{' '}
            <button type="button" onClick={retrySubscriptionAllowance} className="font-semibold underline">
              Retry
            </button>
          </p>
        )}

        <section
          ref={itemsSectionRef}
          className={`mt-6 rounded-2xl border p-4 shadow-sm transition-colors sm:p-5 ${
            itemsError ? 'border-rose-300' : 'border-slate-200'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-slate-900">{isReadOnly ? 'Laundry items' : 'Add laundry items'}</h3>
              <p className="mt-1 text-sm text-slate-500">
                {isReadOnly
                  ? 'The items and service details for this order.'
                  : 'Choose a category, service and quantity. Add another row for more items.'}
              </p>
            </div>
            <span className="shrink-0 whitespace-nowrap rounded-full bg-brand-soft px-2.5 py-1 text-xs font-medium text-brand-primary">
              {displayItems.length} item type{displayItems.length === 1 ? '' : 's'}
            </span>
          </div>
          {!isReadOnly && catalogState === 'loading' && (
            <p className="mt-4 rounded-2xl bg-slate-50 p-4 text-sm text-slate-500">Loading live laundry services...</p>
          )}
          {!isReadOnly && catalogState === 'error' && (
            <p className="mt-4 rounded-2xl bg-rose-50 p-4 text-sm text-rose-700">{catalogError}</p>
          )}
          {!isReadOnly && catalogState === 'empty' && (
            <p className="mt-4 rounded-2xl bg-amber-50 p-4 text-sm text-amber-700">No laundry services are available right now.</p>
          )}
          {!isReadOnly && catalogState === 'ready' && availableCategories.length > 0 && (
            <div className="mt-4 grid gap-3 sm:grid-cols-[1.2fr_1fr_120px]">
              <label>
                <span className="mb-1.5 block text-sm font-medium text-slate-600">Category</span>
                <select
                  value={category?.name ?? availableCategories[0].name}
                  onChange={(event) => setCategory(availableCategories.find((item) => item.name === event.target.value) ?? null)}
                  className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-3 text-sm text-slate-900 focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
                >
                  {availableCategories.map((item) => (
                    <option key={item.id} value={item.name}>
                      {item.name} ·{' '}
                      {subscription
                        ? `${item.subscriptionUnits} unit${item.subscriptionUnits === 1 ? '' : 's'}`
                        : `₦${item.rates[service.name].toLocaleString()}`}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="mb-1.5 block text-sm font-medium text-slate-600">Service</span>
                <select
                  value={service.name}
                  onChange={(event) => setService(services.find((item) => item.name === event.target.value) ?? services[0])}
                  className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-3 text-sm text-slate-900 focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
                >
                  {services.map((item) => (
                    <option key={item.name} value={item.name}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="mb-1.5 block text-sm font-medium text-slate-600">Quantity</span>
                <div className="flex h-[46px] items-center justify-between rounded-2xl border border-slate-200 px-2">
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    onClick={() => {
                      setQuantity((value) => Math.max(1, value - 1))
                      setQuantityInput(null)
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-2xl text-slate-500 hover:bg-slate-50"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    inputMode="numeric"
                    aria-label="Quantity"
                    value={quantityInput ?? quantity}
                    onChange={(event) => {
                      const value = event.target.value
                      setQuantityInput(value)
                      const parsedQuantity = parsePositiveQuantity(value)
                      if (parsedQuantity !== null) setQuantity(parsedQuantity)
                    }}
                    onBlur={() => {
                      setQuantityInput(null)
                    }}
                    className="w-14 border-0 bg-transparent text-center font-semibold text-slate-900 outline-none focus:ring-0"
                  />
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    onClick={() => {
                      setQuantity((value) => value + 1)
                      setQuantityInput(null)
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-2xl text-slate-500 hover:bg-slate-50"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </label>
            </div>
          )}
          {!isReadOnly &&
            activePlan &&
            !activePlan.covers_iron &&
            (service.name === 'Iron' || service.name === 'Wash + Iron') &&
            category && (
              <p className="mt-3 rounded-2xl border border-brand-border bg-brand-soft p-3 text-sm leading-5 text-brand-strong">
                Ironing is not included in your plan. You&apos;ll be charged{' '}
                <span className="font-semibold">₦{category.rates.Iron.toLocaleString()} per piece</span> for ironing.
              </p>
            )}
          {!isReadOnly && availableCategories.length === 0 && (
            <p className="mt-4 rounded-2xl bg-slate-50 p-4 text-sm text-slate-500">All available categories have been added.</p>
          )}
          {!isReadOnly && category && (
            <button
              type="button"
              onClick={addItem}
              className="mt-4 inline-flex items-center gap-2 rounded-2xl border border-brand-border bg-brand-soft-hover px-3.5 py-2.5 text-sm font-semibold text-brand-primary hover:bg-brand-soft"
            >
              <Plus className="h-4 w-4" /> Add item
            </button>
          )}
          {displayItems.length > 0 && (
            <div className="mt-5 divide-y divide-slate-100 rounded-2xl border border-slate-200">
              {displayItems.map((item, index) => {
                const subscriptionLineAmount = subscriptionBillingPreview?.lines[index]?.totalAmount ?? 0
                const isNewSubscriptionOrder = Boolean(subscription && !isReadOnly && !order)
                const isSubscriptionOrderEdit = Boolean(isEditing && order?.isSubscriptionOrder)
                const isCoveredSubscriptionLine = isNewSubscriptionOrder && subscriptionLineAmount === 0
                const customerQuantity = item.customerQuantity ?? item.quantity
                const displayedQuantity = isReadOnly ? customerQuantity : item.quantity
                const vendorQuantity = item.vendorQuantity
                const lineKey = getOrderLineKey(item)
                return (
                  <div
                    key={`${item.category}-${item.service}-${index}`}
                    className={`flex gap-3 p-3 text-sm ${isCoveredSubscriptionLine ? 'items-center' : 'flex-col sm:flex-row sm:items-center'}`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-900">{item.category}</p>
                      <p className="text-xs text-slate-500">
                        {item.service} · {displayedQuantity} item{displayedQuantity === 1 ? '' : 's'}
                        {isReadOnly && vendorQuantity !== undefined && (
                          <span
                            className={`font-semibold ${
                              vendorQuantity > customerQuantity
                                ? 'text-emerald-600'
                                : vendorQuantity < customerQuantity
                                  ? 'text-rose-600'
                                  : 'text-slate-500'
                            }`}
                          >
                            {' '}
                            | received {vendorQuantity}
                          </span>
                        )}
                      </p>
                    </div>
                    <div className={`flex items-center gap-2 ${isCoveredSubscriptionLine ? 'shrink-0' : 'self-stretch sm:self-auto'}`}>
                      {!isReadOnly && (
                        <input
                          type="number"
                          min={1}
                          inputMode="numeric"
                          aria-label={`Quantity for ${item.category}`}
                          value={itemQuantityInputs[lineKey] ?? item.quantity}
                          onChange={(event) => {
                            const value = event.target.value
                            setItemQuantityInputs((currentInputs) => ({ ...currentInputs, [lineKey]: value }))
                            const parsedQuantity = parsePositiveQuantity(value)
                            if (parsedQuantity !== null) {
                              setBorrowConsentError('')
                              setItems((currentItems) =>
                                currentItems.map((currentItem) =>
                                  getOrderLineKey(currentItem) === lineKey ? { ...currentItem, quantity: parsedQuantity } : currentItem,
                                ),
                              )
                            }
                          }}
                          onBlur={() =>
                            setItemQuantityInputs((currentInputs) => {
                              const nextInputs = { ...currentInputs }
                              delete nextInputs[lineKey]
                              return nextInputs
                            })
                          }
                          className="w-16 rounded-xl border border-slate-200 px-2 py-1 text-center font-semibold text-slate-900 focus:border-brand-primary focus:ring-2 focus:ring-brand-focus"
                        />
                      )}
                      {isSubscriptionOrderEdit ? (
                        <span className="min-w-0 flex-1 text-right font-semibold text-slate-500">
                          {item.quantity * (item.subscriptionUnits ?? 1)} units
                        </span>
                      ) : isNewSubscriptionOrder ? (
                        subscriptionLineAmount > 0 && (
                          <span className="min-w-0 flex-1 text-right font-semibold text-brand-strong">
                            + ₦{subscriptionLineAmount.toLocaleString()}
                          </span>
                        )
                      ) : (
                        <span className="min-w-0 flex-1 text-right font-semibold text-slate-900">
                          {subscription
                            ? item.subscriptionUnits === undefined
                              ? `${item.quantity} item${item.quantity === 1 ? '' : 's'}`
                              : `${item.quantity * item.subscriptionUnits} unit${item.quantity * item.subscriptionUnits === 1 ? '' : 's'}`
                            : `₦${(item.quantity * item.unitPrice).toLocaleString()}`}
                        </span>
                      )}
                      {!isReadOnly && (
                        <button
                          type="button"
                          aria-label={`Remove ${item.category}`}
                          onClick={() => {
                            setBorrowConsentError('')
                            setItems((currentItems) => currentItems.filter((_, itemIndex) => itemIndex !== index))
                            setItemQuantityInputs((currentInputs) => {
                              const nextInputs = { ...currentInputs }
                              delete nextInputs[lineKey]
                              return nextInputs
                            })
                          }}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl text-slate-400 hover:bg-brand-soft hover:text-brand-primary"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {itemsError && (
          <p className="mt-2 text-sm font-medium text-rose-600" role="alert">
            {itemsError}
          </p>
        )}

        {isReadOnly && (
          <section className="mt-6 grid gap-3 sm:grid-cols-2">
            {!order?.pickedUp && order?.pickupOtp && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 shadow-sm sm:p-5">
                <p className="text-[10px] font-semibold capitalize tracking-[0.16em] text-slate-500">Pickup OTP</p>
                <div className="mt-2.5">
                  <ProtectedOtp value={order?.pickupOtp} digitClassName="h-9 w-9 text-sm" />
                </div>
              </div>
            )}
            {order?.status !== 'Awaiting pickup' &&
              order?.paymentStatus === 'Paid' &&
              order.status !== 'Delivered' &&
              (order.deliveryOtp ? (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 shadow-sm sm:p-5">
                  <p className="text-[10px] font-semibold capitalize tracking-[0.16em] text-slate-500">Delivery OTP</p>
                  <div className="mt-2.5">
                    <ProtectedOtp value={order.deliveryOtp} digitClassName="h-9 w-9 text-sm" />
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 shadow-sm sm:p-5">
                  <DeliveryOtpStatus />
                </div>
              ))}
          </section>
        )}

        {isReadOnly && order?.mismatch && (
          <section className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:p-5">
            <p className="text-sm font-semibold text-amber-800">
              {order.mismatch.direction === 'over' ? 'Extra items confirmed' : 'Fewer items confirmed'}
            </p>
            <p className="mt-1.5 break-words text-sm text-amber-700">{order.mismatch.detail}</p>
          </section>
        )}

        {isReadOnly ? (
          <details className="group mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 font-semibold text-slate-800 outline-none transition hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-primary sm:px-5">
              <span>Additional details</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="border-t border-slate-100 p-4 sm:p-5">{pickupDetailsFields}</div>
          </details>
        ) : (
          <section className="mt-6 rounded-2xl border border-slate-200 p-4 shadow-sm sm:p-5">{pickupDetailsFields}</section>
        )}

        {!isReadOnly && subscription && !order && (
          <div className="mt-6 rounded-2xl border border-brand-border bg-brand-soft p-4 text-sm text-brand-strong shadow-sm">
            <p>
              Your {subscription.name} plan has {Math.max(0, subscriptionAvailableUnits ?? 0)} weighted units in its rollover balance. Up to{' '}
              {activePlan?.weekly_limit ?? 0} units are added each week.
            </p>
            {subscriptionBorrowedUnits > 0 && (
              <p className="mt-1 font-medium text-amber-800">
                {subscriptionBorrowedUnits} units have been borrowed
                {subscriptionNextBalanceAfterCredit !== null
                  ? `; ${subscriptionNextBalanceAfterCredit} are expected after the next allowance is added.`
                  : '.'}
              </p>
            )}
          </div>
        )}

        <section className="mt-6 rounded-2xl border border-brand-border bg-brand-soft p-5 sm:p-6 shadow-sm">
          <div className="space-y-4">
            <div className={isReadOnly ? 'flex items-center justify-between gap-3' : ''}>
              <p className="text-xs font-semibold capitalize tracking-[0.16em] text-brand-strong">
                {isReadOnly && showDeliveryFee && order ? 'Laundry subtotal' : isReadOnly ? 'Order total' : 'Order estimate'}
              </p>
              {isReadOnly && (
                <p className="text-right text-base font-semibold text-brand-strong">
                  {order?.total
                    ? `₦${(showDeliveryFee && order ? Math.max(0, order.total - (feeQuote ?? 0)) : order.total).toLocaleString()}`
                    : order?.isSubscriptionOrder
                      ? 'Plan order · final billing after review'
                      : 'Final billing after review'}
                </p>
              )}
              {!isReadOnly && (
                <p className="mt-2.5 text-sm text-slate-600">
                  {isEditing && order?.isSubscriptionOrder
                    ? 'Saved plan coverage and borrowing consent are preserved. Final billing is calculated after vendor review.'
                    : subscription && !order
                      ? `${totalSubscriptionUnits} total units · ${subscriptionBillingPreview?.coveredUnits ?? 0} covered by your plan`
                      : `${itemCount} item${itemCount === 1 ? '' : 's'} across ${displayItems.length} item type${displayItems.length === 1 ? '' : 's'}`}
                </p>
              )}
            </div>
            {showDeliveryFee && (order || !isReadOnly) && (
              <div className="flex items-center justify-between gap-3 border-t border-brand-border/70 pt-3 text-sm">
                <p className="text-slate-600">Delivery fee</p>
                <p className="shrink-0 font-semibold text-brand-strong">
                  {feeQuote === null
                    ? dataLoadError
                      ? 'Unavailable'
                      : 'Loading…'
                    : feeQuote === 0
                      ? 'Free'
                      : `₦${feeQuote.toLocaleString()}`}
                </p>
              </div>
            )}
            {isReadOnly && showDeliveryFee && order && order.total > 0 && (
              <div className="flex items-center justify-between gap-3 border-t border-brand-border/70 pt-3 font-semibold text-brand-strong">
                <p>Total including delivery</p>
                <p className="shrink-0">₦{order.total.toLocaleString()}</p>
              </div>
            )}
            {!isReadOnly && !order?.isSubscriptionOrder && (!subscription || Boolean(order)) && (
              <div className="flex items-center justify-between gap-3 border-t border-brand-border/70 pt-3 font-semibold text-brand-strong">
                <p>Total</p>
                <p className="shrink-0 text-lg">₦{estimatedTotal.toLocaleString()}</p>
              </div>
            )}
            {subscription && !isReadOnly && subscriptionBillingPreview && (
              <div className="space-y-2 border-t border-brand-border/70 pt-3 text-sm">
                {subscriptionBillingPreview.subscriberAmount > 0 && (
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 text-slate-600">Extra laundry after your weekly plan limit</p>
                    <p className="shrink-0 font-semibold text-brand-strong">
                      + ₦{subscriptionBillingPreview.subscriberAmount.toLocaleString()}
                    </p>
                  </div>
                )}
                {subscriptionBillingPreview.regularAmount > 0 && (
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 text-slate-600">Laundry not covered by your plan</p>
                    <p className="shrink-0 font-semibold text-brand-strong">
                      + ₦{subscriptionBillingPreview.regularAmount.toLocaleString()}
                    </p>
                  </div>
                )}
                {subscriptionBillingPreview.subscriberAmount > 0 && subscriptionBillingPreview.regularAmount > 0 && (
                  <div className="flex items-start justify-between gap-3 border-t border-brand-border/70 pt-2 font-bold text-brand-strong">
                    <p>Estimated total</p>
                    <p className="shrink-0">₦{subscriptionBillingPreview.totalAmount.toLocaleString()}</p>
                  </div>
                )}
                {subscriptionBillingPreview.totalAmount === 0 && <p className="font-semibold text-brand-strong">No extra charge</p>}
              </div>
            )}
            {subscription &&
              !isReadOnly &&
              subscriptionBillingPreviews &&
              subscriptionBillingPreviews.borrowUnitsNeeded > 0 && (
                <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  <p className="font-semibold">
                    This order may borrow up to {subscriptionBillingPreviews.borrowUnitsNeeded} units from next week.
                  </p>
                  <p className="mt-1">
                    Extra confirmed units use your subscriber rate. About{' '}
                    {Math.max(
                      0,
                      (subscriptionAvailableUnits ?? 0) +
                        (activePlan?.weekly_limit ?? 0) -
                        subscriptionBillingPreviews.borrowAllowancePreview.coveredUnits,
                    )}{' '}
                    units will remain after next week&apos;s allowance.
                  </p>
                  <label className="mt-3 flex cursor-pointer items-start gap-2.5 font-medium">
                    <input
                      type="checkbox"
                      checked={hasBorrowConsent}
                      onChange={(event) => {
                        setBorrowConsentKey(event.target.checked ? borrowEstimateKey : null)
                        setBorrowConsentError('')
                      }}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-400 text-brand-primary focus:ring-brand-focus"
                    />
                    <span>I agree to borrow up to {subscriptionBillingPreviews.borrowUnitsNeeded} units.</span>
                  </label>
                  {borrowConsentError && (
                    <p className="mt-2 font-medium text-rose-700" role="alert">
                      {borrowConsentError}
                    </p>
                  )}
                </div>
              )}
          </div>
          {isReadOnly && order?.paymentStatus === 'Pending' && order.status !== 'Delivered' && order.total > 0 ? (
            <div className="mt-5 border-t border-brand-border/70 pt-4">
              <p className="text-sm text-brand-strong">Your final invoice is ready. Pay it from your wallet here.</p>
              {payableInvoice ? (
                <invoicePaymentFetcher.Form method="post" action="/invoice">
                  <input type="hidden" name="invoiceId" value={payableInvoice.id} />
                  <button
                    type="submit"
                    disabled={
                      invoicePaymentFetcher.state !== 'idle' ||
                      invoicePaymentFetcher.data?.ok === true ||
                      subscriptionCreditsFetcher.state !== 'idle' ||
                      subscriptionCreditPreview?.orderId === order.id
                    }
                    className="mt-3 inline-flex w-full items-center justify-center rounded-2xl bg-brand-primary px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-primary-hover disabled:cursor-wait disabled:opacity-70"
                  >
                    {invoicePaymentFetcher.state !== 'idle'
                      ? 'Processing payment...'
                      : invoicePaymentFetcher.data?.ok
                        ? 'Payment received'
                        : `Pay ₦${payableInvoice.total.toLocaleString()}`}
                  </button>
                  {invoicePaymentFetcher.data && !invoicePaymentFetcher.data.ok && (
                    <p className="mt-2 text-sm font-medium text-rose-700" role="alert">
                      {invoicePaymentFetcher.data.message ?? 'The invoice could not be paid.'}
                    </p>
                  )}
                  {invoicePaymentFetcher.data?.message?.includes('wallet balance is too low') && (
                    <Link
                      to="/?topup=1"
                      onClick={onClose}
                      className="mt-3 inline-flex w-full items-center justify-center rounded-2xl border border-brand-primary px-4 py-3 text-sm font-semibold text-brand-primary transition hover:bg-white"
                    >
                      Top up wallet
                    </Link>
                  )}
                </invoicePaymentFetcher.Form>
              ) : (
                <p className="mt-3 text-sm text-amber-700">Invoice payment details are loading. Please try again in a moment.</p>
              )}
              {canApplySubscriptionCredits && order && (
                <div className="mt-4 border-t border-brand-border/70 pt-4">
                  {subscriptionCreditPreview?.orderId === order.id ? (
                    <div className="rounded-2xl border border-brand-border bg-white p-4">
                      <p className="text-sm font-semibold text-slate-900">
                        Apply {subscriptionCreditPreview.credits} available credits?
                      </p>
                      <p className="mt-2 text-sm text-slate-600">
                        Invoice: ₦{subscriptionCreditPreview.amountBefore.toLocaleString()} → ₦
                        {subscriptionCreditPreview.amountAfter.toLocaleString()}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        This is a one-time application. Any remaining balance is still due.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={subscriptionCreditsFetcher.state !== 'idle'}
                          onClick={() =>
                            subscriptionCreditsFetcher.submit(
                              {
                                intent: 'apply-subscription-credits',
                                orderId: order.id,
                                expectedCredits: String(subscriptionCreditPreview.credits),
                                expectedAmountAfter: String(subscriptionCreditPreview.amountAfter),
                              },
                              { method: 'post', action: '/orders' },
                            )
                          }
                          className="inline-flex items-center gap-2 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:cursor-wait disabled:opacity-70"
                        >
                          {subscriptionCreditsFetcher.state !== 'idle' && <LoaderCircle size={15} className="animate-spin" />}
                          {subscriptionCreditsFetcher.state !== 'idle' ? 'Applying…' : 'Confirm and apply'}
                        </button>
                        <button
                          type="button"
                          disabled={subscriptionCreditsFetcher.state !== 'idle'}
                          onClick={() => {
                            setDismissedSubscriptionCreditPreview(subscriptionCreditsFetcher.data ?? null)
                          }}
                          className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={subscriptionCreditsFetcher.state !== 'idle' || invoicePaymentFetcher.state !== 'idle'}
                      onClick={() => {
                        subscriptionCreditsFetcher.submit(
                          { intent: 'preview-subscription-credits', orderId: order.id },
                          { method: 'post', action: '/orders' },
                        )
                      }}
                      className="inline-flex items-center gap-2 rounded-xl border border-brand-primary px-4 py-2.5 text-sm font-semibold text-brand-primary hover:bg-white disabled:cursor-wait disabled:opacity-70"
                    >
                      {subscriptionCreditsFetcher.state !== 'idle' && <LoaderCircle size={15} className="animate-spin" />}
                      {subscriptionCreditsFetcher.state !== 'idle' ? 'Checking credits…' : 'Use subscription credits'}
                    </button>
                  )}
                  {subscriptionCreditError && (
                    <p className="mt-2 text-sm font-medium text-rose-700" role="alert">
                      {subscriptionCreditError}
                    </p>
                  )}
                </div>
              )}
            </div>
          ) : isReadOnly ? (
            canEditOrder ? (
              <div className="mt-5 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={startEditingOrder}
                  className="rounded-2xl bg-brand-primary px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-primary-hover"
                >
                  Edit order
                </button>
                <cancelFetcher.Form
                  method="post"
                  action="/orders"
                  onSubmit={(event) => {
                    if (!window.confirm('Are you sure you want to cancel this order?')) event.preventDefault()
                  }}
                >
                  <input type="hidden" name="intent" value="cancel-order" />
                  <input type="hidden" name="orderId" value={order?.id ?? ''} />
                  <button
                    type="submit"
                    disabled={cancelFetcher.state !== 'idle'}
                    className="w-full rounded-2xl border border-rose-200 bg-white px-4 py-3 text-sm font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                  >
                    {cancelFetcher.state !== 'idle' ? 'Cancelling…' : 'Cancel order'}
                  </button>
                </cancelFetcher.Form>
              </div>
            ) : null
          ) : isEditing ? (
            <div className="mt-5 flex flex-col gap-3">
              <button
                type="button"
                onClick={handleSaveOrderEdit}
                disabled={editFetcher.state !== 'idle'}
                className="w-full rounded-2xl bg-brand-primary px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {editFetcher.state !== 'idle' ? 'Saving changes…' : 'Save changes'}
              </button>
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                disabled={editFetcher.state !== 'idle'}
                className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel editing
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={
                isSaving ||
                catalogState !== 'ready' ||
                (!order && !activePlan && configuredDeliveryFeeAmount === null)
              }
              onClick={handleCreateOrder}
              className="mt-5 w-full rounded-2xl bg-brand-primary px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-primary-hover hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSaving ? 'Saving order...' : 'Continue to pickup details'}
            </button>
          )}
        </section>
      </section>
    </div>
  )
}
