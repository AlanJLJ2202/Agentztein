/** Plain-language copy for the panel. Technical terms appear next to each idea, never instead of it. */

export const STEPS = [
  {
    title: "Observa",
    body: "El radar lee Hacker News, GitHub Trending, arXiv, Hugging Face Papers y una lista curada y configurable de voces de tecnología e IA. Solo fuentes públicas verificables.",
    term: "fase 1 · radar + voces",
  },
  {
    title: "Filtra",
    body: "Clasifica cada hallazgo en incorporar, vigilar o descartar, con una razón en una línea y la fuente citada. Nada entra sin fuente verificable.",
    term: "fase 2 · incorporar / vigilar / descartar",
  },
  {
    title: "Decide",
    body: "Propone UNA sola incorporación por ciclo: indica si será skill nueva o cambio a su propio código, qué mejora espera y cómo se medirá.",
    term: "fase 3 · propuesta única",
  },
  {
    title: "Construye aislado",
    body: "Implementa la mejora sin tocar producción: una skill queda como candidata inactiva; un cambio de código queda en una rama aislada y PR listo para revisión.",
    term: "fase 4 · sandbox · rama / PR",
  },
  {
    title: "Se mide (termómetro de regresión)",
    body: "Los exámenes quedan SOLO como termómetro de regresión: corre la medición mínima necesaria para comprobar que no rompió lo que ya funcionaba, registrando antes, después y costo.",
    term: "fase 5 · no-regresión · costo real",
  },
  {
    title: "Aprobación humana",
    body: "Nada se activa sin tu decisión. Sin aprobación explícita no se enciende la skill, no se fusiona el código y no se publica nada. Cualquier cambio aprobado es reversible.",
    term: "fase 6 · humano decide · rollback",
  },
] as const;

export const STRATEGIES = [
  {
    id: "A",
    name: "Congelado",
    analogy: "Nunca incorpora nada nuevo: resuelve siempre igual.",
    detail: "Es la línea base del termómetro de regresión. Toda incorporación debe probar que no empeora frente a lo actual.",
    term: "baseline congelado",
  },
  {
    id: "B",
    name: "Libreta de trucos",
    analogy: "Acumula cada hallazgo que ve y lo aplica siempre, sin alcance.",
    detail: "Riesgo: dos instrucciones que se contradicen o una técnica nueva que descompone casos previos.",
    term: "acumulación sin alcance",
  },
  {
    id: "C",
    name: "Manual único",
    analogy: "Reescribe un solo prompt global cada vez que adopta una idea.",
    detail: "Riesgo: incorporar una mejora en un dominio rompe otro donde las reglas no habían cambiado.",
    term: "instrucciones globales",
  },
  {
    id: "D",
    name: "Incorporaciones acotadas + arnés (Agentztein)",
    analogy: "Observa tendencias y voces, filtra con fuente, propone 1 cambio aislado, mide regresión y espera aprobación humana.",
    detail: "Cada skill o cambio de código queda versionado, con alcance explícito, evidencia antes/después y rollback inmediato.",
    term: "radar-first · arnés de 5 capas",
  },
] as const;

export const METRICS = [
  { name: "Hallazgos con fuente", body: "Cuántas publicaciones observó y cómo las clasificó: incorporar, vigilar o descartar. Nada entra sin URL verificable.", term: "radar · trazabilidad" },
  { name: "No-regresión (antes / después)", body: "El termómetro de exámenes comprueba que la incorporación no rompió lo que ya funcionaba, siempre como “x de N”.", term: "termómetro de regresión" },
  { name: "Costo real", body: "Cuánto costó cada llamada real a Meta (observación, filtro, decisión, construcción y medición), dentro del tope de USD 0.50 por ciclo y presupuesto mensual.", term: "app.harness_runs" },
  { name: "Aprobación humana", body: "Cuántas incorporaciones pasaron el arnés, cuántas fueron aprobadas, rechazadas o revertidas por una persona.", term: "control humano" },
  { name: "Aislamiento de código", body: "Todo cambio al núcleo corre en sandbox sin red ni archivos y queda en rama/PR aislado sin auto-merge.", term: "sandbox · PR aislado" },
  { name: "Examen sellado", body: "Casos reservados que el agente nunca ve al construir; sirven como control independiente de no-regresión.", term: "held-out sellado" },
] as const;

export const STAGES = [
  ["F1", "Observa: Hacker News, GitHub Trending, arXiv, Hugging Face + voces curadas configurables", "done"],
  ["F2", "Filtra: incorporar / vigilar / descartar con razón en 1 línea y fuente obligatoria", "done"],
  ["F3", "Decide: propone 1 incorporación (skill o código), mejora esperada y plan de medición", "done"],
  ["F4", "Construye aislado: skill candidata inactiva o rama/PR aislado en sandbox", "done"],
  ["F5", "Se mide: exámenes únicamente como termómetro de regresión (antes / después y costo)", "done"],
  ["F6", "Aprobación humana obligatoria para skills y código + panel sincronizado en vivo", "done"],
] as const;

export const GLOSSARY = [
  ["Observa (Radar + Voces)", "Primera fase: lectura de tendencias públicas (HN, GitHub Trending, arXiv, HF) y voces curadas configurables."],
  ["Filtro con fuente", "Clasificación en incorporar / vigilar / descartar con razón en una línea; sin URL pública verificable no entra."],
  ["Habilidad (skill)", "Instrucciones cortas con alcance que el agente lee en una situación concreta. No modifica pesos del modelo."],
  ["Cambio de código", "Edición aislada a packages/agent-core en sandbox, publicada como commit/PR sin auto-merge."],
  ["Termómetro de regresión", "Rol de los exámenes: medir antes y después con el costo mínimo para confirmar que nada empeoró."],
  ["Arnés (5 capas)", "Pruebas validadas, alcance acotado, tope de gasto (USD 0.50/ciclo + mensual), aislamiento y decisión humana."],
  ["Examen sellado", "Casos reservados cuya verdad solo existe en el servidor; nunca se muestran al agente."],
  ["Rollback", "Regresar a una versión anterior de skill o código conservando todo el historial inmutable."],
] as const;

export const POLICY_TEXT = {
  naive: {
    name: "Una sola regla para todo",
    body: "Lo que haría alguien que aprendió en un lugar y aplica lo mismo en todos lados.",
  },
  legacy: {
    name: "Reglas correctas, pero de antes del cambio",
    body: "Distingue bien los dos contextos, pero no se enteró del cambio de reglas.",
  },
  reference: {
    name: "Reglas correctas (referencia)",
    body: "Escritas a mano por el equipo para comprobar que el problema se puede resolver con los datos visibles.",
  },
} as const;
