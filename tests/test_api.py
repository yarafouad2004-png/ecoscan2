"""Run: python -m unittest discover tests"""
import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "api"))
import index

SHAMPOO = ("Aqua, Sodium Laureth Sulfate, Cocamidopropyl Betaine, Dimethicone, Glycerin, Sodium Chloride, Disodium EDTA, "
           "Citric Acid, Phenoxyethanol, Methylisothiazolinone, Parfum, Polyquaternium-10")

class Api(unittest.TestCase):
    def setUp(self):
        os.environ.pop("ANTHROPIC_API_KEY", None)
        self.c = index.app.test_client()

    def run_(self, text, category, packaging=None):
        r = self.c.post("/api/analyze", json={"text": text, "category": category, "packaging": packaging})
        self.assertEqual(r.status_code, 200, r.json)
        return r.json

    def test_personal_care(self):
        r = self.run_(SHAMPOO, "Personal care")
        self.assertIsNotNone(r["overall"])
        self.assertEqual((r["matched"], r["total"], r["verified"], r["assessable"]), (12, 12, 9, 11))

    def test_cleaning(self):
        r = self.run_("Water, Linear Alkylbenzene Sulfonate, Sodium Carbonate, Sodium Percarbonate, Zeolite, Benzisothiazolinone, Citric Acid", "Household cleaning")
        self.assertIsNotNone(r["overall"])

    def test_beverage_has_no_overall_score(self):
        r = self.run_("Carbonated Water, Sugar, Glucose, Citric Acid, Taurine, Sodium Citrate, Caffeine", "Beverage", "metal")
        self.assertEqual(r["matched"], 7)
        self.assertIsNone(r["overall"])

    def test_food_does_not_use_personal_care_data(self):
        r = self.run_("Sodium Laureth Sulfate, Dimethicone, Parfum", "Food")
        self.assertEqual(r["matched"], 0)

    def test_no_prefix_false_matches(self):
        for text in ("sodium", "polyethylene glycol", "sodium benzoate solution"):
            self.assertEqual(self.run_(text, "Personal care")["matched"], 0, text)

    def test_ocr_errors_suggested_not_applied(self):
        r = self.c.post("/api/check", json={"text": "Carbonated Wailer, Tawine, Clic Acid", "category": "Beverage"}).json["items"]
        self.assertEqual([i["match"] for i in r], [None] * 3)
        for item, want in zip(r, ["Carbonated Water", "Taurine", "Citric Acid"]):
            self.assertIn(want, item["suggestions"])

    def test_unknown(self):
        r = self.run_("Zzzqqq extract, Foobarium", "Personal care", "glass")
        self.assertIsNone(r["overall"])
        self.assertEqual(r["confidence"], 0)
        self.assertEqual({c["score"] for c in r["categories"].values()}, {None})

    def test_incomplete_data(self):
        r = self.run_("Glycerin, Citric Acid, Polyquaternium-10, Panthenol, Tocopherol, Triclosan, Cetyl Alcohol", "Personal care")
        self.assertIsNone(r["overall"])

    def test_packaging_never_scored(self):
        for p in (None, "", "metal", "glass", "paper", "plastic", "bioplastic", "wood"):
            r = self.run_(SHAMPOO, "Personal care", p)
            self.assertNotIn("Packaging", r["categories"])
            self.assertNotIn("score", r["packaging"])

    def test_no_fake_alternatives(self):
        self.assertEqual(self.run_(SHAMPOO, "Personal care")["alternatives"], [])

    def test_bad_requests(self):
        for body in ({}, {"text": "water"}, {"text": 5, "category": "Food"}, [1]):
            self.assertEqual(self.c.post("/api/analyze", json=body).status_code, 400, body)

    def test_brackets_and_decimal_commas(self):
        r = self.run_("Ingredients: Aqua/Water/Eau; Sodium Bicarbonate (Baking Soda), 1,2-Hexanediol", "Food")
        self.assertEqual((r["matched"], r["total"]), (2, 3))

if __name__ == "__main__":
    unittest.main()
