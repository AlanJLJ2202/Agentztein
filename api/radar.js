// /api/radar: Phase 1 (OBSERVE) and Phase 2 (FILTER) of Agentztein.
//   GET                the user's past filtered notes + their configured AI & tech voices
//   GET   ?live=1      what is new across all 5 sources (HN, GitHub Trending, arXiv, HF Papers, curated voices), no model
//   POST  { provider?, lang?, effort? } observe all 5 sources and filter into incorporate/watch/skip with cited source
//   PATCH { id, decision }              human approval/rejection on an idea ("approved" or "rejected")
//   PUT   { name, feedUrl, homeUrl?, role?, enabled? }  add or toggle a curated voice (public https:// RSS/Atom only)
//   DELETE ?voice=<uuid>                remove a custom voice
import {
  classificationOf,
  costOf,
  EFFORTS,
  EMBER_FILTER_SYSTEM,
  emberFilterPrompt,
  familyOf,
  fetchResearch,
  hasVerifiableSource,
  parseEmberFilter,
  parseTriage,
  resolveFilterConfig,
  storyToEmberFinding,
  triagePrompt,
  TRIAGE_SYSTEM,
} from "@skillab/research";
import { budgetOf, MAX_OUTPUT_TOKENS } from "./_lib/harness.js";
import { requireUser } from "./_lib/auth.js";
import { open } from "./_lib/crypto.js";
import { db } from "./_lib/db.js";
import { HttpError, handle, json, readJson } from "./_lib/http.js";
import { complete, isProvider } from "./_lib/providers.js";
import { loadVoices, removeVoice, upsertVoice } from "./_lib/voices.js";
/** A GitHub token, if the server has one, so the repository search isn't cut by the anonymous rate limit. */
const githubToken = () => process.env.GITHUB_TOKEN || process.env.AGENT_GH_TOKEN || undefined;

const COOLDOWN_S = 60;

/** @param {any} r */
const note = (r) => ({
  id: r.external_id,
  source: r.source,
  title: r.title,
  url: r.url,
  discussionUrl: r.discussion_url,
  points: r.points,
  postedAt: r.posted_at,
  capability: r.capability,
  verdict: r.verdict,
  classification: classificationOf(r.verdict),
  gain: r.gain,
  cost: r.cost,
  why: r.why,
  provider: r.provider,
  model: r.model,
  assessedAt: r.created_at,
  decision: r.decision ?? null,
  decidedAt: r.decided_at ?? null,
});

export const GET = handle(async (request) => {
  const url = new URL(request.url);
  if (url.searchParams.get("live")) {
    const { items, sources } = await fetchResearch({ signal: AbortSignal.timeout(9_000), githubToken: githubToken() });
    if (!items.length) throw new HttpError(502, "None of the sources answered; try again in a moment");
    return new Response(JSON.stringify({ items, sources }), {
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, s-maxage=900, stale-while-revalidate=3600" },
    });
  }
  const user = await requireUser(request);
  const pool = db();
  const [{ rows }, voices] = await Promise.all([
    pool.query(
      "SELECT * FROM app.research_notes WHERE user_id = $1 ORDER BY created_at DESC, points DESC NULLS LAST LIMIT 120",
      [user.id],
    ),
    loadVoices(pool, user.id),
  ]);
  return json({ notes: rows.map(note), voices });
});

export const POST = handle(async (request) => {
  const user = await requireUser(request);
  const body = await readJson(request);
  const lang = body.lang === "es" ? "es" : "en";
  const pool = db();

  const wanted = isProvider(body.provider) ? body.provider : null;
  const { rows: keys } = await pool.query(
    // only the brain's keys (an ElevenLabs voice key lives in the same table)
    `SELECT provider, secret, model FROM app.provider_keys WHERE user_id = $1 AND provider = $2
     ORDER BY updated_at DESC LIMIT 1`,
    [user.id, wanted ?? "meta"],
  );
  const row = keys[0];
  if (!row) throw new HttpError(409, "Connect an API key first", { reason: "no-key" });
  if (!row.model) throw new HttpError(409, "Choose which model to use first", { reason: "no-model" });

  const { rows: last } = await pool.query("SELECT max(created_at) AS at FROM app.research_notes WHERE user_id = $1", [user.id]);
  const wait = last[0]?.at ? COOLDOWN_S - (Date.now() - new Date(last[0].at).getTime()) / 1000 : 0;
  if (wait > 0) throw new HttpError(429, `Give it ${Math.ceil(wait)} s before the next round`);

  const voices = await loadVoices(pool, user.id);
  const { items: rawStories, sources } = await fetchResearch({ signal: AbortSignal.timeout(10_000), githubToken: githubToken(), voices });
  // Hard rule: nothing enters without a verifiable source URL
  const stories = rawStories.filter(hasVerifiableSource);
  if (!stories.length) throw new HttpError(502, "None of the radar sources answered; try again in a moment");

  const userKey = open(row.secret, { userId: user.id, provider: row.provider });
  // Optional env-configurable model for Phase 2 (Filtra) ONLY; defaults to user's current model
  const filterCfg = resolveFilterConfig(process.env, row.model, userKey);
  const filterModel = filterCfg.model;
  // effort only for models that take it (Muse Spark); Muse Wonder and Muse Ember take no effort levels
  const fam = familyOf(filterModel);
  const effort = fam && !fam.effort ? null : EFFORTS.includes(body.effort) ? body.effort : "low";
  const system = filterCfg.useEmberContract ? EMBER_FILTER_SYSTEM : TRIAGE_SYSTEM;
  const prompt = filterCfg.useEmberContract ? emberFilterPrompt(stories.map(storyToEmberFinding)) : triagePrompt(stories, lang);

  // the harness: refuse before spending if this run could go over the monthly budget
  const budget = await budgetOf(pool, user.id);
  const worst = costOf(filterModel, Math.ceil((system.length + prompt.length) / 4), MAX_OUTPUT_TOKENS);
  if (budget.spent + worst > budget.monthly) {
    throw new HttpError(409, "This run could go over your monthly budget. Raise it or wait until next month.", { reason: "budget", ...budget, worst });
  }
  // one call, logged; an answer that isn't readable JSON gets one more try (only if it still fits the budget)
  let spentNow = 0;
  const ask = async (/** @type {string} */ extra, /** @type {number} */ timeoutMs) => {
    const { text, usage } = await complete({
      provider: row.provider,
      key: filterCfg.key,
      model: filterModel,
      effort,
      temperature: filterCfg.temperature,
      system,
      user: prompt + extra,
      timeoutMs,
    });
    const cost = costOf(filterModel, usage.input, usage.output);
    spentNow += cost;
    await pool.query(
      `INSERT INTO app.harness_runs (user_id, kind, provider, model, effort, input_tokens, output_tokens, cost_usd, outcome)
       VALUES ($1, 'radar', $2, $3, $4, $5, $6, $7, 'ok')`,
      [user.id, row.provider, filterModel, effort, usage.input, usage.output, cost],
    );
    return text;
  };
  const parse = (/** @type {string} */ reply) =>
    filterCfg.useEmberContract ? parseEmberFilter(reply, stories).assessments : parseTriage(reply, stories);
  let assessments;
  try {
    assessments = parse(await ask("", 55_000));
  } catch (first) {
    if (budget.spent + spentNow + worst > budget.monthly) throw new HttpError(502, first instanceof Error ? first.message : "Unreadable answer");
    try {
      const retryNote = filterCfg.useEmberContract
        ? "\n\nReply ONLY with the JSON array described above: no prose, no code fences."
        : "\n\nReply ONLY with the JSON object described above: no prose, no code fences.";
      assessments = parse(await ask(retryNote, 45_000));
    } catch (err) {
      throw new HttpError(502, err instanceof Error ? err.message : "Unreadable answer");
    }
  }
  const byId = new Map(stories.map((s) => [s.id, s]));
  const client = await pool.connect();
  const saved = [];
  try {
    await client.query("BEGIN");
    for (const a of assessments) {
      const s = byId.get(a.id);
      if (!s || !hasVerifiableSource(s)) continue;
      const citedUrl = s.url ?? s.discussionUrl ?? s.hnUrl;
      const { rows } = await client.query(
        `INSERT INTO app.research_notes (user_id, source, external_id, title, url, discussion_url, points, posted_at,
           capability, verdict, gain, cost, why, provider, model)
         VALUES ($1, $15, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         ON CONFLICT (user_id, source, external_id) DO UPDATE SET title = EXCLUDED.title, url = EXCLUDED.url,
           discussion_url = EXCLUDED.discussion_url, points = EXCLUDED.points,
           capability = EXCLUDED.capability, verdict = EXCLUDED.verdict, gain = EXCLUDED.gain, cost = EXCLUDED.cost,
           why = EXCLUDED.why, provider = EXCLUDED.provider, model = EXCLUDED.model, created_at = now()
         RETURNING *`,
        [user.id, s.id, s.title, citedUrl, s.discussionUrl ?? s.hnUrl, s.points, s.postedAt, a.capability, a.verdict, a.gain, a.cost, a.why, row.provider, filterModel, s.source ?? "hackernews"],
      );
      saved.push(note(rows[0]));
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  return json({ notes: saved, read: stories.length, sources, provider: row.provider, model: filterModel, effort, cost: spentNow, budget: { ...budget, spent: budget.spent + spentNow } });
});

export const PATCH = handle(async (request) => {
  const user = await requireUser(request);
  const body = await readJson(request);
  const id = typeof body.id === "string" ? body.id : "";
  const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : null;
  if (!id || !decision) throw new HttpError(400, "Send the idea and your decision");
  const { rows } = await db().query(
    `UPDATE app.research_notes SET decision = $3, decided_at = now()
     WHERE user_id = $1 AND external_id = $2 RETURNING *`,
    [user.id, id, decision],
  );
  if (!rows[0]) throw new HttpError(404, "That idea isn't in your notes");
  return json({ note: note(rows[0]) });
});

export const PUT = handle(async (request) => {
  const user = await requireUser(request);
  const body = await readJson(request);
  const voices = await upsertVoice(db(), user.id, body);
  return json({ voices });
});

export const DELETE = handle(async (request) => {
  const user = await requireUser(request);
  const id = new URL(request.url).searchParams.get("voice") ?? "";
  const voices = await removeVoice(db(), user.id, id);
  return json({ voices });
});
