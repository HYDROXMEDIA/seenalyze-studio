import { useState, type ComponentProps } from "react";
import { clampNumber, inRange, typedNumber } from "@/lib/number-draft";
import { Input } from "./form";

/**
 * A number field that can be cleared and retyped: what is being typed stays as
 * typed, and the field shows the value in use again once it loses focus.
 * `live` also hands over every usable value while typing; otherwise a value is
 * handed over on Enter or when the field loses focus, brought into range.
 */
export function NumberInput({
  value,
  min,
  max,
  integer = false,
  live = false,
  onCommit,
  ...props
}: Omit<ComponentProps<typeof Input>, "type" | "value" | "defaultValue" | "min" | "max" | "onChange" | "onBlur" | "onKeyDown"> & {
  value: number;
  min?: number;
  max?: number;
  integer?: boolean;
  live?: boolean;
  onCommit: (value: number) => void;
}) {
  // null shows the value in use; a string is an edit in progress.
  const [draft, setDraft] = useState<string | null>(null);
  const rules = { min, max, integer };
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const typed = typedNumber(draft, rules);
    if (typed === null) return;
    const next = clampNumber(typed, rules);
    if (next !== value) onCommit(next);
  };
  return (
    <Input
      inputMode={integer ? "numeric" : "decimal"}
      {...props}
      type="number"
      min={min}
      max={max}
      value={draft ?? String(value)}
      onChange={(event) => {
        setDraft(event.target.value);
        if (!live) return;
        const typed = typedNumber(event.target.value, rules);
        if (typed !== null && typed !== value && inRange(typed, rules)) onCommit(typed);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
        if (event.key === "Escape") setDraft(null);
      }}
    />
  );
}
