// The words and pieces the whole app uses to tell what the agent is doing: each tool it can pick up (name, icon,
// color, the room of the 3D lab where it happens) and one plain sentence per step of a cycle's trace.
import type { Job, TraceEntry } from "./api.js";
import type { Text } from "./i18n.js";

export const E = (en: string, es: string): Text => ({ en, es });

export type ToolId = "dream" | "memory" | "director" | "radar" | "filter" | "exam" | "grader" | "planner" | "library" | "harness" | "human" | "voice" | "image" | "code";
export type ToolInfo = { name: Text; does: Text; icon: string; color: string; room: string };

export const TOOLS: Record<ToolId, ToolInfo> = {
  dream: { name: E("Dream · Muse Wonder", "Sueño · Muse Wonder"), does: E("rereads finished cycles and keeps only the lessons", "relee los ciclos terminados y se queda solo con las lecciones"), icon: "☾", color: "#4f5bd5", room: "cuna" },
  memory: { name: E("Memory", "Memoria"), does: E("gives each step only the lessons that matter, within a budget", "le da a cada paso solo las lecciones que importan, con un presupuesto"), icon: "◎", color: "#7a6cf0", room: "taller" },
  radar: { name: E("1. Observe · Radar + Voices", "1. Observa · Radar + Voces"), does: E("reads Hacker News, GitHub Trending, arXiv, Hugging Face and curated AI voices", "lee Hacker News, GitHub Trending, arXiv, Hugging Face y voces curadas de IA"), icon: "Y", color: "#ff6600", room: "research" },
  filter: { name: E("2. Filter · Source-cited", "2. Filtra · Con fuente"), does: E("classifies each finding into incorporate / watch / skip with a 1-line reason and source", "clasifica cada hallazgo en incorporar / vigilar / descartar con razón en 1 línea y fuente"), icon: "⑂", color: "#e8a200", room: "research" },
  director: { name: E("3. Decide · Muse Wonder", "3. Decide · Muse Wonder"), does: E("proposes ONE incorporation (skill or code), expected gain and measurement plan", "propone UNA incorporación (skill o código), mejora esperada y plan de medición"), icon: "✦", color: "#6d5ce8", room: "horizon" },
  planner: { name: E("4. Build isolated · Skill", "4. Construye aislado · Skill"), does: E("drafts one scoped candidate skill without activating it", "redacta una skill candidata con alcance sin activarla"), icon: "✎", color: "#9b5de5", room: "taller" },
  library: { name: E("Skill library", "Biblioteca de habilidades"), does: E("keeps every version frozen; nothing activates without you", "guarda cada versión congelada; nada se activa sin ti"), icon: "◈", color: "#8a7dff", room: "taller" },
  code: { name: E("4. Build isolated · Code PR", "4. Construye aislado · Código PR"), does: E("edits its core in a sandbox and opens an isolated branch/PR (never direct to prod)", "edita su núcleo en un sandbox y abre rama/PR aislado (nunca directo a producción)"), icon: "{}", color: "#1c2b33", room: "taller" },
  exam: { name: E("5. Measure · Regression thermometer", "5. Se mide · Termómetro de regresión"), does: E("runs the minimum check before/after so nothing that worked breaks", "corre la medición mínima antes/después para asegurar que nada empeoró"), icon: "✓", color: "#0081fb", room: "exam" },
  grader: { name: E("Regression check", "Control de regresión"), does: E("compares before/after scores without exposing hidden answers", "compara aciertos antes/después sin exponer respuestas ocultas"), icon: "#", color: "#16a394", room: "exam" },
  harness: { name: E("Harness (5 layers)", "Arnés (5 capas)"), does: E("enforces no-regression, scope, $0.50 cycle cap, sandbox and human gate", "exige cero regresión, alcance, tope $0.50/ciclo, sandbox y puerta humana"), icon: "⛨", color: "#22b864", room: "cuna" },
  human: { name: E("6. Human approval", "6. Aprobación humana"), does: E("nothing activates, merges or publishes without your decision", "nada se activa, fusiona ni publica sin tu decisión"), icon: "☺", color: "#e8a200", room: "cuna" },
  voice: { name: E("Muse Voice", "Muse Voice"), does: E("hears what you tell it", "escucha lo que le dices"), icon: "◖", color: "#3ccf6e", room: "cuna" },
  image: { name: E("Muse Image", "Muse Image"), does: E("draws an emblem per skill", "dibuja un emblema por habilidad"), icon: "◐", color: "#e8682f", room: "taller" },
};
export const toolOf = (id: string): ToolInfo => TOOLS[id as ToolId] ?? TOOLS.exam;

/** Where each exam happens in the 3D lab: each one is in the style of a benchmark, and each benchmark has its room. */
export const EXAM_ROOM: Record<string, string> = { codigo: "swe", terminal: "terminal", razonamiento: "arc", web: "web", investigacion: "research" };
/** One color per exam (validated for color-blind separation in this order); identity is always labeled too. */
export const EXAM_STYLE: Record<string, { color: string; icon: string }> = {
  codigo: { color: "#3b7bf0", icon: "</>" },
  terminal: { color: "#16a394", icon: ">_" },
  razonamiento: { color: "#e8682f", icon: "▦" },
  web: { color: "#9b5de5", icon: "⌕" },
  investigacion: { color: "#b58100", icon: "⚗" },
};
export const examColor = (id: string) => EXAM_STYLE[id]?.color ?? "#8a99a6";
export const ROOM_NAME: Record<string, Text> = {
  cuna: E("the cradle", "la cuna"),
  research: E("the science lab", "el laboratorio científico"),
  taller: E("the central workshop", "el taller central"),
  terminal: E("the machine room", "la sala de máquinas"),
  swe: E("the software repair shop", "el taller de reparación de software"),
  web: E("the detective's library", "la biblioteca del detective"),
  arc: E("the game room", "la sala de juegos"),
  horizon: E("the time observatory", "el observatorio del tiempo"),
};
export const roomFor = (e: { tool: string }, scenario: string) => {
  const r = toolOf(e.tool).room;
  return r === "exam" ? EXAM_ROOM[scenario] ?? "cuna" : r;
};

export const RUNNING_PHASES = ["dream", "observe", "filter", "decide", "build", "measure", "plan", "baseline", "propose", "validate"];
export const isRunning = (j: Job | null | undefined) => Boolean(j && RUNNING_PHASES.includes(j.phase) && !j.state.error);

/** One plain sentence, in its own voice, for a step of the trace. */
export function say(e: TraceEntry, job: Job): Text {
  const m = e.model ? ` (${e.model})` : "";
  switch (e.tool) {
    case "dream":
      return job.state.dream?.summary
        ? E(`I dreamt about ${e.note ?? "my"} cycles: ${job.state.dream.summary}`, `Soñé con ${e.note ?? "mis"} ciclos: ${job.state.dream.summary}`)
        : E(`I dreamt about ${e.note ?? "my"} finished cycles and tidied up what I remember.`, `Soñé con ${e.note ?? "mis"} ciclos terminados y ordené lo que recuerdo.`);
    case "memory":
      return e.note === "1" ? E("I remembered 1 lesson from earlier cycles.", "Recordé 1 lección de ciclos anteriores.") : E(`I remembered ${e.note ?? "some"} lessons from earlier cycles.`, `Recordé ${e.note ?? "algunas"} lecciones de ciclos anteriores.`);
    case "radar":
      return E(`Observed ${e.note ?? "live"} verifiable findings from HN, GitHub Trending, arXiv, Hugging Face and curated voices.`, `Observé ${e.note ?? "varios"} hallazgos verificables en HN, GitHub Trending, arXiv, Hugging Face y voces curadas.`);
    case "filter":
      return E(`Filtered findings${m}: ${e.note ?? "?"} marked to incorporate (all with cited source).`, `Filtré los hallazgos${m}: ${e.note ?? "?"} marcados para incorporar (todos con fuente citada).`);
    case "director":
      if (e.note === "handed-over") return E("Starting radar-first cycle: observing trends and AI voices…", "Iniciando ciclo radar-first: observando tendencias y voces de IA…");
      return e.note ? E(`Decided 1 incorporation: ${e.note}`, `Decidí 1 incorporación: ${e.note}`) : E("Proposed one incorporation for this cycle.", "Propuse una incorporación para este ciclo.");
    case "exam":
      return E(`Ran regression thermometer${m}.`, `Corrí el termómetro de regresión${m}.`);
    case "grader":
      return E(`Regression check: ${e.note ?? "?"}.`, `Medición de regresión: ${e.note ?? "?"}.`);
    case "planner":
      return E(`Built candidate skill in isolation${m}.`, `Construí la skill candidata aislada${m}.`);
    case "library":
      return E(`Saved as inactive candidate: ${e.note ?? ""}.`, `Guardada como candidata inactiva: ${e.note ?? ""}.`);
    case "code":
      if (e.note === "needs-setup") return E("Proposed a code change, but CI/GitHub isn't configured yet.", "Propuse un cambio de código, pero falta configurar CI/GitHub.");
      return E("Dispatched isolated code change to sandbox & PR (awaits human approval).", "Envié el cambio de código al sandbox y PR aislado (espera aprobación humana).");
    case "harness":
      if (e.note === "improves") return E("Regression thermometer passed with improvement — nothing broke!", "¡Pasó el termómetro de regresión con mejora y nada se rompió!");
      if (e.note === "no-regression") return E("Regression thermometer passed: nothing that worked got worse.", "Pasó el termómetro de regresión: nada de lo que ya funcionaba empeoró.");
      if (e.note === "regression") return E("Harness rejected it: it broke something that already worked.", "El arnés la descartó: rompió algo que ya funcionaba.");
      if (e.note === "run-budget") return E(`Reached this cycle's spending cap ($${(job.state.maxCost ?? 0).toFixed(2)}) and stopped cleanly.`, `Llegué al tope de gasto de este ciclo ($${(job.state.maxCost ?? 0).toFixed(2)}) y me detuve limpio.`);
      return E("Harness rejected this candidate.", "El arnés descartó esta candidata.");
    case "human":
      return e.note === "started" ? E("Cycle started: observing trends and voices first!", "¡Ciclo iniciado: observando tendencias y voces primero!") : E("Waiting for your approval: nothing activates or merges without you.", "Espera tu aprobación: nada se activa ni se fusiona sin ti.");
    default:
      return E("Working…", "Trabajando…");
  }
}

/** What the agent is about to do next, while a step runs (the trace only has what already happened). */
export function nextUp(job: Job): { tool: ToolId; text: Text } | null {
  switch (job.phase) {
    case "dream": return { tool: "dream", text: E("Dreaming: turning finished cycles into lessons…", "Soñando: convirtiendo ciclos terminados en lecciones…") };
    case "observe": return { tool: "radar", text: E("1. Observing HN, GitHub Trending, arXiv, Hugging Face and curated voices…", "1. Observando HN, GitHub Trending, arXiv, Hugging Face y voces curadas…") };
    case "filter": return { tool: "filter", text: E("2. Filtering findings (incorporate / watch / skip) with source citation…", "2. Filtrando hallazgos (incorporar / vigilar / descartar) con fuente citada…") };
    case "decide": return { tool: "director", text: E("3. Deciding ONE incorporation (skill or code) and how to measure it…", "3. Decidiendo UNA incorporación (skill o código) y cómo medirla…") };
    case "build": return { tool: "planner", text: E("4. Building the proposal in isolation…", "4. Construyendo la propuesta en entorno aislado…") };
    case "measure": return { tool: "exam", text: E("5. Running regression thermometer (before / after + cost)…", "5. Midiendo regresión antes / después y costo…") };
    case "plan": return { tool: "director", text: E("Deciding what to work on…", "Decidiendo en qué trabajar…") };
    case "baseline": return { tool: "exam", text: E("Measuring baseline…", "Midiendo línea base…") };
    case "propose": return { tool: "planner", text: E("Drafting candidate skill…", "Redactando habilidad candidata…") };
    case "validate": return { tool: "exam", text: E("Measuring validation…", "Midiendo validación…") };
    case "awaiting": return { tool: "human", text: E("6. Waiting for your approval.", "6. Esperando tu aprobación.") };
    default: return null;
  }
}
