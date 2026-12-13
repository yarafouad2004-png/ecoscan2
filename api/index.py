"""EcoScan API (Vercel Python function). OCR runs in the browser (Tesseract.js); this service matches ingredient text
against the reference data in data/ingredients.json and reports only what that data supports."""
import json, os, re
from difflib import SequenceMatcher
from pathlib import Path
import requests
from flask import Flask, jsonify, request
from flask_cors import CORS

BASE = Path(__file__).parent
app = Flask(__name__)
CORS(app, origins=os.environ.get("ALLOWED_ORIGIN", "*").split(","))
DATA = json.loads((BASE / "data" / "ingredients.json").read_text(encoding="utf-8"))

# category chosen by the user -> which part of the database may be searched
DOMAINS = {"Personal care": {"personal"}, "Household cleaning": {"cleaning"}, "Food": {"food"},
           "Beverage": {"food"}, "Snack": {"food"}, "Other": {"personal", "cleaning", "food"}}
SCORABLE = {"Personal care", "Household cleaning"}
WATER_NAMES = {"Aqua", "Carbonated Water"}
POINTS = {"low": 100, "yes": 100, "medium": 50, "partial": 50, "high": 0, "no": 0}
MIN_COUNT, MIN_SHARE = 3, 0.5

PACKAGING = {
    "plastic": "US recycling rate in 2018: 13.6% for plastic containers and packaging overall; 29.1% for PET bottles and jars.",
    "bioplastic": "Insufficient data. 'Bioplastic' can mean bio-based or compostable, and these behave differently at end of life.",
    "glass": "US recycling rate in 2018: 31.3% for glass containers.",
    "metal": "US recycling rate in 2018: 50.4% for aluminium drink cans; 73.8% for steel containers and packaging.",
    "paper": "US recycling rate in 2018: 80.9% for paper and cardboard containers and packaging.",
}
EPA = {"title": "US EPA, Containers and Packaging: Product-Specific Data (2018 figures)",
       "url": "https://www.epa.gov/facts-and-figures-about-materials-waste-and-recycling/containers-and-packaging-product-specific"}

METHOD = [
    "Ratings come from the EU Ecolabel ingredient list (DID list). The low/medium/high bands below are EcoScan's own simplification.",
    "Biodegradability: readily = 100 points, inherently (slowly) = 50, persistent = 0.",
    "Toxicity to water life (acute LC50/EC50): over 100 mg/L = low (100), 1 to 100 mg/L = medium (50), 1 mg/L or less = high (0).",
    "Water pollution (litres of water needed to dilute 1 g, allowing for breakdown): under 1,000 = low (100), 1,000 to 9,999 = medium (50), 10,000 or more = high (0). Phosphates are rated high because of eutrophication.",
    "A category gets a score only if at least 3 ingredients, and at least half of the non-water ingredients, have data for it. The overall score is the average of all three, for personal-care and cleaning products only.",
    "Water is not counted. Amounts of each ingredient are unknown, so every ingredient counts equally. Packaging is described but not scored.",
]

def norm(s):
    s = re.sub(r"[^\w\s\-/+]", " ", s.lower())
    return re.sub(r"\s+", " ", s).strip(" -/+")

def aliases_for(category):
    dom, index = DOMAINS[category], {}
    for i in DATA["ingredients"]:
        if dom & set(i["domains"]):
            for a in [i["name"]] + i["aliases"]:
                index[norm(a)] = i
    return index

def parse(text):
    text = re.sub(r"(?i)^\s*(ingredients?|inci|composition)\s*[:\-]", "", text.strip())
    parts, buf, depth = [], "", 0
    for k, ch in enumerate(text):
        if ch in "([{": depth += 1
        elif ch in ")]}": depth = max(0, depth - 1)
        number_comma = ch == "," and text[k-1:k].isdigit() and text[k+1:k+2].isdigit()
        if (ch in ";\n•·" or (ch == "," and depth == 0 and not number_comma)):
            parts.append(buf); buf, depth = "", 0
        else:
            buf += ch
    parts.append(buf)
    return [p.strip(" .:*") for p in parts if 1 < len(norm(p)) < 80]

def lookup(part, index):
    """Exact name or alias only. Also tries the text outside/inside brackets and slash-separated synonyms."""
    outside = re.sub(r"[\(\[\{].*?([\)\]\}]|$)", " ", part)
    inside = re.findall(r"[\(\[\{](.*?)[\)\]\}]", part)
    for cand in [part, outside, *outside.split("/"), *inside]:
        hit = index.get(norm(cand))
        if hit: return hit
    return None

def suggest(part, index):
    """Close spellings, for the user to confirm. Never applied automatically."""
    q = norm(re.sub(r"[\(\[\{].*?([\)\]\}]|$)", " ", part))
    if len(q) < 4: return []
    best = {}
    for alias, i in index.items():
        if len(alias) < 4: continue
        r = SequenceMatcher(None, q, alias).ratio()
        if r >= 0.72 and r > best.get(i["name"], 0): best[i["name"]] = r
    return [n for n, _ in sorted(best.items(), key=lambda x: -x[1])[:3]]

def check(text, category):
    index, out = aliases_for(category), []
    for p in parse(text):
        hit = lookup(p, index)
        out.append({"text": p, "match": hit["name"] if hit else None, "suggestions": [] if hit else suggest(p, index)})
    return out

def analyze(text, category, packaging=None):
    found, unknown, seen = [], [], set()
    for item in check(text, category):
        if item["match"] is None:
            unknown.append({"text": item["text"], "suggestions": item["suggestions"]})
        elif item["match"] not in seen:
            seen.add(item["match"])
            found.append(next(i for i in DATA["ingredients"] if i["name"] == item["match"]))
    total = len(found) + len(unknown)
    assessable = total - sum(i["name"] in WATER_NAMES for i in found)
    cats = {}
    for key, label in (("biodeg", "Biodegradability"), ("tox", "Environmental toxicity"), ("water", "Water pollution")):
        vals = [POINTS[i[key]] for i in found
                if i["status"] == "verified" and i["name"] not in WATER_NAMES and i[key] in POINTS]
        ok = len(vals) >= MIN_COUNT and len(vals) >= MIN_SHARE * assessable
        cats[label] = {"score": round(sum(vals) / len(vals)) if ok else None, "known": len(vals), "of": assessable}
    scores = [c["score"] for c in cats.values()]
    overall = round(sum(scores) / 3) if category in SCORABLE and None not in scores else None
    if overall is not None:
        reason = None
    elif category in {"Food", "Beverage", "Snack"}:
        reason = ("No overall score for food and drinks. Most of their environmental impact comes from farming, processing, "
                  "transport and packaging, which an ingredient list cannot measure.")
    elif category == "Other":
        reason = "No overall score for the 'Other' category. Choose Personal care or Household cleaning if one applies."
    else:
        reason = "Not enough verified data for an overall score."
    verified = sum(i["status"] == "verified" for i in found if i["name"] not in WATER_NAMES)
    rating = None if overall is None else ("Lower concern" if overall >= 70 else "Moderate concern" if overall >= 40 else "Higher concern")
    concerns = [i["name"] for i in found if i["status"] == "verified" and (i["water"] == "high" or i["tox"] == "high" or i["biodeg"] == "no")]
    return {"category": category, "ingredients": found, "unmatched": unknown, "categories": cats, "overall": overall,
            "rating": rating, "reason": reason, "concerns": concerns, "matched": total - len(unknown), "total": total,
            "verified": verified, "assessable": assessable,
            "confidence": round(100 * verified / assessable) if assessable else 0,
            "packaging": {"material": packaging, "text": PACKAGING.get(packaging), "source": EPA if packaging in PACKAGING and packaging != "bioplastic" else None},
            "method": METHOD}

def suggestions_for(result):
    """General tips only. There is no verified product list yet."""
    tips = []
    if result["packaging"]["material"] == "plastic":
        tips.append("Look for a refill, a larger pack or a solid version to cut plastic per use.")
    elif result["packaging"]["material"]:
        tips.append("Empty the pack and put it in the recycling stream your local service accepts.")
    if result["concerns"]:
        tips.append("Compare labels and prefer a product without: " + ", ".join(result["concerns"]) + ".")
    if result["category"] in SCORABLE:
        tips.append("Look for a named, third-party ecolabel such as the EU Ecolabel.")
    return tips

def ai_summary(result):
    key = os.environ.get("ANTHROPIC_API_KEY")
    facts = [{k: i[k] for k in ("name", "water", "biodeg", "tox", "impact")} for i in result["ingredients"] if i["status"] == "verified"]
    if not key or not facts: return None
    try:
        r = requests.post("https://api.anthropic.com/v1/messages", timeout=25,
            headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
            json={"model": os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-4-5"), "max_tokens": 300,
                  "messages": [{"role": "user", "content": "Write 3 plain sentences summarising what is known about these ingredients of one product. Use ONLY these facts, add no new claims:\n" + json.dumps(facts)}]})
        return r.json()["content"][0]["text"]
    except Exception:
        return None

def read_request():
    d = request.get_json(silent=True)
    d = d if isinstance(d, dict) else {}
    text = d.get("text") if isinstance(d.get("text"), str) else ""
    category = d.get("category") if d.get("category") in DOMAINS else None
    return d, text.strip()[:5000], category

@app.get("/api/health")
def health(): return jsonify(status="ok")

@app.post("/api/check")
def api_check():
    _, text, category = read_request()
    if not category: return jsonify(error="Choose a product category first."), 400
    return jsonify(items=check(text, category))

@app.post("/api/analyze")
def api_analyze():
    d, text, category = read_request()
    if len(text) < 3: return jsonify(error="Enter or scan an ingredient list first."), 400
    if not category: return jsonify(error="Choose a product category first."), 400
    packaging = d.get("packaging") if d.get("packaging") in PACKAGING else None
    res = analyze(text, category, packaging)
    res["ai_summary"] = ai_summary(res)
    res["alternatives"] = []  # only verified products may be listed here
    res["tips"] = suggestions_for(res)
    res["demo"] = bool(d.get("demo"))
    return jsonify(res)

if __name__ == "__main__":
    app.run(debug=True, port=5000)
