// Kept free of DOM types so it can be tested on its own.

interface NumberRules {
  min?: number;
  max?: number;
  /** Whole numbers only; anything typed after the decimal point is rounded. */
  integer?: boolean;
}

/** The number typed in a field, or null while it is empty or not a number yet (such as "-"). */
export function typedNumber(text: string, { integer = false }: NumberRules = {}): number | null {
  if (text.trim() === "") return null;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  return integer ? Math.round(value) : value;
}

/** True when the value may be used as it is. */
export function inRange(value: number, { min = -Infinity, max = Infinity }: NumberRules): boolean {
  return value >= min && value <= max;
}

/** The nearest value the rules allow. */
export function clampNumber(value: number, { min = -Infinity, max = Infinity }: NumberRules): number {
  return Math.min(max, Math.max(min, value));
}
