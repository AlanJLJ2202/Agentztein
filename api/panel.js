// /api/panel: public, read-only evidence feed for agentztein.app/panel.
// Aggregates real data recorded by the app in Postgres (schema `app`): real spend, cycles, radar findings,
// skills, isolated code runs and human decisions. Never exposes user emails, keys, or sealed answers.
import { classificationOf } from "@skillab/research";
import { db } from "./_lib/db.js";
import { handle } from "./_lib/http.js";

/** @param {Record<string, { correct: number, total: number }> | null | undefined} scores */
function sumScores(scores) {
  if (!scores || typeof scores !== "object") return null;
  let correct = 0;
  let total = 0;
  for (const s of Object.values(scores)) {
    if (!s || typeof s !== "object") continue;
    correct += Number(s.correct) || 0;
    total += Number(s.total) || 0;
  }
  return total > 0 ? { correct, total } : null;
}

/** @param {import("pg").Pool} pool @param {string} sql */
async function safeQuery(pool, sql) {
  try {
    return (await pool.query(sql)).rows;
  } catch (err) {
    // 42P01 = undefined_table (older DB before a migration ran)
    if (/** @type {{ code?: string }} */ (err)?.code === "42P01") return [];
    throw err;
  }
}

export const GET = handle(async () => {
  let pool;
  try {
    pool = db();
  } catch {
    return new Response(JSON.stringify({ live: false, reason: "no-database" }), {
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const [spendRows, kindRows, jobRows, noteRows, skillRows, runRows, coreRows, recentJobs, recentNotes, recentRuns] =
    await Promise.all([
      safeQuery(
        pool,
        `SELECT COALESCE(SUM(cost_usd), 0)::float AS total_usd,
                COUNT(*)::int AS calls,
                COALESCE(SUM(input_tokens), 0)::bigint AS input_tokens,
                COALESCE(SUM(output_tokens), 0)::bigint AS output_tokens,
                MAX(created_at) AS last_at
         FROM app.harness_runs`,
      ),
      safeQuery(
        pool,
        `SELECT kind, COUNT(*)::int AS calls, COALESCE(SUM(cost_usd), 0)::float AS cost_usd
         FROM app.harness_runs GROUP BY kind ORDER BY cost_usd DESC`,
      ),
      safeQuery(
        pool,
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE phase = 'awaiting')::int AS awaiting,
                COUNT(*) FILTER (WHERE phase = 'done')::int AS done,
                COUNT(*) FILTER (WHERE phase NOT IN ('awaiting', 'done'))::int AS running,
                MAX(updated_at) AS last_at
         FROM app.agent_jobs`,
      ),
      safeQuery(
        pool,
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE verdict = 'experiment')::int AS incorporate,
                COUNT(*) FILTER (WHERE verdict = 'watch')::int AS watch,
                COUNT(*) FILTER (WHERE verdict = 'skip')::int AS skip,
                COUNT(*) FILTER (WHERE decision = 'approved')::int AS approved,
                MAX(created_at) AS last_at
         FROM app.research_notes`,
      ),
      safeQuery(
        pool,
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'active')::int AS active,
                COUNT(*) FILTER (WHERE status = 'candidate')::int AS candidate,
                COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected,
                COUNT(*) FILTER (WHERE status = 'retired')::int AS retired,
                MAX(COALESCE(decided_at, created_at)) AS last_at
         FROM app.agent_skills`,
      ),
      safeQuery(
        pool,
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'passed')::int AS passed,
                COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected,
                COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
                COALESCE(SUM(cost_usd), 0)::float AS cost_usd,
                MAX(updated_at) AS last_at
         FROM app.evolve_runs`,
      ),
      safeQuery(
        pool,
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'active')::int AS active,
                COUNT(*) FILTER (WHERE status = 'candidate')::int AS candidate,
                COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
         FROM app.agent_cores`,
      ),
      safeQuery(
        pool,
        `SELECT id, scenario, executor, planner, phase, state, created_at, updated_at
         FROM app.agent_jobs ORDER BY created_at DESC LIMIT 20`,
      ),
      safeQuery(
        pool,
        `SELECT source, external_id, title, url, capability, verdict, gain, cost, why, model, decision, created_at
         FROM app.research_notes ORDER BY created_at DESC LIMIT 24`,
      ),
      safeQuery(
        pool,
        `SELECT id, status, builder, proposal, cost_usd, detail, ci_url, created_at, updated_at
         FROM app.evolve_runs ORDER BY created_at DESC LIMIT 12`,
      ),
    ]);

  const spend = spendRows[0] ?? { total_usd: 0, calls: 0, input_tokens: 0, output_tokens: 0, last_at: null };
  const jobs = jobRows[0] ?? { total: 0, awaiting: 0, done: 0, running: 0, last_at: null };
  const notes = noteRows[0] ?? { total: 0, incorporate: 0, watch: 0, skip: 0, approved: 0, last_at: null };
  const skills = skillRows[0] ?? { total: 0, active: 0, candidate: 0, rejected: 0, retired: 0, last_at: null };
  const runs = runRows[0] ?? { total: 0, passed: 0, rejected: 0, failed: 0, cost_usd: 0, last_at: null };
  const cores = coreRows[0] ?? { total: 0, active: 0, candidate: 0, rejected: 0 };

  const stamps = [spend.last_at, jobs.last_at, notes.last_at, skills.last_at, runs.last_at]
    .map((x) => (x ? new Date(x).getTime() : 0))
    .filter((n) => Number.isFinite(n) && n > 0);
  const lastActivityAt = stamps.length ? new Date(Math.max(...stamps)).toISOString() : null;

  /** Unified real decision logbook (newest first). */
  const entries = [
    ...recentJobs.map((j) => {
      const st = j.state ?? {};
      const dec = st.decision ?? null;
      const cand = st.candidate ?? null;
      const before = sumScores(st.before?.validation);
      const after = sumScores(st.after);
      const source = dec?.source ?? cand?.source ?? null;
      return {
        id: `job:${j.id}`,
        entryType: "cycle",
        kind: dec?.kind ?? (st.codeRun ? "code" : "skill"),
        at: j.updated_at ?? j.created_at,
        phase: j.phase,
        outcome: st.outcome ?? (j.phase === "awaiting" ? "awaiting-approval" : j.phase),
        scenario: j.scenario,
        title: dec?.title ?? (cand ? `Skill v${cand.version} (${cand.context})` : `Ciclo ${j.scenario}`),
        hypothesis: dec?.expectedGain ?? cand?.rationale ?? st.plan?.why ?? "",
        measurementPlan: dec?.measurementPlan ?? "",
        source: source ? { source: source.source, title: source.title, url: source.url, author: source.author ?? "" } : null,
        observedCount: Number(st.observed?.count ?? 0) || null,
        filteredIncorporate: Array.isArray(st.filtered?.incorporate) ? st.filtered.incorporate.length : null,
        before,
        after,
        verdictReason: st.verdict?.reason ?? null,
        costUsd: Number(st.cost ?? 0),
        prUrl: st.codeRun?.prUrl ?? null,
        branch: st.codeRun?.branch ?? null,
        model: j.planner || j.executor,
      };
    }),
    ...recentRuns.map((r) => {
      const d = r.detail ?? {};
      const p = r.proposal ?? {};
      return {
        id: `code:${r.id}`,
        entryType: "code",
        kind: "code",
        at: r.updated_at ?? r.created_at,
        phase: d.stage ?? r.status,
        outcome: d.approval ? `code-${d.approval}` : r.status,
        scenario: "agent-core",
        title: String(p.title ?? "Cambio de código"),
        hypothesis: String(p.hypothesis ?? ""),
        measurementPlan: String(p.plan ?? ""),
        source: p.sourceUrl ? { source: "radar", title: String(p.source ?? p.title ?? ""), url: String(p.sourceUrl), author: "" } : null,
        observedCount: null,
        filteredIncorporate: null,
        before: d.base ? { correct: Number(d.base.correct) || 0, total: Number(d.base.total) || 0 } : null,
        after: d.head ? { correct: Number(d.head.correct) || 0, total: Number(d.head.total) || 0 } : null,
        verdictReason: d.verdict?.reason ?? null,
        costUsd: Number(r.cost_usd ?? 0),
        prUrl: d.prUrl ?? null,
        branch: d.branch ?? null,
        ciUrl: r.ci_url ?? null,
        model: r.builder,
      };
    }),
  ].sort((a, b) => Date.parse(String(b.at)) - Date.parse(String(a.at))).slice(0, 30);

  const findings = recentNotes.map((n) => ({
    id: n.external_id,
    source: n.source,
    title: n.title,
    url: n.url,
    capability: n.capability,
    verdict: n.verdict,
    classification: classificationOf(n.verdict),
    why: n.why,
    gain: n.gain,
    decision: n.decision ?? null,
    model: n.model,
    at: n.created_at,
  }));

  const payload = {
    live: true,
    syncedAt: new Date().toISOString(),
    lastActivityAt,
    totals: {
      spendUsd: Number(spend.total_usd ?? 0),
      modelCalls: Number(spend.calls ?? 0),
      inputTokens: Number(spend.input_tokens ?? 0),
      outputTokens: Number(spend.output_tokens ?? 0),
      cycles: Number(jobs.total ?? 0),
      cyclesAwaiting: Number(jobs.awaiting ?? 0),
      cyclesRunning: Number(jobs.running ?? 0),
      cyclesDone: Number(jobs.done ?? 0),
      findings: {
        total: Number(notes.total ?? 0),
        incorporate: Number(notes.incorporate ?? 0),
        watch: Number(notes.watch ?? 0),
        skip: Number(notes.skip ?? 0),
        approved: Number(notes.approved ?? 0),
      },
      skills: {
        total: Number(skills.total ?? 0),
        active: Number(skills.active ?? 0),
        candidate: Number(skills.candidate ?? 0),
        rejected: Number(skills.rejected ?? 0),
        retired: Number(skills.retired ?? 0),
      },
      code: {
        runs: Number(runs.total ?? 0),
        passed: Number(runs.passed ?? 0),
        rejected: Number(runs.rejected ?? 0),
        failed: Number(runs.failed ?? 0),
        active: Number(cores.active ?? 0),
        candidate: Number(cores.candidate ?? 0),
      },
    },
    spendByKind: kindRows.map((k) => ({ kind: k.kind, calls: Number(k.calls), costUsd: Number(k.cost_usd) })),
    entries,
    findings,
  };

  return new Response(JSON.stringify(payload), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, s-maxage=30, stale-while-revalidate=120",
    },
  });
});
