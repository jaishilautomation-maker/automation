// Bold section header shown above each group of QC test fields
// (same look as the Product QC / Batch Analysis forms).
export default function QcSectionHeader({ label }: { label: string }) {
  return (
    <div
      style={{
        margin: "20px 0 10px",
        padding: "7px 12px",
        background: "var(--bg-soft)",
        borderLeft: "4px solid var(--accent)",
        borderRadius: "0 6px 6px 0",
      }}
    >
      <span
        style={{
          fontSize: 13,
          fontWeight: 700,
          color: "var(--ink)",
          textTransform: "uppercase",
          letterSpacing: "0.04em",
        }}
      >
        {label}
      </span>
    </div>
  );
}
