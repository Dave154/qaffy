// Hand-written to match supabase/migrations/20260904120000_init_schema.sql.
// Once a Supabase project is linked, regenerate with:
//   supabase gen types typescript --linked > src/types/database.types.ts

export type UserRole = 'customer' | 'logistics' | 'vendor' | 'admin'
export type PartnerStatus = 'pending' | 'approved' | 'rejected' | 'suspended'
export type PlanType = 'monthly' | 'semester'
export type SubscriptionStatus = 'active' | 'scheduled' | 'ended' | 'cancelled'
export type WalletBalanceType = 'one_off' | 'subscription' | 'promotional'
export type WalletTxnType = 'topup' | 'debit' | 'refund' | 'adjustment' | 'cashback' | 'referral_reward' | 'referral_reward_expiry'
export type OrderType = 'wash' | 'wash_iron' | 'mixed'
export type OrderStatus =
  | 'pending_pickup'
  | 'picked_up'
  | 'at_vendor'
  | 'invoiced'
  | 'paid'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'
export type MismatchDirection = 'over' | 'under'
export type InvoiceStatus = 'unpaid' | 'paid' | 'void' | 'refunded'
export type PaymentStatus = 'pending' | 'success' | 'failed'
export type SettlementStatus = 'pending' | 'paid' | 'cancelled'
export type SettlementTransferStatus = 'queued' | 'processing' | 'success' | 'failed' | 'reversed' | 'rejected'
export type ReferralStatus = 'pending' | 'qualified' | 'rewarded' | 'rejected' | 'expired' | 'reversed'
export type ReferralCampaignStatus = 'draft' | 'active' | 'paused' | 'ended'
export type ReferralRewardStatus = 'pending' | 'issued' | 'expired' | 'reversed' | 'failed'
export type ReferralRewardType = 'wallet_credit'
export type LogisticsEventType = 'picked_up' | 'delivered'
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export interface Profile {
  id: string
  role: UserRole
  qaffy_id: string
  name: string | null
  phone: string | null
  pickup_location_id: string | null
  email: string | null
  referral_code: string | null
  referred_by: string | null
  created_at: string
}

export interface Vendor {
  id: string
  profile_id: string
  business_name: string
  status: PartnerStatus
  payout_bank_name?: string | null
  payout_bank_code?: string | null
  payout_account_number?: string | null
  payout_account_name?: string | null
  payout_account_status?: 'unverified' | 'verified'
  payout_account_verified_at?: string | null
  payout_account_error?: string | null
  payout_recipient_code?: string | null
  payout_recipient_created_at?: string | null
  payout_recipient_updated_at?: string | null
  created_at: string
}

export interface LogisticsAgent {
  id: string
  profile_id: string
  status: PartnerStatus
  created_at: string
}

export interface ProfileRole {
  id: string
  profile_id: string
  role: Exclude<UserRole, 'customer'>
  status: PartnerStatus
  created_at: string
}

export interface ClothCategory {
  id: string
  name: string
  is_main: boolean
  active: boolean
  created_at: string
}

export interface ClothCategoryRate {
  id: string
  category_id: string
  wash_price: number
  iron_price: number
  wash_iron_price: number
  vendor_wash_price: number
  vendor_iron_price: number
  vendor_wash_iron_price: number
  subscriber_wash_price: number
  subscriber_iron_price: number
  subscriber_wash_iron_price: number
  subscription_units: number
  created_at: string
}

export interface PlanCategoryRate {
  plan_id: string
  category_id: string
  subscriber_wash_price: number
  subscriber_iron_price: number
  subscriber_wash_iron_price: number
  created_at: string
}

export interface SubscriptionCategoryRateSnapshot {
  subscription_id: string
  category_id: string
  subscriber_wash_price: number
  subscriber_iron_price: number
  subscriber_wash_iron_price: number
  created_at: string
}

export interface PickupLocation {
  id: string
  name: string
  address: string | null
  active: boolean
  created_at: string
}

export interface AppSettings {
  id: string
  key: string
  semester_start_date: string | null
  semester_end_date: string | null
  semester_weeks: number | null
  cashback_percent: number | null
  updated_at: string
}

export interface PushSubscription {
  id: string
  customer_id: string
  endpoint: string
  p256dh: string
  auth: string
  user_agent: string | null
  created_at: string
  last_used_at: string
}

export interface Plan {
  id: string
  name: string
  type: PlanType
  weekly_limit: number
  price: number
  covers_wash: boolean
  covers_iron: boolean
  semester_start_date: string | null
  semester_end_date: string | null
  active: boolean
  created_at: string
}

export interface AppSetting {
  id: string
  key: string
  semester_start_date: string | null
  semester_end_date: string | null
  semester_weeks: number | null
  cashback_percent: number
  delivery_fee_amount: number
  updated_at: string
}

export interface Subscription {
  id: string
  customer_id: string
  plan_id: string
  status: SubscriptionStatus
  start_date: string
  end_date: string | null
  weekly_limit_snapshot: number
  semester_weeks_snapshot: number | null
  covers_wash_snapshot: boolean
  covers_iron_snapshot: boolean
  price_snapshot: number | null
  is_queued_renewal: boolean
  retroactive_allowance_units: number
  created_at: string
}

export interface Wallet {
  customer_id: string
  one_off_balance: number
  subscription_balance: number
  promotional_balance: number
  updated_at: string
}

export interface WalletTransaction {
  id: string
  customer_id: string
  balance_type: WalletBalanceType
  txn_type: WalletTxnType
  amount: number
  balance_after: number
  related_invoice_id: string | null
  related_payment_id: string | null
  related_referral_reward_id: string | null
  related_order_cancellation_id: string | null
  related_subscription_id: string | null
  created_at: string
}

export interface Order {
  id: string
  public_order_number: string
  customer_id: string
  vendor_id: string | null
  subscription_id: string | null
  subscription_allowance_subscription_id: string | null
  retroactive_subscription_id: string | null
  retroactive_units_applied: number | null
  order_type: OrderType
  clothes_count_customer: number
  clothes_count_customer_units: number | null
  clothes_count_vendor: number | null
  clothes_count_vendor_units: number | null
  subscription_units_applied: number | null
  subscription_units_applied_at: string | null
  subscription_borrow_consent_units: number
  status: OrderStatus
  vendor_claimed_at: string | null
  pickup_otp: string | null
  delivery_otp: string | null
  pickup_location_id: string | null
  notes: string | null
  is_subscription_order: boolean
  billed_extra_amount: number | null
  delivery_fee_amount: number | null
  picked: boolean
  picked_up_date: string | null
  created_at: string
}

export interface OrderItem {
  id: string
  order_id: string
  category_id: string
  quantity: number
  confirmed_quantity: number | null
  is_vendor_added: boolean
  service: 'wash' | 'iron' | 'wash_iron'
  unit_price: number
  subscription_units_snapshot: number | null
  regular_wash_price_snapshot: number | null
  regular_iron_price_snapshot: number | null
  regular_wash_iron_price_snapshot: number | null
  subscriber_wash_price_snapshot: number | null
  subscriber_iron_price_snapshot: number | null
  subscriber_wash_iron_price_snapshot: number | null
}

export interface Mismatch {
  id: string
  order_id: string
  direction: MismatchDirection
  detail: string | null
  details: Array<{
    itemId?: string
    category: string
    service: 'wash' | 'iron' | 'wash_iron'
    originalQuantity: number
    confirmedQuantity: number
    difference: number
    unitPrice: number
    extraAmount: number
  }>
  created_at: string
}

export interface Invoice {
  id: string
  order_id: string
  amount: number
  status: InvoiceStatus
  payment_method: 'wallet' | 'offline' | 'subscription_units' | null
  billing_breakdown: {
    coveredUnits: number
    subscriberAmount: number
    regularAmount: number
    items?: Array<{ itemId: string; creditsUsed: number }>
  } | null
  paid_at: string | null
  voided_at: string | null
  refunded_at: string | null
  created_at: string
}

export interface InvoicePaymentAllocation {
  id: string
  invoice_id: string
  balance_type: WalletBalanceType
  amount: number
  related_referral_reward_id: string | null
  created_at: string
}

export interface OrderCancellation {
  order_id: string
  cancelled_by: string
  original_status: OrderStatus
  reason: string
  refund_requested: boolean
  refund_amount: number
  include_in_vendor_settlement: boolean
  created_at: string
}

export interface Payment {
  id: string
  customer_id: string
  provider: string
  reference: string
  amount: number
  balance_type: WalletBalanceType
  plan_id: string | null
  subscription_id: string | null
  subscription_activation_processed_at: string | null
  authorization_url: string | null
  subscription_checkout_state: 'legacy' | 'initializing' | 'ready' | 'failed' | 'completed'
  subscription_reconciliation_checked_at: string | null
  subscription_reconciliation_attempts: number
  subscription_reconciliation_result:
    | 'checking'
    | 'success'
    | 'failed'
    | 'abandoned'
    | 'pending'
    | 'not_found'
    | 'unavailable'
    | 'mismatch'
    | 'unknown'
    | null
  subscription_start_date_snapshot: string | null
  subscription_end_date_snapshot: string | null
  subscription_weekly_limit_snapshot: number | null
  subscription_semester_weeks_snapshot: number | null
  subscription_covers_wash_snapshot: boolean | null
  subscription_covers_iron_snapshot: boolean | null
  status: PaymentStatus
  created_at: string
  succeeded_at: string | null
}

export interface NotificationEvent {
  id: string
  event_key: string
  customer_id: string
  notification_type: string
  order_id: string | null
  subscription_id: string | null
  payload: Record<string, unknown>
  status: 'pending' | 'sent' | 'failed'
  error_message: string | null
  created_at: string
  sent_at: string | null
  read_at: string | null
}

export interface VendorSettlement {
  id: string
  vendor_id: string
  period_start: string
  period_end: string
  amount_due: number
  status: SettlementStatus
  created_at: string
}

export interface VendorSettlementOrder {
  settlement_id: string
  order_id: string
}

export interface VendorSettlementItem {
  settlement_id: string
  order_item_id: string
  confirmed_quantity: number
  vendor_unit_price: number
  amount: number
}

export interface VendorSettlementTransfer {
  id: string
  settlement_id: string
  vendor_id: string
  amount: number
  currency: 'NGN'
  status: SettlementTransferStatus
  paystack_transfer_code: string | null
  paystack_reference: string | null
  paystack_recipient_code: string | null
  recipient_bank_code: string | null
  recipient_account_number_masked: string | null
  recipient_account_name: string | null
  admin_profile_id: string
  failure_reason: string | null
  provider_response: Record<string, unknown>
  created_at: string
  updated_at: string
  completed_at: string | null
}

export interface Referral {
  id: string
  referrer_id: string
  referred_id: string
  campaign_id: string | null
  reward_type: string | null
  reward_value: number | null
  referrer_reward_value_snapshot: number | null
  referred_reward_value_snapshot: number | null
  minimum_order_amount_snapshot: number | null
  reward_expiry_days_snapshot: number | null
  max_rewards_per_referrer_snapshot: number | null
  status: ReferralStatus
  attributed_at: string
  qualified_at: string | null
  qualifying_order_id: string | null
  rejection_reason: string | null
  created_at: string
  updated_at: string
}

export interface ReferralCampaign {
  id: string
  name: string
  status: ReferralCampaignStatus
  starts_at: string | null
  ends_at: string | null
  referrer_reward_type: ReferralRewardType
  referrer_reward_value: number
  referred_reward_type: ReferralRewardType
  referred_reward_value: number
  minimum_order_amount: number
  reward_expiry_days: number
  max_rewards_per_referrer: number | null
  created_by: string
  created_at: string
  updated_at: string
}

export interface ReferralReward {
  id: string
  referral_id: string
  recipient_id: string
  campaign_id: string
  qualifying_order_id: string
  reward_type: ReferralRewardType
  reward_value: number
  remaining_value: number
  status: ReferralRewardStatus
  wallet_transaction_id: string | null
  expires_at: string
  issued_at: string | null
  reversed_at: string | null
  failure_reason: string | null
  created_at: string
  updated_at: string
}

export interface OrderLogisticsEvent {
  id: string
  order_id: string
  agent_profile_id: string | null
  event_type: LogisticsEventType
  created_at: string
}

export interface AdminAuditEvent {
  id: string
  admin_profile_id: string
  action: string
  entity_type: string
  entity_id: string | null
  metadata: Record<string, unknown>
  created_at: string
}

type TableDef<Row> = {
  Row: Row & Record<string, unknown>
  Insert: Partial<Row> & Record<string, unknown>
  Update: Partial<Row> & Record<string, unknown>
  Relationships: []
}

export interface Database {
  public: {
    Tables: {
      profiles: TableDef<Profile>
      vendors: TableDef<Vendor>
      logistics_agents: TableDef<LogisticsAgent>
      profile_roles: TableDef<ProfileRole>
      cloth_categories: TableDef<ClothCategory>
      cloth_category_rates: TableDef<ClothCategoryRate>
      plan_category_rates: TableDef<PlanCategoryRate>
      pickup_locations: TableDef<PickupLocation>
      app_settings: TableDef<AppSetting>
      plans: TableDef<Plan>
      subscriptions: TableDef<Subscription>
      subscription_category_rate_snapshots: TableDef<SubscriptionCategoryRateSnapshot>
      wallets: TableDef<Wallet>
      wallet_transactions: TableDef<WalletTransaction>
      orders: TableDef<Order>
      order_items: TableDef<OrderItem>
      mismatches: TableDef<Mismatch>
      invoices: TableDef<Invoice>
      invoice_payment_allocations: TableDef<InvoicePaymentAllocation>
      order_cancellations: TableDef<OrderCancellation>
      payments: TableDef<Payment>
      notification_events: TableDef<NotificationEvent>
      vendor_settlements: TableDef<VendorSettlement>
      vendor_settlement_orders: TableDef<VendorSettlementOrder>
      vendor_settlement_items: TableDef<VendorSettlementItem>
      vendor_settlement_transfers: TableDef<VendorSettlementTransfer>
      referrals: TableDef<Referral>
      referral_campaigns: TableDef<ReferralCampaign>
      referral_rewards: TableDef<ReferralReward>
      order_logistics_events: TableDef<OrderLogisticsEvent>
      admin_audit_events: TableDef<AdminAuditEvent>
      push_subscriptions: TableDef<PushSubscription>
    }
    Views: Record<string, never>
    Functions: {
      create_customer_order: {
        Args: {
          p_items: Json
          p_notes: string | null
          p_pickup_location_id: string | null
          p_subscription_borrow_consent_units: number
        }
        Returns: Order
      }
      has_role: { Args: { p_role: UserRole }; Returns: boolean }
      is_admin: { Args: Record<string, never>; Returns: boolean }
    }
  }
}
