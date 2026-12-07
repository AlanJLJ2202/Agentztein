// User-configurable curated AI & tech voices (backed by app.radar_voices, falling back cleanly to DEFAULT_VOICES).
import { DEFAULT_VOICES, mergeVoices, validateVoiceUrl } from "@skillab/research";
import { HttpError } from "./http.js";

/** @param {unknown} err */
const missingTable = (err) => /** @type {{ code?: string }} */ (err)?.code === "42P01";

/**
 * Loads the user's effective voice list (curated defaults + user overrides/additions).
 * @param {import("pg").Pool} pool
 * @param {string} userId
 */
export async function loadVoices(pool, userId) {
  try {
    const { rows } = await pool.query(
      "SELECT id, name, feed_url, home_url, role, enabled FROM app.radar_voices WHERE user_id = $1 ORDER BY created_at ASC",
      [userId],
    );
    return mergeVoices(
      rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        feedUrl: String(r.feed_url),
        homeUrl: r.home_url ? String(r.home_url) : null,
        role: r.role ? String(r.role) : "",
        enabled: Boolean(r.enabled),
      })),
    );
  } catch (err) {
    if (missingTable(err)) return DEFAULT_VOICES;
    throw err;
  }
}

/**
 * Adds a custom public RSS/Atom voice or updates/toggles an existing one (including overriding a curated default).
 * @param {import("pg").Pool} pool
 * @param {string} userId
 * @param {{ name?: unknown, feedUrl?: unknown, homeUrl?: unknown, role?: unknown, enabled?: unknown }} input
 */
export async function upsertVoice(pool, userId, input) {
  const feedUrl = validateVoiceUrl(input.feedUrl);
  if (!feedUrl) throw new HttpError(400, "Provide a valid public https:// RSS or Atom feed URL");
  const builtin = DEFAULT_VOICES.find((v) => v.feedUrl === feedUrl);
  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim().slice(0, 80) : builtin?.name ?? "";
  if (name.length < 2) throw new HttpError(400, "Give this voice a name");
  const homeUrl = validateVoiceUrl(input.homeUrl) ?? builtin?.homeUrl ?? new URL(feedUrl).origin;
  const role = typeof input.role === "string" ? input.role.trim().slice(0, 180) : builtin?.role ?? "";
  const enabled = typeof input.enabled === "boolean" ? input.enabled : true;
  try {
    await pool.query(
      `INSERT INTO app.radar_voices (user_id, name, feed_url, home_url, role, enabled)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, feed_url) DO UPDATE SET name = EXCLUDED.name, home_url = EXCLUDED.home_url,
         role = EXCLUDED.role, enabled = EXCLUDED.enabled`,
      [userId, name, feedUrl, homeUrl, role, enabled],
    );
  } catch (err) {
    if (missingTable(err)) throw new HttpError(503, "Run database migration 0011 to save custom voices", { reason: "migration" });
    throw err;
  }
  return loadVoices(pool, userId);
}

/**
 * Removes a user-added voice (or resets a default voice override back to default).
 * @param {import("pg").Pool} pool
 * @param {string} userId
 * @param {string} id
 */
export async function removeVoice(pool, userId, id) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "Which voice?");
  try {
    await pool.query("DELETE FROM app.radar_voices WHERE id = $1 AND user_id = $2", [id, userId]);
  } catch (err) {
    if (missingTable(err)) return DEFAULT_VOICES;
    throw err;
  }
  return loadVoices(pool, userId);
}
