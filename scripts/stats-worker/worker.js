// [The Toy] Camera — Privacy-first aggregate analytics Worker
// Zero cookies, zero raw IPs stored, server-side password verification.

const ALLOWED_ORIGINS = new Set([
  'https://thetoycamera.com',
  'https://www.thetoycamera.com',
]);

const SELF_HOSTS = new Set([
  'thetoycamera.com',
  'www.thetoycamera.com',
]);

const BOT_UA_RE = /bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|curl|wget|python|go-http|facebookexternalhit|twitterbot|linkedinbot|whatsapp|telegrambot|bytespider|gptbot|claudebot|semrush|ahrefs|dotbot|petalbot|yandex|baidu|bingpreview|duckduckbot|applebot|googlebot|scraper/i;

const DAY_SEC = 86400;
const encoder = new TextEncoder();

function corsHeaders(origin) {
  const headers = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(data, status, origin, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(origin),
      ...extraHeaders,
    },
  });
}

function bytesToHex(buf) {
  const bytes = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function sha256Bytes(input) {
  return crypto.subtle.digest('SHA-256', encoder.encode(input));
}

async function timingSafeStringEqual(a, b) {
  const [hashA, hashB] = await Promise.all([
    sha256Bytes(String(a ?? '')),
    sha256Bytes(String(b ?? '')),
  ]);
  return crypto.subtle.timingSafeEqual(hashA, hashB);
}

async function importHmacKey(env) {
  const keyMaterial = `${env.HASH_SALT}:${env.STATS_PASSWORD}`;
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(keyMaterial),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

async function signSessionToken(expSec, env) {
  const key = await importHmacKey(env);
  const payload = `v1.${expSec}`;
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return `${payload}.${bytesToHex(sig)}`;
}

async function verifySessionToken(token, env) {
  if (typeof token !== 'string' || !token) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const expSec = Number(parts[1]);
  if (!Number.isInteger(expSec)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (expSec <= nowSec) return false;

  const expected = await signSessionToken(expSec, env);
  return timingSafeStringEqual(token, expected);
}

async function computeVisitorHash(ip, ua, utcDay, salt) {
  const digest = await sha256Bytes(`${salt}|${utcDay}|${ip}|${ua}`);
  return bytesToHex(digest).slice(0, 16);
}

function normalizePath(rawPath) {
  if (typeof rawPath !== 'string') return '/';
  let p = rawPath.split('?')[0].split('#')[0].trim();
  if (!p.startsWith('/')) p = '/' + p;
  p = p.replace(/\/{2,}/g, '/');
  if (p.length > 1 && !p.endsWith('/') && !/\.[a-z0-9]{1,8}$/i.test(p)) {
    p += '/';
  }
  return p.slice(0, 120) || '/';
}

function shouldSkipPath(path) {
  const lower = path.toLowerCase();
  return (
    lower === '/stats' ||
    lower.startsWith('/stats/') ||
    lower === '/upload' ||
    lower.startsWith('/upload/')
  );
}

function normalizeReferrer(rawRef) {
  if (typeof rawRef !== 'string') return 'Direct';
  const trimmed = rawRef.trim();
  if (!trimmed) return 'Direct';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || SELF_HOSTS.has(host) || SELF_HOSTS.has('www.' + host)) {
      return 'Direct';
    }
    return host.slice(0, 100);
  } catch {
    return 'Direct';
  }
}

function parseUserAgent(ua) {
  const s = ua || '';

  let os = 'Other';
  if (/iPad/i.test(s)) {
    os = 'iPadOS';
  } else if (/iPhone|iPod/i.test(s)) {
    os = 'iOS';
  } else if (/Macintosh|Mac OS X/i.test(s)) {
    os = /Mobile/i.test(s) ? 'iPadOS' : 'macOS';
  } else if (/Android/i.test(s)) {
    os = 'Android';
  } else if (/Windows/i.test(s)) {
    os = 'Windows';
  } else if (/Linux|CrOS/i.test(s)) {
    os = 'Linux';
  }

  let device = 'Desktop';
  if (/iPad|Tablet/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s))) {
    device = 'Tablet';
  } else if (/iPhone|iPod|Mobile|Android/i.test(s)) {
    device = 'Mobile';
  } else if (os === 'iPadOS') {
    device = 'Tablet';
  }

  let browser = 'Other';
  if (/EdgA?|EdgiOS/i.test(s)) {
    browser = 'Edge';
  } else if (/Firefox|FxiOS/i.test(s)) {
    browser = 'Firefox';
  } else if (/Chrome|CriOS|Chromium/i.test(s)) {
    browser = 'Chrome';
  } else if (/Safari/i.test(s)) {
    browser = 'Safari';
  }

  return { device, os, browser };
}

function formatUtcDate(localUnixSec) {
  return new Date(localUnixSec * 1000).toISOString().slice(0, 10);
}

function shortDateLabel(isoDate) {
  const [, m, d] = isoDate.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthName = months[Number(m) - 1] || m;
  return `${monthName} ${Number(d)}`;
}

async function readBoundedText(request, maxBytes) {
  const contentLength = request.headers.get('Content-Length');
  if (contentLength && Number(contentLength) > maxBytes) {
    return null;
  }
  const text = await request.text();
  if (encoder.encode(text).length > maxBytes) {
    return null;
  }
  return text;
}

async function handleLogin(request, env, origin) {
  if (!env.STATS_PASSWORD || !env.HASH_SALT) {
    return jsonResponse({ error: 'Server secrets not configured' }, 500, origin);
  }
  const raw = await readBoundedText(request, 1024);
  if (raw === null) {
    return jsonResponse({ error: 'Request too large' }, 413, origin);
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400, origin);
  }
  const password = typeof body?.password === 'string' ? body.password : '';
  const ok = await timingSafeStringEqual(password, env.STATS_PASSWORD);
  if (!ok) {
    console.log(JSON.stringify({ event: 'login_failed' }));
    return jsonResponse({ error: 'Invalid password' }, 401, origin);
  }
  const remember = body?.remember === true;
  const ttlSec = remember ? 7 * DAY_SEC : DAY_SEC;
  const expSec = Math.floor(Date.now() / 1000) + ttlSec;
  const token = await signSessionToken(expSec, env);
  console.log(JSON.stringify({ event: 'login_success', remember }));
  return jsonResponse({ token, expiresAt: expSec * 1000 }, 200, origin);
}

async function handleHit(request, env, ctx, origin) {
  if (!origin || !ALLOWED_ORIGINS.has(origin)) {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  const ua = request.headers.get('User-Agent') || '';
  if (!ua || BOT_UA_RE.test(ua)) {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  const raw = await readBoundedText(request, 2048);
  if (raw === null || !raw) {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  const eventType = body?.event_type;
  if (eventType !== 'pageview' && eventType !== 'outbound') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  const path = normalizePath(body?.path);
  if (shouldSkipPath(path)) {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  const target =
    eventType === 'outbound' && typeof body?.target === 'string'
      ? body.target.trim().slice(0, 80)
      : '';
  const referrer = normalizeReferrer(body?.referrer);

  const cf = request.cf || {};
  const country = typeof cf.country === 'string' && cf.country ? cf.country.slice(0, 8) : 'Unknown';
  const region = typeof cf.region === 'string' ? cf.region.slice(0, 64) : '';
  const city = typeof cf.city === 'string' ? cf.city.slice(0, 64) : '';
  const { device, os, browser } = parseUserAgent(ua);

  const nowSec = Math.floor(Date.now() / 1000);
  const utcDay = new Date(nowSec * 1000).toISOString().slice(0, 10);
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const salt = env.HASH_SALT || '';
  const visitorHash = await computeVisitorHash(ip, ua, utcDay, salt);

  const insertPromise = env.DB.prepare(
    `INSERT INTO events (ts, event_type, path, target, referrer, country, region, city, device, browser, os, visitor_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(nowSec, eventType, path, target, referrer, country, region, city, device, browser, os, visitorHash)
    .run()
    .catch((err) => {
      console.error(
        JSON.stringify({
          message: 'hit_insert_failed',
          error: err instanceof Error ? err.message : String(err),
          eventType,
          path,
        })
      );
    });

  ctx.waitUntil(insertPromise);
  return new Response(null, { status: 204, headers: corsHeaders(origin) });
}

function buildSeries(range, rangeRows, todayLocalStart, rangeStartLocal) {
  const map = new Map();
  for (const r of rangeRows) {
    map.set(String(r.bucket), {
      pageviews: Number(r.pageviews || 0),
      visitors: Number(r.visitors || 0),
      clicks: Number(r.clicks || 0),
    });
  }

  const series = [];
  if (range === 'today') {
    for (let h = 0; h < 24; h++) {
      const key = String(h).padStart(2, '0');
      const entry = map.get(key) || { pageviews: 0, visitors: 0, clicks: 0 };
      const hour12 = h % 12 === 0 ? 12 : h % 12;
      const suffix = h < 12 ? 'a' : 'p';
      series.push({
        key,
        label: `${hour12}${suffix}`,
        pageviews: entry.pageviews,
        visitors: entry.visitors,
        clicks: entry.clicks,
      });
    }
    return series;
  }

  let startLocal = rangeStartLocal;
  if (range === 'all') {
    const keys = Array.from(map.keys()).sort();
    if (keys.length > 0) {
      const firstMs = Date.parse(`${keys[0]}T00:00:00Z`);
      const firstSec = Number.isFinite(firstMs) ? Math.floor(firstMs / 1000) : todayLocalStart - 6 * DAY_SEC;
      const minAllowed = todayLocalStart - 364 * DAY_SEC;
      startLocal = Math.max(firstSec, minAllowed);
    } else {
      startLocal = todayLocalStart - 6 * DAY_SEC;
    }
  }

  for (let sec = startLocal; sec <= todayLocalStart; sec += DAY_SEC) {
    const key = formatUtcDate(sec);
    const entry = map.get(key) || { pageviews: 0, visitors: 0, clicks: 0 };
    series.push({
      key,
      label: shortDateLabel(key),
      pageviews: entry.pageviews,
      visitors: entry.visitors,
      clicks: entry.clicks,
    });
  }
  return series;
}

async function handleStats(request, env, url, origin) {
  if (!env.STATS_PASSWORD || !env.HASH_SALT) {
    return jsonResponse({ error: 'Server secrets not configured' }, 500, origin);
  }
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const valid = await verifySessionToken(token, env);
  if (!valid) {
    return jsonResponse({ error: 'Unauthorized' }, 401, origin);
  }

  const allowedRanges = new Set(['today', '7d', '30d', '90d', 'all']);
  const rawRange = url.searchParams.get('range') || '30d';
  const range = allowedRanges.has(rawRange) ? rawRange : '30d';

  const rawTz = url.searchParams.get('tz');
  let tzMin = rawTz !== null && rawTz !== '' ? Number(rawTz) : 480;
  if (!Number.isFinite(tzMin)) tzMin = 480;
  tzMin = Math.max(-840, Math.min(840, Math.trunc(tzMin)));
  const offsetSec = tzMin * 60;

  const nowUtc = Math.floor(Date.now() / 1000);
  const nowLocal = nowUtc - offsetSec;
  const todayLocalStart = Math.floor(nowLocal / DAY_SEC) * DAY_SEC;
  const todayStartUtc = todayLocalStart + offsetSec;

  let rangeStartUtc = 0;
  let rangeStartLocal = todayLocalStart;
  let prevStartUtc = null;
  let prevEndUtc = null;

  if (range === 'today') {
    rangeStartLocal = todayLocalStart;
    rangeStartUtc = todayStartUtc;
    prevStartUtc = todayStartUtc - DAY_SEC;
    prevEndUtc = todayStartUtc;
  } else if (range === '7d') {
    rangeStartLocal = todayLocalStart - 6 * DAY_SEC;
    rangeStartUtc = rangeStartLocal + offsetSec;
    prevStartUtc = rangeStartUtc - 7 * DAY_SEC;
    prevEndUtc = rangeStartUtc;
  } else if (range === '30d') {
    rangeStartLocal = todayLocalStart - 29 * DAY_SEC;
    rangeStartUtc = rangeStartLocal + offsetSec;
    prevStartUtc = rangeStartUtc - 30 * DAY_SEC;
    prevEndUtc = rangeStartUtc;
  } else if (range === '90d') {
    rangeStartLocal = todayLocalStart - 89 * DAY_SEC;
    rangeStartUtc = rangeStartLocal + offsetSec;
    prevStartUtc = rangeStartUtc - 90 * DAY_SEC;
    prevEndUtc = rangeStartUtc;
  }

  const bucketExpr =
    range === 'today'
      ? `strftime('%H', ts - ?, 'unixepoch')`
      : `strftime('%Y-%m-%d', ts - ?, 'unixepoch')`;

  const db = env.DB;

  const queries = [
    db
      .prepare(
        `SELECT
           SUM(CASE WHEN event_type = 'pageview' THEN 1 ELSE 0 END) AS pageviews,
           COUNT(DISTINCT CASE WHEN event_type = 'pageview' THEN visitor_hash END) AS uniqueVisitors,
           SUM(CASE WHEN event_type = 'outbound' THEN 1 ELSE 0 END) AS appStoreClicks
         FROM events
         WHERE ts >= ?`
      )
      .bind(rangeStartUtc)
      .first(),
    db
      .prepare(
        `SELECT
           SUM(CASE WHEN event_type = 'pageview' THEN 1 ELSE 0 END) AS todayViews,
           COUNT(DISTINCT CASE WHEN event_type = 'pageview' THEN visitor_hash END) AS todayVisitors
         FROM events
         WHERE ts >= ?`
      )
      .bind(todayStartUtc)
      .first(),
    prevStartUtc !== null
      ? db
          .prepare(
            `SELECT
               SUM(CASE WHEN event_type = 'pageview' THEN 1 ELSE 0 END) AS prevPageviews,
               COUNT(DISTINCT CASE WHEN event_type = 'pageview' THEN visitor_hash END) AS prevUniqueVisitors,
               SUM(CASE WHEN event_type = 'outbound' THEN 1 ELSE 0 END) AS prevClicks
             FROM events
             WHERE ts >= ? AND ts < ?`
          )
          .bind(prevStartUtc, prevEndUtc)
          .first()
      : Promise.resolve({ prevPageviews: null, prevUniqueVisitors: null, prevClicks: null }),
    db
      .prepare(
        `SELECT
           ${bucketExpr} AS bucket,
           SUM(CASE WHEN event_type = 'pageview' THEN 1 ELSE 0 END) AS pageviews,
           COUNT(DISTINCT CASE WHEN event_type = 'pageview' THEN visitor_hash END) AS visitors,
           SUM(CASE WHEN event_type = 'outbound' THEN 1 ELSE 0 END) AS clicks
         FROM events
         WHERE ts >= ?
         GROUP BY bucket
         ORDER BY bucket ASC`
      )
      .bind(offsetSec, rangeStartUtc)
      .all(),
    db
      .prepare(
        `SELECT path, COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors
         FROM events
         WHERE event_type = 'pageview' AND ts >= ?
         GROUP BY path
         ORDER BY views DESC, visitors DESC
         LIMIT 20`
      )
      .bind(rangeStartUtc)
      .all(),
    db
      .prepare(
        `SELECT target, COUNT(*) AS clicks, COUNT(DISTINCT visitor_hash) AS visitors
         FROM events
         WHERE event_type = 'outbound' AND ts >= ? AND target != ''
         GROUP BY target
         ORDER BY clicks DESC, visitors DESC
         LIMIT 20`
      )
      .bind(rangeStartUtc)
      .all(),
    db
      .prepare(
        `SELECT referrer, COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors
         FROM events
         WHERE event_type = 'pageview' AND ts >= ?
         GROUP BY referrer
         ORDER BY views DESC, visitors DESC
         LIMIT 20`
      )
      .bind(rangeStartUtc)
      .all(),
    db
      .prepare(
        `SELECT country, COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors
         FROM events
         WHERE event_type = 'pageview' AND ts >= ?
         GROUP BY country
         ORDER BY views DESC, visitors DESC
         LIMIT 30`
      )
      .bind(rangeStartUtc)
      .all(),
    db
      .prepare(
        `SELECT city, region, country, COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors
         FROM events
         WHERE event_type = 'pageview' AND ts >= ? AND city != ''
         GROUP BY city, region, country
         ORDER BY views DESC, visitors DESC
         LIMIT 30`
      )
      .bind(rangeStartUtc)
      .all(),
    db
      .prepare(
        `SELECT device AS name, COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors
         FROM events
         WHERE event_type = 'pageview' AND ts >= ?
         GROUP BY device
         ORDER BY views DESC`
      )
      .bind(rangeStartUtc)
      .all(),
    db
      .prepare(
        `SELECT os AS name, COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors
         FROM events
         WHERE event_type = 'pageview' AND ts >= ?
         GROUP BY os
         ORDER BY views DESC`
      )
      .bind(rangeStartUtc)
      .all(),
    db
      .prepare(
        `SELECT browser AS name, COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors
         FROM events
         WHERE event_type = 'pageview' AND ts >= ?
         GROUP BY browser
         ORDER BY views DESC`
      )
      .bind(rangeStartUtc)
      .all(),
    db
      .prepare(
        `SELECT ts, event_type, path, target, referrer, city, region, country, device, os, browser
         FROM events
         WHERE ts >= ?
         ORDER BY ts DESC, id DESC
         LIMIT 50`
      )
      .bind(rangeStartUtc)
      .all(),
  ];

  const [
    sumRow,
    todayRow,
    prevRow,
    seriesRes,
    pagesRes,
    clicksRes,
    refsRes,
    countriesRes,
    citiesRes,
    devicesRes,
    osesRes,
    browsersRes,
    recentRes,
  ] = await Promise.all(queries);

  const summary = {
    pageviews: Number(sumRow?.pageviews || 0),
    uniqueVisitors: Number(sumRow?.uniqueVisitors || 0),
    appStoreClicks: Number(sumRow?.appStoreClicks || 0),
    todayViews: Number(todayRow?.todayViews || 0),
    todayVisitors: Number(todayRow?.todayVisitors || 0),
    prevPageviews: prevStartUtc === null ? null : Number(prevRow?.prevPageviews || 0),
    prevUniqueVisitors: prevStartUtc === null ? null : Number(prevRow?.prevUniqueVisitors || 0),
    prevClicks: prevStartUtc === null ? null : Number(prevRow?.prevClicks || 0),
  };

  const series = buildSeries(range, seriesRes.results || [], todayLocalStart, rangeStartLocal);

  return jsonResponse(
    {
      range,
      generatedAt: Date.now(),
      summary,
      series,
      pages: (pagesRes.results || []).map((r) => ({
        path: r.path,
        views: Number(r.views || 0),
        visitors: Number(r.visitors || 0),
      })),
      appClicks: (clicksRes.results || []).map((r) => ({
        target: r.target,
        clicks: Number(r.clicks || 0),
        visitors: Number(r.visitors || 0),
      })),
      referrers: (refsRes.results || []).map((r) => ({
        referrer: r.referrer,
        views: Number(r.views || 0),
        visitors: Number(r.visitors || 0),
      })),
      countries: (countriesRes.results || []).map((r) => ({
        country: r.country,
        views: Number(r.views || 0),
        visitors: Number(r.visitors || 0),
      })),
      cities: (citiesRes.results || []).map((r) => ({
        city: r.city,
        region: r.region,
        country: r.country,
        views: Number(r.views || 0),
        visitors: Number(r.visitors || 0),
      })),
      devices: (devicesRes.results || []).map((r) => ({
        name: r.name,
        views: Number(r.views || 0),
        visitors: Number(r.visitors || 0),
      })),
      oses: (osesRes.results || []).map((r) => ({
        name: r.name,
        views: Number(r.views || 0),
        visitors: Number(r.visitors || 0),
      })),
      browsers: (browsersRes.results || []).map((r) => ({
        name: r.name,
        views: Number(r.views || 0),
        visitors: Number(r.visitors || 0),
      })),
      recent: (recentRes.results || []).map((r) => ({
        ts: Number(r.ts),
        event_type: r.event_type,
        path: r.path,
        target: r.target,
        referrer: r.referrer,
        city: r.city,
        region: r.region,
        country: r.country,
        device: r.device,
        os: r.os,
        browser: r.browser,
      })),
    },
    200,
    origin
  );
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);
    try {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders(origin) });
      }
      if (request.method === 'GET' && url.pathname === '/api/health') {
        return jsonResponse({ ok: true }, 200, origin);
      }
      if (request.method === 'POST' && url.pathname === '/api/login') {
        return await handleLogin(request, env, origin);
      }
      if (request.method === 'POST' && url.pathname === '/api/hit') {
        return await handleHit(request, env, ctx, origin);
      }
      if (request.method === 'GET' && url.pathname === '/api/stats') {
        return await handleStats(request, env, url, origin);
      }
      return jsonResponse({ error: 'Not found' }, 404, origin);
    } catch (error) {
      console.error(
        JSON.stringify({
          message: 'unhandled_error',
          error: error instanceof Error ? error.message : String(error),
          path: url.pathname,
          method: request.method,
        })
      );
      return jsonResponse({ error: 'Internal server error' }, 500, origin);
    }
  },
};
