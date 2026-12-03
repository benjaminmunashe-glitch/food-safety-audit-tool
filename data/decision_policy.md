# Decision Policy: Weekly Internal Food-Safety Audit Schedule
*A typical quick-service chain with NYC outlets (outlets and Sheet values are fictional). Version 1, 2 Dec 2026. The thresholds come from `analysis/01_inspection_analysis.ipynb` and are stored in `data/summary/policy_parameters.json`.*

**1. Who decides, and by when.** The **Food Safety & Quality Lead** approves or amends the week's audit schedule **by 10:00 (New York time) each Monday**. The tool only recommends. A person makes the final decision and records it in the Sheet (`last_internal_audit`) once an audit is done. If P1 demand exceeds capacity (rule 5), the **Head of Operations** decides on extra capacity by Monday 17:00.

**2. The numbers that count.** Each outlet's **risk index** = segment fail rate × heat factor × history factor.
- **Segment fail rate:** the `adj_rate` for the outlet's `segment_key` in the stored summary. This is the share of NYC Cycle Initial inspections (2023–2026) in that borough × cuisine scoring 14 or more. Segments with fewer than 30 inspections are shrunk toward the citywide rate for their cuisine.
- **History factor:** ×1.325 if the outlet's last city inspection scored 14 or more; ×0.735 if it scored below 14; ×1.0 if it has no city history. (A failed inspection is followed by another failure 52.8% of the time, against 29.3% after a pass.)
- **Heat factor:** set by the live weather (rule 3).

The levels use thresholds taken from the distribution of 168 NYC borough × cuisine segments, each with at least 30 inspections:

| Level | Risk index | Recommendation |
|---|---|---|
| **P1** | ≥ 0.488 (75th percentile) | Audit this week |
| **P2** | ≥ 0.419 (median) | Audit if capacity allows |
| **P3** | < 0.419 | Routine: next cycle |

**3. How the live source changes the advice.** At each question the tool reads Open-Meteo and takes the **mean daily maximum for today and the previous two days** (NYC). It then applies the matching heat factor, taken from the data:

| 3-day mean high | ≤10°C | 10–20°C | 20–25°C | 25–28°C | >28°C |
|---|---|---|---|---|---|
| Heat factor | 0.928 | 0.985 | 1.004 | 1.028 | 1.092 |
| Temperature-control violation rate | 35.3% | 37.9% | 38.6% | 40.4% | 44.2% |

The 3-day mean high is (oldest day + middle day + today) ÷ 3, rounded to 0.1 °C, then placed in a band. Each band includes its upper edge, so exactly 10.0 °C is in ≤10 °C. The analysis uses exactly the same arithmetic, so a historical day and a live day are banded identically.

On days above 28°C the tool also tells the auditor to check hot-holding, cold-holding and cooling logs first. Separately, the tool reads **NYC 311 food-poisoning complaints** for each outlet's ZIP code over the last 7 days. One or more complaints adds an **"investigate"** flag. That flag does **not** change the level or the allocation, because complaint spikes did not predict inspection failures (40.1% vs 39.8%). That test used rolling 7-day borough counts over 1 Jan 2023 to 30 Nov 2026 (1,430 days, about 204 weeks) from the 311 history downloaded on 2 Dec 2026. The page shows the date of the newest complaint it read. The heat bands come from joining the Open-Meteo historical archive to every inspection date. Within summer months alone, days ≥30°C still had more temperature violations (46.0% vs 41.2%), so this is a temperature effect, not just a month effect.

**4. Rehearsal columns and notes.**
- `override_temp_c`, if filled, replaces the live 3-day mean high **for that row only**.
- `override_audit_hours`, if filled, replaces `audit_hours` **for that row only**.
- Both columns stay empty in normal use, and the tool shows **"REHEARSAL"** whenever either is used.
- Notes are applied by their prefix:
  - **`HOLD:`** excludes the outlet this week (e.g. closed). The outlet is still shown, with its reason.
  - **`ESCALATE:`** raises the outlet one level (P3→P2, P2→P1).
  - Any other note is shown to the decision-maker but does not change the result.

**5. The limited resource.** One auditor, **16 audit hours a week**. Each outlet needs `audit_hours`. Capacity is fixed: hot weather changes the *ranking*, never the number of hours.
- Outlets are allocated in this order: P1 first, then P2, highest risk index first. **Tie-break:** most days since the last internal audit, then `outlet_id` alphabetically.
- An outlet is scheduled only if its hours fit in what remains. P3 outlets are never scheduled ahead of a P1 or P2.
- **A P1 outlet that does not fit is escalated** to the Head of Operations (rule 1). A P2 that does not fit is deferred to next week.

**6. What is not covered, and where it goes.**
- Out of scope:
  - outlets outside NYC
  - cuisines or segments not in the summary
  - legal disputes with the Health Department, and customer illness claims → **Legal / Customer Care**
  - staff performance → **HR**
  - real named restaurants
  - forecasting a specific outlet's city grade
- The tool says it cannot answer and names where the question goes.
- **If a live source is down:** weather → heat factor 1.0 and the tool says so; 311 → no flags, and the tool says so. If the Sheet or the summary cannot be read, the tool gives **no recommendation**.
