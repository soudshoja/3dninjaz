import { describe, expect, it, vi } from "vitest";
import { getTableName, type Table } from "drizzle-orm";

const rows: Record<string, unknown[]> = {
  products: [
    { id: "dear", name: "Dear", productType: "simple", priceTiers: '{"1":35}', unitField: null, maxUnitCount: 1, isActive: true, soldOut: false },
    { id: "cheap", name: "Cheap", productType: "simple", priceTiers: '{"1":1}', unitField: null, maxUnitCount: 1, isActive: true, soldOut: false },
  ],
};
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: (table: Table) => {
        const found = rows[getTableName(table)] ?? [];
        const query = Promise.resolve(found);
        return Object.assign(query, { where: () => Object.assign(Promise.resolve(found), { orderBy: async () => found }) });
      },
    }),
  },
}));

import { repriceBagLines } from "@/lib/reprice-bag-lines";

describe("repriceBagLines", () => {
  it("keeps each line's own price when two lines share one object", async () => {
    const shared = { values: {}, computedPrice: 35, computedSummary: "" };
    const lines = [
      { productId: "dear", configurationData: shared },
      { productId: "cheap", configurationData: shared },
    ];
    expect((await repriceBagLines(lines)).ok).toBe(true);
    expect(lines.map((l) => l.configurationData.computedPrice)).toEqual([35, 1]);
    expect(shared.computedPrice).toBe(35);
  });
});
