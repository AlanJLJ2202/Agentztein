// Isolated tests for Muse Ember 1.1 as optional Phase 2 (Filtra) executor:
// - Verifies scripts/ember-eval/hallazgos.json (20 real public findings: 10 curated RSS + 5 HN + 5 GitHub Trending)
// - Verifies isolated runner (Meta primary route + OpenRouter Plan B + temperature=0 + explicit human pass criteria)
// - Verifies Phase 2 env override in /api/agent (Postgres) leaves Decide/Build/Measure models and human approval untouched
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_VOICES, MAX_SHORT_TEXT, resetResearchCache, type EmberInputFinding } from "@skillab/research";
import { closeDb } from "../../api/_lib/db.js";
import { usableFamilies } from "../../api/_lib/director.js";
import { numbered, scenarioOf } from "../../api/_lib/agent.js";
import { freshDatabase, hasDatabase } from "../../packages/db/test/helpers.js";
import { DEFAULT_INPUT_PATH, runEmberEval, selectEmberRoute } from "../../scripts/ember-eval/run-filter.js";
import type * as AgentApi from "../../api/agent.js";
import type * as KeysApi from "../../api/keys.js";

const SECRET = "e".repeat(40);
const USER = { id: "4a1e8f90-2b3c-4d5e-8f1a-9b2c3d4e5f60", email: "ember-test@example.com" };

describe("isolated Muse Ember 1.1 evaluation suite (hallazgos.json + run-filter.ts)", () => {
  it("contains 20 real public findings (10 curated RSS + 5 HN + 5 GitHub) with exact schema and <= 800 char text", async () => {
    const raw = JSON.parse(await readFile(DEFAULT_INPUT_PATH, "utf8")) as EmberInputFinding[];
    expect(Array.isArray(raw)).toBe(true);
    expect(raw).toHaveLength(20);

    const curatedIds = new Set(DEFAULT_VOICES.map((v) => `rss:${v.id}`));
    const rss = raw.filter((h) => h.fuente.startsWith("rss:"));
    const hn = raw.filter((h) => h.fuente === "hackernews");
    const gh = raw.filter((h) => h.fuente === "github");
    expect(rss).toHaveLength(10);
    expect(hn).toHaveLength(5);
    expect(gh).toHaveLength(5);

    const seenIds = new Set<string>();
    for (const h of raw) {
      expect(typeof h.id).toBe("string");
      expect(h.id.length).toBeGreaterThan(0);
      expect(seenIds.has(h.id)).toBe(false);
      seenIds.add(h.id);
      if (h.fuente.startsWith("rss:")) expect(curatedIds.has(h.fuente)).toBe(true);
      expect(typeof h.titulo).toBe("string");
      expect(h.titulo.length).toBeGreaterThan(0);
      expect(h.url).toMatch(/^https:\/\//);
      expect(typeof h.texto_corto).toBe("string");
      expect(h.texto_corto.length).toBeLessThanOrEqual(MAX_SHORT_TEXT);
      expect(Number.isFinite(Date.parse(h.fecha))).toBe(true);
    }
  });

  it("selects Meta primary route when MODEL_API_KEY is set, and Plan B OpenRouter when absent", () => {
    expect(selectEmberRoute({})).toBeNull();
    expect(selectEmberRoute({ MODEL_API_KEY: "meta-tok" })).toMatchObject({
      ruta: "meta",
      baseUrl: "https://api.meta.ai/v1",
      model: "muse-ember-1.1",
      headers: { authorization: "Bearer meta-tok" },
    });
    expect(selectEmberRoute({ OPENROUTER_API_KEY: "or-tok" })).toMatchObject({
      ruta: "openrouter-plan-b",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "meta/muse-ember-1.1:free",
      headers: { authorization: "Bearer or-tok" },
    });
  });

  it("runs the 20-finding evaluation at temperature=0, records route/metrics/cost, and leaves relevance for human grading", async () => {
    const hallazgos = JSON.parse(await readFile(DEFAULT_INPUT_PATH, "utf8")) as EmberInputFinding[];
    const calls: Array<{ url: string; auth: string; body: Record<string, unknown> }> = [];

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url, auth: headers.authorization ?? "", body });
      const items = hallazgos.map((h, idx) => ({
        id: h.id,
        relevante_para_agentztein: idx % 3 === 0,
        categoria: idx % 3 === 0 ? "evals" : "otro",
        idea_incorporable: idx % 3 === 0 ? "Evaluar regresiones antes de merge" : null,
        riesgo: "bajo",
        evidencia_url: h.url,
        confianza: idx % 3 === 0 ? 0.78 : 0.25,
      }));
      return Response.json({
        choices: [{ message: { content: JSON.stringify(items) } }],
        usage: { prompt_tokens: 3200, completion_tokens: 1400 },
      });
    }) as unknown as typeof fetch;

    const metaRoute = selectEmberRoute({ MODEL_API_KEY: "meta-test-key" });
    if (!metaRoute) throw new Error("expected Meta route");
    const metaRes = await runEmberEval({ hallazgos, route: metaRoute, fetchImpl: mockFetch });
    expect(calls[0]).toMatchObject({
      url: "https://api.meta.ai/v1/chat/completions",
      auth: "Bearer meta-test-key",
      body: { model: "muse-ember-1.1", temperature: 0 },
    });
    expect(metaRes).toMatchObject({
      ruta_usada: "meta",
      modelo: "muse-ember-1.1",
      temperatura: 0,
      total_hallazgos: 20,
      metricas: {
        json_valido: "20/20",
        json_valido_ok: true,
        evidencia_url_exacta: "20/20",
        evidencia_url_exacta_ok: true,
        costo_usd: 0,
      },
      criterio_de_pase: {
        evaluacion_automatica: {
          json_valido_20_de_20: true,
          evidencia_url_exacta_20_de_20: true,
          revision_cero_ideas_inventadas: "PENDIENTE_REVISION_HUMANA",
          revision_relevancia: "PENDIENTE_REVISION_HUMANA",
        },
        pase_tecnico_automatico: true,
      },
    });
    expect(metaRes.detalle).toHaveLength(20);
    expect(metaRes.detalle.every((d) => d.url_exacta)).toBe(true);

    // Plan B OpenRouter route
    const orRoute = selectEmberRoute({ OPENROUTER_API_KEY: "or-test-key" });
    if (!orRoute) throw new Error("expected OpenRouter route");
    const orRes = await runEmberEval({ hallazgos, route: orRoute, fetchImpl: mockFetch });
    expect(calls[1]).toMatchObject({
      url: "https://openrouter.ai/api/v1/chat/completions",
      auth: "Bearer or-test-key",
      body: { model: "meta/muse-ember-1.1:free", temperature: 0 },
    });
    expect(orRes.ruta_usada).toBe("openrouter-plan-b");
    expect(orRes.metricas.costo_usd).toBe(0);
  });

  it("never exposes ember to director usableFamilies (Decide/Build/Measure stay unchanged)", () => {
    const fams = usableFamilies(["muse-spark-1.3", "muse-wonder-1.0", "muse-ember-1.1"]).map((f) => f.family);
    expect(fams).toEqual(expect.arrayContaining(["spark", "wonder"]));
    expect(fams).not.toContain("ember");
  });
});

describe.skipIf(!hasDatabase)("Phase 2 (Filtra) with AGENT_FILTER_MODEL=muse-ember-1.1 on Postgres", () => {
  let close: (() => Promise<void>) | undefined;
  let agent: typeof AgentApi;
  let keys: typeof KeysApi;
  const calls: Array<{ model: string; auth: string; temperature?: number; system: string }> = [];

  const sc = scenarioOf("codigo");
  if (!sc) throw new Error("missing scenario");
  const [, ctxB] = sc.contexts.map((c) => c.id);
  const truthByLine = new Map<string, string>();
  for (const set of Object.values(sc.sets)) {
    const { rows, text } = numbered(sc, [{ set: "x", batches: set }]);
    const lines = text.split("\n").filter((l) => /^\d+\. /.test(l));
    lines.forEach((l, i) => truthByLine.set(l.replace(/^\d+\. /, ""), rows[i]?.truth ?? ""));
  }

  function fakeExecutor(prompt: string) {
    const answers: Record<string, string> = {};
    for (const line of prompt.split("\n")) {
      const row = /^(\d+)\. (.*)$/.exec(line);
      if (!row) continue;
      answers[row[1] ?? ""] = truthByLine.get(row[2] ?? "") ?? "";
    }
    return JSON.stringify({ answers });
  }

  beforeAll(async () => {
    const fresh = await freshDatabase();
    close = fresh.close;
    resetResearchCache();
    vi.stubEnv("DATABASE_URL", fresh.url);
    vi.stubEnv("DATABASE_SSL_CA", "");
    vi.stubEnv("SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("KEYS_ENCRYPTION_SECRET", SECRET);
    vi.stubEnv("AGENT_FILTER_MODEL", "muse-ember-1.1");
    vi.stubEnv("MODEL_API_KEY", "mk-ember-env-secret-99999");

    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/auth/v1/user")) return Response.json(USER);
      if (url === "https://api.meta.ai/v1/models") return Response.json({ data: [{ id: "muse-spark-1.3" }, { id: "muse-wonder-1.0" }, { id: "muse-ember-1.1" }] });
      if (url.startsWith("https://hn.algolia.com/")) {
        return Response.json({ hits: [{ objectID: "701", title: "Strict regression evals for code agents", points: 210, num_comments: 40, url: "https://example.com/hn-701?ref=hn", created_at: "2026-12-09T00:00:00Z" }] });
      }
      if (url.startsWith("https://export.arxiv.org/")) return new Response("<feed></feed>");
      if (url.startsWith("https://huggingface.co/api/daily_papers")) return Response.json([]);
      if (url.startsWith("https://api.github.com/search/repositories")) return Response.json({ items: [] });
      if (url.startsWith("https://simonwillison.net/") || url.startsWith("https://lilianweng.github.io/") || url.startsWith("https://magazine.sebastianraschka.com/") || url.startsWith("https://hamel.dev/") || url.startsWith("https://eugeneyan.com/") || url.startsWith("https://huggingface.co/blog/") || url.startsWith("https://huyenchip.com/")) {
        return new Response("<feed></feed>");
      }
      if (url === "https://api.meta.ai/v1/chat/completions") {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const body = JSON.parse(String(init?.body)) as {
          model: string;
          temperature?: number;
          messages: Array<{ content: string }>;
        };
        const system = body.messages[0]?.content ?? "";
        const prompt = body.messages[1]?.content ?? "";
        calls.push({ model: body.model, auth: headers.authorization ?? "", temperature: body.temperature, system });

        let content: string;
        if (system.includes("CONTRATO DE SALIDA OBLIGATORIO")) {
          content = JSON.stringify([
            {
              id: "701",
              relevante_para_agentztein: true,
              categoria: "evals",
              idea_incorporable: "Correr checklist de regresión de cobertura antes de aprobar cambios",
              riesgo: "bajo",
              evidencia_url: "https://example.com/hn-701?ref=hn",
              confianza: 0.88,
            },
          ]);
        } else if (system.includes("Fase 3 (DECIDE)")) {
          content = JSON.stringify({
            kind: "skill",
            sourceId: "701",
            title: "Checklist de regresión de cobertura",
            scenario: "codigo",
            context: ctxB,
            executor: "spark",
            effort: "low",
            expectedGain: "Reduce regresiones en revisión de código",
            measurementPlan: "Medir validación de codigo antes y después",
            why: "Directo del hallazgo 701",
          });
        } else if (system.includes("constructor de skills")) {
          content = JSON.stringify({
            context: ctxB,
            instructions: "Verificar cobertura y pruebas antes de aprobar cualquier parche en este repositorio.",
            rationale: "Incorpora hallazgo 701 filtrado por Ember",
            noteId: "701",
          });
        } else {
          content = fakeExecutor(prompt);
        }
        return Response.json({ choices: [{ message: { content } }], usage: { prompt_tokens: 1500, completion_tokens: 400 } });
      }
      return new Response("unexpected " + url, { status: 500 });
    });

    [agent, keys] = await Promise.all([import("../../api/agent.js"), import("../../api/keys.js")]);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await closeDb();
    await close?.();
  });

  const post = async (body: unknown) => {
    const res = await agent.POST(new Request("https://agentztein.test/api/agent", {
      method: "POST",
      headers: { authorization: "Bearer tok", "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
    return { status: res.status, body: await res.json() };
  };

  it("uses muse-ember-1.1 + MODEL_API_KEY + temperature=0 ONLY in Phase 2 (Filtra), keeping Decide/Build/Measure and human approval intact", async () => {
    const saved = await keys.POST(new Request("https://agentztein.test/api/keys", {
      method: "POST",
      headers: { authorization: "Bearer tok", "content-type": "application/json" },
      body: JSON.stringify({ provider: "meta", key: "mk-user-own-key-12345" }),
    }));
    expect(saved.status).toBe(201);

    const start = await post({ op: "start", auto: true, effort: "low", maxCost: 0.5, lang: "es" });
    expect(start.body.job).toMatchObject({ phase: "observe", executor: "muse-spark-1.3", planner: "muse-wonder-1.0" });
    const jobId = start.body.job.id;

    // Phase 1: Observe
    const s1 = await post({ op: "step", jobId });
    expect(s1.body.job.phase).toBe("filter");

    // Phase 2: Filter -> Muse Ember 1.1 + MODEL_API_KEY + temperature=0 + strict Ember contract
    const s2 = await post({ op: "step", jobId });
    expect(s2.body.job.phase).toBe("decide");
    expect(s2.body.job.state.filtered).toMatchObject({
      model: "muse-ember-1.1",
      contract: "ember",
      validation: { strictJsonOnly: true, inInputOrder: true, validCount: 1, exactUrlCount: 1, total: 1 },
    });
    expect(calls[0]).toMatchObject({
      model: "muse-ember-1.1",
      auth: "Bearer mk-ember-env-secret-99999",
      temperature: 0,
    });

    // Phase 3: Decide -> STILL Muse Wonder with user's key (NOT Ember, NOT MODEL_API_KEY)
    const s3 = await post({ op: "step", jobId });
    expect(s3.body.job.phase).toBe("build");
    expect(calls[1]).toMatchObject({
      model: "muse-wonder-1.0",
      auth: "Bearer mk-user-own-key-12345",
    });
    expect(calls[1]?.temperature).toBeUndefined();

    // Phase 4: Build -> STILL Muse Wonder with user's key
    const s4 = await post({ op: "step", jobId });
    expect(s4.body.job.phase).toBe("measure");
    expect(calls[2]).toMatchObject({
      model: "muse-wonder-1.0",
      auth: "Bearer mk-user-own-key-12345",
    });

    // Phase 5: Measure -> STILL Muse Spark with user's key, ends in awaiting human approval
    const s5 = await post({ op: "step", jobId });
    expect(s5.body.job.phase).toBe("awaiting");
    expect(calls[3]).toMatchObject({ model: "muse-spark-1.3", auth: "Bearer mk-user-own-key-12345" });
    expect(calls[4]).toMatchObject({ model: "muse-spark-1.3", auth: "Bearer mk-user-own-key-12345" });
    expect(s5.body.job.state.candidate.status).toBe("candidate");
  });
});
