import { describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import {
  calculatePrice,
  policySchema,
  policySnapshot,
} from "../apps/backend/src/regional/money.js";
import { simulateTranslation } from "../apps/backend/src/regional/routes.js";
import { translateWithAI } from "../apps/backend/src/regional/translation.js";

const policy = {
  baseCurrency: "USD",
  currency: "EUR",
  rate: "0.9",
  source: "Merchant rate",
  observedAt: "2026-12-18T00:00:00.000Z",
  fixed: "1",
  percent: "10",
  rounding: "HALF_UP" as const,
  version: 1,
};
describe("regional prices", () => {
  it("uses decimal rates, markup, fixed amounts and currency rounding", () => {
    expect(calculatePrice("10", policy)).toBe("10.900000");
    expect(
      calculatePrice("1.005", {
        ...policy,
        currency: "USD",
        rate: "1",
        fixed: "0",
        percent: "0",
      }),
    ).toBe("1.010000");
    expect(
      calculatePrice("1.005", {
        ...policy,
        currency: "USD",
        rate: "1",
        fixed: "0",
        percent: "0",
        rounding: "DOWN",
      }),
    ).toBe("1.000000");
    expect(
      calculatePrice("10.5", {
        ...policy,
        currency: "JPY",
        rate: "1",
        fixed: "0",
        percent: "0",
      }),
    ).toBe("11.000000");
    expect(
      calculatePrice("1", {
        ...policy,
        currency: "KWD",
        rate: "1.2345",
        fixed: "0",
        percent: "0",
      }),
    ).toBe("1.235000");
  });
  it("rejects invalid rates, unsupported currencies and overflow", () => {
    expect(policySchema.safeParse({ ...policy, rate: "0" }).success).toBe(
      false,
    );
    expect(policySnapshot({ ...policy, currency: "XXX" })).toBeNull();
    expect(
      calculatePrice("99999999999999", { ...policy, rate: "99" }),
    ).toBeNull();
  });
});
it("limits simulated translations to reviewed phrases and blocks unconfigured AI", async () => {
  expect(
    simulateTranslation(
      { title: "Cotton shirt", description: "Soft cotton" },
      "es",
    ),
  ).toEqual({ title: "Camisa de algodón", description: "Algodón suave" });
  expect(() =>
    simulateTranslation({ title: "Unknown", description: "" }, "fr"),
  ).toThrow();
  const original = process.env.LOCALIZATION_AI_ENABLED;
  try {
    process.env.LOCALIZATION_AI_ENABLED = "false";
    await expect(
      translateWithAI({ title: "x", description: "" }, "es"),
    ).rejects.toThrow();
  } finally {
    if (original === undefined) delete process.env.LOCALIZATION_AI_ENABLED;
    else process.env.LOCALIZATION_AI_ENABLED = original;
  }
});
it("validates AI output and handles provider failure without exposing credentials", async () => {
  vi.stubEnv("LOCALIZATION_AI_ENABLED", "true");
  vi.stubEnv("OPENAI_API_KEY", "test-placeholder");
  vi.stubEnv("LOCALIZATION_AI_MODEL", "test-model");
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "completed",
          output: [
            {
              type: "message",
              content: [
                {
                  type: "output_text",
                  text: '{"title":"Camisa","description":"Algodón"}',
                },
              ],
            },
          ],
        }),
      ),
    )
    .mockResolvedValueOnce(new Response("unavailable", { status: 429 }));
  vi.stubGlobal("fetch", request);
  try {
    await expect(
      translateWithAI({ title: "Shirt", description: "Cotton" }, "es"),
    ).resolves.toEqual({ title: "Camisa", description: "Algodón" });
    await expect(
      translateWithAI({ title: "Shirt", description: "Cotton" }, "es"),
    ).rejects.toThrow("Translation is unavailable");
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
it("replays all migrations and restricts regional tables to the API role", async () => {
  const pg = new PGlite();
  try {
    await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated");
    const root = new URL(
      "../packages/database/prisma/migrations/",
      import.meta.url,
    );
    for (const name of (await readdir(root, { withFileTypes: true }))
      .filter((x) => x.isDirectory())
      .map((x) => x.name)
      .sort())
      await pg.exec(
        await readFile(new URL(name + "/migration.sql", root), "utf8"),
      );
    const rows =
      await pg.query(`SELECT relname,relrowsecurity AND NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')
   AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE') AS protected FROM pg_class
   WHERE relname IN ('regional_policies','localization_candidates')`);
    expect(rows.rows).toEqual(
      expect.arrayContaining([
        { relname: "regional_policies", protected: true },
        { relname: "localization_candidates", protected: true },
      ]),
    );
  } finally {
    await pg.close();
  }
}, 120000);
