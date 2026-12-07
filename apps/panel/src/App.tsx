import { useCallback, useEffect, useState } from "react";
import { GLOSSARY, METRICS, STAGES, STEPS, STRATEGIES } from "./content.js";
import { Scenarios } from "./Scenarios.js";
import data from "./snapshot.json";
import type { Snapshot } from "./snapshot-types.js";
import { About, Section, Term } from "./ui.js";

const snapshot = data as unknown as Snapshot;

type ScorePair = { correct: number; total: number };
type PanelEntry = {
  id: string;
  entryType: "cycle" | "code";
  kind: "skill" | "code";
  at: string;
  phase: string;
  outcome: string;
  scenario: string;
  title: string;
  hypothesis: string;
  measurementPlan: string;
  source: { source: string; title: string; url: string; author?: string } | null;
  observedCount: number | null;
  filteredIncorporate: number | null;
  before: ScorePair | null;
  after: ScorePair | null;
  verdictReason: string | null;
  costUsd: number;
  prUrl: string | null;
  branch: string | null;
  ciUrl?: string | null;
  model: string;
};
type PanelFinding = {
  id: string;
  source: string;
  title: string;
  url: string | null;
  capability: string | null;
  verdict: string;
  classification: "incorporate" | "watch" | "skip";
  why: string;
  gain: string;
  decision: string | null;
  model: string;
  at: string;
};
type LivePanel = {
  live: boolean;
  reason?: string;
  syncedAt?: string;
  lastActivityAt?: string | null;
  totals?: {
    spendUsd: number;
    modelCalls: number;
    inputTokens: number;
    outputTokens: number;
    cycles: number;
    cyclesAwaiting: number;
    cyclesRunning: number;
    cyclesDone: number;
    findings: { total: number; incorporate: number; watch: number; skip: number; approved: number };
    skills: { total: number; active: number; candidate: number; rejected: number; retired: number };
    code: { runs: number; passed: number; rejected: number; failed: number; active: number; candidate: number };
  };
  spendByKind?: { kind: string; calls: number; costUsd: number }[];
  entries?: PanelEntry[];
  findings?: PanelFinding[];
};

const NAV = [
  ["evidencia", "En vivo"],
  ["idea", "El concepto"],
  ["como", "Nuevo ciclo"],
  ["bitacora", "Bitácora"],
  ["hallazgos", "Radar"],
  ["estrategias", "Comparativa"],
  ["escenarios", "Termómetro"],
  ["medicion", "Qué medimos"],
  ["glosario", "Glosario"],
] as const;

const fmtUsd = (n: number) => `$${n.toFixed(n > 0 && n < 0.01 ? 4 : n < 1 ? 3 : 2)} USD`;
const fmtDate = (iso: string) => new Date(iso).toLocaleString("es-MX");
const fmtPair = (p: ScorePair | null) => (p && p.total ? `${p.correct}/${p.total}` : "—");

const CLASS_LABEL: Record<string, string> = {
  incorporate: "Incorporar",
  watch: "Vigilar",
  skip: "Descartar",
};

const OUTCOME_LABEL: Record<string, string> = {
  "awaiting-approval": "Esperando aprobación humana",
  awaiting: "Esperando aprobación humana",
  approved: "Aprobada por humano",
  rejected: "Rechazada por humano",
  "code-pending": "Código listo · espera aprobación humana",
  "code-approved": "Código aprobado por humano",
  "code-rejected": "Código rechazado",
  "harness-rejected": "Rechazada por regresión",
  "nothing-to-incorporate": "Sin hallazgos para incorporar",
  "nothing-to-learn": "Sin cambios necesarios",
  "run-budget": "Detenido por tope de ciclo ($0.50)",
  "code-needs-setup": "Propuesta de código (falta configurar CI)",
  "no-sources": "Fuentes sin respuesta",
  queued: "En cola (CI)",
  building: "Construyendo aislado",
  passed: "Pasó regresión · espera aprobación",
  failed: "Falló corrida",
};

export function App() {
  const [live, setLive] = useState<LivePanel | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncErr, setSyncErr] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setSyncErr(false);
    try {
      const res = await fetch("/api/panel");
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as LivePanel;
      setLive(json);
    } catch {
      setSyncErr(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const totals = live?.live ? live.totals : null;
  const entries = live?.live ? (live.entries ?? []) : [];
  const findings = live?.live ? (live.findings ?? []) : [];
  const lastUpdated = live?.live
    ? (live.lastActivityAt ?? live.syncedAt ?? snapshot.builtAt)
    : snapshot.builtAt;

  return (
    <>
      <nav className="topnav" aria-label="Secciones">
        <span className="brand">Agentztein · Panel de evidencia</span>
        <div className="navlinks">
          {NAV.map(([id, name]) => (
            <a key={id} href={`#${id}`}>
              {name}
            </a>
          ))}
          <a href="/app/">Abrir app →</a>
        </div>
      </nav>
      <main>
        <header className="hero" id="evidencia">
          <p className="eyebrow">Evidencia en vivo · tendencias y voces primero</p>
          <h1>Observa lo nuevo en IA, decide qué incorporarse, lo prueba aislado y tú apruebas</h1>
          <p className="lede">
            Agentztein primero lee tendencias y voces relevantes de tecnología e IA, filtra con fuente verificable,
            propone una sola incorporación por ciclo (skill o cambio a su propio código), la construye aislada y usa los{" "}
            <strong>exámenes solo como termómetro de regresión</strong>. Nada se activa ni se fusiona sin aprobación
            humana.
          </p>

          <div className={totals ? "notice live-banner" : "notice"} role="status">
            <div className="live-head">
              <strong>
                {loading
                  ? "Sincronizando datos reales desde la app…"
                  : totals
                    ? `Conectado en vivo con la base de datos de la app · Gasto real acumulado: ${fmtUsd(totals.spendUsd)} (${totals.modelCalls} llamadas)`
                    : syncErr
                      ? "Sin conexión con /api/panel en este entorno (vista estática local)."
                      : "Base de datos no conectada en este entorno."}
              </strong>
              <button type="button" className="refresh-btn" onClick={() => void refresh()} disabled={loading}>
                {loading ? "Actualizando…" : "Actualizar"}
              </button>
            </div>
            {totals && (
              <p className="fine">
                {live?.lastActivityAt
                  ? `Último registro real en la app: ${fmtDate(live.lastActivityAt)}`
                  : "Conectado en vivo: todavía no hay ciclos registrados en esta base de datos."}
                {" · "}Consultado {live?.syncedAt ? fmtDate(live.syncedAt) : "ahora"}. Nunca se muestran datos simulados como reales.
              </p>
            )}
          </div>

          {totals && (
            <div className="kpi-grid" aria-label="Resumen real de la app">
              <div className="kpi">
                <span className="kpi-label">Gasto real en modelos</span>
                <strong className="kpi-val">{fmtUsd(totals.spendUsd)}</strong>
                <span className="fine">{totals.modelCalls} llamadas · tope $0.50/ciclo</span>
              </div>
              <div className="kpi">
                <span className="kpi-label">Ciclos registrados</span>
                <strong className="kpi-val">{totals.cycles}</strong>
                <span className="fine">
                  {totals.cyclesAwaiting} esperando aprobación · {totals.cyclesDone} cerrados
                </span>
              </div>
              <div className="kpi">
                <span className="kpi-label">Hallazgos filtrados</span>
                <strong className="kpi-val">{totals.findings.total}</strong>
                <span className="fine">
                  {totals.findings.incorporate} incorporar · {totals.findings.watch} vigilar · {totals.findings.skip} descartar
                </span>
              </div>
              <div className="kpi">
                <span className="kpi-label">Incorporaciones</span>
                <strong className="kpi-val">
                  {totals.skills.active} skills · {totals.code.active} código
                </strong>
                <span className="fine">
                  {totals.skills.candidate + totals.code.candidate} candidatas esperando decisión humana
                </span>
              </div>
            </div>
          )}
        </header>

        <Section id="idea" title="El concepto correcto">
          <About>Por qué invertimos el orden: el mundo de IA y sus voces mandan; los exámenes solo cuidan que nada empeore.</About>
          <div className="story">
            <p>
              Antes, el examen mandaba y el radar era un paso secundario. Eso está al revés: un agente que solo persigue
              un examen sintético se optimiza para ese examen en lugar de evolucionar con las mejores ideas reales de
              ingeniería e IA.
            </p>
            <p>
              Con el orden corregido, <strong>Agentztein primero observa</strong> qué está en tendencia (Hacker News,
              GitHub Trending, arXiv, Hugging Face Papers) y qué están publicando voces técnicas relevantes de IA. Luego{" "}
              <strong>filtra</strong> con fuente obligatoria, <strong>decide UNA incorporación</strong> (skill nueva o
              cambio a su propio código), la <strong>construye aislada</strong>, y corre el mínimo examen necesario{" "}
              <strong>únicamente como termómetro de regresión</strong> para comprobar que no rompió nada que ya funcionaba.
            </p>
            <p>
              Todo pasa por las <strong>5 capas del arnés</strong> (pruebas validadas, alcance acotado, tope de USD 0.50
              por ciclo + presupuesto mensual, aislamiento sin red/archivos y aprobación humana obligatoria). Sin tu
              decisión no se activa ninguna skill, no se fusiona ningún PR y no se publica nada.
            </p>
          </div>
        </Section>

        <Section id="como" title="El ciclo en 6 fases (orden real en código)">
          <About>
            Tendencias y voces primero; decisión de incorporación después; exámenes solo como termómetro de regresión.
          </About>
          <ol className="steps">
            {STEPS.map((s, i) => (
              <li key={s.title} className="step">
                <span className="step-n">{i + 1}</span>
                <div>
                  <strong>{s.title}</strong>
                  <p>{s.body}</p>
                  <Term>{s.term}</Term>
                </div>
              </li>
            ))}
          </ol>
        </Section>

        <Section id="bitacora" title="Bitácora real de ciclos y decisiones">
          <About>
            Alimentada directamente desde la base de datos de la app (<code>app.agent_jobs</code>,{" "}
            <code>app.evolve_runs</code> y <code>app.harness_runs</code>). Reporta todas las corridas, también las
            rechazadas.
          </About>
          {entries.length === 0 ? (
            <div className="empty">
              <strong>
                {totals
                  ? "Conectado en vivo: 0 ciclos registrados todavía en esta base de datos."
                  : "No se pudo leer la bitácora en vivo desde /api/panel."}
              </strong>{" "}
              En cuanto corras un ciclo en <a href="/app/">la app</a>, aparecerá aquí con su fuente citada, medición
              antes/después, costo real y decisión humana. Nunca mostramos decisiones simuladas como reales.
            </div>
          ) : (
            <ol className="log-list">
              {entries.map((e) => (
                <li key={e.id} className="card log-item">
                  <div className="log-top">
                    <span className="pill">{e.kind === "code" ? "Código (aislado)" : "Skill (aislada)"}</span>
                    <span className="pill">{OUTCOME_LABEL[e.outcome] ?? e.outcome}</span>
                    <span className="fine">{fmtDate(e.at)}</span>
                  </div>
                  <h3>{e.title}</h3>
                  {e.hypothesis && <p>{e.hypothesis}</p>}
                  <dl className="log-meta">
                    {e.source && (
                      <div>
                        <dt>Fuente citada</dt>
                        <dd>
                          <a href={e.source.url} target="_blank" rel="noreferrer">
                            [{e.source.source}] {e.source.title} ↗
                          </a>
                        </dd>
                      </div>
                    )}
                    {e.observedCount !== null && (
                      <div>
                        <dt>Observación y filtro</dt>
                        <dd>
                          {e.observedCount} hallazgos observados
                          {e.filteredIncorporate !== null ? ` · ${e.filteredIncorporate} clasificados para incorporar` : ""}
                        </dd>
                      </div>
                    )}
                    {(e.before || e.after) && (
                      <div>
                        <dt>Termómetro de regresión</dt>
                        <dd>
                          Antes: <strong>{fmtPair(e.before)}</strong> → Después: <strong>{fmtPair(e.after)}</strong>
                          {e.verdictReason ? ` (${e.verdictReason})` : ""}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt>Costo real</dt>
                      <dd>
                        <strong>{fmtUsd(e.costUsd)}</strong> · modelo <code>{e.model}</code>
                      </dd>
                    </div>
                    {(e.prUrl || e.branch) && (
                      <div>
                        <dt>Rama / PR aislado</dt>
                        <dd>
                          {e.branch && <code>{e.branch}</code>}{" "}
                          {e.prUrl && (
                            <a href={e.prUrl} target="_blank" rel="noreferrer">
                              Revisar PR en GitHub ↗
                            </a>
                          )}
                        </dd>
                      </div>
                    )}
                  </dl>
                </li>
              ))}
            </ol>
          )}
        </Section>

        <Section id="hallazgos" title="Últimos hallazgos filtrados por el radar">
          <About>
            Cada hallazgo entra únicamente con fuente pública verificable, clasificación (incorporar / vigilar /
            descartar) y razón en una línea.
          </About>
          {findings.length === 0 ? (
            <div className="empty">
              Todavía no hay hallazgos guardados en <code>app.research_notes</code>. Al correr un ciclo o el radar en{" "}
              <a href="/app/#radar">la app</a>, las fuentes citadas aparecerán aquí.
            </div>
          ) : (
            <div className="card scroll">
              <table>
                <thead>
                  <tr>
                    <th>Clasificación</th>
                    <th>Fuente</th>
                    <th>Hallazgo (con enlace)</th>
                    <th>Razón (1 línea)</th>
                    <th>Fecha</th>
                  </tr>
                </thead>
                <tbody>
                  {findings.map((f) => (
                    <tr key={`${f.source}:${f.id}`}>
                      <td>
                        <span className={`tag tag-${f.classification}`}>{CLASS_LABEL[f.classification] ?? f.classification}</span>
                      </td>
                      <td>
                        <code>{f.source}</code>
                      </td>
                      <td>
                        {f.url ? (
                          <a href={f.url} target="_blank" rel="noreferrer">
                            {f.title} ↗
                          </a>
                        ) : (
                          f.title
                        )}
                      </td>
                      <td>{f.why}</td>
                      <td>{fmtDate(f.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section id="estrategias" title="Por qué este diseño frente a alternativas">
          <About>
            Comparamos el enfoque de incorporaciones acotadas con arnés frente a acumular trucos o reescribir prompts globales.
          </About>
          <div className="cards4">
            {STRATEGIES.map((s) => (
              <div key={s.id} className={s.id === "D" ? "card strategy highlight" : "card strategy"}>
                <span className="pill">Variante {s.id}</span>
                <h3>{s.name}</h3>
                <p className="analogy">{s.analogy}</p>
                <p>{s.detail}</p>
                <Term>{s.term}</Term>
              </div>
            ))}
          </div>
        </Section>

        <Scenarios scenarios={snapshot.scenarios} />

        <Section id="medicion" title="Qué medimos en el termómetro de regresión">
          <About>
            Los exámenes ya no disparan el ciclo: existen únicamente para comprobar que una incorporación no empeoró lo
            que ya funcionaba, y registrar su costo real.
          </About>
          <div className="metrics">
            {METRICS.map((m) => (
              <div key={m.name} className="metric">
                <strong>{m.name}</strong>
                <p>{m.body}</p>
                <Term>{m.term}</Term>
              </div>
            ))}
          </div>
          <p className="reading">
            <strong>Reglas de honestidad:</strong> se reportan todas las corridas, también las que salen mal; ningún
            resultado simulado se presenta como real; y el gasto real siempre proviene de <code>app.harness_runs</code>.
          </p>
        </Section>

        <Section id="avance" title="Estado de las 6 fases">
          <About>Cada fase del nuevo orden está implementada en código, con arnés de 5 capas y aprobación humana.</About>
          <ol className="stages">
            {STAGES.map(([id, name, state]) => (
              <li key={id} className={`stage ${state}`}>
                <span className="stage-id">{id}</span>
                <span className="stage-name">{name}</span>
                <span className="stage-state">{state === "done" ? "activa" : state === "next" ? "siguiente" : "pendiente"}</span>
              </li>
            ))}
          </ol>
        </Section>

        <Section id="glosario" title="Glosario">
          <About>Los términos técnicos del sistema, en una línea cada uno.</About>
          <dl className="glossary">
            {GLOSSARY.map(([t, d]) => (
              <div key={t}>
                <dt>{t}</dt>
                <dd>{d}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section id="tecnico" title="Detalles técnicos del termómetro sellado">
          <About>
            Cada conjunto de datos del termómetro se genera desde una semilla y tiene una huella digital (hash) verificable.
          </About>
          <details className="card">
            <summary>
              {snapshot.manifest.entries.length} conjuntos de datos · huella general{" "}
              <code title={snapshot.manifest.hash}>{snapshot.manifest.hash.slice(0, 16)}…</code>
            </summary>
            <p className="muted">
              Del examen sellado (test) solo se publica la huella, nunca los datos ni las respuestas.
            </p>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Escenario</th>
                    <th>Grupo</th>
                    <th>Familia</th>
                    <th className="num">Lotes</th>
                    <th className="num">Casos</th>
                    <th>Huella</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.manifest.entries.map((e) => (
                    <tr key={`${e.scenario}${e.split}${e.family}`}>
                      <td>{e.scenario}</td>
                      <td>
                        {e.split} {e.split === "test" && <span className="tag sealed">sellado</span>}
                      </td>
                      <td>{e.family}</td>
                      <td className="num">{e.caseCount}</td>
                      <td className="num">{e.rowCount}</td>
                      <td>
                        <code title={e.hash}>{e.hash.slice(0, 12)}…</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </Section>

        <footer>
          <span>{snapshot.manifest.generatorVersion}</span>
          <span>commit {snapshot.commit ? snapshot.commit.slice(0, 7) : "local"}</span>
          <span>
            {live?.live ? "sincronizado con la app" : "snapshot estático"} · {fmtDate(lastUpdated)}
          </span>
        </footer>
      </main>
    </>
  );
}
