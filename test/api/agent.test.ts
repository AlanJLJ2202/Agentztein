// The agent's inverted 6-phase radar-first loop:
// 1. Observe (HN, GitHub Trending, arXiv, HF, curated voices) -> 2. Filter (with source citation)
// -> 3. Decide (ONE skill or code incorporation) -> 4. Build isolated -> 5. Measure (regression thermometer)
// -> 6. Human approval. External sources and Meta are replaced by a deterministic fake fetch.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { resetResearchCache } from "@skillab/research";
import { EVALSET } from "../../api/_data/evalset.js";
import { harnessVerdict, numbered, parseJsonObject, regressionVerdict, scenarioOf, scoreAnswers } from "../../api/_lib/agent.js";
import { closeDb } from "../../api/_lib/db.js";
import { freshDatabase, hasDatabase } from "../../packages/db/test/helpers.js";
import { buildEvalset } from "../../scripts/evalset.js";
import type * as AgentApi from "../../api/agent.js";
import type * as KeysApi from "../../api/keys.js";
import type * as LimitsApi from "../../api/limits.js";
import type * as TalkApi from "../../api/talk.js";

const SECRET = "x".repeat(40);
const USER = { id: "8d7c2c1e-4f7e-4b8f-9d0a-0f4c1f6b9a11", email: "alan@example.com" };
const SC = "codigo";

describe("the bench and regression thermometer", () => {
  it("is generated from the scenarios and up to date", () => {
    expect(JSON.parse(JSON.stringify(buildEvalset()))).toEqual(EVALSET);
  });

  it("numbers rows and scores answers per set and context", () => {
    const sc = scenarioOf(SC);
    if (!sc) throw new Error("missing scenario");
    const { rows, text } = numbered(sc, [{ set: "practice", batches: sc.sets.practice.slice(0, 1) }]);
    expect(text).toContain("1. ");
    const all = Object.fromEntries(rows.map((r) => [r.n, r.truth]));
    const { scores, answered } = scoreAnswers(sc, rows, "```json\n" + JSON.stringify({ answers: all }) + "\n```");
    const ctx = rows[0]?.context ?? "";
    expect(answered).toBe(rows.length);
    expect(scores.practice?.[ctx]).toEqual({ correct: rows.length, total: rows.length });
    expect(scoreAnswers(sc, rows, "no json").answered).toBe(0);
    expect(() => parseJsonObject("nothing")).toThrow();
  });

  it("regressionVerdict passes non-regressing changes and rejects regressions", () => {
    const before = { A: { correct: 30, total: 30 }, B: { correct: 10, total: 30 } };
    expect(regressionVerdict(before, { A: { correct: 30, total: 30 }, B: { correct: 28, total: 30 } }, "B")).toMatchObject({ pass: true, reason: "improves" });
    expect(regressionVerdict(before, { A: { correct: 30, total: 30 }, B: { correct: 10, total: 30 } }, "B")).toMatchObject({ pass: true, reason: "no-regression" });
    expect(regressionVerdict(before, { A: { correct: 25, total: 30 }, B: { correct: 28, total: 30 } }, "B")).toMatchObject({ pass: false, reason: "regression" });
    // legacy strict harnessVerdict still preserved
    expect(harnessVerdict(before, { A: { correct: 30, total: 30 }, B: { correct: 11, total: 30 } }, "B").reason).toBe("no-gain");
  });
});

describe.skipIf(!hasDatabase)("inverted radar-first agent loop (Postgres)", () => {
  let close: (() => Promise<void>) | undefined;
  let agent: typeof AgentApi;
  let keys: typeof KeysApi;
  let limits: typeof LimitsApi;
  let talk: typeof TalkApi;
  let dbUrl = "";
  const chats: Array<{ model: string; system: string; prompt: string }> = [];
  let filterMode: "incorporate" | "watch-only" = "incorporate";
  let decideKind: "skill" | "code" = "skill";
  let buildInvalid = false;

  const sc = scenarioOf(SC);
  if (!sc) throw new Error("missing scenario");
  const [, ctxB] = sc.contexts.map((c) => c.id);
  const truthByLine = new Map<string, string>();
  for (const set of Object.values(sc.sets)) {
    const { rows, text } = numbered(sc, [{ set: "x", batches: set }]);
    const lines = text.split("\n").filter((l) => /^\d+\. /.test(l));
    lines.forEach((l, i) => truthByLine.set(l.replace(/^\d+\. /, ""), rows[i]?.truth ?? ""));
  }
  const wrong = (label: string) => sc.labels.find((l) => l.id !== label)?.id ?? label;

  function fakeExecutor(prompt: string) {
    const learned = new RegExp(`\\[${ctxB}\\] skill v\\d+:\\n[^\\n]*REGLA-OK`).test(prompt);
    const answers: Record<string, string> = {};
    let ctx = "";
    for (const line of prompt.split("\n")) {
      const lote = /^Lote \d+ · contexto (\S+)/.exec(line);
      if (lote) ctx = lote[1] ?? "";
      const row = /^(\d+)\. (.*)$/.exec(line);
      if (!row) continue;
      const truth = truthByLine.get(row[2] ?? "") ?? "";
      answers[row[1] ?? ""] = ctx === ctxB && !learned ? wrong(truth) : truth;
    }
    return JSON.stringify({ answers });
  }

  beforeAll(async () => {
    const fresh = await freshDatabase();
    close = fresh.close;
    dbUrl = fresh.url;
    resetResearchCache();
    vi.stubEnv("DATABASE_URL", fresh.url);
    vi.stubEnv("DATABASE_SSL_CA", "");
    vi.stubEnv("SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("KEYS_ENCRYPTION_SECRET", SECRET);
    vi.stubEnv("AGENT_GH_TOKEN", "");
    vi.stubEnv("EVOLVE_CI_SECRET", "");
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/auth/v1/user")) return Response.json(USER);
      if (url === "https://api.meta.ai/v1/models") return Response.json({ data: [{ id: "muse-spark-1.3" }, { id: "muse-wonder-1.0" }] });
      if (url.startsWith("https://hn.algolia.com/")) {
        return Response.json({ hits: [{ objectID: "501", title: "Reliable code review agents", points: 180, num_comments: 30, url: "https://example.com/hn-501", created_at: "2026-11-01T00:00:00Z" }] });
      }
      if (url.startsWith("https://export.arxiv.org/")) return new Response("<feed></feed>");
      if (url.startsWith("https://huggingface.co/api/daily_papers")) return Response.json([]);
      if (url.startsWith("https://api.github.com/search/repositories")) return Response.json({ items: [] });
      if (url.startsWith("https://simonwillison.net/")) {
        return new Response(`<feed><entry><title>Verifying AI agent diffs before merge</title><link rel="alternate" href="https://simonwillison.net/2026/agent-diffs/"/><updated>2026-11-02T10:00:00Z</updated><summary>LLM eval harnesses.</summary></entry></feed>`);
      }
      if (url.startsWith("https://lilianweng.github.io/") || url.startsWith("https://magazine.sebastianraschka.com/") || url.startsWith("https://hamel.dev/") || url.startsWith("https://eugeneyan.com/") || url.startsWith("https://huggingface.co/blog/") || url.startsWith("https://huyenchip.com/")) {
        return new Response("<feed></feed>");
      }
      if (url === "https://api.meta.ai/v1/chat/completions") {
        const body = JSON.parse(String(init?.body));
        const system = body.messages[0].content as string;
        const prompt = body.messages[1].content as string;
        chats.push({ model: body.model, system, prompt });
        let content: string;
        if (system.startsWith("You translate")) {
          content = JSON.stringify({ t: (JSON.parse(prompt.split("\n").at(-1) ?? "[]") as string[]).map((x) => `EN: ${x}`) });
        } else if (system.includes("soñando")) {
          content = JSON.stringify(prompt.includes("Todavía no recuerdas nada")
            ? {
                keep: [], rewrite: [], forget: [], summary: "Soñé con mis primeros ciclos.",
                add: [
                  { scope: `${SC}:${ctxB}`, kind: "rule", text: "En esta situación la cobertura nunca puede bajar.", evidence: ["c1"] },
                  { scope: "global", kind: "dead-end", text: "Escribir para un contexto de otro examen siempre falla.", evidence: ["c2"] },
                  { scope: "global", kind: "rule", text: "El registro i_0123456789ab siempre es rechazar." },
                ],
              }
            : { keep: ["m2"], rewrite: [{ id: "m1", text: "En esta situación la cobertura nunca puede bajar, ni por un punto." }], forget: [], add: [], summary: "Afiné una regla." });
        } else if (system.includes("Phase 2 (FILTER)")) {
          content = JSON.stringify({
            items: [
              {
                id: "501",
                capability: "code",
                verdict: filterMode === "incorporate" ? "incorporate" : "watch",
                gain: "Fewer missed regressions in code reviews",
                cost: "Minimal prompt tokens",
                why: "Actionable checklist with verifiable benchmark source",
              },
            ],
          });
        } else if (system.includes("Fase 3 (DECIDE)")) {
          content = JSON.stringify({
            kind: decideKind,
            sourceId: "501",
            title: decideKind === "code" ? "Structured core solver retry" : "Verify coverage before approving",
            scenario: SC,
            context: ctxB,
            executor: "spark",
            effort: "low",
            expectedGain: "Avoids approving patches that drop coverage",
            measurementPlan: "Run hidden validation on codigo before/after",
            why: "Direct pattern from cited HN engineering post",
          });
        } else if (system.includes("constructor de skills")) {
          content = buildInvalid
            ? JSON.stringify({ context: "nonexistent_ctx", instructions: "x", rationale: "bad" })
            : JSON.stringify({ context: ctxB, instructions: "REGLA-OK: en este repositorio la cobertura no puede bajar.", rationale: "Basado en fuente 501", noteId: null });
        } else if (system.startsWith("Eres Agentztein")) {
          content = JSON.stringify({ say: system.includes("Habilidades activas: ninguna") ? "Aún no sé nada." : "Ya sé algo.", action: "auto-cycle" });
        } else {
          content = fakeExecutor(prompt);
        }
        return Response.json({ choices: [{ message: { content } }], usage: { prompt_tokens: 4000, completion_tokens: 700 } });
      }
      return new Response("unexpected " + url, { status: 500 });
    });
    [agent, keys, limits, talk] = await Promise.all([import("../../api/agent.js"), import("../../api/keys.js"), import("../../api/limits.js"), import("../../api/talk.js")]);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await closeDb();
    await close?.();
  });

  const req = (method = "GET", body?: unknown) =>
    new Request("https://agentztein.test/api/agent", {
      method,
      headers: { authorization: "Bearer tok", "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const post = async (body: unknown) => {
    const res = await agent.POST(req("POST", body));
    return { status: res.status, body: await res.json() };
  };

  it("needs a key", async () => {
    expect((await post({ op: "start", scenario: SC })).body).toMatchObject({ reason: "no-key" });
  });

  it("runs all 6 inverted phases: observe -> filter -> decide -> build -> measure -> human approval", async () => {
    const saved = await keys.POST(new Request("https://agentztein.test/api/keys", {
      method: "POST",
      headers: { authorization: "Bearer tok", "content-type": "application/json" },
      body: JSON.stringify({ provider: "meta", key: "mk-meta-good-key-00001" }),
    }));
    expect(saved.status).toBe(201);

    const overview = await (await agent.GET(req())).json();
    expect(overview.bench.filter((b: { legacy: boolean }) => !b.legacy).map((b: { id: string }) => b.id)).toEqual(["codigo", "terminal", "razonamiento", "web", "investigacion"]);
    expect((await post({ op: "start", scenario: "manufactura" })).body).toMatchObject({ reason: "legacy" });
    expect(JSON.stringify(overview.bench)).not.toContain("truth");

    // Start enters Phase 1: observe
    const start = await post({ op: "start", auto: true, effort: "low", maxCost: 0.5, lang: "es" });
    expect(start.status).toBe(200);
    expect(start.body.job).toMatchObject({ phase: "observe", executor: "muse-spark-1.3", planner: "muse-wonder-1.0" });
    const jobId = start.body.job.id;
    expect((await post({ op: "start", auto: true })).body).toMatchObject({ reason: "busy" });

    // Phase 1: Observe
    const s1 = await post({ op: "step", jobId });
    expect(s1.body.job.phase).toBe("filter");
    expect(s1.body.job.state.observed.count).toBeGreaterThanOrEqual(2);
    expect(s1.body.job.state.observed.sources.map((x: { id: string }) => x.id)).toContain("voices");

    // Phase 2: Filter
    const s2 = await post({ op: "step", jobId });
    expect(s2.body.job.phase).toBe("decide");
    expect(s2.body.job.state.filtered.incorporate).toHaveLength(1);
    expect(s2.body.job.state.filtered.incorporate[0]).toMatchObject({ id: "501", url: "https://example.com/hn-501", classification: "incorporate" });

    // Phase 3: Decide ONE incorporation
    const s3 = await post({ op: "step", jobId });
    expect(s3.body.job.phase).toBe("build");
    expect(s3.body.job.state.decision).toMatchObject({
      kind: "skill",
      sourceId: "501",
      source: { url: "https://example.com/hn-501" },
      scenario: SC,
      context: ctxB,
    });

    // Phase 4: Build isolated (candidate skill, NOT active yet)
    const s4 = await post({ op: "step", jobId });
    expect(s4.body.job.phase).toBe("measure");
    expect(s4.body.job.state.candidate).toMatchObject({ context: ctxB, version: 1, status: "candidate", model: "muse-wonder-1.0" });

    // Phase 5: Measure (regression thermometer: before/after + cost)
    const s5 = await post({ op: "step", jobId });
    expect(s5.body.job.phase).toBe("awaiting");
    expect(s5.body.job.state.verdict).toMatchObject({ pass: true, reason: "improves", target: ctxB });
    expect(s5.body.job.state.trace.map((e: { tool: string }) => e.tool)).toEqual(
      expect.arrayContaining(["radar", "filter", "director", "planner", "library", "exam", "grader", "harness", "human"]),
    );

    // Phase 6: Human approval activates the skill
    const decided = await post({ op: "decide", skillId: s4.body.job.state.candidate.id, decision: "approved" });
    expect(decided.body.skill).toMatchObject({ status: "active", version: 1 });

    // All Meta calls logged in harness_runs
    const spend = await (await limits.GET(new Request("https://agentztein.test/api/limits", { headers: { authorization: "Bearer tok" } }))).json();
    expect(spend.runs).toBeGreaterThanOrEqual(5);
  });

  it("keeps skill versions frozen", async () => {
    const c = new pg.Client({ connectionString: dbUrl });
    await c.connect();
    try {
      await expect(c.query("UPDATE app.agent_skills SET instructions = 'x'")).rejects.toThrow(/new version/);
      await expect(c.query("DELETE FROM app.agent_skills")).rejects.toThrow(/append-only/);
    } finally {
      await c.end();
    }
  });

  it("takes the sealed regression thermometer with and without active skills", async () => {
    const withSkills = await post({ op: "exam", scenario: SC });
    const bare = await post({ op: "exam", scenario: SC, bare: true });
    const b = ctxB ?? "";
    expect(withSkills.body.scores[b].correct).toBe(withSkills.body.scores[b].total);
    expect(bare.body.scores[b].correct).toBe(0);
  });

  it("stops cleanly with nothing-to-incorporate when filter marks all findings watch/skip", async () => {
    filterMode = "watch-only";
    const start = await post({ op: "start", auto: true, maxCost: 0.5 });
    let job = start.body.job;
    while (["observe", "filter", "decide", "build", "measure"].includes(job.phase)) {
      job = (await post({ op: "step", jobId: job.id })).body.job;
    }
    filterMode = "incorporate";
    expect(job).toMatchObject({ phase: "done", state: { outcome: "nothing-to-incorporate" } });
  });

  it("handles code proposal honestly when CI is not configured (never applies directly)", async () => {
    decideKind = "code";
    const start = await post({ op: "start", auto: true, maxCost: 0.5 });
    let job = start.body.job;
    while (["observe", "filter", "decide", "build", "measure"].includes(job.phase)) {
      job = (await post({ op: "step", jobId: job.id })).body.job;
    }
    decideKind = "skill";
    expect(job).toMatchObject({ phase: "done", state: { outcome: "code-needs-setup", codeRun: { status: "needs-setup" } } });
  });

  it("stops a cycle at its own spending cap before calling Meta, and leaves nothing waiting", async () => {
    const start = await post({ op: "start", auto: false, maxCost: 0.05 });
    let job = start.body.job;
    // Observe is free; Filter succeeds or hits cap; Decide (Wonder) exceeds remaining $0.05 cap
    while (["observe", "filter", "decide", "build", "measure"].includes(job.phase)) {
      job = (await post({ op: "step", jobId: job.id })).body.job;
    }
    expect(job).toMatchObject({ phase: "done", state: { outcome: "run-budget" } });
  });

  it("dreams on finished cycles before observing, and Phase 3/4 read what it remembers", async () => {
    expect((await (await agent.GET(req())).json()).memory).toMatchObject({ active: [], dreams: [], undigested: 4, dreamAfter: 3 });
    const start = await post({ op: "start", auto: true, maxCost: 1, lang: "es" });
    expect(start.body.job.phase).toBe("dream");
    const jobId = start.body.job.id;
    const dreamt = (await post({ op: "step", jobId })).body.job;
    expect(dreamt.phase).toBe("observe");
    expect(dreamt.state.trace.at(-1)).toMatchObject({ tool: "dream", model: "muse-wonder-1.0", note: "4" });
    expect(dreamt.state.dream).toMatchObject({ jobs: 4, summary: "Soñé con mis primeros ciclos.", stats: { added: 2, fixes: ["add"] } });

    buildInvalid = true;
    let job = dreamt;
    while (["dream", "observe", "filter", "decide", "build", "measure"].includes(job.phase)) {
      job = (await post({ op: "step", jobId })).body.job;
    }
    buildInvalid = false;
    expect(job.state.trace.map((e: { tool: string }) => e.tool)).toContain("memory");

    const overview = await (await agent.GET(req())).json();
    expect(overview.memory.dreams).toHaveLength(1);
    const rule = overview.memory.active.find((m: { kind: string }) => m.kind === "rule");
    expect(rule).toMatchObject({ scope: `${SC}:${ctxB}`, strength: 2, pinned: false });
    expect((await post({ op: "memory", id: rule.id, action: "pin" })).body.memory.pinned).toBe(true);
    const deadEnd = overview.memory.active.find((m: { kind: string }) => m.kind === "dead-end");
    expect((await post({ op: "memory", id: deadEnd.id, action: "forget" })).body.memory.status).toBe("forgotten");

    const again = await post({ op: "dream", lang: "es" });
    expect(again.status).toBe(200);
    expect(again.body.dream).toMatchObject({ jobs: 1, summary: "Afiné una regla.", stats: { rewritten: 0, strengthened: 1 } });
  });

  it("talks as itself, knowing the lab, and only suggests actions", async () => {
    const res = await talk.POST(new Request("https://agentztein.test/api/talk", {
      method: "POST",
      headers: { authorization: "Bearer tok", "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "¿Qué sabes?" }], lang: "es", tab: "overview" }),
    }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ say: "Ya sé algo.", action: "auto-cycle", model: "muse-spark-1.3" });
  });

  it("translates what the models wrote into the reader's language, inside the harness", async () => {
    const n = chats.length;
    const r = await post({ op: "translate", to: "en", texts: ["Ahí hay más que ganar.", "Para set_general marca «valida»."] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ texts: ["EN: Ahí hay más que ganar.", "EN: Para set_general marca «valida»."], model: "muse-spark-1.3" });
    expect(chats.length).toBe(n + 1);
    expect((await post({ op: "translate", to: "fr", texts: ["hola"] })).status).toBe(400);
  });

  it("refuses a step that could go over the monthly budget, before calling Meta", async () => {
    await limits.PUT(new Request("https://agentztein.test/api/limits", {
      method: "PUT",
      headers: { authorization: "Bearer tok", "content-type": "application/json" },
      body: JSON.stringify({ monthly: 0.5 }),
    }));
    const c = new pg.Client({ connectionString: dbUrl });
    await c.connect();
    await c.query(`INSERT INTO app.harness_runs (user_id, kind, provider, model, input_tokens, output_tokens, cost_usd, outcome)
      VALUES ($1, 'eval', 'meta', 'x', 0, 0, 0.49, 'ok')`, [USER.id]);
    await c.end();
    const start = await post({ op: "start", auto: true });
    // Phase 1 observe doesn't call Meta; Phase 2 filter hits monthly budget guard before calling Meta
    const s1 = await post({ op: "step", jobId: start.body.job.id });
    expect(s1.body.job.phase).toBe("filter");
    const n = chats.length;
    const s2 = await post({ op: "step", jobId: start.body.job.id });
    expect(s2.status).toBe(409);
    expect(s2.body.reason).toBe("budget");
    expect(chats.length).toBe(n);
  });
});
