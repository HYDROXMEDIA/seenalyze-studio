import { useFormatter } from "use-intl";

/** A number with a fixed count of decimals, written the way the interface language writes it. */
export function useDecimal(): (value: number, digits?: number) => string {
  const format = useFormatter();
  return (value, digits = 1) => format.number(value, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
