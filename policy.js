/* Decision Policy engine: "code computes, the brain explains".
   Pure functions, shared by index.html (browser) and the parity test (Node).
   Mirrors analysis/policy_reference.py and docs/decision_policy.md. */
(function (root) {
  "use strict";
  const CAPACITY_HOURS = 16;
  const LEVEL_TEXT = { 1: "P1 Audit this week", 2: "P2 Audit if capacity allows", 3: "P3 Routine (next cycle)" };

  // Minimal RFC-4180 CSV parser (handles quotes, commas and newlines inside quotes)
  function parseCSV(text) {
    const rows = []; let row = [], f = "", q = false;
    text = text.replace(/^﻿/, "");
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === ",") { row.push(f); f = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
      else f += c;
    }
    if (f !== "" || row.length) { row.push(f); rows.push(row); }
    const head = rows.shift().map(h => h.trim());
    return rows.filter(r => r.some(v => v.trim() !== "")).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
  }

  const num = v => (v === undefined || v === null || String(v).trim() === "" ? null : Number(v));
  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

  function heatFactor(t3, params) {
    const edges = params.heat_band_edges_t3, names = Object.keys(params.heat_bands_t3_celsius);
    const i = edges.filter(e => t3 > e).length;
    return { band: names[i], factor: params.heat_bands_t3_celsius[names[i]].fail_factor };
  }

  /* sheet: array of row objects; seg: {segment_key: row}; params: policy_parameters.json;
     live: {t3: number|null, c311: {zip: count}|null}; today: "YYYY-MM-DD" */
  function decide(sheet, seg, params, live, today) {
    const th = params.tier_thresholds_adj_rate, hf = params.history_factor_vs_city;
    const rows = sheet.map(r => {
      const notes = (r.notes || "").trim(), s = seg[r.segment_key];
      const base = { outlet_id: r.outlet_id, outlet_name: r.outlet_name, segment_key: r.segment_key, notes };
      if (!s) return { ...base, level: null, decision: "OUT OF SCOPE: segment not in the stored summary (refer to the Food Safety Lead)" };
      const tOverride = num(r.override_temp_c), hOverride = num(r.override_audit_hours);
      const t3 = tOverride !== null ? tOverride : live.t3;
      const heat = t3 === null ? { band: "unavailable", factor: 1.0 } : heatFactor(t3, params);
      const score = num(r.last_city_score);
      const hist = score === null ? { name: "no city history", f: 1.0 }
        : score >= 14 ? { name: "last city inspection failed (score " + score + ")", f: hf.last_inspection_failed }
        : { name: "last city inspection passed (score " + score + ")", f: hf.last_inspection_passed };
      const risk = Number(s.adj_rate) * heat.factor * hist.f;
      let level = risk >= th.high_from_P75 ? 1 : risk >= th.medium_from_P50 ? 2 : 3;
      const baseLevel = level, tags = [];
      if (/^ESCALATE:/i.test(notes)) { level = Math.max(1, level - 1); tags.push("ESCALATE note: raised one level"); }
      const hold = /^HOLD:/i.test(notes);
      if (hold) tags.push("HOLD note: excluded this week");
      const zip = String(r.zipcode || "").slice(0, 5);
      return { ...base, segment_rate: Number(s.adj_rate), segment_n: Number(s.n), t3, t3_source: tOverride !== null ? "REHEARSAL override_temp_c" : "live Open-Meteo",
        heat_band: heat.band, heat_factor: heat.factor, history: hist.name, history_factor: hist.f, risk, base_level: baseLevel, level,
        hours: hOverride !== null ? hOverride : num(r.audit_hours), hours_source: hOverride !== null ? "REHEARSAL override_audit_hours" : "Sheet audit_hours",
        hold, tags, zip, complaints_311_7d: live.c311 ? (live.c311[zip] || 0) : null,
        days_since_audit: r.last_internal_audit ? daysBetween(r.last_internal_audit, today) : null };
    });
    const queue = rows.filter(r => r.level !== null && !r.hold).sort((a, b) =>
      a.level - b.level || b.risk - a.risk || (b.days_since_audit ?? 0) - (a.days_since_audit ?? 0) || a.outlet_id.localeCompare(b.outlet_id));
    let used = 0, order = 0;
    for (const r of queue) {
      r.queue_position = ++order;
      if (r.level <= 2 && used + r.hours <= CAPACITY_HOURS) { used += r.hours; r.decision = "SCHEDULED"; }
      else if (r.level === 1) r.decision = "NOT SCHEDULED: capacity short, escalate to Head of Operations";
      else if (r.level === 2) r.decision = "DEFERRED: no capacity left";
      else r.decision = "NOT THIS WEEK (P3)";
    }
    rows.forEach(r => { if (r.hold) r.decision = "HOLD: excluded this week (notes)"; });
    rows.forEach(r => { if (r.level) r.level_text = LEVEL_TEXT[r.level]; r.investigate = r.complaints_311_7d > 0; });
    const rehearsal = sheet.some(r => num(r.override_temp_c) !== null || num(r.override_audit_hours) !== null);
    return { rows, capacity_hours: CAPACITY_HOURS, hours_used: used, rehearsal };
  }

  const api = { parseCSV, decide, heatFactor, CAPACITY_HOURS, LEVEL_TEXT };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.AuditPolicy = api;
})(this);
