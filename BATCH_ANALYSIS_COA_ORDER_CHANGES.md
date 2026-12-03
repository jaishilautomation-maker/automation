# Batch Analysis & COA Parameter Order — Implementation Summary

**Date:** 2025  
**Project:** JSCI A-20/1 Automation  
**Reference:** COA OF MRF-CEAT-ETC-WITH DIFF ADDRESS.docx

## Overview

Fixed the parameter order in the **Batch Analysis** form, emails, reports, and COA generation to match each party's actual COA document layout exactly as printed on their issued certificates.

Previously, all three systems (form input, email, Excel report) showed parameters in a generic catalog order that did not match any customer's COA. Now each party's parameters appear in document order.

---

## Changes Made

### 1. **lib/reports/batch-analysis-params.ts**

#### Added Party-Specific Parameter Ordering

- **New constant:** `PARTY_PARAM_ORDER` — maps each party code to its COA row order (top-to-bottom as printed on certificates)
- **Parties covered:**
  - **WE-10 / WE-15** (Bridgestone) — 11 parameters
  - **Ceat R5299** — 10 parameters
  - **M2615** (MRF) — 10 parameters  
  - **BT-CS01** (Dalmia/Birla) — 7 parameters
  - **Ceat 108** (A/C CEAT resellers) — 7 parameters

- **Document source:** Pages 1–27 of the reference COA file (issued JSCI/QC/17 certificates)

#### Updated `paramsForParty` Function

- **New signature:** `paramsForParty(partyResultKeys, partyCode?)`
  - Now accepts optional `partyCode` to apply document ordering
  - Falls back to catalog order when no `partyCode` is provided or when the party has no defined order
  - Preserves backward compatibility (optional parameter)

- **Ordering logic:**
  1. If a party has a defined `PARTY_PARAM_ORDER` entry:
     - Parameters in the doc-order list appear first (in doc order)
     - Any remaining parameters the party specs but not in the list append at the end
  2. If no doc-order is defined:
     - Preserve original catalog order, filtered to party's specs
  3. Fallback: empty result → show full default set

#### Exported `PARTY_PARAM_ORDER`

- Now publicly exported so the **batch analysis page** can use it to sort input fields

---

### 2. **lib/notifications/lab-qc-emails.ts**

#### Updated `BatchAnalysisEmailArgs` Interface

- **New field:** `partyCode?: string | null`
  - Used to pass the party code to `paramsForParty` for correct ordering

#### Updated `buildBatchAnalysisEmail` Function

- **Call signature:** `paramsForParty(d.partyResultKeys, d.partyCode)`
- Email now shows parameters in the same order as the party's COA document

---

### 3. **lib/reports/generate-filled-report.ts**

#### Updated `buildBatchAnalysisWorkbook` Function

- **Added:** `const partyCode = record.party_code as string | undefined;`
- **Call signature:** `paramsForParty(partyKeys, partyCode)`
- Excel report rows now follow COA document order for the party

---

### 4. **app/(app)/lab-qc/batch-analysis/page.tsx**

#### Added Import

```typescript
import { paramsForParty, PARTY_PARAM_ORDER } from "@/lib/reports/batch-analysis-params";
```

#### Updated `buildBatchAnalysisEmail` Calls (2 places)

- **UPDATE path (line ~585):**
  ```typescript
  partyCode: partyCode || null,
  ```
- **INSERT path (line ~669):**
  ```typescript
  partyCode: partyCode || null,
  ```

#### Added Field Sorting Logic

**Before:** `visibleDefs` was just a filtered list from `testDefs` (DB `sort_order`)

**Now:** `visibleDefs` is sorted to match COA document order when a party is selected:

1. Filter `testDefs` by `only_parties` / `hide_parties` → `filteredDefs`
2. When `partyCode` has a defined `PARTY_PARAM_ORDER`:
   - Build a rank map from the doc-order list
   - Assign each test definition a rank:
     - Direct match (e.g., `mesh100_pct`) → rank from doc-order
     - Raw input (e.g., `mesh100_m`) → inherit parent result key's rank
     - Not in doc-order → append after ranked fields
   - Sort `filteredDefs` by computed rank

**Input grouping:** Raw inputs (e.g., `mesh100_m`, `mesh100_m_ret`) appear immediately after their associated calculated field (e.g., `mesh100_pct`) in the same section

---

## Testing Checklist

### 1. Batch Analysis Form

- [ ] Select **WE-10** → fields appear in Bridgestone COA order (mesh → purity → ash → heat loss → free acid → appearance → oil → …)
- [ ] Select **Ceat R5299** → fields in CEAT order (purity → acidity → ash → mesh 100/200/325 → oil → melting → SG → heat loss)
- [ ] Select **M2615** → fields in MRF order (same as CEAT R5299)
- [ ] Select **BT-CS01** → fields in Dalmia order (heat loss first, then acidity, ash, mesh 170, oil, bulk density, appearance)
- [ ] Select **Ceat 108** → fields in CODE 108 order (purity → acidity → ash → mesh 100/200 → SG → heat loss)
- [ ] Select **no party** → fields remain in default catalog order
- [ ] Raw inputs (e.g., mesh M, m) stay grouped with their calculated result

### 2. Email Notifications

- [ ] Save a batch analysis for **WE-10** → email parameters in Bridgestone order
- [ ] Save for **M2615** → email parameters in MRF order
- [ ] Save with no party → email shows full default set in catalog order

### 3. Excel Reports

- [ ] Generate In-Process report for **Ceat R5299** → rows in CEAT order
- [ ] Generate Final Inspection for **BT-CS01** → rows in Dalmia order
- [ ] Generate with no party → rows in catalog order

### 4. COA Generation (Generate COA Page)

- [ ] Generate COA for **M2615** → table rows follow MRF COA layout (Sr. 1–8 as per issued certificate)
- [ ] Generate for **WE-10** → Bridgestone layout (13 rows as per issued COA)
- [ ] Generate for **Ceat 108** → CODE 108 layout

---

## Document Reference Mapping

| Party Code | Document Pages | Key Parameters | Notes |
|------------|---------------|----------------|-------|
| WE-10 / WE-15 | 1–2 | 11 params: mesh100 → purity (as insol) → ash → heat loss → free acid → appearance → oil → softening → acetone → melting → total sulphur | Free Acid uses ZEN-Z-ZAI method |
| Ceat R5299 | 3–13 | 10 params: purity → acidity → ash → mesh 100/200/325 → oil → melting → SG → heat loss | GTIC F 2405 (no hyphen) |
| M2615 | 14–19, 21 | 10 params: same as Ceat R5299 | GTICF 2405 (no space) |
| BT-CS01 | 20 | 7 params: heat loss → acidity → ash → mesh 170 (88µ) → oil → bulk density → appearance | Mesh 170 is first mesh row |
| Ceat 108 | 22–27 | 7 params: purity → acidity → ash → mesh 100/200 → SG → heat loss | No oil content row |

---

## Backward Compatibility

All changes are **backward compatible**:

- `paramsForParty` accepts an optional `partyCode` parameter (existing callers that omit it still work)
- Parties without a defined `PARTY_PARAM_ORDER` entry fall back to catalog order
- No database schema changes — all ordering is code-based

---

## Future Additions

To add a new party's COA order:

1. Open the party's issued JSCI/QC/17 certificate
2. List the parameters top-to-bottom (Sr. 1 → Sr. 12)
3. Add the party code and parameter list to `PARTY_PARAM_ORDER` in `lib/reports/batch-analysis-params.ts`
4. No code changes needed elsewhere — ordering automatically applies to form, email, and report

---

## Files Modified

1. `lib/reports/batch-analysis-params.ts`
2. `lib/notifications/lab-qc-emails.ts`
3. `lib/reports/generate-filled-report.ts`
4. `app/(app)/lab-qc/batch-analysis/page.tsx`

**Total:** 4 files  
**Lines added/modified:** ~180 lines (including comments and formatting)
