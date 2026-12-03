// تنبيهات تليجرام لإشارات PEPE و DOGE على الأطر الأربعة: 15 دقيقة / ساعة / 4 ساعات / يوم
// بيقرأ منطق التحليل من index.html نفسه (بين //<core> و //</core>) عشان الصفحة والتنبيهات يطلعوا نفس النتيجة.
// الافتراضي: تنبيه شراء 🟢 بس، على أي إطار من الأربعة. ALERT_SELL=1 لو عايز تنبيهات خطر البيع 🔴 كمان.
// بيحفظ آخر شمعة اتبعتت لكل عملة وإطار في state.json، فلو GitHub اتأخر أو الـworkflow اشتغل مرتين مفيش تنبيه يتكرر ومفيش تنبيه يضيع.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TFS = (process.env.TFS || '15m,1h,4h,1d').split(',').map(s => s.trim()).filter(Boolean);
const ALERT_SELL = process.env.ALERT_SELL === '1';
const COINS = [['PEPEUSDT', 'PEPE'], ['DOGEUSDT', 'DOGE']];
const HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];
const IV = { '15m': 9e5, '1h': 36e5, '4h': 144e5, '1d': 864e5 };
const TFNAME = { '15m': 'ربع ساعة', '1h': 'ساعة', '4h': '4 ساعات', '1d': 'يوم' };
const MAX_AGE = 3 * 36e5; // مبنبعتش عن شمعة اتقفلت من أكتر من 3 ساعات (يمنع تنبيهات قديمة لو الـstate ضاع)
const LOOKBACK = 3;       // بنراجع آخر 3 شموع مقفولة عشان لو التشغيل اتأخر مناخدش على غفلة
const STATE_FILE = new URL('./state.json', import.meta.url);

export function loadCore(path = new URL('../index.html', import.meta.url)) {
  const html = readFileSync(path, 'utf8');
  const m = html.match(/\/\/<core>([\s\S]*?)\/\/<\/core>/);
  if (!m) throw new Error('مش لاقي //<core> في index.html');
  return new Function(m[1] + '\nreturn {analyze,resolveTrade};')();
}

const fmt = x => !isFinite(x) ? '-' : x < 0.001 ? x.toFixed(9) : x < 1 ? x.toFixed(6) : x.toFixed(4);

// candles: [{t,o,h,l,c}] والأخيرة لسه مفتوحة. lastT = وقت آخر شمعة اتبعت عنها تنبيه لنفس العملة والإطار
export function evaluate(core, name, candles, now, tf, lastT = 0, alertSell = ALERT_SELL) {
  const closed = candles.slice(0, -1);
  if (closed.length < 210) return null;
  const live = candles[candles.length - 1].c;
  for (let back = 0; back < LOOKBACK; back++) {
    const end = closed.length - back;                 // الشموع من 0 لحد end-1
    const k = closed[end - 1];
    if (k.t <= lastT) break;                          // وصلنا لشمعة اتبعت عنها خلاص
    if (now - (k.t + IV[tf]) > MAX_AGE) break;        // قديمة قوي
    const cur = core.analyze(closed.slice(0, end)), prev = core.analyze(closed.slice(0, end - 1));
    if (cur.status === prev.status || cur.status === 'wait') continue;
    if (cur.status === 'sell' && !alertSell) continue;
    const A = cur.atr, label = TFNAME[tf] || tf;
    const head = cur.status === 'buy' ? `🟢 ${name}: وقت شراء على إطار ${label} (${tf})` : `🔴 ${name}: خطر بيع على إطار ${label} (${tf})`;
    const lines = [head, `السعر: ${fmt(live)}`, `RSI: ${cur.rsi.toFixed(1)}`];
    if (cur.status === 'buy') lines.push(`وقف مقترح: ${fmt(live - 1.5 * A)}`, `هدف مقترح: ${fmt(live + 2.25 * A)}`);
    lines.push('', cur.reason);
    return { status: cur.status, t: k.t, text: lines.join('\n') };
  }
  return null;
}

async function api(path) {
  let last;
  for (const h of HOSTS) {
    try { const r = await fetch(h + path); if (r.ok) return await r.json(); last = new Error(`${h} -> HTTP ${r.status}`); }
    catch (e) { last = e; }
  }
  throw last;
}
async function candlesOf(sym, tf) {
  const k = await api(`/api/v3/klines?symbol=${sym}&interval=${tf}&limit=500`);
  return k.map(x => ({ t: x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4] }));
}
async function send(text) {
  const token = process.env.TELEGRAM_TOKEN, chat = process.env.TELEGRAM_CHAT;
  if (!token || !chat) { console.log('[بدون تليجرام - طباعة بس]\n' + text + '\n'); return; }
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text }) });
  if (!r.ok) throw new Error('تليجرام رفض الرسالة: HTTP ' + r.status + ' ' + await r.text());
}
function loadState() {
  try { return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {}; } catch { return {}; }
}
const saveState = s => writeFileSync(STATE_FILE, JSON.stringify(s));

async function main() {
  const core = loadCore(), now = Date.now(), test = process.env.TEST === '1';
  const state = loadState(), sums = [];
  let failed = 0;
  for (const [sym, name] of COINS) {
    for (const tf of TFS) {
      try {
        const candles = await candlesOf(sym, tf);
        if (test) {
          const a = core.analyze(candles.slice(0, -1));
          const L = { buy: 'شراء 🟢', wait: 'انتظار 🟡', sell: 'خطر بيع 🔴' }[a.status];
          sums.push(`${name} ${tf}: ${L} · RSI ${a.rsi.toFixed(0)}`);
          continue;
        }
        const key = sym + ':' + tf;
        const ev = evaluate(core, name, candles, now, tf, state[key] || 0);
        if (ev) { await send(ev.text); state[key] = ev.t; saveState(state); console.log(`${name} ${tf}: اتبعت تنبيه`); }
        else console.log(`${name} ${tf}: مفيش جديد`);
      } catch (e) { failed++; console.error(`${name} ${tf}: فشل -`, e.message); }
    }
  }
  if (test) await send('✅ التنبيهات شغالة (' + TFS.join(' / ') + ')\n' + sums.join('\n'));
  else saveState(state);
  if (failed) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e); process.exit(1); });
