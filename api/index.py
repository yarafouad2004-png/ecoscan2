"""EcoScan API (Vercel Python function). OCR runs in the browser (Tesseract.js); this service matches ingredient text
against a structured database and computes a transparent score."""
import json, os, re, sqlite3
from pathlib import Path
import requests
from flask import Flask, jsonify, request
from flask_cors import CORS

BASE = Path(__file__).parent
DB = os.environ.get("DB_PATH", "/tmp/ecoscan.db")
SCHEMA = """
CREATE TABLE IF NOT EXISTS ingredients(id INTEGER PRIMARY KEY, inci TEXT UNIQUE, func TEXT, water TEXT, biodeg TEXT, tox TEXT, note TEXT, source TEXT);
CREATE TABLE IF NOT EXISTS aliases(alias TEXT PRIMARY KEY, ingredient_id INTEGER REFERENCES ingredients(id));
CREATE TABLE IF NOT EXISTS scans(id INTEGER PRIMARY KEY, created TEXT DEFAULT CURRENT_TIMESTAMP, product_name TEXT, matched INTEGER, total INTEGER, score INTEGER);
"""
app = Flask(__name__)
CORS(app, origins=os.environ.get("ALLOWED_ORIGIN", "*").split(","))
DATA = json.loads((BASE / "data" / "ingredients.json").read_text(encoding="utf-8"))

def db():
    c = sqlite3.connect(DB); c.row_factory = sqlite3.Row; return c

def init_db():
    c = db(); c.executescript(SCHEMA)
    for i in DATA["ingredients"]:
        c.execute("INSERT OR REPLACE INTO ingredients(inci,func,water,biodeg,tox,note,source) VALUES(?,?,?,?,?,?,?)",
                  (i["inci"], i["function"], i["water"], i["biodeg"], i["tox"], i["note"], i["source"]))
        iid = c.execute("SELECT id FROM ingredients WHERE inci=?", (i["inci"],)).fetchone()[0]
        for a in [i["inci"]] + i["aliases"]:
            c.execute("INSERT OR REPLACE INTO aliases VALUES(?,?)", (a.lower(), iid))
    c.commit(); c.close()
init_db()

def parse(text):
    text = re.sub(r"(?i)^\s*(ingredients?|inci|composition)\s*[:\-]", "", text.strip())
    parts = re.split(r"[,;\n•·]+", text)
    out = []
    for p in parts:
        p = re.sub(r"[^\w\s\-/().]", "", p).strip(" .-").lower()
        p = re.sub(r"\s*\(.*?\)\s*", " ", p).strip()
        if 1 < len(p) < 60: out.append(p)
    return out

POINTS = {"low": 100, "yes": 100, "medium": 50, "partial": 50, "high": 0, "no": 0}
PACK = {"glass": 100, "metal": 100, "paper": 100, "bioplastic": 50, "plastic": 0}

def avg(v): return round(sum(v) / len(v)) if v else None

def analyze(text, packaging=None):
    c = db(); found, unknown, seen = [], [], set()
    for name in parse(text):
        r = c.execute("SELECT i.* FROM aliases a JOIN ingredients i ON i.id=a.ingredient_id WHERE a.alias=?", (name,)).fetchone()
        if r is None:  # tolerate OCR noise: single-edit-distance-ish fuzzy match via prefix
            r = c.execute("SELECT i.* FROM aliases a JOIN ingredients i ON i.id=a.ingredient_id WHERE length(a.alias)>5 AND (?1 LIKE a.alias||'%' OR a.alias LIKE ?1||'%') LIMIT 1", (name,)).fetchone() if len(name) > 5 else None
        if r is None: unknown.append(name)
        elif r["inci"] not in seen: seen.add(r["inci"]); found.append(dict(r))
    cats = {"water": [], "biodeg": [], "tox": []}
    for i in found:
        for k in cats:
            if i[k] in POINTS: cats[k].append(POINTS[i[k]])
    scores = {"Water pollution": avg(cats["water"]), "Biodegradability": avg(cats["biodeg"]),
              "Environmental toxicity": avg(cats["tox"]),
              "Packaging": PACK.get(packaging) if packaging else None}
    ing_known = [scores[k] for k in ("Water pollution", "Biodegradability", "Environmental toxicity") if scores[k] is not None]
    # No overall score unless at least one ingredient was actually matched (packaging alone is not an assessment).
    overall = avg(ing_known + ([scores["Packaging"]] if scores["Packaging"] is not None else [])) if ing_known else None
    total = len(found) + len(unknown)
    conf = round(100 * len(found) / total) if total else 0
    rating = None if overall is None else ("Eco-friendly" if overall >= 70 else "Moderate impact" if overall >= 40 else "High environmental impact")
    c.execute("INSERT INTO scans(product_name,matched,total,score) VALUES(?,?,?,?)", ("", len(found), total, overall)); c.commit(); c.close()
    return {"ingredients": found, "unmatched": unknown, "scores": scores, "overall": overall, "rating": rating,
            "confidence": conf, "matched": len(found), "total": total,
            "method": "Each matched ingredient is rated low/medium/high on water risk, biodegradability and toxicity "
                      "(100/50/0 points). Category score = average of ingredients with known data; overall = average of "
                      "known categories. 'Unknown' values are excluded, never guessed. Packaging counts only if you select it."}

def ai_summary(result):
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key or not result["ingredients"]: return None
    try:
        r = requests.post("https://api.anthropic.com/v1/messages", timeout=25,
            headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
            json={"model": os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-4-5"), "max_tokens": 300,
                  "messages": [{"role": "user", "content": "Write 3 plain sentences summarising the environmental profile of a product with these matched ingredients. Use ONLY these facts, add no new claims:\n" +
                  json.dumps([{k: i[k] for k in ("inci", "water", "biodeg", "tox", "note")} for i in result["ingredients"]])}]})
        return r.json()["content"][0]["text"]
    except Exception:
        return None

@app.get("/api/health")
def health(): return jsonify(status="ok")

@app.post("/api/analyze")
def api_analyze():
    d = request.get_json(silent=True) or {}
    text = (d.get("text") or "").strip()
    if len(text) < 3: return jsonify(error="Enter or scan an ingredient list first."), 400
    res = analyze(text[:5000], d.get("packaging"))
    res["ai_summary"] = ai_summary(res)
    res["alternatives"] = DATA["alternatives"] if res["overall"] is not None and res["overall"] < 70 else []
    res["demo"] = bool(d.get("demo"))
    return jsonify(res)

if __name__ == "__main__":
    app.run(debug=True, port=5000)
