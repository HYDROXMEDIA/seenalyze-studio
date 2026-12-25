import { expect, test } from "bun:test";
import { OVERLAY_PRESETS } from "../../main/overlay/presets";
import { FONT_CHOICES } from "../../shared/overlays";
import { textKey } from "../features/overlays/overlay-texts";
import en from "./en.json";

/** The interface looks built-in overlay texts up by these keys, so English must match the presets word for word. */
test("every built-in overlay text has a message", () => {
  const fields = OVERLAY_PRESETS.flatMap((preset) => preset.fields);
  const options = [...fields.flatMap((field) => field.options ?? []), ...FONT_CHOICES];
  const expected = {
    presetTexts: Object.fromEntries(OVERLAY_PRESETS.map(({ id, name, description }) => [id, { name, description }])),
    fieldLabels: Object.fromEntries(fields.map(({ label }) => [textKey(label), label])),
    optionLabels: Object.fromEntries(options.map(({ label }) => [textKey(label), label])),
  };
  const { presetTexts, fieldLabels, optionLabels } = en.overlays;
  expect<unknown>({ presetTexts, fieldLabels, optionLabels }).toEqual(expected);
});
