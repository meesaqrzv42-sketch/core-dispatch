// Fetches every source in sources.json and writes site/data/stories.json and site/data/sources.json.
// Node 20+, no dependencies. Usage: node scripts/fetch.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('site/data/', ROOT);
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const MAX_AGE_H = 72;          // drop anything older than this
const MAX_PER_SOURCE = 40;
const SUMMARY_MAX = 300;       // keep summaries short: headline + snippet + link, never full articles
const TIMEOUT_MS = 15000;

const cfg = JSON.parse(await readFile(new URL('sources.json', ROOT), 'utf8'));

// ---------- helpers ----------
async function get(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA, accept: '*/*' }, signal: ctrl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'timed out' : e.message);
  } finally { clearTimeout(t); }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
function decode(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
const stripTags = (s = '') => decode(decode(s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t\r\f\v]+/g, ' ').replace(/\n\s*/g, '\n').trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);
const tag = (block, name) => { const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i')); return m ? m[1] : ''; };
const id = (s) => createHash('sha1').update(s).digest('hex').slice(0, 16);

function parseFeed(xml) {
  const items = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks) {
    const title = stripTags(tag(b, 'title'));
    let link = stripTags(tag(b, 'link'));
    if (!link) { const m = b.match(/<link[^>]*href="([^"]+)"/i); if (m) link = decode(m[1]); }
    const date = stripTags(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date'));
    const desc = stripTags(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content'));
    const src = stripTags(tag(b, 'source'));
    if (title && link) items.push({ title, link, date, desc, src });
  }
  return items;
}

const gnews = (domain) => `https://news.google.com/rss/search?q=${encodeURIComponent(`site:${domain} when:1d`)}&hl=en-US&gl=US&ceid=US:en`;

// ---------- classification (by the story's own words, not by source) ----------
const TOPICS = [
  ['War & Conflict', /\b(war|missile|drone|airstrike|air strike|strike[sd]?|troops|army|military|shell(ing|ed)|bomb|attack|killed|ceasefire|idf|irgc|hezbollah|hamas|ansarullah|houthi|front ?line|offensive|navy|warship|fighter jet|air defen[cs]e|rocket)\b/i],
  ['Middle East', /\b(iran|israel|gaza|lebanon|syria|iraq|yemen|saudi|uae|qatar|tehran|jerusalem|west bank|hormuz|red sea|beirut|riyadh|houthi|ansarullah|netanyahu|khamenei)\b/i],
  ['India & South Asia', /\b(india|indian|delhi|mumbai|modi|pakistan|bangladesh|sri lanka|nepal|kashmir|isro|bjp|congress party|lok sabha|rajya sabha|afghanistan|taliban)\b/i],
  ['US Politics', /\b(trump|white house|congress|senate|republican|democrat|pentagon|biden|vance|supreme court|us election|governor|hegseth|rubio)\b/i],
  ['Russia & Ukraine', /\b(russia|ukraine|kremlin|putin|zelensky|kyiv|moscow|donbas|crimea|nato)\b/i],
  ['China & Asia-Pacific', /\b(china|beijing|xi jinping|taiwan|japan|korea|pyongyang|philippines|south china sea|australia|indonesia)\b/i],
  ['Business & Markets', /\b(stock|market|shares|economy|inflation|tariff|trade deal|oil price|crude|gdp|bank|interest rate|ipo|earnings|bitcoin|crypto|dollar|rupee|sanction)\b/i],
  ['Tech & AI', /\b(ai|artificial intelligence|openai|chatgpt|nvidia|google|apple|microsoft|meta|tesla|chip|semiconductor|cyber|hack|spacex|starlink|satellite)\b/i],
  ['Science & Health', /\b(health|virus|vaccine|disease|outbreak|who|climate|earthquake|flood|cyclone|hurricane|wildfire|nasa|space|scientists?)\b/i],
  ['Entertainment & Sport', /\b(film|movie|box office|actor|actress|singer|album|netflix|bollywood|hollywood|cricket|football|ipl|world cup|olympic|tennis|fifa)\b/i],
];
function topicOf(text) { for (const [t, re] of TOPICS) if (re.test(text)) return t; return 'World'; }

const CRITICAL = /(\bbreaking\b|\bjust in\b|🚨|🔴|⚡|\b(killed|dead|deaths|explosion|explosions|blast|missile attack|airstrikes?|earthquake|coup|assassinat\w*|shot down|declares war|state of emergency|mass casualt\w*|plane crash)\b)/i;
const HIGH = /\b(strikes?|clash(es)?|sanctions?|resigns?|arrested|warns?|threatens?|crash(es|ed)?|protests?|ceasefire|nuclear|evacuat\w*|intercept\w*|hostages?|ultimatum|mobiliz\w*|escalat\w*|retaliat\w*)\b/i;
function urgencyOf(text, ageMin) {
  if (CRITICAL.test(text)) return ageMin < 360 ? 'Critical' : 'High';
  if (HIGH.test(text)) return 'High';
  return 'Routine';
}

// ---------- sources ----------
async function fetchWebsite(s) {
  const tried = [];
  let items = [], method = '';
  for (const f of s.feeds) {
    try { items = parseFeed(await get(f)); if (items.length) { method = 'Publisher RSS'; break; } tried.push('feed empty'); }
    catch (e) { tried.push(`feed ${e.message}`); }
  }
  if (!items.length && s.domain) {
    try { items = parseFeed(await get(gnews(s.domain))); if (items.length) method = 'Google News'; else tried.push('Google News empty'); }
    catch (e) { tried.push(`Google News ${e.message}`); }
  }
  const stories = items.slice(0, MAX_PER_SOURCE).map((it) => {
    let headline = it.title;
    // Google News titles end in " - Publisher"
    if (method === 'Google News' || s.name === 'Google News') headline = headline.replace(/\s+-\s+[^-]+$/, '');
    const summary = it.desc && !/^<a /i.test(it.desc) && it.desc !== headline && !(method === 'Google News') ? clip(it.desc, SUMMARY_MAX) : '';
    const source = s.name === 'Google News' && it.src ? `${it.src} (via Google News)` : s.name;
    return { headline, summary, source, url: it.link, publishedAt: it.date ? new Date(it.date).toISOString() : null, kind: 'website', method };
  });
  return { status: { name: s.name, kind: 'website', url: s.domain ? `https://${s.domain}` : 'https://news.google.com', ok: stories.length > 0, method, note: stories.length ? '' : tried.join('; ') }, stories };
}

async function fetchTelegram(ch) {
  const url = `https://t.me/s/${ch}`;
  try {
    const html = await get(url);
    const parts = html.split('class="tgme_widget_message_wrap').slice(1);
    const stories = [];
    for (const p of parts) {
      const post = (p.match(/data-post="([^"]+)"/) || [])[1];
      const time = (p.match(/<time[^>]*datetime="([^"]+)"/) || [])[1];
      const tm = p.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
      if (!post || !tm) continue;
      const text = stripTags(tm[1]);
      if (!text) continue;
      const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
      let headline = lines[0];
      const sentence = headline.match(/^(.{40,200}?[.!?])\s/);
      if (sentence) headline = sentence[1];
      headline = clip(headline, 200);
      const rest = text.slice(text.indexOf(lines[0]) + headline.replace(/…$/, '').length).trim();
      stories.push({ headline, summary: clip(rest.replace(/\n+/g, ' '), SUMMARY_MAX), source: `@${ch}`, url: `https://t.me/${post}`, publishedAt: time ? new Date(time).toISOString() : null, kind: 'telegram', method: 'Telegram preview' });
    }
    const recent = stories.reverse().slice(0, MAX_PER_SOURCE);
    return { status: { name: `@${ch}`, kind: 'telegram', url: `https://t.me/${ch}`, ok: recent.length > 0, method: 'Telegram preview', note: recent.length ? '' : 'no text posts found' }, stories: recent };
  } catch (e) {
    return { status: { name: `@${ch}`, kind: 'telegram', url: `https://t.me/${ch}`, ok: false, method: '', note: e.message }, stories: [] };
  }
}

async function pool(tasks, n) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < tasks.length) { const k = i++; out[k] = await tasks[k](); } }));
  return out;
}

// ---------- run ----------
const results = await pool([
  ...cfg.websites.map((s) => () => fetchWebsite(s)),
  ...cfg.telegram.map((c) => () => fetchTelegram(c)),
], 10);

const now = Date.now();
const seen = new Set();
const stories = [];
for (const r of results) {
  for (const s of r.stories) {
    const t = s.publishedAt ? Date.parse(s.publishedAt) : NaN;
    if (!Number.isFinite(t) || now - t > MAX_AGE_H * 3600e3 || t - now > 3600e3) continue;
    const key = s.headline.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim().slice(0, 90);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const text = `${s.headline} ${s.summary}`;
    stories.push({ id: id(s.url), ...s, topic: topicOf(text), urgency: urgencyOf(text, (now - t) / 60000) });
  }
}
stories.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

const sources = results.map((r) => ({ ...r.status, count: r.stories.length, latestAt: r.stories.map((s) => s.publishedAt).filter(Boolean).sort().pop() || null }));
await mkdir(OUT, { recursive: true });
await writeFile(new URL('stories.json', OUT), JSON.stringify({ updatedAt: new Date().toISOString(), count: stories.length, stories }));
await writeFile(new URL('sources.json', OUT), JSON.stringify({ updatedAt: new Date().toISOString(), sources }, null, 1));

const bad = sources.filter((s) => !s.ok);
console.log(`${stories.length} stories from ${sources.length - bad.length}/${sources.length} sources`);
for (const s of sources) console.log(`${s.ok ? 'OK  ' : 'FAIL'} ${s.name.padEnd(26)} ${String(s.count).padStart(3)}  ${s.method || ''} ${s.note || ''}`);
