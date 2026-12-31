
"use client";

// =============================================================================
// Lab QC — Batch Analysis (Sulphur Powder, Factory A 20/1)
//
// One analysis per batch (UNIQUE batch_id on batch_analysis table).
// User enters a BATCH NUMBER (text input). If existing → loads for edit.
// If new → creates batch on save then inserts analysis.
//
// test_results driven by qc_test_definitions WHERE material_id = SULPHUR_POWDER
//                                               AND phase = 'B'
// =============================================================================

import { useEffect, useState, useCallback, useRef } from "react";
import { fmtDMY } from "@/lib/format-date";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase-browser";
import DateField from "@/components/DateField";
import { useModule } from "@/lib/module-context";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast-context";
import { useFormDraft, draftKey } from "@/lib/use-form-draft";
import { evalFormula } from "@/lib/formula";
import { notifyQcFinalized } from "@/lib/qc-exchange/notify";
import QcFieldRenderer, { type PhotoUploadProps } from "@/components/QcFieldRenderer";
import type { PhotoUploaderHandle } from "@/components/PhotoUploader";
import type { QcTestDefinition, BatchAnalysis } from "@/lib/types";
import { notifyEvent } from "@/lib/notifications/notify-client";
import { notifyReport } from "@/lib/reports/notify-report-client";
import { buildBatchAnalysisEmail } from "@/lib/notifications/lab-qc-emails";
import { paramsForParty, PARTY_PARAM_ORDER } from "@/lib/reports/batch-analysis-params";
import { applySpecAliases, coaDecimalsFor } from "@/lib/coa/catalog";

// Decimal places for a calculated result = the digits printed on the selected
// party's COA (lib/coa/catalog.ts PARTY_COA_FORMAT, taken from the issued
// certificates; e.g. CEAT mesh 200 = 3, MRF = 2, Dalmia heat loss = 2,
// Apollo oil = 2). Bridgestone free acid always keeps 5 (0.00035).
// No party selected = the previous 4-decimal working precision.
// Results cut off (not rounded) at the COA decimals, per party:
// CEAT R5299 oil content 1.085 → 1.08 (lab rule), not 1.09.
const TRUNCATE_RESULTS: Record<string, string[]> = {
  "Ceat R5299": ["oil_percent"],
};
function truncTo(v: number, dp: number): number {
  const f = Math.pow(10, dp);
  // small epsilon so float noise (1.0799999…) doesn't drop a digit
  return Math.trunc(v * f + (v >= 0 ? 1e-9 : -1e-9)) / f;
}
function resultDecimals(key: string, party: string): number | undefined {
  if (key === "free_acid_percent") return coaDecimalsFor(party || null, key) ?? 5;
  if (!party) return undefined;
  return coaDecimalsFor(party, key);
}
import { useFieldAudit } from "@/lib/use-field-audit";
import { flushPhotoUploads, PHOTO_UPLOAD_FAILED_MSG } from "@/lib/upload";
import { ANALYSIS_BY_KEY } from "@/lib/lab-qc/analysis-by";
import AnalysisBySelect from "@/components/AnalysisBySelect";
import AddPartyModal from "@/components/AddPartyModal";

interface PartyOption {
  party_code: string;
  customer_name: string | null;
}

interface SpecRow {
  parameter: string;
  parameter_label: string;
  unit: string | null;
  min_value: number | null;
  max_value: number | null;
  target_value: number | null;
  needs_verification: boolean;
  display_as_passing: boolean;
  /** Text specification (e.g. Jayam "Almost clear-clear solution"); no numeric limits. */
  fixed_pass_text?: string | null;
}

// A-20/1: result fields entered as a dropdown (Complies / Does not comply / Other)
// instead of raw inputs. The stored value is the chosen text, never calculated.
const COMPLIES_KEYS: Record<string, string[]> = {
  Ceyenar:   ["purity_percent"],
  Jayam:     ["purity_percent", "colour_appearance"],
  "BT-CS01": ["colour_appearance"],
  LANXESS:   ["colour_appearance"],
  UPL:       ["colour_appearance"],
  "WE-10":   ["oil_type"],
  "WE-15":   ["oil_type"],
};
// Bridgestone oil type: one correctly spelled choice (+ Other in the form).
const OIL_TYPE_CHOICES: string[] = ["Naphthenic Oil"];
// Usual Appearance results, offered after the party's own spec text.
const DEFAULT_APPEARANCE_CHOICES: string[] = ["Yellow Powder", "Bright Yellow Powder"];
// Raw input → result key, for inputs the suffix-stripping rules can't map.
const EXTRA_INPUTS: Record<string, string> = {
  insol_toluene_residual_mass: "insolubility_toluene",
  insol_toluene_sample_mass:   "insolubility_toluene",
  // Specific gravity (pycnometer) and bulk density inputs
  sg_w1: "sg_value", sg_w2: "sg_value", sg_w3: "sg_value", sg_w4: "sg_value", sg_sl: "sg_value",
  bd_mass: "bd_value", bd_volume: "bd_value",
  // Ceyenar Active Ingredient (purity method)
  active_ingredient_e: "active_ingredient_percent",
  active_ingredient_w1: "active_ingredient_percent",
  active_ingredient_w2: "active_ingredient_percent",
};
const isCompliesKey = (party: string, key: string): boolean =>
  !!COMPLIES_KEYS[party]?.includes(key);
// Parties whose Appearance dropdown offers fixed result choices (+ Other) instead
// of Complies / Does not comply.
const APPEARANCE_CHOICES: Record<string, string[]> = {
  LANXESS: ["Bright Yellow Powder"],
  UPL: ["Bright yellow colored free flowing powder, free from lumps and visible extraneous matter."],
};
// Ceyenar's issued COA prints lower-case "complies"; Jayam / Birla print "Complies".
const compliesChoices = (party: string): [string, string] =>
  party === "Jayam" || party === "BT-CS01" || party === "LANXESS" ? ["Complies", "Does not comply"] : ["complies", "does not comply"];

type RiskStatus = "pass" | "fail" | "none";

const APOLLO_PARTY = "Apollo 160108";

type ReworkAction = "downgrade_grade_b" | "reroute_repackaging";

export default function BatchAnalysisPage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const { activeFactory } = useModule();
  const supabase = createClient();

  // ── Draft autosave ──────────────────────────────────────────────────────
  const pathname = usePathname();
  interface DraftShape {
    batchNumber: string;
    partyCode: string;
    values: Record<string, string>;
    analysisDate: string;
    mfgDate: string;
    jobNo: string;
    shift: string;
    lotNo: string;
    remarks: string;
    reworkAction: ReworkAction | "";
  }
  const draft = useFormDraft<DraftShape>(
    draftKey(pathname, activeFactory?.id, user?.id),
  );
  const d0 = draft.restored;
  // One-time snapshot of the restored draft, captured at mount. The defs-load
  // effect seeds `values` from THIS (not the live `d0`), because `d0` changes on
  // every autosave (localStorage write) and must NOT re-trigger the seed — that
  // would wipe/clobber what the chemist is actively typing.
  const [initialDraft] = useState<DraftShape | null>(() => draft.restored);

  // Batch number (free text)
  const [batchNumber, setBatchNumber] = useState(d0?.batchNumber ?? "");
  const [resolvedBatchId, setResolvedBatchId] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);

  // Test definitions
  const [testDefs, setTestDefs]         = useState<QcTestDefinition[]>([]);
  const [loadingDefs, setLoadingDefs]   = useState(true);

  // Existing analysis for resolved batch (null = none yet)
  const [existingAnalysis, setExistingAnalysis] = useState<BatchAnalysis | null>(null);

  // Party selection + customer specs (for live pass/fail)
  const [parties, setParties]           = useState<PartyOption[]>([]);
  const [showAddParty, setShowAddParty] = useState(false);
  const [editPartyCode, setEditPartyCode] = useState<string | null>(null);
  const [customParties, setCustomParties] = useState<Set<string>>(new Set());
  const [partiesVersion, setPartiesVersion] = useState(0);
  const [partyCode, setPartyCode]       = useState(d0?.partyCode ?? "");
  const [specs, setSpecs]               = useState<SpecRow[]>([]);

  // Form state
  const [values, setValues]             = useState<Record<string, string>>({});
  // Dropdown result fields where the chemist picked "Other" (free text).
  const [otherKeys, setOtherKeys]       = useState<Set<string>>(new Set());
  const [analysisDate, setAnalysisDate] = useState(d0?.analysisDate ?? new Date().toISOString().slice(0, 10));
  // Manufacturing date — defaults to today, chemist can override if the batch
  // was produced on a different day than the analysis.
  const [mfgDate, setMfgDate]           = useState(d0?.mfgDate ?? new Date().toISOString().slice(0, 10));
  // JSCI/QC/16 Final Inspection header fields (stored in test_results JSONB).
  const [jobNo, setJobNo]               = useState(d0?.jobNo ?? "");
  const [shift, setShift]               = useState(d0?.shift ?? "");   // "day" | "night" | ""
  const [lotNo, setLotNo]               = useState(d0?.lotNo ?? "");
  // Who physically ran the analysis (login user stays authoritative as chemist_id).
  // Stored in test_results.analysis_by.
  const [analysisBy, setAnalysisBy]     = useState("");
  const [remarks, setRemarks]           = useState(d0?.remarks ?? "");
  const [reworkAction, setReworkAction] = useState<ReworkAction | "">(d0?.reworkAction ?? "");
  const [submitting, setSubmitting]     = useState(false);
  const uploaderRefs = useRef<Record<string, PhotoUploaderHandle | null>>({});
  const audit = useFieldAudit();

  // Autosave the live form state on every change (debounced inside the hook).
  const draftSave = draft.save;
  useEffect(() => {
    draftSave({
      batchNumber, partyCode, values, analysisDate, mfgDate,
      jobNo, shift, lotNo, remarks, reworkAction,
    });
  }, [batchNumber, partyCode, values, analysisDate, mfgDate,
      jobNo, shift, lotNo, remarks, reworkAction, draftSave]);


  // -------------------------------------------------------------------------
  // Load test definitions (phase = 'B' for batch analysis)
  // -------------------------------------------------------------------------
  useEffect(() => {
    supabase
      .from("materials")
      .select("id")
      .eq("code", "SULPHUR_POWDER")
      .single()
      .then(({ data: mat }) => {
        if (!mat) { setLoadingDefs(false); return; }
        return supabase
          .from("qc_test_definitions")
          .select("*")
          .eq("material_id", mat.id)
          .eq("phase", "B")
          .eq("is_active", true)
          .order("sort_order");
      })
      .then(res => {
        if (res) {
          const defs = (res.data ?? []) as QcTestDefinition[];
          setTestDefs(defs);
          const init: Record<string, string> = {};
          defs.forEach(d => { init[d.test_key] = ""; });
          // Merge the one-time restored draft over the blank init so restored
          // input survives a tab/browser close — WITHOUT re-seeding on later
          // autosaves (initialDraft is captured once at mount).
          setValues({ ...init, ...(initialDraft?.values ?? {}) });
        }
        setLoadingDefs(false);
      });
  }, [supabase, initialDraft]);

  // -------------------------------------------------------------------------
  // Load party list (single master — §0)
  // -------------------------------------------------------------------------
  useEffect(() => {
    supabase
      .from("parties")
      .select("party_code, customer_name")
      .eq("is_active", true)
      .not("party_code", "in", '("SULPHUR_A_GRADE","SULPHUR_B_GRADE")')
      .order("party_code")
      .then(({ data }) => setParties((data ?? []) as PartyOption[]));
  }, [supabase, partiesVersion]);
  // Parties added through "Add Party" (editable / deletable). Ignored until migration 133 is applied.
  useEffect(() => {
    supabase.from("parties").select("party_code").eq("is_custom", true).eq("is_active", true)
      .then(({ data, error }) => setCustomParties(error ? new Set() : new Set((data ?? []).map((p: { party_code: string }) => p.party_code))));
  }, [supabase, partiesVersion]);

  // -------------------------------------------------------------------------
  // Load customer specs for the selected party (drives live pass/fail)
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (!partyCode) { setSpecs([]); return; }
    supabase
      .from("coa_customer_specs")
      .select("parameter, parameter_label, unit, min_value, max_value, target_value, needs_verification, display_as_passing, fixed_pass_text")
      .eq("party_code", partyCode)
      .eq("is_active", true)
      // moisture_percent specs are checked against the Heat Loss field (073)
      .then(({ data }) => setSpecs(applySpecAliases((data ?? []) as SpecRow[])));
  }, [partyCode, supabase]);

  // -------------------------------------------------------------------------
  // Pass/fail evaluation of a single value against its spec
  // -------------------------------------------------------------------------
  const specFor = useCallback(
    (paramKey: string): SpecRow | undefined => specs.find(s => s.parameter === paramKey),
    [specs]
  );

  const statusFor = useCallback(
    (paramKey: string, rawVal: string): RiskStatus => {
      const spec = specFor(paramKey);
      if (!spec) return "none";
      const v = parseFloat(rawVal);
      if (rawVal === "" || isNaN(v)) return "none";
      // For passing-basis rows (MRF mesh), the stored value is % retained.
      // Derive % passing = 100 - retained before comparing against spec limits
      // (which are also on the passing basis).
      const compareVal = spec.display_as_passing ? 100 - v : v;
      if (spec.min_value != null && compareVal < spec.min_value) return "fail";
      if (spec.max_value != null && compareVal > spec.max_value) return "fail";
      return "pass";
    },
    [specFor]
  );

  // Human-readable spec limit text (e.g. "min 98", "max 0.02", "113–121")
  const specText = useCallback((s: SpecRow): string => {
    const parts: string[] = [];
    if (s.min_value != null) parts.push(`min ${s.min_value}`);
    if (s.max_value != null) parts.push(`max ${s.max_value}`);
    const base = parts.join(" · ") || "—";
    return s.target_value != null ? `${base} (target ${s.target_value})` : base;
  }, []);

  // Inline badge rendered to the right of a field: spec limit + pass/fail.
  // Returns null when the parameter has no spec row for the selected party.
  // A spec row that exists but has no min/max → "No spec" (neutral, not Pass).
  const buildSpecBadge = useCallback((paramKey: string): React.ReactNode => {
    const spec = specFor(paramKey);
    if (!spec) return null;
    // Spec row exists but carries no limits → neutral "No spec", never "Pass"
    if (spec.min_value == null && spec.max_value == null) {
      if (spec.fixed_pass_text) {
        return (
          <div style={{ fontSize: 12, lineHeight: 1.4 }}>
            <div style={{ color: "var(--ink-soft)" }}>{spec.parameter_label}</div>
            <div style={{ color: "var(--ink-soft)" }}>Spec: <strong>{spec.fixed_pass_text}</strong></div>
          </div>
        );
      }
      return (
        <div style={{ fontSize: 12, lineHeight: 1.4 }}>
          <div style={{ color: "var(--ink-soft)" }}>
            {spec.parameter_label}
          </div>
          <div style={{ color: "var(--ink-soft)", fontWeight: 600 }}>No spec</div>
        </div>
      );
    }
    const raw = values[paramKey] ?? "";
    const st = statusFor(paramKey, raw);
    const color = st === "pass" ? "var(--ok)" : st === "fail" ? "#c0392b" : "var(--ink-soft)";
    const label = st === "pass" ? "✓ Pass" : st === "fail" ? "✗ Fail" : "—";
    // Passing-basis rows already show % passing in the field itself.
    const displayVal: string | null = null;
    return (
      <div style={{ fontSize: 12, lineHeight: 1.4 }}>
        <div style={{ color: "var(--ink-soft)" }}>
          Spec: <strong>{specText(spec)}</strong>
          {spec.needs_verification && (
            <span title="Spec needs verification against the physical sheet"
              style={{ color: "var(--warn)", marginLeft: 4 }}>⚠</span>
          )}
        </div>
        {displayVal != null && (
          <div style={{ color: "var(--ink-soft)", fontSize: 11 }}>
            passing: <strong>{displayVal}%</strong>
          </div>
        )}
        <div style={{ color, fontWeight: 700 }}>{label}</div>
      </div>
    );
  }, [specFor, statusFor, values, specText]);

  // Overall pass/fail across all parameters that have a spec + a value
  const evaluatedRows = specs
    .map(s => ({ spec: s, raw: values[s.parameter] ?? "", status: statusFor(s.parameter, values[s.parameter] ?? "") }))
    .filter(r => r.status !== "none");
  const anyFail = evaluatedRows.some(r => r.status === "fail");
  const overallStatus: RiskStatus =
    evaluatedRows.length === 0 ? "none" : anyFail ? "fail" : "pass";

  // -------------------------------------------------------------------------
  // Which report gets mailed on save?
  //   FINAL     → a party is selected AND every parameter in that party's
  //               spec list has a value AND none of them fail.
  //   INPROCESS → everything else: no party, partial fill, or any fail
  //               (the chemist then picks a rework action + reassign party).
  // -------------------------------------------------------------------------
  const allPartyParamsFilled =
    specs.length > 0 &&
    specs.every(s => (values[s.parameter] ?? "").toString().trim() !== "");
  const reportVariant: "final" | "inprocess" =
    partyCode && allPartyParamsFilled && !anyFail ? "final" : "inprocess";

  // Party context for the notification email: the party's display name and the
  // list of result-parameter keys it specs on. Empty when no party is selected
  // (email + report then fall back to the full default parameter set).
  const selectedPartyName =
    parties.find(p => p.party_code === partyCode)?.customer_name || partyCode || null;
  const partyResultKeys = partyCode ? specs.map(s => s.parameter) : [];
  // Parameters whose stored value is % retained but should display as % passing
  // (= 100 - retained) for this party (MRF mesh rows with display_as_passing).
  const passingKeys = new Set(
    specs.filter(s => s.display_as_passing).map(s => s.parameter)
  );

  // Mesh result fields (mesh100_pct, mesh200_pct, ...) are always STORED as
  // % retained. On screen they follow the party's document: passing-basis
  // parties see % passing (100 - retained, e.g. 99.95), residue-basis parties
  // see % residue (e.g. 0.05). The COA and Excel report convert the same way.
  const meshMatch = (key: string) => key.match(/^mesh(\d+)_pct$/);
  const viewValue = (key: string): string => {
    const raw = values[key] ?? "";
    if (!meshMatch(key) || !passingKeys.has(key) || raw.trim() === "") return raw;
    const v = parseFloat(raw);
    if (isNaN(v)) return raw;
    const dp = raw.includes(".") ? raw.length - raw.indexOf(".") - 1 : 0;
    return (100 - v).toFixed(dp);
  };
  const viewDef = (def: QcTestDefinition): QcTestDefinition => {
    // Apollo: Total Sulphur is calculated (100 - Oil - Ash), not typed.
    if (partyCode === APOLLO_PARTY && def.test_key === "total_sulphur_percent") {
      return { ...def, is_calculated: true, label: "Total Sulphur Content (%) = [100 - Oil Content] - Ash Content" };
    }
    const m = meshMatch(def.test_key);
    const override = getLabelOverride(def.test_key, def.label);
    if (!m || override !== def.label || !partyCode) return { ...def, label: override };
    const basis = passingKeys.has(def.test_key) ? "passing" : "residue";
    return { ...def, label: `${m[1]} Mesh: % ${basis}` };
  };

  // ── Bridgestone: explicit field groups (heading + inputs + result) ──────
  // Defined here so the render section can iterate them directly in COA order.
  // Each group shows: bold heading → input fields → calculated output field.
  const BRIDGESTONE_GROUPS: Array<{
    heading: string;
    inputKeys: string[];
    resultKey: string;
  }> = [
    {
      heading: "Sieve Residue Jaishil 200µ (%)",
      inputKeys: ["mesh200_m", "mesh200_m_ret"],
      resultKey: "mesh200_pct",
    },
    {
      heading: "Bridgestone 150µ (%)",
      inputKeys: ["mesh100_m", "mesh100_m_ret"],
      resultKey: "mesh100_pct",
    },
    {
      heading: "Insoluble Content in Carbon Disulphide (%)",
      inputKeys: ["insoluble_residual_mass", "insoluble_original_mass"],
      resultKey: "insoluble_pct_bridgestone",
    },
    {
      heading: "Ash Content (%)",
      inputKeys: ["ash_m1", "ash_m"],
      resultKey: "ash_percent",
    },
    {
      heading: "Moisture Content (Heat Loss %)",
      inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"],
      resultKey: "heat_loss_percent",
    },
    {
      heading: "Free Acid Content (as H₂SO₄) (%)",
      inputKeys: ["free_acid_ml", "free_acid_f", "free_acid_m"],
      resultKey: "free_acid_percent",
    },
    {
      heading: "Colour & Appearance",
      inputKeys: [],
      resultKey: "colour_appearance",
    },
    {
      heading: "Oil Content (%)",
      inputKeys: ["oil_mass_loss", "oil_original_mass"],
      resultKey: "oil_percent",
    },
    {
      heading: "Softening Point (°C)",
      inputKeys: [],
      resultKey: "softening_point",
    },
    {
      heading: "Acetone Solubility (%)",
      inputKeys: [],
      resultKey: "acetone_solubility",
    },
    {
      heading: "Melting Point (°C)",
      inputKeys: [],
      resultKey: "melting_point",
    },
    {
      heading: "Total Sulphur Content (%)",
      inputKeys: [],
      resultKey: "total_sulphur_percent",
    },
    {
      heading: "Oil type (Oil used in Product)",
      inputKeys: [],
      resultKey: "oil_type",
    },
  ];
  
  // ── Ceat R5299: explicit field groups (heading + inputs + result) ───────
  // Defined per the Ceat R5299 COA format (pages 3-13 of reference doc).
  const CEAT_R5299_GROUPS: Array<{
    heading: string;
    inputKeys: string[];
    resultKey: string;
  }> = [
    {
      heading: "% Purity solubility in CS2",
      inputKeys: ["purity_e", "purity_w1", "purity_w2"],
      resultKey: "purity_percent",
    },
    {
      heading: "% Acidity as H2SO4",
      inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"],
      resultKey: "acidity_percent",
    },
    {
      heading: "% Ash content",
      inputKeys: ["ash_m1", "ash_m"],
      resultKey: "ash_percent",
    },
    {
      heading: "Mesh size",
      inputKeys: ["mesh100_m", "mesh100_m_ret", "mesh200_m", "mesh200_m_ret", "mesh325_m", "mesh325_m_ret"],
      resultKey: "mesh_group", // Placeholder - we'll handle the 3 mesh results specially
    },
    {
      heading: "% Oil content",
      inputKeys: ["oil_mass_loss", "oil_original_mass"],
      resultKey: "oil_percent",
    },
    {
      heading: "Melting Point °C",
      inputKeys: [],
      resultKey: "melting_point",
    },
    {
      heading: "Sp. Gravity @25°C",
      inputKeys: ["sg_w1", "sg_w2", "sg_w3", "sg_w4", "sg_sl"],
      resultKey: "sg_value",
    },
    {
      heading: "% Heat of loss at 65°C/70°C/105°C 2 hrs.",
      inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"],
      resultKey: "heat_loss_percent",
    },
    {
      heading: "% Alkalinity (As NaOH)",
      inputKeys: [],
      resultKey: "alkalinity_naoh",
    },
    {
      heading: "% Total Sulphur Content",
      inputKeys: [],
      resultKey: "total_sulphur_percent",
    },
    {
      heading: "% Acetone Solubility",
      inputKeys: [],
      resultKey: "acetone_solubility",
    },
    {
      heading: "Softening point °C",
      inputKeys: [],
      resultKey: "softening_point",
    },
  ];

  // ── MRF M2615: explicit field groups (heading + inputs + result) ───────
  const MRF_M2615_GROUPS: Array<{
    heading: string;
    inputKeys: string[];
    resultKey: string;
  }> = [
    {
      heading: "% Purity solubility in CS2",
      inputKeys: ["purity_e", "purity_w1", "purity_w2"],
      resultKey: "purity_percent",
    },
    {
      heading: "% Acidity as H2SO4",
      inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"],
      resultKey: "acidity_percent",
    },
    {
      heading: "% Ash content",
      inputKeys: ["ash_m1", "ash_m"],
      resultKey: "ash_percent",
    },
    {
      heading: "Mesh size",
      inputKeys: ["mesh100_m", "mesh100_m_ret", "mesh200_m", "mesh200_m_ret", "mesh325_m", "mesh325_m_ret"],
      resultKey: "mesh_group", // Special handling for 3 mesh results
    },
    {
      heading: "% Oil content",
      inputKeys: ["oil_mass_loss", "oil_original_mass"],
      resultKey: "oil_percent",
    },
    {
      heading: "Melting Point °C",
      inputKeys: [],
      resultKey: "melting_point",
    },
    {
      heading: "Sp. Gravity @25°C",
      inputKeys: ["sg_w1", "sg_w2", "sg_w3", "sg_w4", "sg_sl"],
      resultKey: "sg_value",
    },
    {
      heading: "% Heat of loss at 65°C/70°C/105°C 2 hrs.",
      inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"],
      resultKey: "heat_loss_percent",
    },
  ];

  // ── Dalmia BT-CS01: explicit field groups (heading + inputs + result) ──
  // Birla Tyre BT-CS01 — exact order + headings of the Birla spec sheet
  // (SPECIFICATION PARAMETERS, BT Code CS 01).
  const DALMIA_BT_CS01_GROUPS: Array<{
    heading: string;
    inputKeys: string[];
    resultKey: string;
    isCompliesDropdown?: boolean;
  }> = [
    { heading: "Appearance*",                         inputKeys: [],                                                                             resultKey: "colour_appearance", isCompliesDropdown: true },
    { heading: "Toluene insolubility *",              inputKeys: ["insol_toluene_residual_mass", "insol_toluene_sample_mass"],                   resultKey: "insolubility_toluene" },
    { heading: "Ash (@600°C, 20 min) *",              inputKeys: ["ash_m1", "ash_m"],                                                            resultKey: "ash_percent" },
    { heading: "Heat loss(@70°C, 2 hr) *",            inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"], resultKey: "heat_loss_percent" },
    { heading: "Mineral acidity (as H2SO4)",          inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"],                         resultKey: "acidity_percent" },
    { heading: "Sieve residue (88 µm), 170 mesh *",   inputKeys: ["mesh170_m", "mesh170_m_ret"],                                                 resultKey: "mesh170_pct" },
    { heading: "Bulk density * (g/l)",                inputKeys: ["bd_mass", "bd_volume"],                                                       resultKey: "bd_value" },
    { heading: "Oil content (Nominal value 1%)",      inputKeys: ["oil_mass_loss", "oil_original_mass"],                                         resultKey: "oil_percent" },
  ];

  // ── Ceat 108 (A/C CEAT): explicit field groups (heading + inputs + result) ──
  const CEAT_108_GROUPS: Array<{
    heading: string;
    inputKeys: string[];
    resultKey: string;
  }> = [
    {
      heading: "% Purity solubility in CS2",
      inputKeys: ["purity_e", "purity_w1", "purity_w2"],
      resultKey: "purity_percent",
    },
    {
      heading: "% Acidity as H2SO4",
      inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"],
      resultKey: "acidity_percent",
    },
    {
      heading: "% Ash content",
      inputKeys: ["ash_m1", "ash_m"],
      resultKey: "ash_percent",
    },
    {
      heading: "Mesh size",
      inputKeys: ["mesh100_m", "mesh100_m_ret", "mesh200_m", "mesh200_m_ret"],
      resultKey: "mesh_group_108", // Only 100 and 200 mesh for Ceat 108
    },
    {
      heading: "Sp. Gravity @25°C",
      inputKeys: ["sg_w1", "sg_w2", "sg_w3", "sg_w4", "sg_sl"],
      resultKey: "sg_value",
    },
    {
      heading: "% Heat of loss at 65°C/70°C/105°C 2 hrs.",
      inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"],
      resultKey: "heat_loss_percent",
    },
  ];

  // ── A-20/1 Ceyenar Chemical ───────────────────────────────────────────────
  // "Soluble in CS2" is a dropdown (complies / does not comply) — no raw inputs.
  // "Active Ingredient" is a direct numeric entry — no raw inputs.
  const CEYENAR_GROUPS: Array<{ heading: string; inputKeys: string[]; resultKey: string; isCompliesDropdown?: boolean }> = [
    { heading: "Soluble in CS2",                                      inputKeys: [],                                                                      resultKey: "purity_percent",             isCompliesDropdown: true },
    // Active Ingredient uses the purity (Gooch crucible) method: E, W1, W2.
    { heading: "Active Ingredient (Sulphur content)",                 inputKeys: ["active_ingredient_e", "active_ingredient_w1", "active_ingredient_w2"], resultKey: "active_ingredient_percent" },
    { heading: "% Acidity as H2SO4",                                  inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"],                  resultKey: "acidity_percent" },
    { heading: "% Ash content",                                       inputKeys: ["ash_m1", "ash_m"],                                                     resultKey: "ash_percent" },
    // COA #202 Sr 5: Mesh size a) 100 mesh, b) 200 mesh (no 325 mesh).
    { heading: "Mesh size",                                           inputKeys: [],                                                                      resultKey: "mesh_group" },
    { heading: "% Heat of loss at 70°C 2 hrs.",                       inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"], resultKey: "heat_loss_percent" },
    { heading: "Melting point °C",                                    inputKeys: [],                                                                      resultKey: "melting_point" },
  ];

  // ── A-20/1 Avik Polychem ──────────────────────────────────────────────────
  // Source: JSCI/QC/17 Report 362 (Rubber Industries). Same spec as Export-Rubber.
  // Date format: DD/MM/YYYY. Heat loss container: Petri dish.
  const AVIK_GROUPS: Array<{ heading: string; inputKeys: string[]; resultKey: string }> = [
    { heading: "% Purity solubility in CS2",                         inputKeys: ["purity_e", "purity_w1", "purity_w2"],                                           resultKey: "purity_percent" },
    { heading: "% Acidity as H2SO4",                                 inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"],                           resultKey: "acidity_percent" },
    { heading: "% Ash content",                                      inputKeys: ["ash_m1", "ash_m"],                                                              resultKey: "ash_percent" },
    { heading: "Mesh size",                                          inputKeys: [],                                                                               resultKey: "mesh_group" },
    { heading: "Melting Point °C",                                   inputKeys: [],                                                                               resultKey: "melting_point" },
    { heading: "% Heat of loss at 70°C 2 hrs.",                      inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"],   resultKey: "heat_loss_percent" },
  ];

  // ── A-20/1 Export-Rubber ──────────────────────────────────────────────────
  // Same spec as Avik. Date format: Mon-YYYY (e.g. Dec-2026).
  const EXPORT_RUBBER_GROUPS: Array<{ heading: string; inputKeys: string[]; resultKey: string }> = [
    { heading: "% Purity solubility in CS2",                         inputKeys: ["purity_e", "purity_w1", "purity_w2"],                                           resultKey: "purity_percent" },
    { heading: "% Acidity as H2SO4",                                 inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"],                           resultKey: "acidity_percent" },
    { heading: "% Ash content",                                      inputKeys: ["ash_m1", "ash_m"],                                                              resultKey: "ash_percent" },
    { heading: "Mesh size",                                          inputKeys: [],                                                                               resultKey: "mesh_group" },
    { heading: "Melting Point °C",                                   inputKeys: [],                                                                               resultKey: "melting_point" },
    { heading: "% Heat of loss at 70°C 2 hrs.",                      inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"],   resultKey: "heat_loss_percent" },
  ];

  // ── A-20/1 Jayam Chemical (FF Grade) ─────────────────────────────────────
  // Appearance and Solubility in CS2 are dropdowns (Complies / Does not comply / Other),
  // as on the Jayam Certificate of Analysis (both print "Complies").
  const JAYAM_GROUPS: Array<{ heading: string; inputKeys: string[]; resultKey: string; isCompliesDropdown?: boolean }> = [
    { heading: "Appearance",                                          inputKeys: [],                                                   resultKey: "colour_appearance",  isCompliesDropdown: true },
    { heading: "Solubility in CS2",                                   inputKeys: [],                                                   resultKey: "purity_percent",     isCompliesDropdown: true },
    { heading: "Residue on 325 mesh (wet sieve) %",                   inputKeys: ["mesh325_m", "mesh325_m_ret"],                        resultKey: "mesh325_pct" },
    { heading: "Residue on 200 mesh (wet sieve) %",                   inputKeys: ["mesh200_m", "mesh200_m_ret"],                        resultKey: "mesh200_pct" },
    { heading: "Moisture Content %",                                  inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"], resultKey: "heat_loss_percent" },
    { heading: "Melting point °C",                                    inputKeys: [],                                                   resultKey: "melting_point" },
    { heading: "Oil content %",                                       inputKeys: ["oil_mass_loss", "oil_original_mass"],                resultKey: "oil_percent" },
  ];

  // ── A-20/1 Punjab Chemicals ───────────────────────────────────────────────
  const PUNJAB_GROUPS: Array<{ heading: string; inputKeys: string[]; resultKey: string }> = [
    { heading: "% Purity solubility in CS2",             inputKeys: ["purity_e", "purity_w1", "purity_w2"],               resultKey: "purity_percent" },
    { heading: "Melting Point (°C)",                     inputKeys: [],                                                    resultKey: "melting_point" },
    { heading: "% Heat loss 70°C in 2 Hrs",              inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"], resultKey: "heat_loss_percent" },
    { heading: "% Ash content",                          inputKeys: ["ash_m1", "ash_m"],                                   resultKey: "ash_percent" },
    { heading: "% Acidity as H2SO4",                     inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"], resultKey: "acidity_percent" },
    { heading: "% passing on wet sieve (45µ) 325 mesh",  inputKeys: ["mesh325_m", "mesh325_m_ret"],                        resultKey: "mesh325_pct" },
    { heading: "% Element Sulphur",                      inputKeys: [],                                                    resultKey: "total_sulphur_percent" },
  ];

  // ── Apollo / BKT / JK Tyre / LANXESS / Shakti / Kremoint ─────────────────────
  // Same layout as the other parties: heading -> input fields -> auto output,
  // in the order of each party's specification document.
  type DocGroup = { heading: string; inputKeys: string[]; resultKey: string; isCompliesDropdown?: boolean };
  // Apollo Tyres 160108 (Raw Material Global Specification, rev 1, 01/07/2017)
  const APOLLO_GROUPS: DocGroup[] = [
    { heading: "Total sulphur %", inputKeys: [], resultKey: "total_sulphur_percent" },
    { heading: "Loss on heating (2 hours at 70°C) %", inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"], resultKey: "heat_loss_percent" },
    { heading: "Ash content (2 hours at 750°C) %", inputKeys: ["ash_m1", "ash_m"], resultKey: "ash_percent" },
    { heading: "Sieve residue on 150 µm (100 mesh) %", inputKeys: ["mesh100_m", "mesh100_m_ret"], resultKey: "mesh100_pct" },
    { heading: "Sieve residue on 75 µm (200 mesh) %", inputKeys: ["mesh200_m", "mesh200_m_ret"], resultKey: "mesh200_pct" },
    { heading: "Acidity as H2SO4 %", inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"], resultKey: "acidity_percent" },
    { heading: "Oil content (Sulphur) %", inputKeys: ["oil_mass_loss", "oil_original_mass"], resultKey: "oil_percent" },
    { heading: "Insoluble in toluene %", inputKeys: ["insol_toluene_residual_mass", "insol_toluene_sample_mass"], resultKey: "insolubility_toluene" },
    { heading: "Sp. Gravity @25°C (Typical)", inputKeys: ["sg_w1", "sg_w2", "sg_w3", "sg_w4", "sg_sl"], resultKey: "sg_value" },
  ];
  // BKT (Balkrishna Industries) Spec No. VPP/01/S031/2
  const BKT_GROUPS: DocGroup[] = [
    { heading: "% Solubility in CS2", inputKeys: ["purity_e", "purity_w1", "purity_w2"], resultKey: "purity_percent" },
    { heading: "% Heat of loss at 70°C 2 hrs.", inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"], resultKey: "heat_loss_percent" },
    { heading: "% Ash content (600°C/2hr)", inputKeys: ["ash_m1", "ash_m"], resultKey: "ash_percent" },
    { heading: "Melting Point (°C)", inputKeys: [], resultKey: "melting_point" },
    { heading: "% Thru' ASTM 100 Mesh", inputKeys: ["mesh100_m", "mesh100_m_ret"], resultKey: "mesh100_pct" },
    { heading: "% Thru' ASTM 200 Mesh", inputKeys: ["mesh200_m", "mesh200_m_ret"], resultKey: "mesh200_pct" },
    { heading: "% Oil content", inputKeys: ["oil_mass_loss", "oil_original_mass"], resultKey: "oil_percent" },
    { heading: "Specific Gravity @ 25°C", inputKeys: ["sg_w1", "sg_w2", "sg_w3", "sg_w4", "sg_sl"], resultKey: "sg_value" },
  ];
  // JK Tyre JKI-108 (Raw Material Specification, JKTI code 0108)
  const JK_GROUPS: DocGroup[] = [
    { heading: "Wet sieve: retained on 150 micrometer (100 mesh screen) %", inputKeys: ["mesh100_m", "mesh100_m_ret"], resultKey: "mesh100_pct" },
    { heading: "Wet sieve: retained on 75 micrometer (200 mesh screen) %", inputKeys: ["mesh200_m", "mesh200_m_ret"], resultKey: "mesh200_pct" },
    { heading: "Solubility in Carbon Disulfide %", inputKeys: ["purity_e", "purity_w1", "purity_w2"], resultKey: "purity_percent" },
    { heading: "Specific Gravity of solid by bottle @ 25°C (Typical)", inputKeys: ["sg_w1", "sg_w2", "sg_w3", "sg_w4", "sg_sl"], resultKey: "sg_value" },
    { heading: "Oil Content %", inputKeys: ["oil_mass_loss", "oil_original_mass"], resultKey: "oil_percent" },
    { heading: "Acidity in H2SO4 %", inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"], resultKey: "acidity_percent" },
    { heading: "Ash %", inputKeys: ["ash_m1", "ash_m"], resultKey: "ash_percent" },
    { heading: "Heat Loss: 2 hours @ 70°C %", inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"], resultKey: "heat_loss_percent" },
  ];
  // LANXESS RCH-QA-SP-113 Sulphur
  const LANXESS_GROUPS: DocGroup[] = [
    { heading: "Appearance", inputKeys: [], resultKey: "colour_appearance", isCompliesDropdown: true },
    { heading: "Melting point °C", inputKeys: [], resultKey: "melting_point" },
    { heading: "Assay %", inputKeys: ["purity_e", "purity_w1", "purity_w2"], resultKey: "purity_percent" },
    { heading: "Ash Content %", inputKeys: ["ash_m1", "ash_m"], resultKey: "ash_percent" },
    { heading: "Sieve residue % 200 mesh", inputKeys: ["mesh200_m", "mesh200_m_ret"], resultKey: "mesh200_pct" },
    { heading: "Oil Content %", inputKeys: ["oil_mass_loss", "oil_original_mass"], resultKey: "oil_percent" },
  ];
  // UPL Ltd specification sheet (order as on the sheet)
  const UPL_GROUPS: DocGroup[] = [
    { heading: "Description", inputKeys: [], resultKey: "colour_appearance", isCompliesDropdown: true },
    { heading: "Sulphur content (%w/w)", inputKeys: ["purity_e", "purity_w1", "purity_w2"], resultKey: "purity_percent" },
    { heading: "Moisture content (%w/w)", inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"], resultKey: "heat_loss_percent" },
    { heading: "pH (10% dispersion)", inputKeys: [], resultKey: "ph_10pct" },
    { heading: "Bulk Density (g/cm3)", inputKeys: ["bd_mass", "bd_volume"], resultKey: "bd_gcm3" },
    { heading: "Dry sieve test (%w/w) - 25 BSS Test sieve-Passing", inputKeys: [], resultKey: "bss25_pct" },
    { heading: "Dry sieve test (%w/w) - 30 BSS Test sieve-Passing", inputKeys: [], resultKey: "bss30_pct" },
    { heading: "Impurities content (ppm) - Lead (Pb)", inputKeys: [], resultKey: "lead_ppm" },
    { heading: "Impurities content (ppm) - Arsenic (As)", inputKeys: [], resultKey: "arsenic_ppm" },
    { heading: "Impurities content (ppm) - Cadmium (Cd)", inputKeys: [], resultKey: "cadmium_ppm" },
    { heading: "Impurities content (ppm) - Mercury (Hg)", inputKeys: [], resultKey: "mercury_ppm" },
  ];
  // Shakti Synergetics (JSCI/QC/17 Report 422)
  const SHAKTI_GROUPS: DocGroup[] = [
    { heading: "% Purity solubility in CS2", inputKeys: ["purity_e", "purity_w1", "purity_w2"], resultKey: "purity_percent" },
    { heading: "% Acidity as H2SO4", inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"], resultKey: "acidity_percent" },
    { heading: "% Ash content", inputKeys: ["ash_m1", "ash_m"], resultKey: "ash_percent" },
    { heading: "% passing on wet sieve (75µ) 200 mesh", inputKeys: ["mesh200_m", "mesh200_m_ret"], resultKey: "mesh200_pct" },
  ];
  // Garware Bestretch: standard 12-row COA (Test Report No. 875)
  const GARWARE_GROUPS: DocGroup[] = [
    { heading: "% Purity solubility in CS2", inputKeys: ["purity_e", "purity_w1", "purity_w2"], resultKey: "purity_percent" },
    { heading: "% Acidity as H2SO4", inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"], resultKey: "acidity_percent" },
    { heading: "% Ash content", inputKeys: ["ash_m1", "ash_m"], resultKey: "ash_percent" },
    { heading: "Mesh size a) % passing on wet sieve (150µ) 100 mesh", inputKeys: ["mesh100_m", "mesh100_m_ret"], resultKey: "mesh100_pct" },
    { heading: "Mesh size b) % passing on wet sieve (75µ) 200 mesh", inputKeys: ["mesh200_m", "mesh200_m_ret"], resultKey: "mesh200_pct" },
    { heading: "Mesh size c) % passing on wet sieve (45µ) 325 mesh", inputKeys: ["mesh325_m", "mesh325_m_ret"], resultKey: "mesh325_pct" },
    { heading: "% Oil content", inputKeys: ["oil_mass_loss", "oil_original_mass"], resultKey: "oil_percent" },
    { heading: "Melting Point °C", inputKeys: [], resultKey: "melting_point" },
    { heading: "Sp. Gravity @25°C", inputKeys: ["sg_w1", "sg_w2", "sg_w3", "sg_w4", "sg_sl"], resultKey: "sg_value" },
    { heading: "% Heat of loss at 65°C/70°C/105°C 2 hrs.", inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"], resultKey: "heat_loss_percent" },
    { heading: "% Alkalinity (as NaOH)", inputKeys: [], resultKey: "alkalinity_naoh" },
    { heading: "% Total Sulphur Content", inputKeys: [], resultKey: "total_sulphur_percent" },
    { heading: "% Acetone Solubility", inputKeys: [], resultKey: "acetone_solubility" },
    { heading: "Softening Point °C", inputKeys: [], resultKey: "softening_point" },
  ];
  // Kremoint Pharma SPE/PPS/03/RM00102 (Precipitated Sulfur USP)
  const KREMOINT_GROUPS: DocGroup[] = [
    { heading: "% Water", inputKeys: ["heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2", "heat_loss_temp"], resultKey: "heat_loss_percent" },
    { heading: "% Residue on ignition", inputKeys: ["ash_m1", "ash_m"], resultKey: "ash_percent" },
    { heading: "% Assay (on anhydrous basis)", inputKeys: ["purity_e", "purity_w1", "purity_w2"], resultKey: "purity_percent" },
    { heading: "% Acidity as H2SO4", inputKeys: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"], resultKey: "acidity_percent" },
    { heading: "Mesh size a) % passing on wet sieve (150µ) 100 mesh", inputKeys: ["mesh100_m", "mesh100_m_ret"], resultKey: "mesh100_pct" },
    { heading: "Mesh size b) % passing on wet sieve (75µ) 200 mesh", inputKeys: ["mesh200_m", "mesh200_m_ret"], resultKey: "mesh200_pct" },
    { heading: "Mesh size c) % passing on wet sieve (45µ) 325 mesh", inputKeys: ["mesh325_m", "mesh325_m_ret"], resultKey: "mesh325_pct" },
    { heading: "Melting Point (°C)", inputKeys: [], resultKey: "melting_point" },
  ];

  // Bridgestone (WE-10 / WE-15) field label overrides: the COA prints these
  // exact labels for mesh and purity fields (not the generic test_def labels).
  const BRIDGESTONE_LABEL_OVERRIDES: Record<string, string> = {
    "mesh200_pct": "Sieve Residue Jaishil 200µ (%)",
    "mesh100_pct": "Bridgestone 150µ (%)",
    "purity_percent": "Insoluble Content in Carbon Disulphide (%)",
    "insoluble_pct_bridgestone": "Insoluble Content in Carbon Disulphide (%)",
  };
  const isBridgestone = partyCode === "WE-10" || partyCode === "WE-15";
  const isCeatR5299   = partyCode === "Ceat R5299";
  const isMRF         = partyCode === "M2615" || partyCode === "Plain-2615";
  const isDalmia      = partyCode === "BT-CS01";
  const isCeat108     = partyCode === "Ceat 108";
  // A-20/1 parties
  const isCeyenar     = partyCode === "Ceyenar";
  const isAvik        = partyCode === "Avik";
  const isExport      = partyCode === "Export-Rubber";
  const isJayam       = partyCode === "Jayam";
  const isPunjab      = partyCode === "Punjab";
  const isApollo      = partyCode === "Apollo 160108";
  const isBKT         = partyCode === "BKT";
  const isJK          = partyCode === "JKI-108";
  const isLanxess     = partyCode === "LANXESS";
  const isShakti      = partyCode === "Shakti";
  const isKremoint    = partyCode === "Kremoint";
  const isGarware     = partyCode === "Garware";
  const isUpl         = partyCode === "UPL";
  const isDocParty    = isApollo || isBKT || isJK || isLanxess || isShakti || isKremoint || isGarware || isUpl;
  const getLabelOverride = (testKey: string, defaultLabel: string): string => {
    return isBridgestone && BRIDGESTONE_LABEL_OVERRIDES[testKey]
      ? BRIDGESTONE_LABEL_OVERRIDES[testKey]
      : defaultLabel;
  };

  // Which test-definition fields to render. Every field is shown for every
  // party (the party only drives the pass/fail badges), with ONE explicit
  // exception: a definition may carry only_parties / hide_parties. Used for
  // Bridgestone (WE-10 / WE-15), whose Free Acid uses its own method and
  // REPLACES the normal acidity fields (migration 078).
  // Additionally, for Bridgestone only fields in the COA order list are shown
  // (mesh170 and mesh325 are not in the Bridgestone COA and are excluded).
  const filteredDefs = testDefs.filter(d => {
    if (d.only_parties && d.only_parties.length > 0 && !d.only_parties.includes(partyCode)) return false;
    if (d.hide_parties && d.hide_parties.length > 0 && d.hide_parties.includes(partyCode)) return false;
    // For Bridgestone/R5299/MRF/Dalmia/Ceat108/A-20/1 parties, only show fields whose result key
    // (or parent result key) appears in the party's COA order.
    if (isBridgestone || isCeatR5299 || isMRF || isDalmia || isCeat108 ||
        isCeyenar || isAvik || isExport || isJayam || isPunjab || isDocParty) {
      const docOrder = PARTY_PARAM_ORDER[partyCode];
      if (docOrder) {
        const orderSet = new Set(docOrder);
        // Check the field itself
        if (orderSet.has(d.test_key)) return true;
        // Check if it's an input for a result in the order (strip known suffixes)
        const stripped = d.test_key
          .replace(/_m_ret$/, "_pct")
          .replace(/_m1$/, "_percent")
          .replace(/_m$/, "_percent")
          .replace(/_e$/, "_percent")
          .replace(/_w[1-4]$/, "_percent")
          .replace(/_v[12]$/, "_percent")
          .replace(/_n$/, "_percent")
          .replace(/_temp$/, "_percent")
          .replace(/_crucible$/, "_percent")
          .replace(/_m_before$/, "_percent")
          .replace(/_w2$/, "_percent")
          .replace(/_ml$/, "_percent")
          .replace(/_f$/, "_percent");
        if (orderSet.has(stripped)) return true;
        // Also check _pct suffix directly for mesh result fields
        const strippedPct = d.test_key
          .replace(/_m_ret$/, "_pct")
          .replace(/_m$/, "_pct");
        if (orderSet.has(strippedPct)) return true;
        // Raw inputs whose key doesn't follow the suffix pattern
        // (e.g. insol_toluene_residual_mass → insolubility_toluene).
        if (EXTRA_INPUTS[d.test_key] && orderSet.has(EXTRA_INPUTS[d.test_key])) return true;
        // UPL bulk density (g/cm3) is calculated from the same two inputs.
        if ((d.test_key === "bd_mass" || d.test_key === "bd_volume") && orderSet.has("bd_gcm3")) return true;
        // Check if this input key shares a prefix with a result key in the order
        // e.g. insoluble_residual_mass / insoluble_original_mass → insoluble_pct_bridgestone
        for (const orderedKey of orderSet) {
          const prefix = orderedKey.replace(/_pct\w*$/, "").replace(/_percent\w*$/, "");
          if (prefix.length > 2 && d.test_key.startsWith(prefix)) return true;
        }
        return false;
      }
    }
    return true;
  });

  // When a party is selected and that party has a defined COA parameter order,
  // sort the visible definitions to match the document order exactly.
  // For each calculated result field, its raw input fields must appear FIRST.
  // Fields whose test_key appears in the doc order come first (in that order);
  // any remaining fields (raw inputs, calculated fields not in the order list)
  // follow in their original sort_order sequence.
  const visibleDefs = (() => {
    const docOrder = partyCode ? PARTY_PARAM_ORDER[partyCode] : undefined;
    if (!docOrder) return filteredDefs;

    // Build a rank map: COA doc position → lower index = shown first.
    const rank = new Map(docOrder.map((key, i) => [key, i]));

    // A test definition may be a raw input (e.g. mesh100_m) or a calculated
    // result (e.g. mesh100_pct). We want BOTH to move together — group raw
    // inputs with their associated result key's rank. The result key is the
    // test_key on the calculated definition; raw inputs share the same
    // section_label or a known prefix pattern.
    // Simpler approach: use the rank of the nearest result key that shares
    // the same prefix (e.g. mesh100_m → mesh100_pct rank).
    // ADDED: for input fields, rank them BEFORE the calculated result by using
    // rank * 10 + subrank (inputs get subrank 0-8, result gets subrank 9).
    const getRank = (def: QcTestDefinition): number => {
      const testKey = def.test_key;
      if (rank.has(testKey)) {
        // This is a calculated result field that appears in the COA order.
        return rank.get(testKey)! * 10 + 9;  // e.g. rank 3 → 39
      }
      // Try stripping known suffixes to find the parent result key.
      const stripped = testKey
        .replace(/_m_ret$/, "_pct")
        .replace(/_m1$/, "_percent")
        .replace(/_m$/, "_percent")
        .replace(/_e$/, "_percent")
        .replace(/_w[1-4]$/, "_percent")
        .replace(/_v[12]$/, "_percent")
        .replace(/_n$/, "_percent")
        .replace(/_temp$/, "_percent")
        .replace(/_crucible$/, "_percent")
        .replace(/_m_before$/, "_percent")
        .replace(/_w2$/, "_percent")
        .replace(/_ml$/, "_percent")
        .replace(/_f$/, "_percent");
      if (rank.has(stripped)) {
        // This is an input field for a calculated result in the COA order.
        // Assign subrank based on typical input order:
        //   ash: m1, m → 0, 1
        //   heat_loss: crucible, m_before, w2, temp → 0, 1, 2, 3
        //   free_acid: ml, f, m → 0, 1, 2
        const subrank = (() => {
          if (testKey.endsWith("_temp")) return 3;
          if (testKey.endsWith("_crucible")) return 0;
          if (testKey.endsWith("_m_before")) return 1;
          if (testKey.endsWith("_w2")) return 2;
          if (testKey.endsWith("_m1")) return 0;
          if (testKey.endsWith("_m")) return 1;
          if (testKey.endsWith("_ml")) return 0;
          if (testKey.endsWith("_f")) return 1;
          return 5; // other inputs
        })();
        return rank.get(stripped)! * 10 + subrank;  // e.g. rank 3, subrank 1 → 31
      }
      // Not in doc order — append after the ranked fields.
      return (docOrder.length * 10) + 1000 + (filteredDefs.findIndex(d => d.test_key === testKey) ?? 999);
    };

    return [...filteredDefs].sort((a, b) => getRank(a) - getRank(b));
  })();

  // -------------------------------------------------------------------------
  // Resolve batch number on blur → find existing batch + analysis
  // -------------------------------------------------------------------------
  const resolveBatch = useCallback(async (bn: string) => {
    if (!bn.trim() || !activeFactory) {
      setResolvedBatchId(null);
      setExistingAnalysis(null);
      return;
    }

    setResolving(true);

    // Look for existing batch
    const { data: batchRow } = await supabase
      .from("batches")
      .select("id")
      .eq("factory_id", activeFactory.id)
      .eq("batch_number", bn.trim())
      .maybeSingle();

    const bid = batchRow?.id ?? null;
    setResolvedBatchId(bid);

    // Check for existing analysis
    if (bid) {
      const { data: analysis } = await supabase
        .from("batch_analysis")
        .select("*")
        .eq("batch_id", bid)
        .maybeSingle();

      const existing = analysis as BatchAnalysis | null;
      setExistingAnalysis(existing);

      if (existing) {
        setAnalysisDate(existing.analysis_date);
        setRemarks(existing.remarks ?? "");
        setPartyCode((existing as BatchAnalysis & { party_code?: string | null }).party_code ?? "");
        {
          // Restore the JSCI/QC/16 header fields from test_results.
          const trh = (existing.test_results ?? {}) as Record<string, unknown>;
          setJobNo(trh.job_no != null ? String(trh.job_no) : "");
          setMfgDate(trh.mfg_date != null ? String(trh.mfg_date) : new Date().toISOString().slice(0, 10));
          setShift(trh.shift != null ? String(trh.shift) : "");
          setLotNo(trh.lot_no != null ? String(trh.lot_no) : "");
          setAnalysisBy(trh[ANALYSIS_BY_KEY] != null ? String(trh[ANALYSIS_BY_KEY]) : "");
        }
        setReworkAction(
          ((existing as BatchAnalysis & { rework_action?: ReworkAction | null }).rework_action ?? "") as ReworkAction | ""
        );
        const prefill: Record<string, string> = {};
        const tr = (existing.test_results ?? {}) as Record<string, unknown>;
        testDefs.forEach(d => {
          const v = tr[d.test_key];
          prefill[d.test_key] = v !== undefined && v !== null ? String(v) : "";
        });
        setValues(prefill);
      } else {
        softReset();
      }
    } else {
      setExistingAnalysis(null);
      softReset();
    }

    setResolving(false);
  }, [activeFactory, supabase, testDefs]);

  // Soft reset: used when a batch number resolves to no existing analysis.
  // Keeps the draft values so a page reload restores whatever was typed.
  // Does NOT clear the draft — only a successful save or explicit clear does.
  const softReset = () => {
    const init: Record<string, string> = {};
    testDefs.forEach(d => { init[d.test_key] = ""; });
    // Merge saved draft values over the blank init (preserves typed data on reload)
    const draftValues = draft.restored?.values ?? {};
    setValues({ ...init, ...draftValues });
    // Restore header fields from draft if present
    if (draft.restored) {
      setRemarks(draft.restored.remarks ?? "");
      setJobNo(draft.restored.jobNo ?? "");
      setMfgDate(draft.restored.mfgDate ?? new Date().toISOString().slice(0, 10));
      setShift(draft.restored.shift ?? "");
      setLotNo(draft.restored.lotNo ?? "");
    }
  };
  const resetForm = () => {
    const init: Record<string, string> = {};
    testDefs.forEach(d => { init[d.test_key] = ""; });
    setValues(init);
    setRemarks("");
    setReworkAction("");
    setJobNo("");
    setMfgDate(new Date().toISOString().slice(0, 10));
    setShift("");
    setLotNo("");
    setAnalysisBy("");
    audit.reset();
    draft.clear();
  };

  const handleBatchBlur = () => { resolveBatch(batchNumber); };

  // -------------------------------------------------------------------------
  // Field change with live formula recalculation
  // -------------------------------------------------------------------------
  // keepIfIncomplete: on a party switch, keep a stored result whose inputs are
  // not all present (e.g. imported records) instead of blanking it.
  const recalcAll = useCallback(
    (next: Record<string, string>, party: string, keepIfIncomplete = false) => {
      testDefs
        // dropdown result fields (Complies etc.) are typed, never calculated
        .filter(d => d.is_calculated && d.formula && !isCompliesKey(party, d.test_key))
        .forEach(d => {
          const dp = resultDecimals(d.test_key, party);
          const truncate = dp != null && !!TRUNCATE_RESULTS[party]?.includes(d.test_key);
          // truncated keys: compute at full precision, then cut off
          const raw = evalFormula(d.formula!, next, undefined, truncate ? 10 : dp);
          if (raw === null) {
            if (!keepIfIncomplete) next[d.test_key] = "";
            return;
          }
          const result = truncate ? truncTo(raw, dp!) : raw;
          next[d.test_key] = dp != null ? result.toFixed(dp) : String(result);
        });
      // Apollo 160108: Total Sulphur (%) = [100 - Oil Content (%)] - Ash Content (%)
      if (party === APOLLO_PARTY) {
        const oil = parseFloat(next["oil_percent"] ?? "");
        const ash = parseFloat(next["ash_percent"] ?? "");
        if (Number.isFinite(oil) && Number.isFinite(ash)) {
          next["total_sulphur_percent"] = ((100 - oil) - ash).toFixed(2);
        } else if (!keepIfIncomplete) {
          next["total_sulphur_percent"] = "";
        }
      }
      return next;
    },
    [testDefs]
  );

  const handleChange = useCallback(
    (key: string, val: string) => {
      setValues(prev => {
        const next = { ...prev, [key]: val };
        return recalcAll(next, partyCode);
      });
    },
    [recalcAll, partyCode]
  );

  // Party-specific rounding changes the shown result, so recalculate when the
  // party changes (e.g. Apollo oil 2 decimals vs 4 for other parties).
  useEffect(() => {
    setValues(prev => recalcAll({ ...prev }, partyCode, true));
  }, [partyCode, recalcAll]);

  // -------------------------------------------------------------------------
  // Submit (INSERT or UPDATE based on existingAnalysis)
  // -------------------------------------------------------------------------
  const handleSubmit = async () => {
    if (!user || !activeFactory) { showToast("Session error — refresh.", true); return; }
    if (!batchNumber.trim()) { showToast("Batch number is required.", true); return; }
    // Rework action is optional — chemists often save a partial reading (e.g.
    // one parameter) just to record/share a result internally, without any
    // rework decision. They can still pick one when a full batch genuinely fails.

    // ── Mesh input validation ──────────────────────────────────────────────
    // For every mesh row where both M and m are entered, enforce M > 0 and
    // 0 ≤ m ≤ M. Block the save otherwise (prevents nonsensical values).
    const meshPairs = ["mesh100", "mesh170", "mesh200", "mesh325"];
    for (const prefix of meshPairs) {
      const mKey   = `${prefix}_m`;
      const mRetKey = `${prefix}_m_ret`;
      const mRaw   = (values[mKey] ?? "").trim();
      const mRetRaw = (values[mRetKey] ?? "").trim();
      if (mRaw === "" || mRetRaw === "") continue; // empty = not yet filled, OK
      const M = parseFloat(mRaw);
      const m = parseFloat(mRetRaw);
      if (isNaN(M) || isNaN(m)) continue;
      if (M <= 0) {
        showToast(`${prefix}: Sample taken (M) must be greater than 0.`, true);
        return;
      }
      if (m < 0 || m > M) {
        showToast(`${prefix}: Coarse retained (m) must be between 0 and M (${M}).`, true);
        return;
      }
    }

    setSubmitting(true);
    try {
      // Resolve or create batch (direct client — same pattern as rm-receipt)
      let batchId = resolvedBatchId;

      if (!batchId) {
        const { data: newBatch, error: batchErr } = await supabase
          .from("batches")
          .insert({
            batch_number:    batchNumber.trim(),
            factory_id:      activeFactory.id,
            material_id:     null,
            product_id:      null,
            batch_type:      "fg",
            production_date: new Date().toISOString().slice(0, 10),
            quantity:        null,
            unit:            "kg",
            source_batch_id: null,
            created_by:      user.id,
          })
          .select("id")
          .single();

        if (batchErr || !newBatch) {
          showToast("Could not create batch: " + (batchErr?.message ?? "unknown"), true);
          return;
        }
        batchId = newBatch.id;
        setResolvedBatchId(batchId);
      }

      // Build test_results JSONB (only the fields shown for the selected party,
      // so switching party never saves values from hidden fields)
      const testResults: Record<string, number | string | boolean> = {};
      visibleDefs.forEach(d => {
        const raw = values[d.test_key];
        if (raw === "" || raw === undefined) return;
        if (isCompliesKey(partyCode, d.test_key)) {
          // dropdown text result: store as typed (a number-typed def would drop it)
          if (raw.trim() !== "") testResults[d.test_key] = raw.trim();
          return;
        }
        if (d.input_type === "number") {
          const n = parseFloat(raw);
          if (!isNaN(n)) testResults[d.test_key] = n;
        } else if (d.input_type === "boolean") {
          testResults[d.test_key] = raw === "true";
        } else {
          testResults[d.test_key] = raw;
        }
      });

      // JSCI/QC/16 header fields — stored alongside the test values so they
      // flow to the DB, the report, and the sheet without a schema change.
      if (jobNo.trim())  testResults["job_no"] = jobNo.trim();
      if (shift)         testResults["shift"]  = shift;
      if (lotNo.trim())  testResults["lot_no"] = lotNo.trim();
      if (analysisBy)    testResults[ANALYSIS_BY_KEY] = analysisBy;
      if (mfgDate)       testResults["mfg_date"] = mfgDate;

      const appearanceVal = values["colour_appearance"] ?? null;
      const appearanceOkRaw = values["appearance_ok"];
      const appearanceOk =
        appearanceOkRaw === "true" ? true :
        appearanceOkRaw === "false" ? false : null;

      if (existingAnalysis) {
        const { error } = await supabase
          .from("batch_analysis")
          .update({
            analysis_date: analysisDate,
            party_code:    partyCode || null,
            appearance:    appearanceVal,
            appearance_ok: appearanceOk,
            test_results:  testResults,
            rework_action: anyFail ? (reworkAction || null) : null,
            remarks:       remarks.trim() || null,
            updated_by:    user.id,
          })
          .eq("id", existingAnalysis.id);

    if (error) { showToast("Update failed: " + error.message, true); return; }
        if (!await flushPhotoUploads(Object.values(uploaderRefs.current), existingAnalysis.id)) showToast(PHOTO_UPLOAD_FAILED_MSG, true);
        // Flush field-level audit log (one batched INSERT)
        await audit.flush(supabase, user.id, "batch_analysis", existingAnalysis.id);
        // Fire-and-forget: mail Final Inspection (all party params filled + pass)
        // or In-Process / Finish Goods Testing report otherwise.
        void notifyReport({ source: "batch_analysis", recordId: existingAnalysis.id, variant: reportVariant });

        void notifyQcFinalized({
          sourceTable:   "batch_analysis",
          sourceRecordId: existingAnalysis.id,
          factoryId:     activeFactory.id,
          batchId:       batchId!,
          overallResult: appearanceOk === true ? "pass" : appearanceOk === false ? "fail" : "pending",
          testDate:      analysisDate,
          testResults:   testResults,
          extra:         { appearance: appearanceVal, remarks: remarks.trim() || null },
        });

        // Fire-and-forget email (UPDATE path)
        const baUpdateISO = new Date().toISOString();
        const { subject: baUpdSubj, html: baUpdHtml } = buildBatchAnalysisEmail({
          batchNumber:     batchNumber.trim(),
          analysisDate,
          appearance:      appearanceVal,
          testResults:     testResults as Record<string, unknown>,
          remarks:         remarks.trim() || null,
          submittedByName: profile?.full_name ?? "—",
          submittedAt:     baUpdateISO,
          isUpdate:        true,
          partyName:       selectedPartyName,
          partyCode:       partyCode || null,
          partyResultKeys: partyResultKeys,
          passingKeys:     passingKeys.size > 0 ? passingKeys : null,
        });
        void notifyEvent({
          eventType: "lab_qc_batch_analysis",
          subject: baUpdSubj,
          html: baUpdHtml,
          factoryId: activeFactory.id,
          referenceId: existingAnalysis.id,
          sheetData: {
            type: "append",
            target: "lab",
            tab: "Batch Analysis",
            values: [
              existingAnalysis.id,
              batchNumber.trim(),
              mfgDate,
              analysisDate,
              appearanceVal || null,
              JSON.stringify(testResults),
              remarks.trim() || null,
              profile?.full_name ?? null,
              baUpdateISO,
              true,  // isUpdate
              activeFactory.id,
            ],
          },
        });

        showToast("Batch analysis updated ✓");
      } else {
        const { data: newRow, error } = await supabase
          .from("batch_analysis")
          .insert({
            batch_id:      batchId,
            factory_id:    activeFactory.id,
            chemist_id:    user.id,
            analysis_date: analysisDate,
            party_code:    partyCode || null,
            appearance:    appearanceVal,
            appearance_ok: appearanceOk,
            test_results:  testResults,
            rework_action: anyFail ? (reworkAction || null) : null,
            remarks:       remarks.trim() || null,
          })
          .select("*")
          .single();

        if (error || !newRow) { showToast("Could not save: " + (error?.message ?? "unknown"), true); return; }
        // Reflect the just-saved record immediately so the "already exists"
        // banner shows and re-saving takes the UPDATE path — otherwise the
        // page kept showing "Batch found — no analysis yet" after a
        // successful save (existingAnalysis was never populated post-insert).
        setExistingAnalysis(newRow as BatchAnalysis);
        if (!await flushPhotoUploads(Object.values(uploaderRefs.current), newRow.id)) showToast(PHOTO_UPLOAD_FAILED_MSG, true);
        // Flush field-level audit log (one batched INSERT)
        await audit.flush(supabase, user.id, "batch_analysis", newRow.id);
        // Fire-and-forget: mail Final Inspection (all party params filled + pass)
        // or In-Process / Finish Goods Testing report otherwise.
        void notifyReport({ source: "batch_analysis", recordId: newRow.id, variant: reportVariant });

        void notifyQcFinalized({
          sourceTable:   "batch_analysis",
          sourceRecordId: newRow.id,
          factoryId:     activeFactory.id,
          batchId:       batchId!,
          overallResult: appearanceOk === true ? "pass" : appearanceOk === false ? "fail" : "pending",
          testDate:      analysisDate,
          testResults:   testResults,
          extra:         { appearance: appearanceVal, remarks: remarks.trim() || null },
        });

        // Fire-and-forget email (INSERT path)
        const baInsertISO = new Date().toISOString();
        const { subject: baInsSubj, html: baInsHtml } = buildBatchAnalysisEmail({
          batchNumber:     batchNumber.trim(),
          analysisDate,
          appearance:      appearanceVal,
          testResults:     testResults as Record<string, unknown>,
          remarks:         remarks.trim() || null,
          submittedByName: profile?.full_name ?? "—",
          submittedAt:     baInsertISO,
          isUpdate:        false,
          partyName:       selectedPartyName,
          partyCode:       partyCode || null,
          partyResultKeys: partyResultKeys,
          passingKeys:     passingKeys.size > 0 ? passingKeys : null,
        });
        void notifyEvent({
          eventType: "lab_qc_batch_analysis",
          subject: baInsSubj,
          html: baInsHtml,
          factoryId: activeFactory.id,
          referenceId: newRow.id,
          sheetData: {
            type: "append",
            target: "lab",
            tab: "Batch Analysis",
            values: [
              newRow.id,
              batchNumber.trim(),
              mfgDate,
              analysisDate,
              appearanceVal || null,
              JSON.stringify(testResults),
              remarks.trim() || null,
              profile?.full_name ?? null,
              baInsertISO,
              false,  // isUpdate
              activeFactory.id,
            ],
          },
        });

        showToast("Batch analysis saved ✓");
      }
    } catch {
      showToast("Network error — try again.", true);
    } finally {
      setSubmitting(false);
    }
  };

  // Dropdown + "Add other" for text results (Appearance, Oil type ...).
  const appearanceChoices = (): string[] => {
    const fromSpec = specFor("colour_appearance")?.fixed_pass_text;
    const all = [...(APPEARANCE_CHOICES[partyCode] ?? []), ...(fromSpec ? [fromSpec] : []), ...DEFAULT_APPEARANCE_CHOICES];
    return all.filter((c, i) => all.indexOf(c) === i);
  };
  const renderChoice = (key: string, choices: string[], otherPlaceholder: string) => {
    const current = String(values[key] ?? "");
    const isOther = otherKeys.has(key) || (current !== "" && !choices.includes(current));
    const fieldStyle = { padding: "6px 10px", borderRadius: 6, border: "1px solid var(--line, #ccc)", fontSize: 13, background: "var(--bg)", color: "var(--ink)" } as const;
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <select
          value={isOther ? "__other__" : current}
          onChange={e => {
            const v = e.target.value;
            if (v === "__other__") {
              setOtherKeys(prev => new Set(prev).add(key));
              handleChange(key, "");
            } else {
              setOtherKeys(prev => { const n = new Set(prev); n.delete(key); return n; });
              handleChange(key, v);
              audit.record(key, v);
            }
          }}
          style={{ flex: 1, minWidth: 160, ...fieldStyle }}
        >
          <option value="">— select —</option>
          {choices.map(c => <option key={c} value={c}>{c}</option>)}
          <option value="__other__">Add other…</option>
        </select>
        {isOther && (
          <input
            type="text"
            placeholder={otherPlaceholder}
            value={current}
            onChange={e => handleChange(key, e.target.value)}
            onBlur={e => audit.record(key, e.target.value)}
            style={{ flex: 1, minWidth: 160, ...fieldStyle }}
          />
        )}
      </div>
    );
  };
  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  return (
    <>
      {(showAddParty || editPartyCode) && (
        <AddPartyModal
          parties={parties}
          editCode={editPartyCode}
          onClose={() => { setShowAddParty(false); setEditPartyCode(null); }}
          onCreated={(code) => {
            const edited = !!editPartyCode;
            setShowAddParty(false);
            setEditPartyCode(null);
            setPartiesVersion(v => v + 1);
            setPartyCode(code);
            showToast(edited ? `Party ${code} saved` : `Party ${code} added`);
          }}
          onDeleted={(code) => {
            setShowAddParty(false);
            setEditPartyCode(null);
            setPartiesVersion(v => v + 1);
            setPartyCode("");
            showToast(`Party ${code} deleted`);
          }}
        />
      )}
      <Link href="/lab-qc" className="back-link">← Activities</Link>

      <div className="card">
        <h3>Batch Analysis — Sulphur Powder</h3>

        <label>Batch Number *</label>
        <input
          type="text"
          placeholder="Enter batch number e.g. SP-260824-001"
          value={batchNumber}
          onChange={e => setBatchNumber(e.target.value)}
          onBlur={handleBatchBlur}
        />
        {resolving && <div className="field-hint">Looking up batch…</div>}
        {!resolving && batchNumber.trim() && resolvedBatchId && !existingAnalysis && (
          <div className="field-hint" style={{ color: "var(--ok)" }}>
            ✓ Batch found — no analysis yet
          </div>
        )}
        {!resolving && batchNumber.trim() && !resolvedBatchId && (
          <div className="field-hint">
            New batch — will be created on save
          </div>
        )}

        {!resolving && batchNumber.trim() && existingAnalysis && (
          <div
            className="readonly-block"
            style={{ background: "var(--ok-soft)", color: "var(--ok)", marginTop: 10 }}
          >
            ✓ An analysis already exists for this batch (submitted{" "}
            {fmtDMY(existingAnalysis.submitted_at)}).
            You are editing it — saving will update the existing record.
          </div>
        )}
      </div>

      {batchNumber.trim() && !resolving && (
        <>
          <div className="card">
            <h3>Analysis Details</h3>
            {/* JSCI/QC/16 Final Inspection header fields.
                D1 (4 Nov meeting): Serial Number field removed from the
                in-process / final-inspection form. sr_no is no longer
                collected or saved to test_results; the COA's Test Report No.
                (coa_report_seq) remains the only sequential number. */}
            <div className="row2">
              <div>
                <label>Customer / Party</label>
                <select value={partyCode} onChange={e => { if (e.target.value === "__add_party__") { setShowAddParty(true); return; } setPartyCode(e.target.value); }}>
                  <option value="">— Select party —</option>
                  {parties.map(p => (
                    <option key={p.party_code} value={p.party_code}>
                      {p.party_code}{p.customer_name && p.customer_name !== p.party_code ? ` · ${p.customer_name}` : ""}
                    </option>
                  ))}
                  <option value="__add_party__">+ Add Party…</option>
                </select>
                {partyCode && customParties.has(partyCode) && (
                  <button type="button" className="btn btn-ghost" style={{ width: "auto", marginTop: 6 }}
                    onClick={() => setEditPartyCode(partyCode)}>
                    Edit or delete this party
                  </button>
                )}
              </div>
            </div>
            <div className="row2">
              <div>
                <label>Job No</label>
                <input
                  type="text"
                  placeholder="e.g. P-324"
                  value={jobNo}
                  onChange={e => setJobNo(e.target.value)}
                  onBlur={() => audit.record("job_no", jobNo)}
                />
              </div>
              <div>
                <label>Shift</label>
                <select value={shift} onChange={e => { setShift(e.target.value); audit.record("shift", e.target.value); }}>
                  <option value="">— Select shift —</option>
                  <option value="day">Day</option>
                  <option value="night">Night</option>
                </select>
              </div>
            </div>
            <div className="row2">
              <div>
                <label>Lot No</label>
                <input
                  type="text"
                  placeholder="e.g. A"
                  value={lotNo}
                  onChange={e => setLotNo(e.target.value)}
                  onBlur={() => audit.record("lot_no", lotNo)}
                />
              </div>
            </div>
            <label>Analysis By</label>
            <AnalysisBySelect
              value={analysisBy}
              factoryId={activeFactory?.id}
              onChange={v => { setAnalysisBy(v); audit.record(ANALYSIS_BY_KEY, v); }}
              onBlur={v => audit.record(ANALYSIS_BY_KEY, v)}
            />
            <div className="row2">
              <div>
                <label>Manufacturing Date *</label>
                <DateField
                  value={mfgDate}
                  onChange={setMfgDate}
                  onBlur={() => audit.record("mfg_date", mfgDate)}
                />
              </div>
              <div>
                <label>Analysis Date *</label>
                <DateField
                  value={analysisDate}
                  onChange={setAnalysisDate}
                  onBlur={() => audit.record("analysis_date", analysisDate)}
                />
              </div>
            </div>
            <p className="field-hint" style={{ marginTop: 8 }}>
              Analyst: <strong>{profile?.full_name ?? "—"}</strong> (from your login)
              {partyCode && specs.length === 0 && (
                <> · <span style={{ color: "var(--warn)" }}>No specs on file for this party — pass/fail checks unavailable.</span></>
              )}
            </p>
          </div>

          {/* Dynamic test fields */}
          {loadingDefs ? (
            <div className="card"><div className="empty">Loading test fields…</div></div>
          ) : isBridgestone ? (
            /* ── Bridgestone: grouped render (heading → inputs → output) ── */
            <div className="card">
              <h3>Test Results</h3>
              <div className="field-hint" style={{ marginBottom: 12 }}>
                Green fields are auto-calculated. Enter input values and they update automatically.
              </div>
              {BRIDGESTONE_GROUPS.map((group) => {
                const defByKey = new Map(filteredDefs.map(d => [d.test_key, d]));
                const resultDef = defByKey.get(group.resultKey);
                if (!resultDef) return null;
                // Oil type: fixed spelling from a dropdown (+ Other for a different oil).
                if (group.resultKey === "oil_type") {
                  const current = String(values.oil_type ?? "");
                  const isOther = otherKeys.has("oil_type") || (current !== "" && !OIL_TYPE_CHOICES.includes(current));
                  const fieldStyle = { padding: "6px 10px", borderRadius: 6, border: "1px solid var(--line, #ccc)", fontSize: 13, background: "var(--bg)", color: "var(--ink)" } as const;
                  return (
                    <div key={group.resultKey} style={{ marginBottom: 20, paddingBottom: 16, borderBottom: "1px solid var(--line, #eee)" }}>
                      <div style={{ margin: "4px 0 10px", padding: "6px 12px", background: "var(--bg-soft, #f5f5f5)", borderLeft: "4px solid var(--accent, #2563eb)", borderRadius: "0 6px 6px 0" }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>{group.heading}</span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                        <label style={{ fontSize: 13, color: "var(--ink-soft)", minWidth: 80 }}>Result</label>
                        <select
                          value={isOther ? "__other__" : current}
                          onChange={e => {
                            const v = e.target.value;
                            if (v === "__other__") {
                              setOtherKeys(prev => new Set(prev).add("oil_type"));
                              handleChange("oil_type", "");
                            } else {
                              setOtherKeys(prev => { const n = new Set(prev); n.delete("oil_type"); return n; });
                              handleChange("oil_type", v);
                              audit.record("oil_type", v);
                            }
                          }}
                          style={{ flex: 1, minWidth: 160, ...fieldStyle }}
                        >
                          <option value="">— select —</option>
                          {OIL_TYPE_CHOICES.map(c => <option key={c} value={c}>{c}</option>)}
                          <option value="__other__">Other…</option>
                        </select>
                        {isOther && (
                          <input
                            type="text"
                            placeholder="Type oil name"
                            value={current}
                            onChange={e => handleChange("oil_type", e.target.value)}
                            onBlur={e => audit.record("oil_type", e.target.value)}
                            style={{ flex: 1, minWidth: 160, ...fieldStyle }}
                          />
                        )}
                      </div>
                    </div>
                  );
                }
                // Appearance: pick from the usual choices (+ Add other) instead of free text.
                if (group.resultKey === "colour_appearance") {
                  return (
                    <div key={group.resultKey} style={{ marginBottom: 20, paddingBottom: 16, borderBottom: "1px solid var(--line, #eee)" }}>
                      <div style={{ margin: "4px 0 10px", padding: "6px 12px", background: "var(--bg-soft, #f5f5f5)", borderLeft: "4px solid var(--accent, #2563eb)", borderRadius: "0 6px 6px 0" }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>{group.heading}</span>
                      </div>
                      {renderChoice("colour_appearance", appearanceChoices(), "Type appearance")}
                      {partyCode ? buildSpecBadge("colour_appearance") : null}
                    </div>
                  );
                }

                const inputDefs = group.inputKeys
                  .map(k => defByKey.get(k))
                  .filter((d): d is QcTestDefinition => d !== undefined);

                const acetoneRaw = group.resultKey === "acetone_solubility" ? parseFloat(values[group.resultKey] ?? "") : NaN;
                const acetoneNote = group.resultKey === "acetone_solubility" && !isNaN(acetoneRaw) ? (
                  <div style={{ marginTop: -6, marginBottom: 12, fontSize: 13, color: "var(--ink-soft)" }}>
                    ({(100 - acetoneRaw).toFixed(2)} % insoluble)
                  </div>
                ) : null;

                const renderField = (def: QcTestDefinition) => (
                  <QcFieldRenderer
                    key={def.id}
                    def={viewDef(def)}
                    value={viewValue(def.test_key)}
                    onChange={handleChange}
                    onBlur={(key, val) => audit.record(key, val)}
                    specBadge={partyCode ? buildSpecBadge(def.test_key) : null}
                    photoUploadProps={(user && activeFactory) ? {
                      factoryCode:  activeFactory.code,
                      factoryId:    activeFactory.id,
                      entityType:   "batch_analysis",
                      entityId:     existingAnalysis?.id ?? null,
                      userId:       user.id,
                      onUploaded:   (key, path) => handleChange(key, path),
                      uploaderRefs,
                    } : undefined}
                  />
                );

                return (
                  <div key={group.resultKey} style={{
                    marginBottom: 20,
                    paddingBottom: 16,
                    borderBottom: "1px solid var(--line, #eee)",
                  }}>
                    {/* Bold heading for each test */}
                    <div style={{
                      margin: "4px 0 10px",
                      padding: "6px 12px",
                      background: "var(--bg-soft, #f5f5f5)",
                      borderLeft: "4px solid var(--accent, #2563eb)",
                      borderRadius: "0 6px 6px 0",
                    }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>
                        {group.heading}
                      </span>
                    </div>
                    {/* Input fields first */}
                    {inputDefs.map(d => renderField(d))}
                    {/* Calculated output last */}
                    {renderField(resultDef)}
                    {acetoneNote}
                  </div>
                );
              })}
            </div>
          ) : isCeatR5299 ? (
            /* ── Ceat R5299: grouped render (heading → inputs → outputs) ── */
            <div className="card">
              <h3>Test Results</h3>
              <div className="field-hint" style={{ marginBottom: 12 }}>
                Green fields are auto-calculated. Enter input values and they update automatically.
              </div>
              {CEAT_R5299_GROUPS.map((group) => {
                const defByKey = new Map(filteredDefs.map(d => [d.test_key, d]));
                
                // Special handling for mesh size group (3 mesh results under one heading)
                if (group.resultKey === "mesh_group") {
                  const mesh100Def = defByKey.get("mesh100_pct");
                  const mesh200Def = defByKey.get("mesh200_pct");
                  const mesh325Def = defByKey.get("mesh325_pct");
                  
                  const mesh100InputDefs = ["mesh100_m", "mesh100_m_ret"].map(k => defByKey.get(k)).filter((d): d is QcTestDefinition => d !== undefined);
                  const mesh200InputDefs = ["mesh200_m", "mesh200_m_ret"].map(k => defByKey.get(k)).filter((d): d is QcTestDefinition => d !== undefined);
                  const mesh325InputDefs = ["mesh325_m", "mesh325_m_ret"].map(k => defByKey.get(k)).filter((d): d is QcTestDefinition => d !== undefined);

                  const renderField = (def: QcTestDefinition) => (
                    <QcFieldRenderer
                      key={def.id}
                      def={viewDef(def)}
                      value={viewValue(def.test_key)}
                      onChange={handleChange}
                      onBlur={(key, val) => audit.record(key, val)}
                      specBadge={partyCode ? buildSpecBadge(def.test_key) : null}
                      photoUploadProps={(user && activeFactory) ? {
                        factoryCode:  activeFactory.code,
                        factoryId:    activeFactory.id,
                        entityType:   "batch_analysis",
                        entityId:     existingAnalysis?.id ?? null,
                        userId:       user.id,
                        onUploaded:   (key, path) => handleChange(key, path),
                        uploaderRefs,
                      } : undefined}
                    />
                  );

                  return (
                    <div key="mesh_group" style={{
                      marginBottom: 20,
                      paddingBottom: 16,
                      borderBottom: "1px solid var(--line, #eee)",
                    }}>
                      {/* Bold heading */}
                      <div style={{
                        margin: "4px 0 10px",
                        padding: "6px 12px",
                        background: "var(--bg-soft, #f5f5f5)",
                        borderLeft: "4px solid var(--accent, #2563eb)",
                        borderRadius: "0 6px 6px 0",
                      }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>
                          {group.heading}
                        </span>
                      </div>
                      {/* a) 100 mesh */}
                      <div style={{ marginLeft: 16, marginTop: 8 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-soft)", marginBottom: 4 }}>
                          a) % residue on wet sieve (150µ) 100 mesh
                        </div>
                        {mesh100InputDefs.map(d => renderField(d))}
                        {mesh100Def && renderField(mesh100Def)}
                      </div>
                      {/* b) 200 mesh */}
                      <div style={{ marginLeft: 16, marginTop: 12 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-soft)", marginBottom: 4 }}>
                          b) % residue on wet sieve (75µ) 200 mesh
                        </div>
                        {mesh200InputDefs.map(d => renderField(d))}
                        {mesh200Def && renderField(mesh200Def)}
                      </div>
                      {/* c) 325 mesh */}
                      <div style={{ marginLeft: 16, marginTop: 12 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-soft)", marginBottom: 4 }}>
                          c) % residue on wet sieve (45µ) 325 mesh
                        </div>
                        {mesh325InputDefs.map(d => renderField(d))}
                        {mesh325Def && renderField(mesh325Def)}
                      </div>
                    </div>
                  );
                }

                // Regular groups (not mesh)
                const resultDef = defByKey.get(group.resultKey);
                if (!resultDef) return null;

                const inputDefs = group.inputKeys
                  .map(k => defByKey.get(k))
                  .filter((d): d is QcTestDefinition => d !== undefined);

                const acetoneRaw = group.resultKey === "acetone_solubility" ? parseFloat(values[group.resultKey] ?? "") : NaN;
                const acetoneNote = group.resultKey === "acetone_solubility" && !isNaN(acetoneRaw) ? (
                  <div style={{ marginTop: -6, marginBottom: 12, fontSize: 13, color: "var(--ink-soft)" }}>
                    ({(100 - acetoneRaw).toFixed(2)} % insoluble)
                  </div>
                ) : null;

                const renderField = (def: QcTestDefinition) => (
                  <QcFieldRenderer
                    key={def.id}
                    def={viewDef(def)}
                    value={viewValue(def.test_key)}
                    onChange={handleChange}
                    onBlur={(key, val) => audit.record(key, val)}
                    specBadge={partyCode ? buildSpecBadge(def.test_key) : null}
                    photoUploadProps={(user && activeFactory) ? {
                      factoryCode:  activeFactory.code,
                      factoryId:    activeFactory.id,
                      entityType:   "batch_analysis",
                      entityId:     existingAnalysis?.id ?? null,
                      userId:       user.id,
                      onUploaded:   (key, path) => handleChange(key, path),
                      uploaderRefs,
                    } : undefined}
                  />
                );

                return (
                  <div key={group.resultKey} style={{
                    marginBottom: 20,
                    paddingBottom: 16,
                    borderBottom: "1px solid var(--line, #eee)",
                  }}>
                    {/* Bold heading */}
                    <div style={{
                      margin: "4px 0 10px",
                      padding: "6px 12px",
                      background: "var(--bg-soft, #f5f5f5)",
                      borderLeft: "4px solid var(--accent, #2563eb)",
                      borderRadius: "0 6px 6px 0",
                    }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>
                        {group.heading}
                      </span>
                    </div>
                    {/* Input fields first */}
                    {inputDefs.map(d => renderField(d))}
                    {/* Calculated output last */}
                    {renderField(resultDef)}
                    {acetoneNote}
                  </div>
                );
              })}
            </div>
          ) : isMRF || isDalmia || isCeat108 || isCeyenar || isAvik || isExport || isJayam || isPunjab || isDocParty ? (
            /* ── MRF / Dalmia / Ceat 108 / A-20/1 parties: grouped render (heading → inputs → output) ── */
            (() => {
              // Pick the right group definition for the active party
              const activeGroups =
                isMRF      ? MRF_M2615_GROUPS      :
                isDalmia   ? DALMIA_BT_CS01_GROUPS  :
                isCeat108  ? CEAT_108_GROUPS         :
                isCeyenar  ? CEYENAR_GROUPS          :
                isAvik     ? AVIK_GROUPS             :
                isExport   ? EXPORT_RUBBER_GROUPS    :
                isJayam    ? JAYAM_GROUPS            :
                isPunjab   ? PUNJAB_GROUPS           :
                isApollo   ? APOLLO_GROUPS           :
                isBKT      ? BKT_GROUPS              :
                isJK       ? JK_GROUPS               :
                isLanxess  ? LANXESS_GROUPS          :
                isShakti   ? SHAKTI_GROUPS           :
                isKremoint ? KREMOINT_GROUPS         :
                isGarware  ? GARWARE_GROUPS          :
                isUpl      ? UPL_GROUPS              :
                             [];
              const meshGroupKey  = isCeat108 ? "mesh_group_108" : "mesh_group";

              const defByKey = new Map(filteredDefs.map(d => [d.test_key, d]));

              const renderQcField = (def: QcTestDefinition) => (
                <QcFieldRenderer
                  key={def.id}
                  def={viewDef(def)}
                  value={viewValue(def.test_key)}
                  onChange={handleChange}
                  onBlur={(key, val) => audit.record(key, val)}
                  specBadge={partyCode ? buildSpecBadge(def.test_key) : null}
                  photoUploadProps={(user && activeFactory) ? {
                    factoryCode:  activeFactory.code,
                    factoryId:    activeFactory.id,
                    entityType:   "batch_analysis",
                    entityId:     existingAnalysis?.id ?? null,
                    userId:       user.id,
                    onUploaded:   (key, path) => handleChange(key, path),
                    uploaderRefs,
                  } : undefined}
                />
              );

              // Shared mesh sub-label renderer
              const renderMeshGroup = (meshKeys: Array<{ label: string; sampleKey: string; retKey: string; resultKey: string }>) => (
                meshKeys.map(({ label, sampleKey, retKey, resultKey }) => {
                  const rDef = defByKey.get(resultKey);
                  const inputs = [sampleKey, retKey].map(k => defByKey.get(k)).filter((d): d is QcTestDefinition => d !== undefined);
                  if (!rDef) return null;
                  return (
                    <div key={resultKey} style={{ marginLeft: 16, marginTop: 10 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-soft)", marginBottom: 4 }}>{label}</div>
                      {inputs.map(d => renderQcField(d))}
                      {renderQcField(rDef)}
                    </div>
                  );
                })
              );

              return (
                <div className="card">
                  <h3>Test Results</h3>
                  <div className="field-hint" style={{ marginBottom: 12 }}>
                    Green fields are auto-calculated. Enter input values and they update automatically.
                  </div>
                  {activeGroups.map((group) => {
                    // ── Mesh group (special: multiple result fields) ──────
                    if (group.resultKey === meshGroupKey) {
                      const meshDefs = isCeyenar
                        ? [
                            { label: "a) % passing in Wet sieve(150µ)100 mesh", sampleKey: "mesh100_m", retKey: "mesh100_m_ret", resultKey: "mesh100_pct" },
                            { label: "b) % passing in Wet sieve(75µ)200 mesh",  sampleKey: "mesh200_m", retKey: "mesh200_m_ret", resultKey: "mesh200_pct" },
                            // Optional: when filled, the Ceyenar COA prints this row and Code No. becomes 2615.
                            { label: "c) % passing in Wet sieve(45µ)325 mesh (optional)",  sampleKey: "mesh325_m", retKey: "mesh325_m_ret", resultKey: "mesh325_pct" },
                          ]
                        : isAvik || isExport
                        ? [
                            { label: "a) % passing on wet sieve (150µ) 100 mesh", sampleKey: "mesh100_m", retKey: "mesh100_m_ret", resultKey: "mesh100_pct" },
                            { label: "b) % passing on wet sieve (75µ) 200 mesh",  sampleKey: "mesh200_m", retKey: "mesh200_m_ret", resultKey: "mesh200_pct" },
                            { label: "c) % passing on wet sieve (45µ) 325 mesh",  sampleKey: "mesh325_m", retKey: "mesh325_m_ret", resultKey: "mesh325_pct" },
                          ]
                        : isCeat108
                        ? [
                            { label: "a) % residue on wet sieve(150µ) 100 mesh", sampleKey: "mesh100_m", retKey: "mesh100_m_ret", resultKey: "mesh100_pct" },
                            { label: "b) % residue on wet sieve(75µ) 200 mesh",  sampleKey: "mesh200_m", retKey: "mesh200_m_ret", resultKey: "mesh200_pct" },
                          ]
                        : [
                            { label: "a) % passing on wet sieve (150µ) 100 mesh", sampleKey: "mesh100_m", retKey: "mesh100_m_ret", resultKey: "mesh100_pct" },
                            { label: "b) % passing on wet sieve (75µ) 200 mesh",  sampleKey: "mesh200_m", retKey: "mesh200_m_ret", resultKey: "mesh200_pct" },
                            { label: "c) % passing on wet sieve (45µ) 325 mesh",  sampleKey: "mesh325_m", retKey: "mesh325_m_ret", resultKey: "mesh325_pct" },
                          ];
                      return (
                        <div key={group.resultKey} style={{ marginBottom: 20, paddingBottom: 16, borderBottom: "1px solid var(--line, #eee)" }}>
                          <div style={{ margin: "4px 0 10px", padding: "6px 12px", background: "var(--bg-soft, #f5f5f5)", borderLeft: "4px solid var(--accent, #2563eb)", borderRadius: "0 6px 6px 0" }}>
                            <span style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>{group.heading}</span>
                          </div>
                          {renderMeshGroup(meshDefs)}
                        </div>
                      );
                    }

                    // ── Regular group ─────────────────────────────────────
                    const resultDef = defByKey.get(group.resultKey);
                    if (!resultDef) return null;
                    const inputDefs = group.inputKeys.map(k => defByKey.get(k)).filter((d): d is QcTestDefinition => d !== undefined);

                    // ── Ceyenar "Soluble in CS2" — complies dropdown ──────
                    if ((group as { isCompliesDropdown?: boolean }).isCompliesDropdown) {
                      const specBadge = partyCode ? buildSpecBadge(group.resultKey) : null;
                      const current = String(values[group.resultKey] ?? "");
                      const [okText, failText] = compliesChoices(partyCode);
                      const choices = APPEARANCE_CHOICES[partyCode] ?? [okText, failText];
                      const isOther = otherKeys.has(group.resultKey) || (current !== "" && !choices.includes(current));
                      const selectValue = isOther ? "__other__" : current;
                      const fieldStyle = { padding: "6px 10px", borderRadius: 6, border: "1px solid var(--line, #ccc)", fontSize: 13, background: "var(--bg)", color: "var(--ink)" } as const;
                      return (
                        <div key={group.resultKey} style={{ marginBottom: 20, paddingBottom: 16, borderBottom: "1px solid var(--line, #eee)" }}>
                          <div style={{ margin: "4px 0 10px", padding: "6px 12px", background: "var(--bg-soft, #f5f5f5)", borderLeft: "4px solid var(--accent, #2563eb)", borderRadius: "0 6px 6px 0" }}>
                            <span style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>{group.heading}</span>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 6, flexWrap: "wrap" }}>
                            <label style={{ fontSize: 13, color: "var(--ink-soft)", minWidth: 80 }}>Result</label>
                            <select
                              value={selectValue}
                              onChange={e => {
                                const v = e.target.value;
                                if (v === "__other__") {
                                  setOtherKeys(prev => new Set(prev).add(group.resultKey));
                                  handleChange(group.resultKey, "");
                                } else {
                                  setOtherKeys(prev => { const n = new Set(prev); n.delete(group.resultKey); return n; });
                                  handleChange(group.resultKey, v);
                                  audit.record(group.resultKey, v);
                                }
                              }}
                              style={{ flex: 1, minWidth: 160, ...fieldStyle }}
                            >
                              <option value="">— select —</option>
                              {choices.map(c => <option key={c} value={c}>{c}</option>)}
                              <option value="__other__">Other…</option>
                            </select>
                            {isOther && (
                              <input
                                type="text"
                                placeholder="Type result"
                                value={current}
                                onChange={e => handleChange(group.resultKey, e.target.value)}
                                onBlur={e => audit.record(group.resultKey, e.target.value)}
                                style={{ flex: 1, minWidth: 160, ...fieldStyle }}
                              />
                            )}
                            {specBadge && <span style={{ fontSize: 11, color: "var(--ink-soft)" }}>{specBadge}</span>}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={group.resultKey} style={{ marginBottom: 20, paddingBottom: 16, borderBottom: "1px solid var(--line, #eee)" }}>
                        <div style={{ margin: "4px 0 10px", padding: "6px 12px", background: "var(--bg-soft, #f5f5f5)", borderLeft: "4px solid var(--accent, #2563eb)", borderRadius: "0 6px 6px 0" }}>
                          <span style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>{group.heading}</span>
                        </div>
                        {inputDefs.map(d => renderQcField(d))}
                        {renderQcField(resultDef)}
                      </div>
                    );
                  })}
                </div>
              );
            })()
          ) : (
            <div className="card">
              <h3>Test Results</h3>
              <div className="field-hint" style={{ marginBottom: 12 }}>
                Green fields are auto-calculated. Enter input values and they update automatically.
              </div>
              {visibleDefs.map((def, idx) => {
                // D2: section header whenever the section changes.
                // Suppressed for parties with custom grouped layouts.
                const sectionHeader =
                  !isBridgestone && !isCeatR5299 && !isMRF && !isDalmia && !isCeat108 &&
                  !isCeyenar && !isAvik && !isExport && !isJayam && !isPunjab && !isDocParty &&
                  def.section_label && def.section_label !== (visibleDefs[idx - 1]?.section_label ?? null) ? (
                    <div style={{
                      margin: "20px 0 10px", padding: "7px 12px",
                      background: "var(--bg-soft)", borderLeft: "4px solid var(--accent)",
                      borderRadius: "0 6px 6px 0",
                    }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                        {def.section_label}
                      </span>
                    </div>
                  ) : null;

                // D3: acetone solubility — chemist enters ONE number (e.g. 4.04);
                // the portal shows 100 − value in brackets as % insoluble.
                const acetoneRaw = def.test_key === "acetone_solubility" ? parseFloat(values[def.test_key] ?? "") : NaN;
                const acetoneNote = def.test_key === "acetone_solubility" && !isNaN(acetoneRaw) ? (
                  <div style={{ marginTop: -6, marginBottom: 12, fontSize: 13, color: "var(--ink-soft)" }}>
                    ({(100 - acetoneRaw).toFixed(2)} % insoluble)
                  </div>
                ) : null;

                // After a mesh_pct field, show W2 + % passing for passing-basis
                // parties (MRF). Other parties keep % retained, unchanged.
                const meshPctMatch = def.test_key.match(/^mesh(\d+)_pct$/);
                const passingSpec = meshPctMatch
                  ? specs.find(s => s.parameter === def.test_key && s.display_as_passing)
                  : undefined;

                const baseFieldEl = (
                  <QcFieldRenderer
                    def={viewDef(def)}
                    value={viewValue(def.test_key)}
                    onChange={handleChange}
                    onBlur={(key, val) => audit.record(key, val)}
                    specBadge={partyCode ? buildSpecBadge(def.test_key) : null}
                    photoUploadProps={(user && activeFactory) ? {
                      factoryCode:  activeFactory.code,
                      factoryId:    activeFactory.id,
                      entityType:   "batch_analysis",
                      entityId:     existingAnalysis?.id ?? null,
                      userId:       user.id,
                      onUploaded:   (key, path) => handleChange(key, path),
                      uploaderRefs,
                    } : undefined}
                  />
                );
                // Appearance: pick from the usual choices (+ Add other) instead of free text.
                const fieldEl = def.test_key === "colour_appearance"
                  ? <div key={def.id} style={{ marginBottom: 12 }}><label>{def.label}</label>{renderChoice("colour_appearance", appearanceChoices(), "Type appearance")}{partyCode ? buildSpecBadge(def.test_key) : null}</div>
                  : baseFieldEl;

                if (!passingSpec) return <div key={def.id}>{sectionHeader}{fieldEl}{acetoneNote}</div>;

                // Compute W2 = M - m and % passing = W2 / M × 100
                const mKey     = def.test_key.replace("_pct", "_m");
                const mRetKey  = def.test_key.replace("_pct", "_m_ret");
                const M = parseFloat(values[mKey] ?? "");
                const m = parseFloat(values[mRetKey] ?? "");
                const hasInputs = (values[mKey] ?? "").trim() !== "" && (values[mRetKey] ?? "").trim() !== "";
                const valid = hasInputs && M > 0 && m >= 0 && m <= M;
                const w2        = valid ? (M - m).toFixed(4) : "—";
                const meshNum   = meshPctMatch![1];

                return (
                  <div key={def.id}>
                    {sectionHeader}
                    {fieldEl}
                    {/* W2 + % passing read-only display (passing-basis only) */}
                    <div style={{
                      marginLeft: 0, marginBottom: 12, padding: "8px 12px",
                      background: "var(--ok-soft)", borderRadius: 6, fontSize: 13,
                    }}>
                      <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
                        <div>
                          <span style={{ color: "var(--ink-soft)" }}>
                            {meshNum} Mesh: Passing W2 (g)
                          </span>
                          <span style={{ color: "var(--ok)", fontWeight: 700, marginLeft: 6 }}>— auto</span>
                          <div style={{ fontWeight: 700, fontSize: 15, color: valid ? "var(--ok)" : "var(--warn)" }}>
                            {w2}
                          </div>
                        </div>

                      </div>
                      {hasInputs && !valid && (
                        <div style={{ fontSize: 11, color: "var(--warn)", marginTop: 4 }}>
                          ⚠ Invalid: M must be &gt; 0 and 0 ≤ m ≤ M. This row will not save.
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Compact overall result banner — per-parameter spec + pass/fail
              now shows inline to the right of each field above. */}
          {partyCode && specs.length > 0 && overallStatus !== "none" && (
            <div className="card" style={{
              display: "flex", alignItems: "center", gap: 12,
              borderLeft: `4px solid ${overallStatus === "pass" ? "var(--ok)" : "#c0392b"}`,
            }}>
              <span style={{
                fontSize: 14, fontWeight: 700, padding: "4px 14px", borderRadius: 14,
                background: overallStatus === "pass" ? "var(--ok-soft)" : "#fde8e8",
                color: overallStatus === "pass" ? "var(--ok)" : "#c0392b",
              }}>
                {overallStatus === "pass" ? "OVERALL: PASS" : "OVERALL: FAIL"}
              </span>
              <span className="field-hint" style={{ margin: 0 }}>
                vs {partyCode} spec · {evaluatedRows.filter(r => r.status === "pass").length}/{evaluatedRows.length} parameters within spec
              </span>
            </div>
          )}

          {/* Rework action — OPTIONAL. Only surfaced when a full batch (all
              party params filled) genuinely fails spec; a partial reading saved
              for internal record-keeping does not require any rework choice. */}
          {anyFail && allPartyParamsFilled && (
            <div className="card" style={{ border: "1px solid #c0392b" }}>
              <h3 style={{ color: "#c0392b" }}>Batch fails spec</h3>
              <p className="field-hint" style={{ marginBottom: 10 }}>
                Optionally record a rework action, and note the reassigned party
                in Remarks. You can also save without one.
              </p>
              <label>Rework Action</label>
              <select value={reworkAction}
                onChange={e => setReworkAction(e.target.value as ReworkAction | "")}
                onBlur={e => audit.record("rework_action", e.target.value)}>
                <option value="">— None —</option>
                <option value="downgrade_grade_b">Downgrade to Grade B</option>
                <option value="reroute_repackaging">Reroute for repackaging</option>
              </select>
            </div>
          )}

          <div className="card">
            <h3>Remarks</h3>
            <textarea
              placeholder="Any additional observations…"
              value={remarks}
              onChange={e => setRemarks(e.target.value)}
              onBlur={e => audit.record("remarks", e.target.value)}
              rows={3}
            />
          </div>

          <p className="field-hint" style={{ marginBottom: 8 }}>
            Factory: <strong>{activeFactory?.name ?? "—"}</strong>
          </p>

          <button
            className="btn btn-primary"
            type="button"
            disabled={submitting || loadingDefs}
            onClick={handleSubmit}
          >
            {submitting
              ? "Saving…"
              : existingAnalysis
              ? "Update Analysis"
              : "Save Analysis"}
          </button>


        </>
      )}
    </>
  );
}
