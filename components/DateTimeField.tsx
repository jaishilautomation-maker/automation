"use client";

// =============================================================================
// DateTimeField — drop-in for <input type="datetime-local"> that shows the date
// as DD/MM/YYYY (via DateField) plus a 24 h time box. Value contract is the
// same as the native input: "YYYY-MM-DDTHH:mm" (or "").
// =============================================================================

import DateField from "@/components/DateField";

interface Props {
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
}

export default function DateTimeField({ value, onChange, onBlur }: Props) {
  const [date, time] = value ? value.split("T") : ["", ""];
  const t = (time ?? "").slice(0, 5);
  const emit = (d: string, tm: string) => onChange(d ? `${d}T${tm || "00:00"}` : "");
  return (
    <div style={{ display: "flex", gap: 8 }}>
      <div style={{ flex: "1 1 auto" }}>
        <DateField value={date ?? ""} onChange={d => emit(d, t)} onBlur={onBlur} />
      </div>
      <input type="time" value={t} style={{ flex: "0 0 130px" }}
        onChange={e => emit(date ?? "", e.target.value)}
        onBlur={onBlur} />
    </div>
  );
}
