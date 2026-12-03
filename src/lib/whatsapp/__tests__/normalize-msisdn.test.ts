import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { normalizeMsisdn } from "@/lib/whatsapp/events";

describe("normalizeMsisdn", () => {
  it.each([
    // Malaysia: stored, typed with trunk zero, typed bare, with formatting
    ["60123456789", "60123456789"],
    ["601125434730", "601125434730"],
    ["0123456789", "60123456789"],
    ["01125434730", "601125434730"],
    ["123456789", "60123456789"],
    ["1125434730", "601125434730"],
    ["+60 11 2543 4730", "601125434730"],
    // Other countries keep their own code (10-digit ones used to get "60" added)
    ["6581234567", "6581234567"], // Singapore
    ["6738123456", "6738123456"], // Brunei
    ["6421234567", "6421234567"], // New Zealand
    ["6281234567890", "6281234567890"], // Indonesia
    ["66812345678", "66812345678"], // Thailand
    ["639171234567", "639171234567"], // Philippines
    ["85291234567", "85291234567"], // Hong Kong
    ["819012345678", "819012345678"], // Japan
    ["61412345678", "61412345678"], // Australia
    ["447911123456", "447911123456"], // UK
    ["14155552671", "14155552671"], // US
    ["919876543210", "919876543210"], // India
    ["00447911123456", "447911123456"], // 00 international prefix
  ])("%s → %s", (input, expected) => {
    expect(normalizeMsisdn(input)).toBe(expected);
  });

  it.each([null, undefined, "", "abc", "1234567", "1234567890123456"])(
    "rejects %s",
    (input) => {
      expect(normalizeMsisdn(input as string | null | undefined)).toBeNull();
    },
  );
});
