# EcoScan
- `public/` static frontend, `api/index.py` Flask API (Vercel Python function), `api/data/ingredients.json` ingredient reference data.
- Deploy: import this repo into Vercel (Framework: Other, Root Directory: ./). Optional env var: ANTHROPIC_API_KEY.
- Local test: `pip install -r requirements.txt && python api/index.py`
- QR: `pip install qrcode[pil]` then `python make_qr.py https://YOUR-SITE.vercel.app`
