// Curated, configurable list of public tech & AI voices (RSS/Atom feeds only — verifiable public sources, no scraping
// or private APIs). Each voice can be toggled or extended per user; every item carries its voice author and URL.
import { hintCapability } from "./capabilities.js";

/**
 * @typedef {object} VoiceSource
 * @property {string} id Stable slug or UUID
 * @property {string} name Display name of the voice / publication
 * @property {string} feedUrl Public RSS or Atom feed URL (https://)
 * @property {string} homeUrl Public site URL
 * @property {string} role Short description of why this voice is followed
 * @property {boolean} enabled Whether the radar reads this voice
 * @property {boolean} [builtin] True for curated default voices
 */

/** Curated default voices in AI engineering, agents and research (all public RSS/Atom feeds). @type {VoiceSource[]} */
export const DEFAULT_VOICES = [
  {
    id: "simon-willison",
    name: "Simon Willison",
    feedUrl: "https://simonwillison.net/atom/everything/",
    homeUrl: "https://simonwillison.net/",
    role: "Practical LLM tooling, agents & prompt engineering",
    enabled: true,
    builtin: true,
  },
  {
    id: "lilian-weng",
    name: "Lilian Weng (Lil'Log)",
    feedUrl: "https://lilianweng.github.io/index.xml",
    homeUrl: "https://lilianweng.github.io/",
    role: "Deep technical surveys on agents, reasoning & evals",
    enabled: true,
    builtin: true,
  },
  {
    id: "sebastian-raschka",
    name: "Sebastian Raschka",
    feedUrl: "https://magazine.sebastianraschka.com/feed",
    homeUrl: "https://magazine.sebastianraschka.com/",
    role: "Ahead of AI: LLM architectures, post-training & benchmarks",
    enabled: true,
    builtin: true,
  },
  {
    id: "hamel-husain",
    name: "Hamel Husain",
    feedUrl: "https://hamel.dev/index.xml",
    homeUrl: "https://hamel.dev/",
    role: "Applied LLM evaluations & error analysis",
    enabled: true,
    builtin: true,
  },
  {
    id: "eugene-yan",
    name: "Eugene Yan",
    feedUrl: "https://eugeneyan.com/rss/",
    homeUrl: "https://eugeneyan.com/",
    role: "Applied ML systems, evals & production patterns",
    enabled: true,
    builtin: true,
  },
  {
    id: "huggingface-blog",
    name: "Hugging Face Blog",
    feedUrl: "https://huggingface.co/blog/feed.xml",
    homeUrl: "https://huggingface.co/blog",
    role: "Open models, agent frameworks & benchmark releases",
    enabled: true,
    builtin: true,
  },
  {
    id: "chip-huyen",
    name: "Chip Huyen",
    feedUrl: "https://huyenchip.com/feed.xml",
    homeUrl: "https://huyenchip.com/",
    role: "AI engineering & production agent architecture",
    enabled: true,
    builtin: true,
  },
];

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[?::1\]?|\[?fc|\[?fd|\[?fe80|172\.(1[6-9]|2\d|3[01])\.)/i;

/**
 * Validates that a custom feed/home URL is a public https:// URL (blocks SSRF to local/private networks).
 * @param {unknown} raw
 * @returns {string | null}
 */
export function validateVoiceUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 400) return null;
  let u;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== "443") return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || host.endsWith(".local") || host.endsWith(".internal") || PRIVATE_HOST.test(host)) return null;
  return u.toString();
}

const clean = (/** @type {string} */ s) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const decode = (/** @type {string} */ s) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
const tag = (/** @type {string} */ xml, /** @type {string} */ name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(xml);
  return m ? decode(clean(m[1] ?? "")) : "";
};
const atomLink = (/** @type {string} */ entry) => {
  const alt = /<link\b[^>]*\brel=["']alternate["'][^>]*\bhref=["']([^"']+)["']/i.exec(entry)?.[1];
  const any = /<link\b[^>]*\bhref=["']([^"']+)["']/i.exec(entry)?.[1];
  return decode((alt ?? any ?? "").trim());
};

/** Short deterministic slug for a voice item id. @param {string} s */
function shortHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** @param {string} raw */
function isoDate(raw) {
  const t = Date.parse(raw);
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date(0).toISOString();
}

/**
 * Parses an Atom or RSS 2.0 XML feed from a curated voice into Story items.
 * Drops any entry without a valid http(s) link or title (nothing enters without a verifiable source).
 * @param {string} xml
 * @param {Pick<VoiceSource, "id" | "name" | "homeUrl">} voice
 * @param {{ maxPerVoice?: number }} [opts]
 * @returns {import("./hn.js").Story[]}
 */
export function parseVoiceFeed(xml, voice, { maxPerVoice = 3 } = {}) {
  const isAtom = /<entry[\s>]/i.test(xml);
  const chunks = isAtom
    ? xml.split(/<entry[\s>]/i).slice(1).map((c) => c.split(/<\/entry>/i)[0] ?? "")
    : xml.split(/<item[\s>]/i).slice(1).map((c) => c.split(/<\/item>/i)[0] ?? "");
  const out = [];
  for (const chunk of chunks) {
    const title = tag(chunk, "title").slice(0, 220);
    const rawLink = isAtom ? atomLink(chunk) || tag(chunk, "id") : tag(chunk, "link") || tag(chunk, "guid");
    const link = /^https?:\/\//i.test(rawLink) ? rawLink.trim() : "";
    if (!title || !link) continue;
    const rawDate = isAtom
      ? tag(chunk, "published") || tag(chunk, "updated")
      : tag(chunk, "pubDate") || tag(chunk, "dc:date") || tag(chunk, "date");
    const summary = (
      isAtom
        ? tag(chunk, "summary") || tag(chunk, "content")
        : tag(chunk, "description") || tag(chunk, "content:encoded")
    ).slice(0, 400);
    const slug = voice.id.replace(/[^a-z0-9_-]/gi, "").slice(0, 24) || "voice";
    out.push({
      id: `voice:${slug}:${shortHash(link)}`,
      source: /** @type {const} */ ("voices"),
      title: `${voice.name}: ${title}`,
      url: link,
      hnUrl: link,
      discussionUrl: link,
      points: 0,
      comments: 0,
      author: voice.name,
      postedAt: isoDate(rawDate),
      summary,
      hint: hintCapability(`${title} ${summary}`),
    });
    if (out.length >= maxPerVoice) break;
  }
  return out;
}

/**
 * Fetches recent posts from all enabled curated voices (public RSS/Atom feeds).
 * Never fails as a whole if individual feeds time out or error; fails only if none of the enabled feeds answered.
 * @param {{ voices?: VoiceSource[], limit?: number, maxPerVoice?: number, fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<import("./hn.js").Story[]>}
 */
export async function fetchVoices({ voices = DEFAULT_VOICES, limit = 6, maxPerVoice = 2, fetchImpl = fetch, signal } = {}) {
  const active = voices.filter((v) => v.enabled && validateVoiceUrl(v.feedUrl));
  if (!active.length) return [];
  const settled = await Promise.allSettled(
    active.map(async (v) => {
      const res = await fetchImpl(v.feedUrl, {
        headers: { accept: "application/atom+xml, application/rss+xml, application/xml, text/xml", "user-agent": "agentztein-radar/1.0" },
        ...(signal ? { signal } : {}),
      });
      if (!res.ok) throw new Error(`${v.name} feed answered ${res.status}`);
      return parseVoiceFeed(await res.text(), v, { maxPerVoice });
    }),
  );
  const ok = settled.filter((r) => r.status === "fulfilled");
  if (!ok.length) throw settled.find((r) => r.status === "rejected")?.reason ?? new Error("No curated voices answered");
  /** @type {Map<string, import("./hn.js").Story>} */
  const byUrl = new Map();
  for (const r of ok) {
    if (r.status !== "fulfilled") continue;
    for (const item of r.value) {
      if (item.url && !byUrl.has(item.url)) byUrl.set(item.url, item);
    }
  }
  return [...byUrl.values()].sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt)).slice(0, limit);
}

/**
 * Merges curated defaults with user-configured voice overrides/additions.
 * @param {{ id: string, name: string, feedUrl: string, homeUrl?: string | null, role?: string | null, enabled: boolean }[]} custom
 * @returns {VoiceSource[]}
 */
export function mergeVoices(custom = []) {
  const byFeed = new Map(custom.map((c) => [c.feedUrl, c]));
  const merged = DEFAULT_VOICES.map((d) => {
    const ov = byFeed.get(d.feedUrl);
    if (!ov) return d;
    byFeed.delete(d.feedUrl);
    return {
      ...d,
      id: ov.id,
      name: ov.name || d.name,
      homeUrl: ov.homeUrl || d.homeUrl,
      role: ov.role ?? d.role,
      enabled: ov.enabled,
      builtin: true,
    };
  });
  for (const c of byFeed.values()) {
    const valid = validateVoiceUrl(c.feedUrl);
    if (!valid) continue;
    merged.push({
      id: c.id,
      name: c.name,
      feedUrl: valid,
      homeUrl: validateVoiceUrl(c.homeUrl) ?? new URL(valid).origin,
      role: c.role ?? "",
      enabled: c.enabled,
      builtin: false,
    });
  }
  return merged;
}
