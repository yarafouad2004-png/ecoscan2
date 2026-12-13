# EcoScan
- `public/` static frontend, `api/index.py` Flask API (Vercel Python function), `api/data/ingredients.json` ingredient reference data.
- Deploy: import this repo into Vercel (Framework: Other, Root Directory: ./). Optional env var: ANTHROPIC_API_KEY.
- Local test: `pip install -r requirements.txt && python api/index.py` (API only; `vercel dev` serves site and API together)
- Tests: `python -m unittest discover tests`
- QR: `pip install qrcode[pil]` then `python make_qr.py https://YOUR-SITE.vercel.app`

## Ingredient data
Each entry has names, aliases, category, function, domains (`personal`, `cleaning`, `food`), ratings, sources, confidence and `status`.
Only `verified` entries are scored. To add one, give it a real source; without a source keep `status: needs_verification` and `unknown` ratings.
`domains` decides which product categories can match it. Scoring rules are listed in `METHOD` in `api/index.py`.

## Limits
- Ratings are indicative: no ingredient amounts, no life-cycle assessment. Food and drinks get no overall score.
- DID list values were transcribed with an automated reader; spot-check them against the PDF before citing them.
- Packaging figures are US 2018 recycling rates and may not reflect your country.
