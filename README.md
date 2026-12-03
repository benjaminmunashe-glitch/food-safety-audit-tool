# Weekly Food-Safety Audit Planner

Live decision-support tool for the NCI 9BDAIB Final Project (DataStory case study).

**Decision:** which outlets of a typical quick-service chain in NYC get this week's limited internal food-safety audits. The outlets and Sheet values are fictional.

## How it works
1. At each question, the page reads three things:
   - the Google Sheet (published CSV)
   - live weather from Open-Meteo
   - live NYC 311 food-poisoning complaints
2. `policy.js` applies the Decision Policy (`data/decision_policy.md`) to every row, using the stored big-data summary (`data/segment_summary.csv`, `data/policy_parameters.json`). **Code computes.**
3. The computed result and the policy go to a Cloudflare Worker (`worker/worker.js`). The Worker holds the OpenAI API key as an encrypted secret and asks GPT-6 Luna to explain the result. **The brain explains.**
4. No API key is stored in this repository or in the page.

## Sources
- NYC DOHMH Restaurant Inspection Results (NYC Open Data, `43nn-pn8j`). The summary was computed once from a frozen download of 2 Dec 2026.
- NYC 311 Service Requests (NYC Open Data, `erm2-nwe9`).
- Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0).

AI can make mistakes; a person makes the final decision.
