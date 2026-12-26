/**
 * Logs an archery day into Mirrorzs. Writes only the additive fields of one day entry in
 * mirrorzs_data.payload.logs[date]: d[discipline] and disciplineNotes[discipline].
 * Never downgrades "locked", never touches the day's `locked` flag, never changes other days.
 */
export function mergeMirrorLog(payload, { date, disciplineId, note, status }) {
  const next = payload && typeof payload === "object" ? { ...payload } : {};
  const logs = { ...(next.logs || {}) };
  const day = { d: {}, dr: {}, note: "", locked: false, drainerNotes: {}, interactions: [], disciplineNotes: {}, drainerAttachments: {}, disciplineAttachments: {}, ...(logs[date] || {}) };
  const cur = day.d?.[disciplineId];
  const rank = { showed: 1, locked: 2 };
  const nextStatus = (rank[cur] || 0) >= (rank[status] || 0) ? cur : status;
  day.d = { ...(day.d || {}), [disciplineId]: nextStatus };
  const notes = { ...(day.disciplineNotes || {}) };
  const prev = typeof notes[disciplineId] === "string" ? notes[disciplineId].trim() : "";
  notes[disciplineId] = prev.includes(note) ? prev : prev ? `${prev}\n\n${note}` : note;
  day.disciplineNotes = notes;
  logs[date] = day;
  next.logs = logs;
  return next;
}

export async function logToMirrorzs(client, env, { date, note, status }) {
  const userId = env.MIRRORZS_USER_ID;
  const disciplineId = env.MIRRORZS_DISCIPLINE_ID || "archery";
  if (!userId) return { ok: false, reason: "mirrorzs_user_not_configured" };
  const { rows } = await client.query("SELECT payload FROM mirrorzs_data WHERE client_id = $1", [userId]);
  if (!rows[0]) return { ok: false, reason: "mirrorzs_row_missing" };
  const next = mergeMirrorLog(rows[0].payload, { date, disciplineId, note, status });
  await client.query("UPDATE mirrorzs_data SET payload = $2::jsonb, updated_at = NOW() WHERE client_id = $1", [userId, JSON.stringify(next)]);
  return { ok: true, date, disciplineId };
}
