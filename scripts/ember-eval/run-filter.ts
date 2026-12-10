/**
 * Prueba corta y aislada (NO producción) para evaluar Muse Ember 1.1 como ejecutor ligero de la Fase 2 (Filtra).
 *
 * Uso:
 *   # 1. (Opcional) Refrescar los 20 hallazgos públicos reales (10 RSS curados + 5 HN + 5 GitHub Trending):
 *   pnpm ember:eval --refresh
 *
 *   # 2. Correr el filtro con Meta Model API (Ruta A — primaria, gratis hasta 15 dic 2026 11:59pm PT):
 *   MODEL_API_KEY=... pnpm ember:eval
 *
 *   # 3. Plan B (OpenRouter si la key de Meta no está disponible):
 *   #    Base URL: https://openrouter.ai/api/v1
 *   #    Modelo:   meta/muse-ember-1.1:free
 *   OPENROUTER_API_KEY=... pnpm ember:eval
 *
 * Nunca hardcodees keys ni las subas al repo.
 * Criterio de pase: JSON válido 20/20, evidencia_url exacta 20/20, cero ideas inventadas.
 * La relevancia se califica manualmente después (este script nunca la da por aprobada).
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  costOf,
  DEFAULT_VOICES,
  EMBER_FILTER_SYSTEM,
  EMBER_MODEL_ID,
  EMBER_OPENROUTER_MODEL_ID,
  emberFilterPrompt,
  fetchAiStories,
  githubUrl,
  hasVerifiableSource,
  MAX_SHORT_TEXT,
  META_API_BASE,
  OPENROUTER_API_BASE,
  parseGithub,
  parseVoiceFeed,
  validateEmberFilterOutput,
  type EmberInputFinding,
} from "@skillab/research";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_INPUT_PATH = resolve(HERE, "hallazgos.json");
export const DEFAULT_OUTPUT_PATH = resolve(HERE, "resultado.json");

export interface EmberRoute {
  ruta: "meta" | "openrouter-plan-b";
  baseUrl: string;
  model: string;
  apiKey: string;
  headers: Record<string, string>;
}

/**
 * Selects Ruta A (Meta Model API via MODEL_API_KEY) or Plan B (OpenRouter meta/muse-ember-1.1:free via OPENROUTER_API_KEY).
 * Never hardcodes keys.
 */
export function selectEmberRoute(
  env: Record<string, string | undefined>,
  preferredRoute?: "meta" | "openrouter",
): EmberRoute | null {
  const metaKey = (env.MODEL_API_KEY ?? "").trim();
  const openRouterKey = (env.OPENROUTER_API_KEY ?? "").trim();
  const metaModel = (env.AGENT_FILTER_MODEL || env.FILTER_MODEL || EMBER_MODEL_ID).trim() || EMBER_MODEL_ID;

  if (preferredRoute !== "openrouter" && metaKey) {
    return {
      ruta: "meta",
      baseUrl: META_API_BASE,
      model: metaModel,
      apiKey: metaKey,
      headers: {
        authorization: `Bearer ${metaKey}`,
        "content-type": "application/json",
      },
    };
  }
  if (preferredRoute !== "meta" && openRouterKey) {
    return {
      ruta: "openrouter-plan-b",
      baseUrl: OPENROUTER_API_BASE,
      model: EMBER_OPENROUTER_MODEL_ID,
      apiKey: openRouterKey,
      headers: {
        authorization: `Bearer ${openRouterKey}`,
        "content-type": "application/json",
        "HTTP-Referer": "https://agentztein.app",
        "X-Title": "Agentztein Ember Filter Eval",
      },
    };
  }
  return null;
}

const clipText = (raw: string, max = MAX_SHORT_TEXT) =>
  raw
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:ldquo|rdquo);/g, '"')
    .replace(/&(?:lsquo|rsquo);/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/**
 * Collects 20 real public findings:
 * - 10 RSS/Atom entries from the existing curated voices (DEFAULT_VOICES)
 * - 5 Hacker News AI stories
 * - 5 GitHub Trending AI repositories
 */
export async function collectPublicHallazgos({
  fetchImpl = fetch,
  githubToken,
  now = Date.now(),
}: {
  fetchImpl?: typeof fetch;
  githubToken?: string;
  now?: number;
} = {}): Promise<EmberInputFinding[]> {
  // 1) 10 RSS/Atom from existing curated voices (round-robin so voices are well represented)
  const settledVoices = await Promise.allSettled(
    DEFAULT_VOICES.filter((v) => v.enabled).map(async (voice) => {
      const res = await fetchImpl(voice.feedUrl, {
        headers: { accept: "application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.1" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`${voice.id}: HTTP ${res.status}`);
      const xml = await res.text();
      return { voice, items: parseVoiceFeed(xml, voice, { maxPerVoice: 4 }).filter(hasVerifiableSource) };
    }),
  );

  const voiceBuckets: EmberInputFinding[][] = [];
  for (const r of settledVoices) {
    if (r.status !== "fulfilled" || !r.value.items.length) continue;
    const { voice, items } = r.value;
    voiceBuckets.push(
      items.map((it) => ({
        id: it.id,
        fuente: `rss:${voice.id}`,
        titulo: it.title,
        url: it.url ?? it.discussionUrl ?? it.hnUrl,
        texto_corto: clipText(it.summary || `${voice.name}: ${it.title}`),
        fecha: it.postedAt,
      })),
    );
  }

  const rssFindings: EmberInputFinding[] = [];
  const seenUrls = new Set<string>();
  for (let round = 0; rssFindings.length < 10 && round < 4; round++) {
    for (const bucket of voiceBuckets) {
      if (rssFindings.length >= 10) break;
      const item = bucket[round];
      if (!item || seenUrls.has(item.url)) continue;
      seenUrls.add(item.url);
      rssFindings.push(item);
    }
  }

  // 2) 5 Hacker News stories
  const hnRaw = (await fetchAiStories({ limit: 8, fetchImpl, signal: AbortSignal.timeout(10_000) })).filter(
    (s) => Boolean(s.url || s.hnUrl),
  );
  const hnFindings: EmberInputFinding[] = [];
  for (const s of hnRaw) {
    if (hnFindings.length >= 5) break;
    const url = s.url ?? s.hnUrl;
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);
    hnFindings.push({
      id: `hn:${s.id}`,
      fuente: "hackernews",
      titulo: s.title,
      url,
      texto_corto: clipText(
        `Hacker News (${s.points} puntos, ${s.comments} comentarios, autor ${s.author || "desconocido"}). Discusión: ${s.hnUrl}`,
      ),
      fecha: s.postedAt,
    });
  }

  // 3) 5 GitHub Trending AI repositories (widen recency window if narrow 14-day window has <5 repos)
  const ghHeaders: Record<string, string> = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    ...(githubToken ? { authorization: `Bearer ${githubToken}` } : {}),
  };
  const ghFindings: EmberInputFinding[] = [];
  for (const days of [14, 30, 90]) {
    if (ghFindings.length >= 5) break;
    const ghRes = await fetchImpl(githubUrl(days, now), { headers: ghHeaders, signal: AbortSignal.timeout(10_000) });
    if (!ghRes.ok) throw new Error(`GitHub search answered ${ghRes.status}`);
    const ghRaw = parseGithub(await ghRes.json()).filter(hasVerifiableSource);
    for (const r of ghRaw) {
      if (ghFindings.length >= 5) break;
      const url = r.url ?? r.discussionUrl ?? r.hnUrl;
      if (seenUrls.has(url)) continue;
      seenUrls.add(url);
      ghFindings.push({
        id: r.id,
        fuente: "github",
        titulo: r.title,
        url,
        texto_corto: clipText(r.summary || `Repositorio GitHub Trending (${r.points} estrellas, owner ${r.author}).`),
        fecha: r.postedAt,
      });
    }
  }

  if (rssFindings.length !== 10 || hnFindings.length !== 5 || ghFindings.length !== 5) {
    throw new Error(
      `Se esperaban 10 RSS + 5 HN + 5 GitHub; se obtuvieron ${rssFindings.length} RSS, ${hnFindings.length} HN, ${ghFindings.length} GitHub.`,
    );
  }
  return [...rssFindings, ...hnFindings, ...ghFindings];
}

export interface EmberEvalResult {
  fecha_corrida: string;
  ruta_usada: "meta" | "openrouter-plan-b";
  base_url: string;
  modelo: string;
  temperatura: 0;
  total_hallazgos: number;
  metricas: {
    json_valido: string;
    json_valido_ok: boolean;
    solo_json_sin_texto_extra: boolean;
    mismo_orden_entrada: boolean;
    evidencia_url_exacta: string;
    evidencia_url_exacta_ok: boolean;
    violaciones_regla_duda: string[];
    tiempo_total_ms: number;
    tokens: { input: number; output: number };
    costo_usd: number;
  };
  criterio_de_pase: {
    requisitos: string[];
    evaluacion_automatica: {
      json_valido_20_de_20: boolean;
      evidencia_url_exacta_20_de_20: boolean;
      revision_cero_ideas_inventadas: "PENDIENTE_REVISION_HUMANA";
      revision_relevancia: "PENDIENTE_REVISION_HUMANA";
    };
    pase_tecnico_automatico: boolean;
    nota_relevancia: string;
  };
  errores: string[];
  detalle: Array<{
    indice: number;
    entrada: EmberInputFinding;
    salida: unknown;
    url_exacta: boolean;
  }>;
}

/**
 * Runs the isolated Ember 1.1 filter test (temperature = 0) against 20 findings and returns a structured audit report.
 */
export async function runEmberEval({
  hallazgos,
  route,
  fetchImpl = fetch,
}: {
  hallazgos: EmberInputFinding[];
  route: EmberRoute;
  fetchImpl?: typeof fetch;
}): Promise<EmberEvalResult> {
  const prompt = emberFilterPrompt(hallazgos);
  const t0 = Date.now();
  const res = await fetchImpl(`${route.baseUrl}/chat/completions`, {
    method: "POST",
    headers: route.headers,
    body: JSON.stringify({
      model: route.model,
      temperature: 0,
      messages: [
        { role: "system", content: EMBER_FILTER_SYSTEM },
        { role: "user", content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  const elapsedMs = Date.now() - t0;
  if (!res.ok) {
    const errText = (await res.text()).slice(0, 400);
    throw new Error(`${route.ruta} (${route.baseUrl}) respondió HTTP ${res.status}: ${errText}`);
  }
  const body = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  };
  const rawText = typeof body?.choices?.[0]?.message?.content === "string" ? body.choices[0].message.content : "";
  const inputTokens = Number(body?.usage?.prompt_tokens) || Math.ceil((EMBER_FILTER_SYSTEM.length + prompt.length) / 4);
  const outputTokens = Number(body?.usage?.completion_tokens) || Math.ceil(rawText.length / 4);
  const providerCost = typeof body?.usage?.cost === "number" && Number.isFinite(body.usage.cost) ? body.usage.cost : null;
  const costoUsd = route.ruta === "openrouter-plan-b" ? (providerCost ?? 0) : (providerCost ?? costOf(route.model, inputTokens, outputTokens));

  const validation = validateEmberFilterOutput(rawText, hallazgos);
  const total = hallazgos.length;

  return {
    fecha_corrida: new Date().toISOString(),
    ruta_usada: route.ruta,
    base_url: route.baseUrl,
    modelo: route.model,
    temperatura: 0,
    total_hallazgos: total,
    metricas: {
      json_valido: `${validation.validCount}/${total}`,
      json_valido_ok: validation.passJson20,
      solo_json_sin_texto_extra: validation.strictJsonOnly,
      mismo_orden_entrada: validation.inInputOrder,
      evidencia_url_exacta: `${validation.exactUrlCount}/${total}`,
      evidencia_url_exacta_ok: validation.passExactUrls,
      violaciones_regla_duda: validation.doubtRuleViolations,
      tiempo_total_ms: elapsedMs,
      tokens: { input: inputTokens, output: outputTokens },
      costo_usd: Number(costoUsd.toFixed(6)),
    },
    criterio_de_pase: {
      requisitos: [
        "JSON válido 20/20 (solo JSON, mismo orden de entrada y contrato completo de 7 llaves)",
        "evidencia_url exacta 20/20 (sin modificar ningún carácter)",
        "cero ideas inventadas (si la idea no está explícita en el texto de entrada, idea_incorporable = null)",
      ],
      evaluacion_automatica: {
        json_valido_20_de_20: validation.passJson20 && total === 20,
        evidencia_url_exacta_20_de_20: validation.passExactUrls && total === 20,
        revision_cero_ideas_inventadas: "PENDIENTE_REVISION_HUMANA",
        revision_relevancia: "PENDIENTE_REVISION_HUMANA",
      },
      pase_tecnico_automatico: validation.passJson20 && validation.passExactUrls && total === 20,
      nota_relevancia:
        "La relevancia y la verificación final de cero ideas inventadas las califica el humano a mano después; este script NO aprueba la relevancia automáticamente.",
    },
    errores: validation.errors,
    detalle: hallazgos.map((entrada, i) => {
      const salida = validation.rawItems[i] ?? null;
      const urlOut = salida && typeof salida === "object" ? (salida as Record<string, unknown>).evidencia_url : null;
      return {
        indice: i,
        entrada,
        salida,
        url_exacta: urlOut === entrada.url,
      };
    }),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const refresh = args.includes("--refresh");
  const outIdx = args.indexOf("--out");
  const outPath = outIdx >= 0 && args[outIdx + 1] ? resolve(args[outIdx + 1] ?? DEFAULT_OUTPUT_PATH) : DEFAULT_OUTPUT_PATH;
  const routeIdx = args.indexOf("--route");
  const routeArg = routeIdx >= 0 ? args[routeIdx + 1] : undefined;
  const preferredRoute = routeArg === "meta" || routeArg === "openrouter" ? routeArg : undefined;

  if (refresh) {
    const fresh = await collectPublicHallazgos({ githubToken: process.env.GITHUB_TOKEN || process.env.AGENT_GH_TOKEN });
    await writeFile(DEFAULT_INPUT_PATH, JSON.stringify(fresh, null, 2) + "\n", "utf8");
    console.log(`Guardados ${fresh.length} hallazgos públicos reales en ${DEFAULT_INPUT_PATH}`);
    return;
  }

  const rawFile = await readFile(DEFAULT_INPUT_PATH, "utf8");
  const hallazgos = JSON.parse(rawFile) as EmberInputFinding[];
  if (!Array.isArray(hallazgos) || hallazgos.length !== 20) {
    throw new Error(`hallazgos.json debe tener exactamente 20 hallazgos (actual: ${Array.isArray(hallazgos) ? hallazgos.length : 0}).`);
  }

  const route = selectEmberRoute(process.env, preferredRoute);
  if (!route) {
    console.error(
      [
        "No se encontró ninguna API key en variables de entorno.",
        "  - Ruta A (primaria, Meta Model API): exporta MODEL_API_KEY=<tu_key_de_meta>  (https://api.meta.ai/v1 · muse-ember-1.1)",
        "  - Plan B (OpenRouter gratuito):      exporta OPENROUTER_API_KEY=<tu_key>     (https://openrouter.ai/api/v1 · meta/muse-ember-1.1:free)",
        "No se ha simulado ningún resultado del modelo.",
      ].join("\n"),
    );
    process.exitCode = 1;
    return;
  }

  const result = await runEmberEval({ hallazgos, route });
  await writeFile(outPath, JSON.stringify(result, null, 2) + "\n", "utf8");

  console.log("=== Resultado prueba aislada Muse Ember 1.1 (Filtra) ===");
  console.log(`Ruta usada:            ${result.ruta_usada} (${result.base_url} · ${result.modelo} · temp=${result.temperatura})`);
  console.log(`JSON válido:           ${result.metricas.json_valido} (${result.metricas.json_valido_ok ? "OK" : "FALLÓ"})`);
  console.log(`URLs exactas:          ${result.metricas.evidencia_url_exacta} (${result.metricas.evidencia_url_exacta_ok ? "OK" : "FALLÓ"})`);
  console.log(`Tiempo total:          ${result.metricas.tiempo_total_ms} ms`);
  console.log(`Costo USD:             $${result.metricas.costo_usd.toFixed(6)} (tokens: in=${result.metricas.tokens.input}, out=${result.metricas.tokens.output})`);
  console.log(`Criterio de pase:      JSON 20/20 + URLs exactas 20/20 + cero ideas inventadas`);
  console.log(`Relevancia / inventos: PENDIENTE DE REVISIÓN HUMANA (no aprobada automáticamente)`);
  console.log(`Reporte guardado en:   ${outPath}`);
  if (result.errores.length) {
    console.log("Errores detectados:");
    for (const err of result.errores.slice(0, 15)) console.log(`  - ${err}`);
  }
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
