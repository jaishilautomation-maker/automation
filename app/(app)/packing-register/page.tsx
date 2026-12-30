"use client";

// =============================================================================
// Packing Register — A-20 (read-only)
//
// Mirrors the handwritten packing register: one row per packing job card
// (/packing), filled automatically from packing_records. No separate data
// entry, so nothing is typed twice.
//
// Columns: Sr No, Date, Product, Batch No, Packing Size, Box Quantity, Lot No,
//          Mfg Date, Expiry Date, Packing Material used (B C L M.Cap Shrink
//          Leaflet Box Corner Liner), Packing Waste Material (same), Remark.
//
// Material used  = form_data.packingMaterial[item].consume
// Material waste = form_data.packingMaterial[item].wastage
// =============================================================================

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import { useModule } from "@/lib/module-context";

// Register column -> key in form_data.packingMaterial
const MATERIAL_COLUMNS: { short: string; item: string }[] = [
  { short: "B",       item: "Bottle" },
  { short: "C",       item: "Cap" },
  { short: "L",       item: "Labels" },
  { short: "M.Cap",   item: "Measur Cap" },
  { short: "Shrink",  item: "Shrink Pouch" },
  { short: "Leaflet", item: "Leaflet" },
  { short: "Box",     item: "Box" },
  { short: "Corner",  item: "Corner" },
  { short: "Liner",   item: "Liner" },
];

interface MaterialRow { consume?: string; wastage?: string }
interface RegisterRow {
  id: string;
  created_at: string;
  product_name: string | null;
  batch_no: string | null;
  package: string | null;
  lot_no_used: string | null;
  mfg_date: string | null;
  expiry_date: string | null;
  remarks: string | null;
  form_data: {
    boxFilling?: { totalBoxConsumed?: string };
    packingMaterial?: Record<string, MaterialRow>;
  } | null;
}

function fmtDate(iso: string | null | undefined) {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

const th: React.CSSProperties = {
  border: "1px solid var(--line, #ccc)", padding: "6px 8px", fontSize: 12,
  background: "#f4efe6", whiteSpace: "nowrap", textAlign: "center",
};
const td: React.CSSProperties = {
  border: "1px solid var(--line, #ccc)", padding: "6px 8px", fontSize: 13,
  whiteSpace: "nowrap", textAlign: "center",
};

export default function PackingRegisterPage() {
  const { activeFactory } = useModule();
  const supabase = createClient();
  const [rows, setRows] = useState<RegisterRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeFactory) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      const { data, error: err } = await supabase
        .from("packing_records")
        .select("id, created_at, product_name, batch_no, package, lot_no_used, mfg_date, expiry_date, remarks, form_data")
        .eq("factory_id", activeFactory.id)
        .order("created_at", { ascending: true })
        .limit(1000);
      if (cancelled) return;
      if (err) setError(err.message);
      else setRows((data ?? []) as RegisterRow[]);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [activeFactory, supabase]);

  return (
    <div className="card">
      <h3>Packing Register</h3>
      <div className="field-hint">
        {activeFactory?.name ?? "—"} · filled automatically from submitted Packing job cards
      </div>

      {loading && <div className="field-hint">Loading…</div>}
      {error && <div className="field-hint" style={{ color: "var(--warn)" }}>Could not load: {error}</div>}
      {!loading && !error && rows.length === 0 && (
        <div className="field-hint">No packing records yet.</div>
      )}

      {rows.length > 0 && (
        <div style={{ overflowX: "auto", marginTop: 12 }}>
          <table style={{ borderCollapse: "collapse", minWidth: 1100 }}>
            <thead>
              <tr>
                <th style={th} rowSpan={2}>Sr No</th>
                <th style={th} rowSpan={2}>Date</th>
                <th style={th} rowSpan={2}>Product</th>
                <th style={th} rowSpan={2}>Batch No</th>
                <th style={th} rowSpan={2}>Packing Size</th>
                <th style={th} rowSpan={2}>Box Qty</th>
                <th style={th} rowSpan={2}>Lot No</th>
                <th style={th} rowSpan={2}>Mfg Date</th>
                <th style={th} rowSpan={2}>Expiry Date</th>
                <th style={th} colSpan={MATERIAL_COLUMNS.length}>Packing Material</th>
                <th style={th} colSpan={MATERIAL_COLUMNS.length}>Packing Waste Material</th>
                <th style={th} rowSpan={2}>Remark</th>
              </tr>
              <tr>
                {MATERIAL_COLUMNS.map(c => <th key={"u" + c.short} style={th}>{c.short}</th>)}
                {MATERIAL_COLUMNS.map(c => <th key={"w" + c.short} style={th}>{c.short}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const mat = r.form_data?.packingMaterial ?? {};
                return (
                  <tr key={r.id}>
                    <td style={td}>{i + 1}</td>
                    <td style={td}>{fmtDate(r.created_at)}</td>
                    <td style={td}>{r.product_name ?? ""}</td>
                    <td style={td}>{r.batch_no ?? ""}</td>
                    <td style={td}>{r.package ?? ""}</td>
                    <td style={td}>{r.form_data?.boxFilling?.totalBoxConsumed ?? ""}</td>
                    <td style={td}>{r.lot_no_used ?? ""}</td>
                    <td style={td}>{fmtDate(r.mfg_date)}</td>
                    <td style={td}>{fmtDate(r.expiry_date)}</td>
                    {MATERIAL_COLUMNS.map(c => (
                      <td key={"u" + c.short} style={td}>{mat[c.item]?.consume ?? ""}</td>
                    ))}
                    {MATERIAL_COLUMNS.map(c => (
                      <td key={"w" + c.short} style={td}>{mat[c.item]?.wastage ?? ""}</td>
                    ))}
                    <td style={{ ...td, textAlign: "left" }}>{r.remarks ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
