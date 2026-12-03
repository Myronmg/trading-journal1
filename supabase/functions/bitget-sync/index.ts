// Bitget -> Trading Journal Sync
// Holt geschlossene Futures-Positionen (read-only) und gibt sie ans Journal zurück.
// Echtgeld-Secrets: BITGET_API_KEY, BITGET_API_SECRET, BITGET_PASSPHRASE
// Demo-Secrets:     BITGET_DEMO_API_KEY, BITGET_DEMO_API_SECRET, BITGET_DEMO_PASSPHRASE
// Body: { since?: number, account?: "live" | "demo" }

const ALLOWED_USER = "8ac534c7-d4e7-4af9-931b-076f5197cf25"; // nur Myrons Account
const ORIGINS = ["https://myronmg.github.io"];
const BASE = "https://api.bitget.com";
const DAY = 86400000;

type Creds = { key: string; secret: string; pass: string; demo: boolean; rawSecret: string };

function creds(prefix: string, demo: boolean): Creds {
  const key = (Deno.env.get(prefix + "API_KEY") ?? "").trim();
  const rawSecret = (Deno.env.get(prefix + "API_SECRET") ?? "").trim();
  const hexOnly = rawSecret.replace(/[^0-9a-fA-F]/g, "");
  // Unsichtbare/kopierte Fremdzeichen entfernen, wenn danach ein gültiger 64-stelliger Secret übrig bleibt
  const secret = hexOnly.length === 64 ? hexOnly : rawSecret;
  const pass = (Deno.env.get(prefix + "PASSPHRASE") ?? "").trim();
  return { key, secret, pass, demo, rawSecret };
}
const LIVE = creds("BITGET_", false);
const DEMO = creds("BITGET_DEMO_", true);

type Pos = {
  id: string; symbol: string; side: string; entry: number; exit: number;
  size: number; pnl: number; fees: number; open: number; close: number;
};

function cors(req: Request) {
  const o = req.headers.get("origin") ?? "";
  const ok = ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
  return {
    "Access-Control-Allow-Origin": ok ? o : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json" },
  });

async function sign(secret: string, msg: string) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
  let b = "";
  for (const c of s) b += String.fromCharCode(c);
  return btoa(b);
}

async function bg(c: Creds, path: string, params: Record<string, string>) {
  const qs = new URLSearchParams(params).toString();
  const pq = path + (qs ? "?" + qs : "");
  const ts = Date.now().toString();
  const headers: Record<string, string> = {
    "ACCESS-KEY": c.key,
    "ACCESS-SIGN": await sign(c.secret, ts + "GET" + pq),
    "ACCESS-TIMESTAMP": ts,
    "ACCESS-PASSPHRASE": c.pass,
    "Content-Type": "application/json",
    "locale": "en-US",
  };
  if (c.demo) headers["paptrading"] = "1"; // Bitget Demo Trading
  const r = await fetch(BASE + pq, { headers });
  const j = await r.json().catch(() => ({}));
  if (j.code !== "00000") throw new Error(`Bitget ${j.code ?? r.status}: ${j.msg ?? "Fehler"}`);
  return j.data;
}

const n = (v: unknown) => (v === undefined || v === null || v === "" ? 0 : Number(v));
// Demo-Symbole können als SBTCSUSDT o. ä. kommen -> BTCUSDT
const sym = (s: unknown) => {
  const x = String(s ?? "?").toUpperCase();
  const m = x.match(/^S([A-Z0-9]+)S(USDT|USDC)$/);
  return m ? m[1] + m[2] : x;
};

// Klassisches Konto: /api/v2/mix/position/history-position
async function v2(c: Creds, productType: string, start: number, end: number): Promise<Pos[]> {
  const out: Pos[] = [];
  let cur = "";
  for (let i = 0; i < 30; i++) {
    const p: Record<string, string> = { productType, startTime: String(start), endTime: String(end), limit: "100" };
    if (cur) p.idLessThan = cur;
    const d = await bg(c, "/api/v2/mix/position/history-position", p);
    const list = d?.list ?? [];
    for (const x of list) {
      out.push({
        id: String(x.positionId), symbol: sym(x.symbol), side: String(x.holdSide ?? "").toLowerCase(),
        entry: n(x.openAvgPrice), exit: n(x.closeAvgPrice), size: n(x.closeTotalPos ?? x.openTotalPos),
        pnl: x.netProfit != null ? n(x.netProfit) : n(x.pnl) + n(x.openFee) + n(x.closeFee) + n(x.totalFunding),
        fees: n(x.openFee) + n(x.closeFee) + n(x.totalFunding),
        open: n(x.ctime ?? x.cTime), close: n(x.utime ?? x.uTime),
      });
    }
    if (list.length < 100 || !d?.endId || d.endId === cur) break;
    cur = d.endId;
  }
  return out;
}

// Unified Trading Account: /api/v3/position/history-position
async function v3(c: Creds, category: string, start: number, end: number): Promise<Pos[]> {
  const out: Pos[] = [];
  let cur = "";
  for (let i = 0; i < 30; i++) {
    const p: Record<string, string> = { category, startTime: String(start), endTime: String(end), limit: "100" };
    if (cur) p.cursor = cur;
    const d = await bg(c, "/api/v3/position/history-position", p);
    const list = d?.list ?? [];
    for (const x of list) {
      out.push({
        id: String(x.positionId), symbol: sym(x.symbol), side: String(x.posSide ?? x.holdSide ?? "").toLowerCase(),
        entry: n(x.openPriceAvg), exit: n(x.closePriceAvg), size: n(x.closeTotalPos ?? x.openTotalPos),
        pnl: n(x.netProfit),
        fees: n(x.openFeeTotal) + n(x.closeFeeTotal) + n(x.totalFunding),
        open: n(x.createdTime), close: n(x.updatedTime),
      });
    }
    if (list.length < 100 || !d?.cursor || d.cursor === cur) break;
    cur = d.cursor;
  }
  return out;
}

// Fallback mit nur "Futures Orders"-Leserecht: /api/v2/mix/order/orders-history
// Jede schließende Order = 1 Trade. Eröffnungsgebühren werden anteilig zugerechnet.
// deno-lint-ignore no-explicit-any
async function ordersFallback(c: Creds, productType: string, start: number, end: number): Promise<Pos[]> {
  // deno-lint-ignore no-explicit-any
  const raw: any[] = [];
  let cur = "";
  for (let i = 0; i < 30; i++) {
    const p: Record<string, string> = { productType, startTime: String(start), endTime: String(end), limit: "100" };
    if (cur) p.idLessThan = cur;
    const d = await bg(c, "/api/v2/mix/order/orders-history", p);
    const list = d?.entrustedList ?? [];
    raw.push(...list);
    if (list.length < 100 || !d?.endId || d.endId === cur) break;
    cur = d.endId;
  }
  const filled = raw
    .filter((o) => n(o.baseVolume) > 0)
    .sort((a, b) => n(a.uTime ?? a.cTime) - n(b.uTime ?? b.cTime));

  const pend = new Map<string, { size: number; fee: number; notional: number; open: number }>();
  const out: Pos[] = [];
  for (const o of filled) {
    const ts = String(o.tradeSide ?? "").toLowerCase();
    const side = String(o.side ?? "").toLowerCase();
    const posSide = String(o.posSide ?? "").toLowerCase();
    const closing = ts === "close" || ts.includes("reduce") || ts.includes("close") || ts.includes("burst") ||
      String(o.reduceOnly ?? "").toUpperCase() === "YES" || n(o.totalProfits) !== 0;
    let dir = posSide === "long" || posSide === "short" ? posSide : "";
    if (!dir) dir = closing ? (side === "sell" ? "long" : "short") : (side === "buy" ? "long" : "short");
    const key = o.symbol + "|" + dir;
    const size = n(o.baseVolume), price = n(o.priceAvg), fee = n(o.fee), t = n(o.uTime ?? o.cTime);

    if (!closing) {
      const b = pend.get(key) ?? { size: 0, fee: 0, notional: 0, open: t };
      if (!b.size) b.open = t;
      b.size += size; b.fee += fee; b.notional += size * price;
      pend.set(key, b);
      continue;
    }
    const b = pend.get(key);
    const share = b && b.size > 0 ? Math.min(1, size / b.size) : 0;
    const openFee = b ? b.fee * share : 0;
    const profit = n(o.totalProfits);
    let entry = b && b.size > 0 ? b.notional / b.size : 0;
    if (!entry && size) entry = dir === "long" ? price - profit / size : price + profit / size;
    out.push({
      id: "o" + o.orderId, symbol: sym(o.symbol), side: dir,
      entry: Math.round(entry * 1e6) / 1e6, exit: price, size,
      pnl: profit + fee + openFee, fees: fee + openFee,
      open: b?.open ?? t, close: t,
    });
    if (b) {
      b.size -= b.size * share;
      b.fee -= openFee; b.notional -= b.notional * share;
      if (b.size <= 1e-12) pend.delete(key);
    }
  }
  return out;
}

async function userId(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const apikey = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!auth.startsWith("Bearer ")) return null;
  const r = await fetch(Deno.env.get("SUPABASE_URL") + "/auth/v1/user", {
    headers: { Authorization: auth, apikey },
  });
  if (!r.ok) return null;
  const u = await r.json().catch(() => null);
  return u?.id ?? null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Nur POST" }, 405);

  if ((await userId(req)) !== ALLOWED_USER) return json(req, { error: "Nicht berechtigt – bitte im Journal einloggen." }, 401);

  const body = await req.json().catch(() => ({}));
  const demo = body.account === "demo";
  const c = demo ? DEMO : LIVE;
  const P = demo ? "BITGET_DEMO_" : "BITGET_";
  if (!c.key || !c.secret || !c.pass) {
    return json(req, {
      error: (demo ? "Demo-Keys fehlen: " : "Bitget-Keys fehlen: ") +
        `${P}API_KEY, ${P}API_SECRET und ${P}PASSPHRASE in Supabase → Edge Functions → Secrets eintragen.`,
      missing: true,
    }, 500);
  }

  const end = Date.now();
  const start = Math.max(Number(body.since) || end - 30 * DAY, end - 89 * DAY);

  // Demo-Konten nutzen je nach Bitget-Version die normalen oder die S-Produkttypen
  const types = demo
    ? ["USDT-FUTURES", "USDC-FUTURES", "SUSDT-FUTURES", "SUSDC-FUTURES"]
    : ["USDT-FUTURES", "USDC-FUTURES"];

  const all = new Map<string, Pos>();
  const errors: string[] = [];
  let okCalls = 0;
  let mode = "positions";

  for (const t of types) {
    try { for (const p of await v2(c, t, start, end)) all.set(p.id, p); okCalls++; }
    catch (e) { errors.push(`v2 ${t}: ${(e as Error).message}`); }
  }
  if (all.size === 0) {
    for (const t of ["USDT-FUTURES", "USDC-FUTURES"]) {
      try { for (const p of await v3(c, t, start, end)) all.set(p.id, p); okCalls++; }
      catch (e) { errors.push(`v3 ${t}: ${(e as Error).message}`); }
    }
  }
  if (all.size === 0) {
    const before = okCalls;
    for (const t of types) {
      try { for (const p of await ordersFallback(c, t, start, end)) all.set(p.id, p); okCalls++; }
      catch (e) { errors.push(`orders ${t}: ${(e as Error).message}`); }
    }
    if (okCalls > before) mode = "orders";
  }

  if (errors.length) console.error("bitget-sync errors", demo ? "demo" : "live", JSON.stringify(errors));
  if (!okCalls) {
    const best = errors.find((e) => e.startsWith("orders")) ?? errors[0];
    return json(req, { error: best ?? "Bitget nicht erreichbar", details: errors }, 502);
  }

  const positions = [...all.values()].filter((p) => p.close).sort((a, b) => a.close - b.close);
  console.log("bitget-sync ok", demo ? "demo" : "live", mode, positions.length);
  return json(req, { positions, mode, account: demo ? "demo" : "live", from: start, to: end });
});
