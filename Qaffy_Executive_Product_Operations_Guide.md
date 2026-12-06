# Qaffy
## Product, Operations, and Metrics Handbook

**Audience:** New team members, business leadership, and operations staff
**Document date:** 20 November 2026
**Classification:** Internal business overview

### Purpose and scope

This guide is a practical introduction to how Qaffy works: who uses it, how orders move from placement to delivery, how customer and partner money is handled, and what the main operational and financial numbers mean. It is intended to help a new team member understand the service and discuss its performance without needing access to internal development materials.

It describes the product in business and operational terms. It intentionally excludes source code, proprietary implementation designs, internal technical architecture, infrastructure configuration, credentials, and low-level implementation procedures. The business rules described here are those represented in the current product and approved operating decisions.

### A quick orientation

Qaffy is a managed laundry service, not just an order form. It coordinates the customer, the physical handoff, the laundry vendor, final billing, and customer delivery. The most useful mental model is:

1. **The customer declares the work.** This is an estimate of what will be collected.
2. **Logistics records the physical handoff.** A pickup is not proof that the laundry has been processed.
3. **The vendor confirms what was received and what work is billable.** This confirmed count determines the final invoice.
4. **The customer pays or uses eligible wallet funds.** A top-up funds the wallet; it is not itself an order payment.
5. **Logistics releases the paid order to the customer.** Final delivery is recorded separately from vendor processing and dispatch.
6. **Finance settles eligible vendor earnings.** A vendor becoming payable and a bank transfer succeeding are different events.

The four day-to-day roles are **Customer**, **Logistics**, **Vendor**, and **Admin**. A customer-facing number such as an order reference is used to discuss a specific job. Amounts in naira represent money; garment counts represent physical pieces; subscription units represent plan allowance. Those units should not be treated as interchangeable.

**Important first distinction:** “Picked up,” “vendor confirmed,” “invoice paid,” “dispatched,” “delivered,” and “vendor paid” each describe a different milestone. Do not use one as a substitute for another.

> **Readiness note:** Product capability and live availability are not the same thing. Actual availability depends on the release and configuration of the relevant environment and payment accounts. Before treating any feature as a production commitment, confirm that it has been enabled and smoke-tested in the intended live environment.

---

## 1. What Qaffy does

Qaffy coordinates laundry orders among four groups:

1. **Customers** create orders, select services and pickup locations, fund their account, follow order progress, review bills, and receive their laundry.
2. **Logistics agents** confirm physical collection from customers and delivery back to them.
3. **Vendors** take responsibility for collected orders, verify the laundry received, confirm the final count, and prepare orders for dispatch.
4. **Administrators** oversee operations, approve and manage partners, set services and prices, configure plans and rewards, review financial activity, and arrange vendor settlements.

The customer experience is designed around a post-paid order flow: the customer declares what they are sending, the vendor confirms what was actually received, and the final bill is based on the confirmed work. A customer may add funds before the bill is ready, but creating an order does not itself charge the customer’s wallet.

---

## 2. Accounts and access

Customers can create an account using the available sign-in options. A complete customer profile includes the information needed to identify and contact them, such as name and phone number. Customers receive a Qaffy customer identifier for use in the portal and support conversations.

Roles are additive. A person can hold more than one approved role rather than being locked into only one portal. Access to Vendor, Logistics, or Admin functions depends on the relevant account and role being approved. A suspended or rejected partner should not be treated as an active operator.

Customers can manage their profile, preferred pickup location, notification preferences, orders, invoices, transactions, subscription, and referral information from the customer portal.

---

## 3. Customer order journey

### 3.1 Build an order

The customer selects from the active laundry categories and chooses a service for each line:

- Wash
- Iron
- Wash + Iron

The customer enters the expected quantity for each category and service, chooses a pickup location, and can add pickup instructions. When the same category and service are selected again, the quantity is added to that line; the same category under a different service remains a separate line.

Customers can combine different services in one order. If the order contains the same category under multiple services, the customer must explain how the items are divided so the vendor can identify which pieces receive which service.

Prices and subscription units shown to customers are based on the active category and rate configuration. Customers do not set their own prices.

For a customer without an active subscription, the order estimate also shows the current flat delivery fee configured by Admin. If the fee is zero, it is shown as **Free**. Active subscribers are exempt. The fee is part of the customer’s displayed estimate, but it is charged only on the final invoice after vendor confirmation. The fee quoted when the order is placed is saved with that order, so a later Admin price change applies only to new orders.

### 3.2 Submit and track

After submission, Qaffy assigns a public order reference and makes a pickup OTP available to the customer. The order begins in an **Awaiting pickup** state. The pickup OTP is shown to the logistics agent at the handoff; it is not intended to remain usable after collection is confirmed.

The customer can track order status and view order details from the customer portal. A customer may edit or cancel an order only while it is still awaiting pickup and has not been collected. The customer flow currently limits a customer to one order awaiting pickup at a time; the existing order must be edited or cancelled before another is placed. This is a customer-experience guardrail, not a hard platform-wide capacity control.

### 3.3 Pickup by Logistics

The logistics agent uses the Pickup workflow to find the order using the customer’s pickup OTP. Once the agent confirms collection:

- The order is marked as picked up.
- The pickup date and handoff activity are recorded.
- The pickup OTP is invalidated so it cannot be reused.
- The order becomes available to the vendor for processing.

The customer is notified of the pickup. Where the customer has enabled supported notifications, the update can also be delivered as a push notification. The portal remains the place to check authoritative order status; push delivery is a convenience and may depend on the customer’s device and settings.

### 3.4 Vendor claim and receiving review

Vendors see orders after Logistics has recorded pickup. A vendor claims an available order before processing it. Claims are exclusive: once one vendor claims an order, another vendor cannot claim the same order.

During review, the vendor records the physical quantity received for the customer’s original order items and can record additional items found at intake. The customer’s declared quantity and the vendor’s received quantity are kept distinct. Subscription allowance is also accounted for separately from physical garment counts.

If the received count differs from the customer’s declaration, the vendor records the discrepancy and supporting item details. This may be an over-count or an under-count. The vendor’s confirmed final count is the basis for final billing; an administrator does not approve the mismatch arithmetic.

Before vendor confirmation, the customer does not see mismatch details. Once the vendor confirms the review, the mismatch becomes available on the affected order and invoice, and the customer can receive a notification.

### 3.5 Final bill and payment

Vendor confirmation produces the final invoice from the confirmed items and applicable customer rates. The invoice can show:

- The customer-declared and vendor-confirmed quantities.
- Any quantity difference and its item-level explanation.
- Charges for the confirmed work.
- Any extra charge for additional items.
- The saved delivery fee for an eligible one-time order. This fee is retained by Qaffy and is not included in the vendor’s payout calculation.
- Subscription-covered units, discounted subscriber-rate excess, or uncovered service charges where applicable.
- Amount due and payment status.

If the customer has enough eligible wallet funds to cover the complete amount, Qaffy can settle the invoice from the wallet. If not, the invoice remains unpaid until the customer adds funds and the invoice can be paid in full. Partial payment does not complete the customer handoff.

The customer can top up the wallet from the portal. A successful Paystack transaction is not shown as wallet money until the payment is confirmed. Eligible unpaid invoices may be settled automatically from available funds according to the product’s settlement rules; any funds not used for a bill remain in the customer’s wallet.

### 3.6 Dispatch and delivery

After processing and confirmation, the vendor can prepare the order for dispatch. A vendor may dispatch a finalized order before the customer has paid, but that does not make an unpaid order eligible for final customer handoff.

The customer receives a delivery OTP when the order is eligible for release. Logistics uses the Delivery workflow to locate and confirm the handoff. Delivery requires both a valid delivery OTP and a paid invoice. Once delivered:

- The order is marked **Delivered**.
- The delivery OTP is invalidated.
- The handoff is recorded.
- The customer is notified.

Customer-facing order labels use **Delivered** rather than “Completed.”

### 3.7 Order lifecycle at a glance

**Awaiting pickup → Picked up → Vendor claimed / processing → Vendor-confirmed invoice → Paid and ready for handoff → Out for delivery → Delivered**

An unpaid invoice can remain outstanding during processing or dispatch, but the final delivery step is blocked until payment is confirmed. An order can also be cancelled where the applicable customer or administrator cancellation rules allow it.

### 3.8 Customer self-service records

The customer portal is also the customer’s record of activity:

- **Overview:** recent orders, account balance or current plan, key alerts, and shortcuts to common actions.
- **Orders:** active and historical orders, lifecycle status, order details, applicable OTPs, invoice state, and confirmed mismatch details.
- **Invoices:** invoice history with the ability to select an invoice/order and inspect its billing detail. Mismatch and extra-charge details are only shown after vendor confirmation.
- **Transactions:** wallet top-ups, payment activity, wallet deductions, and reward activity with status and transaction-type filters.
- **Plans:** active plan and allowance information, available plan purchases, and renewal options where available.
- **Settings:** profile name and phone, preferred pickup location, referral information, and notification preferences.

Pickup OTPs are no longer shown after collection; delivery OTPs are only available when the order is eligible for payment-based handoff and are not shown after delivery.

---

## 4. Pricing, subscriptions, and customer balances

### 4.1 Standard customer pricing

Administrators maintain service categories and customer prices for Wash, Iron, and Wash + Iron. A customer’s displayed estimate is informative; final billing is based on the vendor-confirmed work and the applicable saved order pricing. Later price changes are intended for new orders and should not silently rewrite an existing order’s quoted rates.

Admin also configures one global flat delivery fee for one-time orders. Customers without an active subscription see it during order placement; active subscribers are exempt. A zero fee is presented as **Free**. The order keeps the fee quoted at placement, and the fee is added to the final invoice after vendor confirmation. Qaffy retains this fee; it does not increase vendor earnings or settlement amounts.

### 4.2 Subscription plans

Administrators configure monthly or semester plans, including plan price, weekly allowance, service coverage, and applicable semester terms. Coverage can include Wash, Iron, or both. Plan coverage and weekly limits are fixed for the customer’s active subscription; changing a plan affects new subscriptions rather than retroactively changing an existing customer’s agreed terms.

Customers can review active plans and purchase an available plan. A customer who already has an active subscription cannot purchase another active plan on top of it. One future renewal may be purchased where permitted; it starts after the current subscription ends, and does not provide benefits before its start date.

Semester plans require valid semester dates and a configured week count. New semester subscriptions are limited to the allowance stated by their saved plan terms.

### 4.3 How subscription orders are billed

Subscription coverage is service-specific:

- A plan covering both services can cover Wash, Iron, and Wash + Iron.
- A Wash-only plan can cover the Wash component of a Wash + Iron order; the Iron component remains a separate charge at the applicable regular rate.
- An Iron-only plan works in the equivalent way for Iron.
- Services outside the plan are not treated as covered simply because the customer has a subscription.

The customer’s allowance is applied to eligible units confirmed by the vendor, not merely to the customer’s initial estimate. Unused allowance can roll over during the subscription term, subject to the plan’s maximum entitlement. Monthly plans accrue up to four weekly credits per subscription month. Semester plans use the configured week count as their overall allowance cap.

If an order estimate requires units from one upcoming weekly allowance, the customer must agree to the displayed borrowing estimate when placing the order. The vendor-confirmed final count cannot borrow more than the customer agreed to; any additional eligible excess is charged at the applicable subscriber rate. Covered excess uses the configured subscriber rate, while uncovered services use their regular rate.

Customer subscription discounts do not reduce the vendor’s payout amount.

**Garments and subscription units are different measures.** A garment is one physical piece of laundry. A subscription unit is the plan allowance assigned to a category and service; one garment may consume more than one unit. For example only, if a category is configured at two units per piece, three confirmed pieces consume six units. Actual weights depend on the current business configuration. Always label a figure as “items/garments” or “subscription units” rather than simply “clothes.”

### 4.4 Wallet balances and top-ups

The customer wallet supports ordinary funds and promotional reward funds. Subscription usage is accounted for separately from physical garment counts and ordinary cash balances. A customer may also have a subscription-related outstanding balance; a new credit may first be allocated against that debt before the remainder becomes available as ordinary wallet funds.

For a customer Paystack top-up:

1. The customer chooses an amount and completes payment with Paystack.
2. Qaffy waits for payment confirmation before recognizing the funds in the wallet.
3. The wallet is credited and eligible unpaid invoices may be settled if fully covered.
4. Any configured cashback for successful top-ups is applied according to the reward settings.

Cashback is a promotional incentive, not a vendor payout. It is not necessarily cash available for withdrawal and is distinct from a customer-funded top-up.

### 4.5 Customer purchases a plan

A subscription purchase is different from a wallet top-up. A Paystack plan payment activates the selected subscription after it is confirmed; it does not add the plan price to the customer’s one-off wallet. A wallet-funded plan purchase is available only when the customer can cover the full price using eligible wallet funds. Promotional funds are used before ordinary one-off funds for eligible wallet purchases. Subscription purchases do not earn top-up cashback.

### 4.6 Administrator wallet credits

An administrator can credit a customer without creating a Paystack payment. The credit is recorded in customer transaction history and the customer receives a top-up notification. It is not eligible for Paystack top-up cashback, and the individual administrator who issued it is not identified in the customer-facing transaction.

The credit is applied to subscription debt first, then the remaining amount is credited to the customer’s ordinary wallet. Eligible unpaid invoices may then be settled, newest order first, only when the available amount can cover an invoice in full. Any remaining money stays in the wallet. An invoice settled by the credit can trigger the ordinary invoice-paid notification.

### 4.7 Referral rewards

Customers can share a referral code or link. A new customer can be attributed to a referrer during their initial account creation; existing accounts are not normally attached retroactively.

A referral qualifies when the referred customer has a qualifying vendor-confirmed order and has fully paid the resulting invoice, subject to campaign rules. Once qualified:

- The referrer and referred customer can each receive the configured promotional reward.
- Rewards are issued once per eligible recipient and referral.
- Promotional credit can be used toward eligible Qaffy invoices, but cannot be withdrawn or transferred.
- Rewards expire under the campaign’s time limit; the current documented default rule is 90 days.
- Referral rewards do not increase vendor settlement amounts.

The exact campaign values, dates, eligibility, and any limits should be reviewed in the Admin Reward area before a campaign is communicated publicly.

---

## 5. Partner onboarding and operating responsibilities

### 5.1 Vendor onboarding

An administrator can establish or manage a vendor account and review vendor access status. Vendor profiles move through operational states such as pending, approved, rejected, or suspended. Approval enables the vendor to access the vendor workflow; suspension or rejection removes normal operating access.

Before a vendor can receive settlement transfers, the vendor must provide bank details in the vendor portal. The account is checked through the payment provider, the resolved account name is shown to the vendor, and the vendor confirms the details before saving. Administrators should ensure the approved vendor rate card and commercial agreement are correct before processing settlements.

Vendor responsibilities:

- Claim only orders the vendor will process.
- Verify quantities and item details received.
- Record mismatches and additional items accurately.
- Confirm final quantities before the invoice is treated as final.
- Dispatch orders only when operationally ready.
- Maintain verified payout details.

The Vendor portal organizes work by stages such as newly available to claim, processing, ready to dispatch, dispatched, and delivered. Its finance view summarizes payable work, settlements awaiting payment, and settled history. Vendors do not release their own settlement transfers; the payout is administered from the Admin Finance workflow.

### 5.2 Logistics onboarding

An administrator can establish or manage a Logistics account and approve, reject, suspend, or reinstate the agent’s access. Approved Logistics agents use the pickup and delivery handoff flows.

The Logistics workspace separates Pickup and Delivery work and displays handoff activity and relevant pickup/delivery counts. Date and location filters help operations review activity. Recorded handoffs provide a reference for resolving collection or delivery disputes.

Logistics responsibilities:

- Confirm pickup only after checking the customer’s pickup OTP and collecting the correct bag/order.
- Confirm delivery only after checking the delivery OTP and releasing the order to the correct customer.
- Do not attempt to bypass the paid-invoice requirement at final delivery.
- Use the order reference and recorded handoff history when investigating a dispute.

### 5.3 Admin access

Admin access is granted to approved accounts. Admin users oversee configuration and operations, including partner access, customer records, orders, rates, subscriptions, rewards, and settlements. Current Admin access is not separated into a detailed hierarchy of fine-grained permissions; business leadership should manage administrator access conservatively.

---

## 6. Administration and operational controls

The Admin portal provides the following operating areas:

### Overview

The overview presents order activity, customer and partner counts, service volumes, subscription activity, revenue, unpaid invoices, vendor amounts, and platform profit. Date filters support comparisons over periods including today, weeks, months, custom ranges, and all time. Charts and summary cards help management identify movement in workload and revenue.

### Orders

Administrators can search, filter, inspect order details, and review order history. Orders can be filtered by operational and billing attributes, including status, payment state, service or subscription type, plan, location, and relevant dates. The order list supports pagination and CSV export of all matching results, not just the visible page.

Order details can show customer and pickup information, item lines, invoice and payment state, vendor assignment, handoff history, and mismatch information. OTPs are restricted to operational detail views where needed and are not included in CSV exports.

Administrators may cancel an order before it is delivered. The cancellation requires a reason and allows the administrator to decide whether an eligible vendor-confirmed order remains payable in settlement. A wallet refund may be issued for eligible paid orders; it restores the original wallet funding sources where known, including promotional value as promotional value. This is a wallet adjustment, not a reversal of a Paystack card charge. Referral rewards are not automatically clawed back. For an order already out for delivery, physical recovery must be coordinated with Logistics. A vendor transfer already paid cannot be reversed through the normal workflow.

Where an order was paid and handed over outside Qaffy, an administrator can record an offline payment and the delivery together. This does not create a Paystack payment or debit the customer’s wallet.

### Users

Administrators can search customers by identifying and contact details, review Qaffy ID, profile, roles, orders, spend, wallet activity, subscription and referral information, and export matching customer results. Customer and order lists are paginated; filters are applied before pages are returned.

Admin user details support approved profile and subscription administration, including manual subscription grants and editing the end date of an active subscription where permitted. A manual backdated subscription may be applied to eligible vendor-confirmed, unpaid invoices within the subscription term. Paid or cancelled invoices and orders without vendor-confirmed quantities are not eligible for that treatment.

Administrators can also issue a positive wallet top-up or make an approved adjustment. Positive credits follow the debt-first allocation described above and appear in customer transaction history. The customer is notified; the credit is not represented as a Paystack payment.

### Partners

Administrators manage vendor and Logistics records, including contact details and operational status. Status updates can be made individually or in batches. Partner activity should be reviewed before approving, suspending, or removing access.

### Categories, rates, and pickup locations

Administrators maintain the active laundry categories, customer prices, vendor rates, subscription units, and subscriber overage rates. Referenced categories and pickup locations should be archived or deactivated rather than removed in a way that would damage order history.

The Admin Settings area also controls the single delivery fee for one-time orders. Changing it does not alter fees already quoted on existing orders.

Pickup locations have a customer-facing name and may include an address. Administrators can activate or deactivate a location as operations change.

### Plans

Administrators manage monthly and semester plans, price, weekly limit, service coverage, active state, and semester configuration. Changes to plan terms are for future subscriptions; current customers retain the terms captured when their subscription began.

### Mismatch review

The Admin mismatch area is an accountability and operational visibility tool. It supports searching and reviewing over-counts and under-counts and linking to the affected order. It is not an approval queue for deciding the vendor’s billing arithmetic.

### Rewards

Administrators can configure customer top-up cashback and referral campaigns. Reward settings should be reviewed before campaign launch and changed only with awareness of the customer-facing offer and financial impact.

### Notifications and customer support

Customers receive in-app notifications for key events such as pickup, delivery, vendor confirmation, payment required or confirmed, top-up, and subscription changes. Optional push notifications depend on customer opt-in and device support. A WhatsApp support link may help customers contact the business; this is not a full in-product customer/vendor messaging or case-management system.

---

## 7. Vendor settlement and payout

Vendor settlement is based on eligible work, not simply on every order placed:

1. The order must have a vendor-confirmed final count.
2. The customer invoice must be paid, or a specific approved cancellation decision must retain the order in settlement eligibility.
3. The order must not already belong to another settlement.
4. The amount is calculated using the confirmed item quantities and the applicable vendor rate for each category and service.
5. Once a settlement batch is created, its item quantities, rates, and amounts are retained for that batch so later rate-card changes do not rewrite that historical settlement.

Administrators select an eligible vendor and settlement period, review the payable amount, and create the settlement. The vendor must have an approved account and verified payout details before transfer.

The transfer may be confirmed, rejected, or left pending while the payment provider’s result is unresolved. A pending result is not proof of payment; it must be reconciled before the business treats the settlement as paid. A confirmed successful transfer marks the settlement paid. Failed transfers remain unpaid and can be addressed through the Admin Finance workflow. A reversed transfer requires review; the product does not provide a general settlement reversal or partial-settlement process.

---

## 8. Revenue, vendor liability, and platform profit

### 8.1 What the dashboard calls revenue

The platform’s operating revenue measure is composed of:

- Customer invoices recorded as paid, including eligible offline-paid invoices.
- Successful Paystack subscription-plan payments.

A wallet top-up is **not** counted as service revenue merely because money has entered a customer wallet. It is stored customer value until used. A Paystack top-up and a subscription purchase are different financial events. The dashboard does not currently include subscription purchases paid directly from the customer wallet in its plan-payment total; Finance should account for those separately.

### 8.2 Vendor amount due

Vendor amounts are based on vendor-confirmed quantities and the configured vendor rate card. The Admin Finance area separates payable work from amounts already included in settlements and from transfers already confirmed as paid. Amounts due are operational liabilities, not platform profit.

### 8.3 Platform profit shown in Qaffy

The current dashboard calculation is:

> **Platform profit = paid customer invoices + successful Paystack subscription-plan payments − confirmed successful vendor transfers**

In this dashboard formula, subscription-plan payments means successful Paystack plan payments. Date-filtered reporting uses the date a customer invoice or subscription payment is recognized and the date a vendor transfer is confirmed. Unpaid vendor settlement liability is shown separately; it is not treated as a completed payout until the transfer is successful.

### 8.4 Important accounting interpretation

The dashboard’s “platform profit” is an operating measure, **not statutory net income or a complete accounting profit statement**. It does not currently subtract all business costs. In particular, leadership should not assume it includes:

- Paystack processing and transfer fees.
- Payroll, rent, logistics overhead, taxes, marketing, or other operating expenses.
- The cost of cashback, referral rewards, or other promotional credits.
- Every refund, chargeback, reversal, or timing adjustment in a formal accounting period.
- Vendor amounts that have been earned but not yet paid are shown separately rather than deducted from this transfer-based profit figure.
- Wallet-funded subscription purchases are not included in the dashboard’s successful Paystack subscription-payment total.

Promotional credits can fund customer invoices, and the current revenue measure can include the full value of an invoice recorded as paid without treating the promotional credit as an expense in the same formula. Finance and accounting reports should therefore distinguish customer cash received, wallet liabilities, promotional credit, recognized invoice revenue, wallet-funded plan sales, earned vendor liabilities, and actual vendor cash transfers. Admin profit-withdrawal ledger entries are not bank transfers and do not change the dashboard profit calculation.

### 8.5 How to read the main dashboards

The figures below describe what the current product reports. A **current snapshot** answers “what is true now?” A **period total** answers “what activity is attributed to the selected dates?” The date range is not necessarily the same across screens, and a period total may use the date the order was created, the invoice was paid, or the vendor transfer completed.

#### Admin Overview

| Number or group | What it means | Time basis and important limits |
|---|---|---|
| **Total vendors** | Vendor accounts approved to operate. | Current snapshot; not a count of applications or vendors onboarded during the selected period. |
| **Active subscribers** | Distinct customers whose subscription is in force on the current Africa/Lagos date. | Current snapshot, not historical subscribers during the selected range. A customer with more than one qualifying subscription is counted once. A subscription with a future start date is not active yet. |
| **Unpaid invoices / unpaid amount** | Invoice count and invoice value still marked unpaid. | Current all-time snapshot and not controlled by the Overview date filter. It does not count orders that have not yet produced an invoice. |
| **Wash / Iron / Wash + Iron volume** | Physical item quantities associated with each service. | Attributed to order creation dates in the selected Overview range. These are not subscription units, and can include orders not yet vendor-confirmed or later cancelled. |
| **One-time / subscription orders** | Non-cancelled orders grouped by their billing mode. | Attributed to order creation date and filtered by the Overview range. Cancelled orders are excluded, so these counts do not represent every order ever created. |
| **Picked-up items/orders** | Items or orders in the selected created-order group whose pickup has been recorded. | Grouped by order creation date, not the date the pickup occurred. A “picked up” figure is not a processing, delivery, or completion figure. |
| **Gross revenue** | Paid customer invoices plus successful Paystack plan purchases. | Attributed to invoice/payment recognition date within the selected range. This is not a count of top-ups or cash deposits. |
| **One-time revenue** | Paid invoices for non-subscription orders. | Attributed to invoice payment/recognition date within the selected range. Includes invoices paid using eligible wallet funds or recorded offline payment, not only new card payments. |
| **Subscription revenue** | Paid invoices for subscription orders plus successful Paystack plan purchases. | Attributed to invoice/payment recognition date. Does not include wallet-funded plan purchases. Its definition differs from the Finance page’s “subscription sales” figure below. |
| **Vendor payouts** | Vendor settlement transfers confirmed successful. | Attributed to transfer completion date. A created or pending settlement is not a completed payout. |
| **Owed to vendors** | Eligible vendor-confirmed work for paid invoices, plus cancellation cases retained as payable, not already included in a paid settlement. | Attributed to order creation date and grouped by the selected range. It can include amounts sitting in pending settlements. Until a settlement snapshot exists, current vendor rates may be used; saved batch amounts are used where available. |
| **Platform profit** | Gross revenue less confirmed successful vendor transfers for the selected period. | A transfer is counted on its completion date; earned but unpaid vendor amounts are shown separately. “Profit” here is not net income, despite the card’s short “Net” helper text. |

Overview date filters include Today, This week, Last week, This month, Last month, Custom, and All time. Active subscribers, vendor count, and unpaid invoice figures are current snapshots and therefore do not change with a period filter. The chart and summary area can have separate date selections, so check both when comparing values. Order-mode counts exclude cancelled orders, while recorded item volume may still include them.

#### Admin Finance

| Number | What it means | What it does not mean |
|---|---|---|
| **Paystack balance** | Current balance reported by Paystack for the configured business account. | Not customer wallet money, not Qaffy revenue, and not profit. If unavailable, treat it as unavailable rather than zero. |
| **Total collected** | All paid customer invoices plus successful Paystack subscription-plan payments. | An all-time summary, not gross cash deposits during a selected period: customer top-ups are excluded until used to pay an invoice, while a paid invoice may have been funded earlier from a wallet or recorded as an offline payment. Wallet-funded subscription purchases are also excluded. |
| **Subscription sales** | All successful Paystack payments for subscription plans. | Does not include paid invoices for subscription orders or wallet-funded plan purchases. This is narrower than Overview’s “Subscription revenue.” |
| **Owed to vendors** | Eligible earned vendor payout not yet included in a paid settlement. | Not just the amount in pending settlement batches; it may include other eligible, not-yet-paid work. A pending transfer is still owed. |
| **Platform profit** | All-time total collected as defined above, less confirmed successful vendor transfers. | Not net income, not cash in the bank, and not a measure after all operating costs or unpaid vendor liabilities. |
| **Pending settlement / pending amount** | Settlement batches awaiting a completed payout, and their eligible payout value. | Not a confirmed transfer. A provider result that is still processing must not be described as paid. |
| **Paid settlement** | A vendor settlement whose transfer has been confirmed successful. | Not the same as all vendor earnings or all work currently payable. |
| **Profit-withdrawal ledger entry** | An internal ledger record, where present. | Not a bank transfer and does not change the platform-profit calculation. The platform withdrawal workflow is not an active payout method. |

#### Admin Users

| Number | What it means | Important limits |
|---|---|---|
| **Matching registered customers** | Customer records that match the current search and filters. | Filters apply across the result set; the visible page is only one part of that set. |
| **Active subscribers** | Distinct customers with a subscription in force today. | Current snapshot; it is not restricted to the current page or joined-date filter. |
| **Orders** | Number of recorded orders associated with that customer. | This is not a count of paid, delivered, or vendor-confirmed orders. |
| **Total paid** | Customer’s paid invoices plus successful Paystack plan payments. | Excludes wallet top-ups as deposits and excludes wallet-funded plan purchases. It is not a complete customer lifetime cash-in figure. |
| **Wallet** | One-off wallet balance plus subscription balance shown for the customer. | Does not include promotional credit, and is a balance rather than a total of historical top-ups. A negative subscription balance can reflect debt. |

The list is paginated, with ten customers per page. Export includes all records matching the filters, not only the visible page.

#### Vendor Finance

| Number | What it means | Important limits |
|---|---|---|
| **Total payable** | Eligible, vendor-confirmed work on paid invoices (or approved retained cancellation cases) that is not already assigned to a settlement. | This is work available to be settled, not a transfer already made. Before a settlement is created, the estimate can reflect current vendor rates; a created batch retains its saved quantities and amounts. |
| **Pending payout** | Amount in eligible settlement batches awaiting successful payment. | Still unpaid until the transfer is confirmed. |
| **Paid to date** | Value of settlements recorded as paid. | Does not mean that all other payable work is settled. |

Customer subscription discounts do not reduce these vendor amounts. Vendor payout is based on the confirmed physical work and the applicable vendor rates, not customer subscription units or customer price discounts.

#### Logistics activity

| Number | What it means | Important limits |
|---|---|---|
| **Picked up / Delivered** | Handoff events completed by the signed-in Logistics agent within the selected event date range and location. | These are completed handoff events, not order creation totals. |
| **Pending pickup** | Orders currently awaiting pickup that match the selected order-date range and location. | A queue count, not a count of pickups completed in that range. |
| **Pending delivery** | Paid orders currently dispatched and eligible for final delivery that match the selected order-date range and location. | An unpaid dispatched order is not included as ready for final customer handoff. |

#### Customer-facing balances and plan numbers

- **Wallet balance** is stored customer value, not laundry revenue. A top-up increases the wallet; an invoice deduction reduces it. Eligible debt may be paid first when credit is added.
- **Promotional balance** is a separate reward value and should not be added to cash wallet totals unless a report explicitly says it includes rewards.
- **Plan allowance** is shown in subscription units. It is not a count of garments. It may include rolled-over units, borrowed units, or plan-specific limits, so compare the displayed available amount with the plan’s weekly limit and term.
- **Invoice amount due** is based on the vendor-confirmed order and applicable billing rules. It can differ from the customer’s initial estimate.
- **Delivery fee** is included in the paid invoice total for an eligible one-time order, so it is included in the invoice-based collection and platform-profit figures. It is not a vendor payout; it remains part of Qaffy’s share before operating costs.
- **Transaction history** contains different event types: wallet top-ups, invoice deductions, plan purchases, and promotional credits. They are not all revenue and should not be summed together as one sales figure.

### 8.6 Worked example: how the numbers relate

The following values are illustrative only; they are not Qaffy’s actual prices or subscription weights.

1. A customer submits **one order** with **five physical garments**. The customer has a weekly allowance of 20 units. If all items are covered and the configured categories assign 1 unit to three garments and 2 units to the other two, those five garments consume **7 subscription units**, not five, leaving 13 units before any rollover, borrowing, or other usage. The order remains one order whether it contains one garment or many.
2. The customer tops up **₦10,000**. That is a wallet-funding event, not ₦10,000 of laundry revenue. The balance remains customer value until used.
3. The vendor confirms the final count and the laundry charge is **₦8,000**. If this is a one-time order with a saved **₦500** delivery fee, the final invoice is **₦8,500**. If paid from the wallet, the full paid invoice contributes **₦8,500** to the dashboard’s invoice-revenue measure. The remaining wallet balance is **₦1,500**, assuming no other balance, debt, reward, or transaction affects it. The delivery fee is retained by Qaffy and does not increase the vendor’s payout.
4. Suppose the confirmed vendor payout for that order is **₦3,000**. Before a vendor transfer succeeds, the business may show that ₦3,000 as owed, but the platform-profit formula has not yet subtracted a successful transfer. Once the transfer is confirmed, the formula subtracts **₦3,000**.
5. If the customer instead purchases a **₦5,000 plan through Paystack**, that successful plan payment is included in Finance’s subscription sales. If the customer purchases the same plan from the wallet, it is not included in that Paystack plan-payment figure.

A separate period-level profit example:

| Component | Illustrative amount |
|---|---:|
| Paid customer invoices | ₦80,000 |
| Successful Paystack plan payments | ₦20,000 |
| **Total collected under the Finance definition** | **₦100,000** |
| Confirmed successful vendor transfers | −₦30,000 |
| **Dashboard platform profit** | **₦70,000** |

If vendors have earned a further **₦12,000** that has not yet been transferred, that liability should be reviewed separately. It is not deducted from the displayed transfer-based platform-profit figure. The ₦70,000 is therefore not net income, and it does not mean the business has ₦70,000 available in its bank account.

### 8.7 Why reports can differ, and how to reconcile them

Two correct screens can show different values because they answer different questions:

- **They count different things:** a single order may contain many garments and consume a different number of subscription units.
- **They use different dates:** orders and item volume are generally grouped by order creation; invoice revenue is grouped by payment/recognition; vendor payouts are grouped by successful transfer completion; vendor amounts owed are grouped by order creation.
- **They describe different states:** an order can be created, picked up, vendor-confirmed, invoiced, paid, dispatched, delivered, and still awaiting vendor settlement at different times.
- **They use different definitions:** Overview’s subscription revenue includes paid subscription-order invoices and successful Paystack plan purchases; Finance’s subscription sales includes successful Paystack plan purchases only.
- **They are balances versus activity:** a current wallet balance is not the sum of top-ups, and a vendor payable is not the sum of successful transfers.
- **They exclude different transactions:** top-ups and wallet-funded plan purchases are not included in the payment-based collection measure; promotional credits and operating costs are not fully represented in dashboard profit.
- **They have different filters:** date, status, plan, payment state, or location filters may apply to one view but not another.

When investigating a difference, record the screen and metric name, selected date range, filters, and the business question being asked. Then compare like with like: use the same event date, payment state, order mode, and unit. For financial reconciliation, separately track wallet top-ups, invoice payments, Paystack plan sales, wallet-funded plan purchases, promotional rewards, vendor earnings, pending settlements, and successful transfers.

---

## 9. Customer and financial safeguards

The product’s operating safeguards include:

- A four-digit pickup or delivery OTP is tied to the relevant handoff and ceases to be usable after confirmation.
- Pickup and delivery events are recorded against the order.
- Vendors cannot take an order already claimed by another vendor.
- Vendor-confirmed quantities are authoritative for final customer billing.
- A customer mismatch is revealed only after vendor confirmation.
- Unpaid invoices block final customer delivery.
- Wallet credits, debits, and rewards are represented in customer transaction history.
- Customer Paystack balances update only after provider confirmation.
- Admin-issued wallet credits are distinguishable from Paystack payments and do not earn top-up cashback.
- Vendor settlement amounts are retained once a batch is created, and paid transfers are not silently reopened.

These are product controls. They do not replace operational checks, staff training, customer support procedures, financial reconciliation, or appropriate review of exceptional cases.

---

## 10. Operational exceptions and limitations

Leadership should account for the following boundaries when setting customer expectations:

- A customer cannot edit an order after pickup; changes must then be handled through the established operational support process.
- A vendor count mismatch is handled through the vendor-confirmation and invoice process, not through an Admin approval of the charge calculation.
- Vendor dispatch can occur while payment is pending, but Logistics must not complete final delivery until payment is confirmed.
- A pending provider transfer must not be reported as a successful vendor payment.
- The normal system does not reverse a successful vendor bank transfer. Cancellation of an out-for-delivery order requires coordination with Logistics.
- Referral reward reversal and some exceptional correction workflows are not part of routine customer operations.
- The product does not provide a full two-way support inbox or a general customer/vendor chat workflow.
- Admin permissions are not yet divided into granular job-specific permission levels.
- Historical and operational data are available through the portal’s lists and exports, but a separate archive product is not currently described as a dedicated workflow.

---

## 11. Production-readiness checklist for leadership

Before relying on this guide as a live operating procedure, the release owner and business operations should confirm:

1. The production environment has the required product updates and data changes.
2. Customer sign-in, profile completion, order creation, pickup, vendor claim, confirmation, invoice, top-up, payment, dispatch, and delivery have been tested end to end.
3. Paystack is configured for customer charges and vendor transfers, and successful, failed, and pending outcomes are visible to the responsible team.
4. Vendor bank details can be verified and settlements reach the intended vendor account.
5. Current customer rates, vendor rates, subscription terms, semester dates, pickup locations, cashback settings, and referral campaign terms are approved by the business.
6. Customer notifications, scheduled subscription reminders, and push-notification behavior have been checked in the supported customer environment.
7. Finance has agreed how to reconcile Paystack fees, cashback, referral rewards, offline payments, refunds, and wallet liabilities with the dashboard’s operating profit measure.
8. Operations staff understand the handoff rules, OTP handling, mismatch process, unpaid-delivery block, cancellation limits, and escalation path for exceptions.

This checklist is operational and does not expose the private technical setup required to meet it.

---

## Glossary

| Term | Business meaning |
|---|---|
| **Order reference** | The customer-facing reference used to identify an order in conversations and operations. |
| **Pickup OTP** | A short customer-provided code used by Logistics to confirm collection. |
| **Delivery OTP** | A short code used by Logistics to confirm the final handoff to the customer. |
| **Vendor-confirmed count** | The final physical item quantity accepted by the vendor during receiving review. |
| **Mismatch** | A difference between the customer-declared count and vendor-confirmed count. |
| **Invoice** | The final amount due after vendor confirmation, including eligible extra or uncovered-service charges and, for eligible one-time orders, the saved delivery fee. |
| **Delivery fee** | A flat Admin-configured charge shown at order placement for customers without an active subscription; it is added to the final invoice and retained by Qaffy. |
| **Physical item / garment** | One piece of laundry recorded on an order. It is not the same as a subscription unit. |
| **Subscription unit** | A category- and service-weighted measure of plan allowance consumed by eligible confirmed work. |
| **Wallet top-up** | Customer funds added to the Qaffy wallet; the deposit itself is not service revenue. A later paid invoice is counted under the dashboard’s revenue measure. |
| **Cashback / promotional credit** | Incentive value issued under reward rules; separate from customer-funded money and vendor earnings. |
| **Subscription allowance** | Plan entitlement used for covered service units during the subscription term. |
| **Current snapshot** | A count or balance that describes the state now, rather than activity during a selected date range. |
| **Period total** | Activity attributed to a chosen date range; the relevant date may be order creation, invoice payment, or transfer completion. |
| **Vendor payable / owed** | Eligible vendor earnings not yet covered by a paid settlement; not necessarily money already transferred. |
| **Settlement** | A grouped amount payable to a vendor for eligible, confirmed work. |
| **Vendor payout** | A settlement transfer confirmed successful. |
| **Platform profit (dashboard)** | Paid invoices and successful Paystack plan payments less confirmed successful vendor transfers; not full net income. |

