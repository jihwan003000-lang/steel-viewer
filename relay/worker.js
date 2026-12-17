// 연간공정표 「AI 계획 작성」 중계 서버 (Cloudflare Worker)
// 비밀값(Settings → Variables and Secrets 에 Secret 으로 등록):
//   ANTHROPIC_API_KEY  Claude API 열쇠
//   RELAY_PASSWORD     공정표 화면에서 입력할 암호 (직접 정함)
// 선택: ALLOWED_ORIGINS  허용할 페이지 주소(쉼표 구분). 비우면 아래 기본값.
const DEFAULT_ORIGINS = ["https://jihwan003000-lang.github.io"];
const MODEL = "claude-opus-5-5";
const MAX_TOKENS = 16000;
const MAX_BODY = 300000; // 글자 수

function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allow = (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()) : DEFAULT_ORIGINS);
    const okOrigin = allow.includes(origin);
    const cors = {
      "Access-Control-Allow-Origin": okOrigin ? origin : allow[0],
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    const out = (status, obj) =>
      new Response(JSON.stringify(obj), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return out(405, { ok: false, error: "POST만 받습니다" });
    if (!okOrigin) return out(403, { ok: false, error: "허용되지 않은 페이지에서 온 요청입니다" });
    if (!env.ANTHROPIC_API_KEY || !env.RELAY_PASSWORD) return out(500, { ok: false, error: "중계 서버에 비밀값이 등록되지 않았습니다" });

    const raw = await req.text();
    if (raw.length > MAX_BODY) return out(413, { ok: false, error: "요청이 너무 큽니다" });
    let b;
    try { b = JSON.parse(raw); } catch (e) { return out(400, { ok: false, error: "요청 형식 오류" }); }
    if (!same(String(b.pw || ""), env.RELAY_PASSWORD)) return out(401, { ok: false, error: "암호가 맞지 않습니다" });
    if (typeof b.system !== "string" || typeof b.user !== "string" || !b.schema || typeof b.schema !== "object")
      return out(400, { ok: false, error: "요청 형식 오류" });

    let r, j;
    try {
      r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": env.ANTHROPIC_API_KEY,
          "anthropic-version": "2026-10-21",
          "anthropic-beta": "server-side-fallback-2026-07-01",
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: MAX_TOKENS,
          fallbacks: "default",
          system: b.system,
          messages: [{ role: "user", content: b.user }],
          output_config: { effort: "medium", format: { type: "json_schema", schema: b.schema } },
        }),
      });
      j = await r.json();
    } catch (e) {
      return out(502, { ok: false, error: "AI 서버에 연결하지 못했습니다" });
    }
    if (!r.ok) {
      const m = (j && j.error && j.error.message) || "";
      const why = r.status === 401 ? "API 열쇠가 올바르지 않습니다" : r.status === 429 ? "요청이 많아 잠시 뒤 다시 시도하세요" :
        r.status === 529 || r.status >= 500 ? "AI 서버가 혼잡합니다. 잠시 뒤 다시 시도하세요" : "AI 요청 오류";
      return out(502, { ok: false, error: why + " (" + r.status + ")", detail: m.slice(0, 300) });
    }
    if (j.stop_reason === "refusal") return out(200, { ok: false, error: "AI가 이 요청은 처리하지 않았습니다" });
    if (j.stop_reason === "max_tokens") return out(200, { ok: false, error: "답이 너무 길어 잘렸습니다. 요청을 나눠서 입력하세요" });
    const text = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
    return out(200, { ok: true, text, usage: j.usage || null, model: j.model || MODEL });
  },
};
