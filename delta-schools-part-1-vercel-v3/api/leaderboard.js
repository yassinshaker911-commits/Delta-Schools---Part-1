const KEY = 'delta_schools_p1_leaderboard_v2';
const VALID_DIFFS = new Set(['easy', 'normal', 'hard', 'hardcore']);

globalThis.__DS_LB_MEM__ = globalThis.__DS_LB_MEM__ || [];

function getRedisCreds() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

async function redisCmd(creds, args) {
  const res = await fetch(creds.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creds.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(args)
  });
  if (!res.ok) throw new Error('Redis HTTP ' + res.status);
  return res.json();
}

function sortEntries(list) {
  const diffRank = { hardcore: 0, hard: 1, normal: 2, easy: 3 };
  return list.slice().sort((a, b) => {
    const aAdm = Boolean(a.admin || a.cheated);
    const bAdm = Boolean(b.admin || b.cheated);
    if (aAdm !== bAdm) return aAdm ? 1 : -1;
    const dr = (diffRank[a.diff] ?? 9) - (diffRank[b.diff] ?? 9);
    if (dr !== 0) return dr;
    return (a.ms || 9e9) - (b.ms || 9e9);
  });
}

async function loadAll() {
  const creds = getRedisCreds();
  if (!creds) return { entries: sortEntries(globalThis.__DS_LB_MEM__), persistent: false };
  try {
    const data = await redisCmd(creds, ['GET', KEY]);
    const parsed = data && data.result ? JSON.parse(data.result) : [];
    return { entries: sortEntries(Array.isArray(parsed) ? parsed : []), persistent: true };
  } catch (e) {
    return { entries: sortEntries(globalThis.__DS_LB_MEM__), persistent: false };
  }
}

async function saveAll(entries) {
  const trimmed = sortEntries(entries).slice(0, 150);
  globalThis.__DS_LB_MEM__ = trimmed;
  const creds = getRedisCreds();
  if (!creds) return { entries: trimmed, persistent: false };
  try {
    await redisCmd(creds, ['SET', KEY, JSON.stringify(trimmed)]);
    return { entries: trimmed, persistent: true };
  } catch (e) {
    return { entries: trimmed, persistent: false };
  }
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const diff = searchParams.get('diff') || 'all';
    const { entries, persistent } = await loadAll();
    const filtered = diff === 'all' ? entries : entries.filter(e => e.diff === diff);
    return Response.json(
      { ok: true, persistent, entries: filtered.slice(0, 100) },
      { headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } }
    );
  } catch (err) {
    return Response.json({ ok: false, entries: [] }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const name = String(body.name || '').replace(/[<>]/g, '').trim().slice(0, 24);
    const diff = String(body.diff || 'normal').toLowerCase();
    const charId = String(body.charId || 'ziad').slice(0, 24);
    const charEn = String(body.charEn || 'Ziad Bastawy').slice(0, 32);
    const charAr = String(body.charAr || 'زياد بسطاوي').slice(0, 32);
    const ms = Math.round(Number(body.ms) || 0);
    const admin = Boolean(body.admin || body.cheated);

    if (!name || name.length < 1) {
      return Response.json({ ok: false, error: 'Name required' }, { status: 400 });
    }
    if (!VALID_DIFFS.has(diff) || ms < 5000 || ms > 86400000) {
      return Response.json({ ok: false, error: 'Invalid run data' }, { status: 400 });
    }

    const { entries } = await loadAll();
    const entry = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name,
      diff,
      charId,
      charEn,
      charAr,
      ms,
      admin,
      at: Date.now()
    };
    entries.push(entry);
    const saved = await saveAll(entries);
    return Response.json(
      { ok: true, persistent: saved.persistent, entry, entries: saved.entries.slice(0, 100) },
      { headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } }
    );
  } catch (err) {
    return Response.json({ ok: false, error: 'Server error' }, { status: 500 });
  }
}
