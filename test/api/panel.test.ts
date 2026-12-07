// Live evidence panel endpoint: reads real cycles, spend, filtered findings and decisions from Postgres,
// exposing zero PII, keys or sealed exam truth.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { closeDb } from "../../api/_lib/db.js";
import { freshDatabase, hasDatabase } from "../../packages/db/test/helpers.js";
import type * as PanelApi from "../../api/panel.js";

const USER = "8d7c2c1e-4f7e-4b8f-9d0a-0f4c1f6b9a11";

describe.skipIf(!hasDatabase)("/api/panel live evidence feed (Postgres)", () => {
  let close: (() => Promise<void>) | undefined;
  let dbUrl = "";
  let panel: typeof PanelApi;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    close = fresh.close;
    dbUrl = fresh.url;
    vi.stubEnv("DATABASE_URL", fresh.url);
    vi.stubEnv("DATABASE_SSL_CA", "");
    panel = await import("../../api/panel.js");
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await closeDb();
    await close?.();
  });

  it("returns real spend, cycles, filtered findings and decisions without leaking PII or keys", async () => {
    const db = new pg.Client({ connectionString: dbUrl });
    await db.connect();
    await db.query(
      `INSERT INTO app.harness_runs (user_id, kind, provider, model, input_tokens, output_tokens, cost_usd, outcome)
       VALUES ($1, 'filter', 'meta', 'muse-spark-1.3', 1000, 300, 0.0425, 'ok'),
              ($1, 'measure', 'meta', 'muse-spark-1.3', 1200, 400, 0.0575, 'ok')`,
      [USER],
    );
    await db.query(
      `INSERT INTO app.research_notes (user_id, external_id, source, title, url, discussion_url, verdict, gain, cost, why, provider, model, decision)
       VALUES ($1, 'voice:1', 'voices', 'Designing agent evals', 'https://simonwillison.net/evals/', 'https://simonwillison.net/evals/', 'experiment', 'Catches regressions', 'Low', 'Concrete harness checklist', 'meta', 'muse-spark-1.3', 'approved'),
              ($1, '501', 'hackernews', 'LLM tool loops', 'https://example.com/loop', 'https://news.ycombinator.com/item?id=501', 'watch', 'Interesting', 'Medium', 'Wait for benchmarks', 'meta', 'muse-spark-1.3', null)`,
      [USER],
    );
    await db.query(
      `INSERT INTO app.agent_jobs (user_id, scenario, executor, planner, effort, phase, state)
       VALUES ($1, 'codigo', 'muse-spark-1.3', 'muse-wonder-1.0', 'low', 'done', $2::jsonb)`,
      [
        USER,
        JSON.stringify({
          cost: 0.1,
          outcome: "approved",
          decision: { kind: "skill", title: "Verify edge cases", source: { source: "voices", title: "Designing agent evals", url: "https://simonwillison.net/evals/" } },
          verdict: { pass: true, reason: "no-regression", deltas: { c1: 1 } },
        }),
      ],
    );
    await db.query(
      `INSERT INTO app.agent_skills (user_id, scenario, context, version, instructions, rationale, model, status)
       VALUES ($1, 'codigo', 'c1', 1, 'Check coverage', 'From Simon Willison', 'muse-wonder-1.0', 'active')`,
      [USER],
    );
    await db.end();

    const res = await panel.GET(new Request("https://agentztein.test/api/panel"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.live).toBe(true);
    expect(body.totals.spendUsd).toBeCloseTo(0.1, 4);
    expect(body.totals.modelCalls).toBe(2);
    expect(body.totals.cycles).toBe(1);
    expect(body.totals.skills.active).toBe(1);
    expect(body.totals.findings.total).toBe(2);
    expect(body.totals.findings.incorporate).toBe(1);
    expect(body.lastActivityAt).toBeTruthy();
    expect(body.entries.length).toBeGreaterThanOrEqual(1);
    expect(body.entries[0]).toMatchObject({
      kind: "skill",
      title: "Verify edge cases",
      source: { url: "https://simonwillison.net/evals/" },
      outcome: "approved",
    });
    expect(body.findings[0]).toMatchObject({ classification: expect.stringMatching(/incorporate|watch|skip/) });

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(USER);
    expect(serialized).not.toContain("@");
  });
});
