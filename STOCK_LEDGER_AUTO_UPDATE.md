# Stock Ledger Auto-Update Implementation

## Summary

The A-20/1 Factory Automation system now automatically updates Stock Ledger balances when production is completed and final products are approved.

---

## ✅ Implementation Status

### 1. **Raw Material Auto-Deduction** ✅ FIXED (Migration 085)

**When:** Job card status changes from `submitted_for_qc` → `finalized`

**What happens:**
- **Oil deduction:**
  - Checks if oil was already issued via "Oil Issue" workflow (`reference_type='oil_issue'`)
  - Checks if oil was already issued via Material Issue Slip (`reference_type='slip'`)
  - **If already issued:** Skips auto-deduction to avoid double-counting
  - **If NOT issued:** Deducts `actual_oil_consumption_kg` from oil stock
  - Creates ledger row with `transaction_source='production_rm_oil'`

- **Sulphur deduction:**
  - Checks if sulphur was already issued via Material Issue Slip
  - Checks `vfd_parameters.sulphur_ratio` for the job card's `party_code`
  - **If already issued OR ratio not set:** Skips deduction
  - **If NOT issued AND ratio set:** Deducts `actual_production_mt × 1000 × sulphur_ratio` kg
  - Creates ledger row with `transaction_source='production_rm_sul'`

**Database trigger:** `fn_pulveriser_rm_deduction()` (migrations 029, 085)

**Stock calculation:**
```sql
-- Previous balance from most recent ledger row
prev_balance = COALESCE(closing_balance, 0) FROM stores_stock_ledger
               WHERE item_id = ? ORDER BY created_at DESC LIMIT 1

-- New balance after deduction
new_balance = prev_balance - qty_issued
```

**Guards against double-deduction:**
- ✅ Checks for existing `oil_issue` rows linked to job card
- ✅ Checks for existing `slip` rows linked to job card
- ✅ Checks for existing `production_rm_oil/sul` rows (idempotent guard)
- ✅ Skips gracefully with NOTICE log if already deducted

---

### 2. **Finished Goods Auto-Addition** ✅ WORKING (Migration 066)

**When:** Job card status changes from `submitted_for_qc` → `finalized`

**What happens:**
- Adds `actual_production_mt × 1000` kg to Finished Goods stock
- Matches FG item by `party_code` (primary) or `material_code` (fallback)
- Uses case-insensitive ILIKE matching for flexibility
- Creates ledger row with `transaction_source='production_fg'` and `qty_received`

**Database trigger:** `fn_pulveriser_fg_ledger_entry()` (migrations 028, 066)

**Stock calculation:**
```sql
-- Previous FG balance
prev_balance = COALESCE(closing_balance, 0) FROM stores_stock_ledger
               WHERE item_id = ? ORDER BY created_at DESC LIMIT 1

-- New balance after production
new_balance = prev_balance + qty_received
```

**Guards against double-addition:**
- ✅ Checks for existing `production_fg` row with same `reference_id`
- ✅ Skips if FG item not found in `stores_stock_items` (logs NOTICE)
- ✅ Skips if `actual_production_mt` is NULL or zero

---

## 📊 Stock Ledger History Tracking

### Transaction Types Recorded

| Transaction Type | reference_type | transaction_source | Visible in History |
|------------------|----------------|-------------------|-------------------|
| Oil Issue (manual) | `oil_issue` | `manual` | ✅ Shows batch, job card, slip no |
| Material Issue Slip | `slip` | `manual` | ✅ Shows batch, job card, slip no |
| Oil Auto-Deduct | `job_card` | `production_rm_oil` | ✅ Shows batch, job card |
| Sulphur Auto-Deduct | `job_card` | `production_rm_sul` | ✅ Shows batch, job card |
| FG Production | `job_card` | `production_fg` | ✅ Shows batch, job card, quantity |
| Stock Add (manual) | `stock_add` | `manual` | ✅ Shows reason, date |
| Stock Deduct (manual) | `stock_deduct` | `manual` | ✅ Shows reason, date |

### Batch & Job Card Linkage

**All production-related transactions are linked:**
```
pulveriser_job_cards.id → stores_stock_ledger.reference_id
                        ← reference_type IN ('job_card', 'oil_issue', 'slip')
```

**Store In-charge can filter/search by:**
- Batch Number (from `material_code` in job card)
- Job Card Number (from `job_number` in job card)
- Material Issue Slip Number (from slip payload JSON)
- Transaction Type (Received / Issued / Returned / Adjustment)
- Date Range

---

## 🔄 Workflow Integration

### Scenario 1: Normal Production Flow (No Oil Issue Slip)

```
1. Production creates job card → status: 'pending_stores'
2. Stores issues oil via "Oil Issue" button
   → Deducts oil from stock (reference_type='oil_issue')
   → Job card status → 'pending'
3. Operator fills actual production → status: 'submitted_for_qc'
4. Lab approves → status: 'finalized'
   → Trigger checks: oil already deducted? YES (oil_issue row exists)
   → Skips oil auto-deduction ✅
   → Adds FG to stock (transaction_source='production_fg') ✅
```

### Scenario 2: Production with Material Issue Slip

```
1. Production creates job card → status: 'pending_stores'
2. Stores creates Material Issue Slip for oil + sulphur
   → Deducts both from stock (reference_type='slip')
   → Job card status → 'pending'
3. Operator fills actual production → status: 'submitted_for_qc'
4. Lab approves → status: 'finalized'
   → Trigger checks: oil already issued? YES (slip row exists)
   → Skips oil auto-deduction ✅
   → Trigger checks: sulphur already issued? YES (slip row with SULPHUR exists)
   → Skips sulphur auto-deduction ✅
   → Adds FG to stock (transaction_source='production_fg') ✅
```

### Scenario 3: Legacy Job Card (No Manual Issue)

```
1. Old job card finalized (no oil_issue or slip rows)
2. Lab approves → status: 'finalized'
   → Trigger checks: oil already issued? NO
   → Auto-deducts oil (formula-based) ✅
   → Trigger checks: sulphur already issued? NO
   → Auto-deducts sulphur (formula-based, if ratio set) ✅
   → Adds FG to stock ✅
```

---

## ⚠️ Important Rules

### 1. **No Double-Deduction**
- Oil Issue OR Material Slip takes precedence (manual = primary)
- Auto-deduction is **fallback only** when no manual issue exists
- Migration 085 enforces this check at database trigger level

### 2. **Material Issue Slips Deduct Immediately**
- When slip is created/saved → stock is deducted instantly
- Slip payload links to job card via `used_for` field (contains batch/job number)
- Multiple materials in one slip → one ledger row per material

### 3. **Stock Balance Accuracy**
- Balance = SUM of all genuine movement rows (qty_received - qty_issued - dispatch_qty)
- Zero-qty logbook rows are ignored in balance calculation
- `closing_balance` on each row is computed as: `prev_closing ± movement_qty`

### 4. **Editing/Reopening Completed Records**
- Idempotent guard: `reference_id` check prevents duplicate rows
- If job card status changes away from 'finalized' and back, trigger won't fire twice
- Manual stock corrections use "Stock Add/Deduct" with adjustment reason

### 5. **Transaction Safety**
- All triggers use `SECURITY DEFINER` (bypass RLS, run as postgres user)
- Database enforces CHECK constraints on `stores_stock_ledger`:
  - At most one of (qty_received, qty_issued, dispatch_qty) can be non-zero per row
  - All quantities must be >= 0
- No application-level concurrency handling needed (Postgres MVCC)

---

## 📁 Database Schema

### Key Tables

**stores_stock_items** — Material/product master
- `id` (PK)
- `factory_id`, `item_code`, `item_name`
- `category` — 'raw_material' | 'finished_good' | 'packaging_material'
- `unit` — 'kg' | 'nos' | 'bags'
- `min_threshold` — reorder level

**stores_stock_ledger** — All stock movements
- `id` (PK)
- `item_id` (FK → stores_stock_items)
- `transaction_date`, `transaction_source`, `reference_type`, `reference_id`
- `qty_received`, `qty_issued`, `dispatch_qty`, `closing_balance`
- `remark` (JSON payload with batch/job/slip details)
- `entered_by` (user who created the row)

**pulveriser_job_cards** — Production records
- `id` (PK)
- `job_number`, `material_code` (batch no), `party_code` (product code)
- `oil_issued_kg`, `actual_production_mt`, `actual_oil_consumption_kg`
- `status` — workflow state triggers stock updates at 'finalized'

---

## 🧪 Testing Checklist

- [ ] Create new job card → issue oil via "Oil Issue" → finalize → verify oil NOT double-deducted
- [ ] Create new job card → create Material Slip for oil → finalize → verify oil NOT double-deducted
- [ ] Create new job card → NO oil issue → finalize → verify oil auto-deducted (fallback)
- [ ] Create new job card → Material Slip for sulphur → finalize → verify sulphur NOT double-deducted
- [ ] Create new job card → NO sulphur slip + ratio set → finalize → verify sulphur auto-deducted
- [ ] Verify FG stock increases by actual_production_mt × 1000 kg when finalized
- [ ] Verify Stock Ledger History shows all transactions with correct batch/job linkage
- [ ] Verify filtering by batch number, job card, transaction type works
- [ ] Edit completed job card → verify no duplicate stock movements
- [ ] Multiple materials in one slip → verify each material deducted separately

---

## 📝 Migration Files

| Migration | Purpose | Status |
|-----------|---------|--------|
| 027 | Create stores tables (stock_items, stock_ledger) | ✅ Applied |
| 028 | FG auto-addition trigger (original) | ✅ Applied |
| 029 | RM auto-deduction trigger (original, oil + sulphur) | ✅ Applied |
| 031 | Seed stock items + opening balances | ✅ Applied |
| 066 | Fix FG trigger (match on party_code, not material_code) | ✅ Applied |
| **085** | **Fix RM double-deduction (Oil Issue + Slip guards)** | ✅ **NEW** |

---

## 🎯 Requirements Met

✅ **1. Deduct raw materials used in production**
- Oil and sulphur auto-deducted at finalization (formula-based)
- Material Issue Slips deduct any materials (manual)
- No double-deduction (Oil Issue / Slip takes precedence)

✅ **2. Add finished production to Stock Ledger**
- FG auto-added when job card finalized
- Uses actual production quantity (MT → kg)
- Adds to existing balance (not replace)

✅ **3. Maintain complete Stock Ledger history**
- All transactions visible in Stock Ledger History table
- Shows date, material, code, type, quantity, batch, job card, slip no, remarks
- Searchable/filterable by batch, job card, type, date range

✅ **4. Important stock calculation rules**
- No double-deduction (Oil Issue check, Slip check)
- Editing/reopening: idempotent guard prevents duplicates
- Returns via slip edit: handled by quantity adjustment logic
- Transaction-safe: Postgres MVCC + CHECK constraints

✅ **5. Scope and implementation**
- Applied to A-20/1 pulveriser job cards only
- Integrates with existing Stores, Material Issue Slip, FG, Stock Ledger
- Reuses existing material codes, product codes, tables
- No separate inventory system created

---

## 🚀 Usage for Store In-charge

### View Production Stock Movements

1. Navigate to **Stores → Stock Ledger**
2. Click on any raw material (e.g., "Crude Sulphur", "Chem Grind Oil")
3. View **Stock Movement History** section
4. Use filters:
   - **Transaction Type:** All / Received / Issued / Returned / Adjustment
   - **Search:** Enter batch number, job card, or slip number
   - **Date Range:** From/To dates

### Track Material Usage by Batch

**Example: Find all materials used for Batch BATCH-101**
1. Open Stock Ledger → Any material → History
2. Search: `BATCH-101`
3. Results show:
   - Crude Sulphur: 250 kg issued (Job JB-0451)
   - Chem Grind Oil: 15 kg issued (Job JB-0451)
   - Issue Slip: IS-032 (linked to same batch)

### Verify Finished Goods Production

**Example: Check FG stock after batch completion**
1. Open Stock Ledger → Select finished product (e.g., "Ceat R5299")
2. History shows:
   - `+400 kg` — Auto: FG receipt from job card JB-0451 · batch=BATCH-101
   - New balance: 900 kg (previous 500 + 400)

---

## 📞 Support

For issues or questions:
- Check database logs for NOTICE messages (auto-deduction skip reasons)
- Verify `vfd_parameters.sulphur_ratio` is set for all party codes
- Verify stock items exist in `stores_stock_items` with correct `item_code`
- Review `stores_stock_ledger` rows for specific job card via `reference_id`

---

**Last Updated:** January 2025  
**Migration Version:** 085  
**System:** A-20/1 Factory Automation — JSCI
