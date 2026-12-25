import type { KeyboardEvent } from "react";
import { arrowStep } from "./focus-target";

/** Arrow keys for a `radiogroup` or `tablist` made of buttons: moves to the next enabled choice and picks it. */
export function rovingKeys(event: KeyboardEvent<HTMLElement>): void {
  const step = arrowStep(event.key, document.documentElement.dir === "rtl");
  if (step === 0) return;
  const choices = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled), [role="tab"]:not(:disabled)')];
  const index = choices.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  const next = choices[(index + step + choices.length) % choices.length];
  next.focus();
  next.click();
}

/** Arrow, Home and End keys for a `listbox` made of buttons: moves focus only; Enter or Space picks. */
export function listKeys(event: KeyboardEvent<HTMLElement>): void {
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)')];
  if (options.length === 0) return;
  event.preventDefault();
  const index = options.indexOf(document.activeElement as HTMLButtonElement);
  const last = options.length - 1;
  const next = event.key === "Home" ? 0 : event.key === "End" ? last : event.key === "ArrowDown" ? Math.min(last, index + 1) : Math.max(0, index - 1);
  options[next].focus();
}
