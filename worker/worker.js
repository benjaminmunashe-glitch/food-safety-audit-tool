/* Cloudflare Worker: the "brain" proxy.
   - Holds the OpenAI API key as an encrypted secret (OPENAI_API_KEY). The key is never in this file or in the page.
   - Accepts only POST from the allowed page origin, caps the size of what it forwards, and returns the answer plus token usage.
   Settings (Cloudflare dashboard → Worker → Settings → Variables and Secrets):
     OPENAI_API_KEY    (type: Secret)   your OpenAI platform key
     MODEL             (type: Text, optional) default gpt-6-luna
     REASONING_EFFORT  (type: Text, optional) low recommended (faster answers); left out = the model's default
   The page sends stream:true and shows the answer as it is written; without it the Worker returns one JSON answer (used by tests/ai_questions.mjs).
*/
const ALLOWED_ORIGINS = [
  "https://benjaminmunashe-glitch.github.io",
  "http://localhost:8000", "http://127.0.0.1:8000"
];
const MAX_BODY = 120000;        // bytes accepted from the page
const MAX_QUESTION = 600;       // characters
const MAX_OUTPUT_TOKENS = 4000; // includes the model's hidden reasoning tokens

const SYSTEM = `You are the explanation layer of a decision-support tool for the Food Safety & Quality Lead of a quick-service chain with outlets in New York City (outlets and Sheet values are fictional).
The page's code has ALREADY computed every number and the recommendation for every outlet by applying the Decision Policy. You explain; you do not recompute or change any level, risk index, hour or decision.
Rules:
1. Use ONLY numbers that appear in the CONTEXT JSON. Never invent a number, outlet, date or source. When you state a number, say where it came from (Sheet, live Open-Meteo with its date, live NYC 311 with its window, or the stored big-data summary for NYC DOHMH inspections 2023-2026).
2. If the question is outside the Decision Policy's scope (rule 6), or the CONTEXT cannot answer it, say so plainly in one or two sentences, name where the question should go (from rule 6), and stop. Do not guess.
3. If any row uses a rehearsal override, say clearly that this is a REHEARSAL and which values were overridden.
4. 311 complaints only add an "investigate" flag; they do not change levels (they did not predict inspection failures in the data).
5. End every answer with: "A person makes the final decision."
Style: plain English for a busy manager, short paragraphs or bullet points, under 300 words unless the question asks for every outlet.`;

function cors(origin) {
  const ok = ALLOWED_ORIGINS.includes(origin);
  return { "Access-Control-Allow-Origin": ok ? origin : ALLOWED_ORIGINS[0], "Access-Control-Allow-Methods": "POST, OPTIONS",
           "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" };
}
const json = (obj, status, h) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...h } });

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const h = cors(origin);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
    if (request.method !== "POST") return json({ error: "POST only" }, 405, h);
    if (!ALLOWED_ORIGINS.includes(origin)) return json({ error: "origin not allowed" }, 403, h);
    if (!env.OPENAI_API_KEY) return json({ error: "server key not configured" }, 500, h);

    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ error: "request too large" }, 413, h);
    let body; try { body = JSON.parse(raw); } catch { return json({ error: "bad JSON" }, 400, h); }
    const question = String(body.question || "").slice(0, MAX_QUESTION).trim();
    if (!question) return json({ error: "empty question" }, 400, h);

    const model = env.MODEL || "gpt-6-luna";
    const payload = {
      model,
      messages: [
        { role: "developer", content: SYSTEM },
        { role: "user", content: "CONTEXT (computed by the page at " + (body.asked_at || "unknown time") + "):\n" +
          JSON.stringify(body.context) + "\n\nQUESTION: " + question }
      ],
      max_completion_tokens: MAX_OUTPUT_TOKENS,
      store: false
    };
    if (env.REASONING_EFFORT) payload.reasoning_effort = env.REASONING_EFFORT;

    const callOpenAI = p => fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + env.OPENAI_API_KEY },
      body: JSON.stringify(p)
    });

    // Streaming mode (the page asks for it): forward the answer as it is written, one JSON object per line.
    if (body.stream === true) {
      payload.stream = true; payload.stream_options = { include_usage: true };
      let s;
      try {
        s = await callOpenAI(payload);
        if (s.status === 400 && payload.reasoning_effort) { delete payload.reasoning_effort; s = await callOpenAI(payload); }  // effort value not accepted: retry with the default
      } catch (e) { return json({ error: "AI service unreachable" }, 502, h); }
      if (!s.ok) { const e = await s.json().catch(() => ({})); return json({ error: "AI service error", status: s.status, detail: e?.error?.message?.slice(0, 300) }, 502, h); }
      const enc = new TextEncoder(), dec = new TextDecoder();
      let buf = "", usage = null, mdl = model, finish = null;
      const line = o => enc.encode(JSON.stringify(o) + "\n");
      const relay = new TransformStream({
        transform(chunk, ctl) {
          buf += dec.decode(chunk, { stream: true });
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (!l.startsWith("data:")) continue;
            const d = l.slice(5).trim(); if (d === "[DONE]") continue;
            let e; try { e = JSON.parse(d); } catch { continue; }
            if (e.model) mdl = e.model;
            if (e.usage) usage = e.usage;
            const c = e.choices?.[0];
            if (c?.finish_reason) finish = c.finish_reason;
            if (c?.delta?.content) ctl.enqueue(line({ delta: c.delta.content }));
          }
        },
        flush(ctl) {
          const u = usage || {};
          ctl.enqueue(line({ done: true, model: mdl, finish_reason: finish,
            usage: { input_tokens: u.prompt_tokens || 0, output_tokens: u.completion_tokens || 0, reasoning_tokens: u.completion_tokens_details?.reasoning_tokens || 0 } }));
        }
      });
      return new Response(s.body.pipeThrough(relay), { status: 200, headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", ...h } });
    }

    let r, j;
    try {
      r = await callOpenAI(payload);
      if (r.status === 400 && payload.reasoning_effort) { delete payload.reasoning_effort; r = await callOpenAI(payload); }
      j = await r.json();
    } catch (e) { return json({ error: "AI service unreachable" }, 502, h); }
    if (!r.ok) return json({ error: "AI service error", status: r.status, detail: j?.error?.message?.slice(0, 300) }, 502, h);

    const choice = j?.choices?.[0] || {};
    const answer = (choice.message?.content || "").trim();
    const u = j.usage || {};
    const usage = { input_tokens: u.prompt_tokens || 0, output_tokens: u.completion_tokens || 0,
                    reasoning_tokens: u.completion_tokens_details?.reasoning_tokens || 0 };
    return json({
      answer: answer || (choice.finish_reason === "length" ? "(answer cut off: output limit reached)" : "(no answer returned)"),
      model: j.model || model, usage
    }, 200, h);
  }
};
