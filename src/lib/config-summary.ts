/** The one-line text of what the customer chose. Saved with the bag line and the order. */
import { buildKeycapSequenceSummary, ensureKeycapSequence, type SelectFieldConfig } from "@/lib/config-fields";
import type { PublicConfigField } from "@/lib/configurable-product-data";
import { customKey } from "@/lib/custom-text";
import { KEYCAP_ICON_BY_ID } from "@/lib/keycap-icons";
import { describePicks, isMultiPick, parsePicks } from "@/lib/multi-pick";

/** id → human label for keycap icons; injected into buildKeycapSequenceSummary. */
const ICON_LABEL_BY_ID: Record<string, string> = Object.fromEntries(
  Object.entries(KEYCAP_ICON_BY_ID).map(([id, i]) => [id, i.label]),
);

export function buildSummary(
  fields: PublicConfigField[],
  values: Record<string, string>,
  price: number,
): string {
  const parts: string[] = [];

  for (const f of fields) {
    // Quick task 260430-icx — textarea is admin-authored content, never customer
    // data. Skip in summary even if a stale row somehow ends up on a non-simple PDP.
    if (f.fieldType === "textarea") continue;
    const v = values[f.id] ?? "";
    if (!v) continue;
    if (f.fieldType === "text") {
      parts.push(`"${v}" (${v.length} ${f.label.toLowerCase()})`);
    } else if (f.fieldType === "keycapseq") {
      // Phase 25 (25-07) — mixed letter/icon sequence. Emit the mixed format
      // (e.g. '"SOUD" + [Alien] + [Skull] (6 keycaps: 4 letters, 2 icons)').
      // The Base/Clicker/Letter colour tail is appended automatically by the
      // colour-field branches below (they follow this field by position).
      const slots = ensureKeycapSequence(v);
      if (slots.length > 0) {
        parts.push(buildKeycapSequenceSummary(slots, ICON_LABEL_BY_ID));
      }
    } else if (f.fieldType === "colour") {
      const c = f.resolvedColours?.find((x) => x.id === v);
      if (c) {
        parts.push(`${c.name} ${f.label.toLowerCase()}`);
      }
    } else if (f.fieldType === "number") {
      parts.push(`${f.label}: ${v}`);
    } else if (f.fieldType === "select") {
      // quick task 260610-kh3 — if the chosen option has customInput, emit
      // the typed text as `Label: "TEXT"` so it flows to admin/production/invoice.
      const cfg = f.config as SelectFieldConfig;
      const opt = cfg.options.find((o) => o.value === v);
      if (isMultiPick(cfg)) {
        const d = describePicks(parsePicks(v), cfg);
        if (d) parts.push(`${f.label}: ${d}`);
      } else if (opt?.customInput) {
        const typed = values[customKey(f.id)] ?? "";
        parts.push(typed ? `${f.label}: "${typed}"` : `${f.label}: ${opt.label}`);
      } else {
        parts.push(`${f.label}: ${v}`);
      }
    }
  }
  void price;
  return parts.join(" · ");
}
