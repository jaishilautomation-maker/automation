# Store In-charge Quick Reference Guide

## Automatic Stock Updates — How It Works

### ✅ What Happens Automatically

When a production batch is **completed and approved by Lab**, the system automatically:

1. **Deducts raw materials** that were used (oil, sulphur, etc.)
2. **Adds finished goods** that were produced

You don't need to do anything manually — the stock balances update themselves!

---

## 📋 Your Daily Workflow

### Step 1: Issue Materials (Before Production)

**Option A: Use "Oil Issue" Button (For Oil Only)**
1. Go to: **Stores → Job Cards** tab
2. Find job card waiting for oil (yellow "Pending Oil Issue" badge)
3. Click the job card to open details
4. Select oil type from dropdown
5. Enter quantity to issue
6. Click "Issue Oil and Send to Operator"
7. ✅ **Stock is deducted immediately**

**Option B: Create Material Issue Slip (For Any Materials)**
1. Go to: **Stores → Issue Slip** tab
2. Fill in slip number, plant, date
3. Enter "Used For" (e.g., "Job JB-0451 / Batch BATCH-101")
4. Add material lines:
   - Select material from dropdown
   - Enter quantity required
   - Enter quantity issued
5. Add more materials if needed (click "+ Add Material Line")
6. Click "Confirm Material Issue"
7. ✅ **All materials deducted immediately**

### Step 2: Wait for Production

- Operator runs the batch
- Operator enters actual production quantity
- Lab tests and approves the batch

### Step 3: Check Stock (After Approval)

**Automatic updates happen when Lab approves:**
- ✅ Finished goods stock **increases** by production quantity
- ✅ Raw materials already deducted (when you issued them)
- ⚠️ If you forgot to issue materials → system deducts using formulas (oil/sulphur only)

---

## 📊 How to Track Material Usage

### View History for Any Material

1. Go to: **Stores → Stock Ledger** tab
2. Click on the material (e.g., "Crude Sulphur", "Chem Grind Oil")
3. Scroll to **Stock Movement History** section
4. See all transactions with:
   - Date
   - Transaction type (Received / Issued / Returned)
   - Quantity
   - **Batch Number** ← Shows which batch used this material
   - **Job Card** ← Shows which job card
   - Issue Slip Number (if issued via slip)

### Search for Specific Batch

1. In Stock Movement History section
2. Type batch number in search box (e.g., "BATCH-101")
3. Results show all materials used for that batch

### Filter by Transaction Type

Use the filter chips at top of history:
- **All** — Show everything
- **Received** — Only stock received (green rows)
- **Issued** — Only materials issued for production (red rows)
- **Returned** — Unused materials returned
- **Adjustment** — Manual corrections

### Filter by Date Range

- Set "From Date" and "To Date" to see transactions in specific period

---

## ⚠️ Important: No Double-Deduction

### The system is smart:

✅ **If you issued oil via "Oil Issue" button:**
- System remembers this
- When Lab approves → **skips** auto-deduction
- Result: Oil deducted **once** (when you issued it)

✅ **If you created Material Issue Slip:**
- System remembers which materials were in the slip
- When Lab approves → **skips** auto-deduction for those materials
- Result: Each material deducted **once** (when you issued it)

⚠️ **If you forgot to issue materials:**
- System cannot find your issue record
- When Lab approves → **auto-deducts** using formula
- Oil: Uses actual oil consumption from job card
- Sulphur: Uses production quantity × purity ratio
- Other materials: **Not auto-deducted** (you must use Issue Slip)

### Best Practice:
✨ **Always create Issue Slip or use Oil Issue button** — this gives you full control and accurate tracking!

---

## 🔍 Example: Complete Batch Tracking

### Batch BATCH-101 (Ceat R5299)

**1. You issued materials (Dec 3):**
- Crude Sulphur: 250 kg (via Issue Slip IS-032)
- Chem Grind Oil: 15 kg (via Issue Slip IS-032)
- Stock deducted immediately ✅

**2. Production completed (Dec 3):**
- Operator entered: 400 kg actual production
- Lab approved: Status → Finalized

**3. Automatic updates (Dec 3):**
- Finished Goods "Ceat R5299": **+400 kg** ✅
- System checked: Sulphur already issued? YES (found IS-032)
- System checked: Oil already issued? YES (found IS-032)
- Result: **No double-deduction** ✅

**4. View in Stock Ledger History:**

**Crude Sulphur:**
| Date | Type | Quantity | Batch | Job Card | Slip No |
|------|------|----------|-------|----------|---------|
| 03/12 | Issued | -250 kg | BATCH-101 | JB-0451 | IS-032 |

**Chem Grind Oil:**
| Date | Type | Quantity | Batch | Job Card | Slip No |
|------|------|----------|-------|----------|---------|
| 03/12 | Issued | -15 kg | BATCH-101 | JB-0451 | IS-032 |

**Ceat R5299 (Finished Goods):**
| Date | Type | Quantity | Batch | Job Card | Remarks |
|------|------|----------|-------|----------|---------|
| 03/12 | Received | +400 kg | BATCH-101 | JB-0451 | Auto: FG receipt |

---

## 📞 Common Questions

### Q: Can I edit an Issue Slip after creating it?
**A:** Yes! Click the slip in Recent Slips section → Edit quantities → Save.
- If you reduce quantity: unused material returns to stock
- If you increase quantity: additional material deducted
- System updates only the **difference** (no double-deduction)

### Q: What if I issued too much material?
**A:** Edit the Issue Slip and reduce the quantity. The excess returns to stock automatically.

### Q: What if production is rejected and needs rework?
**A:** Materials stay deducted. If you need to issue more materials for rework:
- Use "Oil Issue" button again (for oil)
- Create new Issue Slip (for other materials)

### Q: Can I see which materials were used across all batches?
**A:** Yes! Go to Stock Ledger → Select material → History → Set date range → See all batches.

### Q: What if I see duplicate deductions?
**A:** This should not happen (system has guards). If it does:
1. Take screenshot
2. Note the job card ID and batch number
3. Report to system admin
4. Do NOT create manual correction (wait for fix)

### Q: How do I add stock when new materials arrive?
**A:** 
1. Go to Stock Ledger → Click the material
2. Click "+ Add Stock (Received)" button
3. Enter quantity, date, source (e.g., "New Stock Received")
4. Add invoice no or vehicle no in Remark
5. Click "Confirm Stock Addition"

---

## 🎯 Daily Tasks Checklist

**Morning:**
- [ ] Check "Pending Oil Issue" job cards
- [ ] Issue oil for today's production batches
- [ ] Create Material Issue Slips for special materials (if needed)

**During Day:**
- [ ] Monitor stock balances (Stock Ledger tab)
- [ ] Check if any materials are below threshold (yellow/red warning)
- [ ] Create PRN (Purchase Requisition) if stock low

**End of Day:**
- [ ] Review Recent Slips (verify all issued correctly)
- [ ] Check Stock Movement History for today's batches
- [ ] Verify finished goods increased for completed batches

---

## ⚡ Quick Links

- **Issue Oil:** Stores → Job Cards → Click job card → Issue Oil
- **Create Slip:** Stores → Issue Slip → Fill form → Confirm
- **View Stock:** Stores → Stock Ledger → Click material
- **Check History:** Stock Ledger → Material → Scroll to History section
- **Add Stock:** Stock Ledger → Material → "+ Add Stock" button

---

**Need Help?** Contact IT support or refer to detailed guide: `STOCK_LEDGER_AUTO_UPDATE.md`
