const $ = id => document.getElementById(id);
const API = (window.ECOSCAN_API || "").replace(/\/$/, "");
let imgFile = null;

// floating leaves
const lv = document.querySelector(".leaves");
for (let i = 0; i < 12; i++) { const l = document.createElement("i"); l.className = "leaf";
  l.style.cssText = `left:${Math.random()*100}%;animation-duration:${14+Math.random()*14}s;animation-delay:${-Math.random()*20}s;transform:scale(${.6+Math.random()})`; lv.appendChild(l); }

// nav + QR (QR always encodes the URL the site is served from, i.e. the deployed address)
document.querySelector(".burger").onclick = e => { const n = document.querySelector(".nav nav"); e.target.setAttribute("aria-expanded", n.classList.toggle("open")); };
document.querySelectorAll(".nav nav a").forEach(a => a.onclick = () => document.querySelector(".nav nav").classList.remove("open"));
try { new QRCode($("qr"), { text: location.origin + location.pathname, width: 120, height: 120 }); } catch (e) {}

// image handling
let crop = null, dragStart = null;
const fr = $("frame"), box = $("cropbox");
const resetCrop = () => { crop = null; box.hidden = true; };
const setImg = f => { if (!f || !f.type.startsWith("image/")) return status("Choose an image file (JPG, PNG or WebP).", true);
  imgFile = f; resetCrop(); $("preview").src = URL.createObjectURL(f); $("preview").hidden = false; $("empty").hidden = true;
  $("rm").hidden = $("read").hidden = $("cropHint").hidden = false; fr.classList.add("hasimg");
  $("ings").value = ""; $("review").hidden = true; $("results").hidden = true; status(""); };
$("upl").onclick = () => $("file").click(); fr.onclick = () => !imgFile && $("file").click();
$("camBtn").onclick = () => $("cam").click();
$("file").onchange = $("cam").onchange = e => setImg(e.target.files[0]);
$("rm").onclick = () => { imgFile = null; resetCrop(); $("preview").hidden = true; $("empty").hidden = false;
  $("rm").hidden = $("read").hidden = $("cropHint").hidden = true; fr.classList.remove("hasimg"); $("file").value = $("cam").value = ""; };
["dragover","dragenter"].forEach(ev => fr.addEventListener(ev, e => { e.preventDefault(); fr.classList.add("drag"); }));
["dragleave","drop"].forEach(ev => fr.addEventListener(ev, e => { e.preventDefault(); fr.classList.remove("drag"); }));
fr.addEventListener("drop", e => setImg(e.dataTransfer.files[0]));

// drag on the preview to choose the area to read
const point = e => { const r = fr.getBoundingClientRect(); return { x: Math.max(0, Math.min(r.width, e.clientX - r.left)), y: Math.max(0, Math.min(r.height, e.clientY - r.top)) }; };
fr.addEventListener("pointerdown", e => { if (!imgFile) return; e.preventDefault(); fr.setPointerCapture(e.pointerId); dragStart = point(e); resetCrop(); });
fr.addEventListener("pointermove", e => { if (!dragStart) return; const p = point(e);
  crop = { x: Math.min(p.x, dragStart.x), y: Math.min(p.y, dragStart.y), w: Math.abs(p.x - dragStart.x), h: Math.abs(p.y - dragStart.y) };
  box.hidden = false; box.style.cssText = `left:${crop.x}px;top:${crop.y}px;width:${crop.w}px;height:${crop.h}px`; });
fr.addEventListener("pointerup", () => { dragStart = null; if (crop && (crop.w < 20 || crop.h < 20)) resetCrop(); });
fr.addEventListener("pointercancel", () => { dragStart = null; });

// selected area in image pixels (the preview uses object-fit: contain)
function cropPixels(bmp) {
  if (!crop) return { x: 0, y: 0, w: bmp.width, h: bmp.height };
  const r = fr.getBoundingClientRect(), k = Math.min(r.width / bmp.width, r.height / bmp.height);
  const ox = (r.width - bmp.width * k) / 2, oy = (r.height - bmp.height * k) / 2;
  const x = Math.max(0, (crop.x - ox) / k), y = Math.max(0, (crop.y - oy) / k);
  const w = Math.min(bmp.width - x, (crop.x + crop.w - ox) / k - x), h = Math.min(bmp.height - y, (crop.y + crop.h - oy) / k - y);
  return w > 10 && h > 10 ? { x, y, w, h } : { x: 0, y: 0, w: bmp.width, h: bmp.height };
}

function status(msg, err, busy) { const s = $("status"); s.className = "status" + (err ? " err" : ""); s.innerHTML = (busy ? '<span class="spin"></span>' : "") + msg; }

// Crop, resize, grayscale, stretch contrast and turn light-on-dark labels into dark-on-light.
async function prep(file, invert) {
  const bmp = await createImageBitmap(file), a = cropPixels(bmp);
  const scale = Math.min(4, 2200 / a.w, 3000 / a.h);
  const c = document.createElement("canvas"); c.width = Math.round(a.w * scale); c.height = Math.round(a.h * scale);
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = "high"; g.drawImage(bmp, a.x, a.y, a.w, a.h, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height), px = d.data, hist = new Array(256).fill(0), n = c.width * c.height;
  for (let i = 0; i < px.length; i += 4) { const v = Math.round(.3 * px[i] + .59 * px[i + 1] + .11 * px[i + 2]); px[i] = v; hist[v]++; }
  const pct = p => { let sum = 0; for (let v = 0; v < 256; v++) { sum += hist[v]; if (sum >= n * p) return v; } return 255; };
  const lo = pct(.01), r = Math.max(1, pct(.99) - lo);
  for (let i = 0; i < px.length; i += 4) { let v = Math.max(0, Math.min(255, (px[i] - lo) * 255 / r)); if (invert) v = 255 - v; px[i] = px[i + 1] = px[i + 2] = v; }
  g.putImageData(d, 0, 0); return c;
}
let shaky = new Set(); // words the OCR itself was unsure about
const key = w => w.toLowerCase().replace(/[^a-z0-9]/g, "");
async function ocr() {
  status("Reading the label… first run downloads the OCR model.", false, true);
  // Labels mix dark-on-light and light-on-dark text, so try the normal image first and the inverted one if needed.
  const heading = /ingr[a-z]{3,7}\s*[:\-]?(.*)/i;
  let best = null;
  for (const invert of [false, true]) {
    const { data } = await Tesseract.recognize(await prep(imgFile, invert), "eng");
    const t = data.text.replace(/-\n/g, "").replace(/\n+/g, " ").trim(), m = t.match(heading);
    const found = { data, text: m ? m[1] : t, heading: !!m, rank: (m ? 1000 : 0) + (t.length > 10 ? data.confidence : 0) };
    if (!best || found.rank > best.rank) best = found;
    if (m && data.confidence >= 75) break;
  }
  shaky = new Set((best.data.words || []).filter(w => w.confidence < 75).map(w => key(w.text)).filter(w => w.length > 2));
  // cut off the text that follows the list, only when we know where the list starts
  const text = best.heading ? best.text.split(/\b(?:nutrition facts|directions|warnings?|distributed by|manufactured|contains:|allergen)\b/i)[0] : best.text;
  return { text: text.trim(), heading: best.heading };
}

async function post(path, body) {
  let r; try { r = await fetch(API + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  catch { throw new Error("Can't reach the EcoScan server. Check your connection and try again."); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "The server could not complete the request."); return j;
}

// show uncertain words and suggested spellings; nothing changes until the user clicks
let reviewRun = 0;
async function review() {
  const run = ++reviewRun, el = $("review"), text = $("ings").value.trim(), category = $("pcat").value;
  if (!text || !category) { el.hidden = true; return; }
  const { items } = await post("/api/check", { text, category });
  if (run !== reviewRun) return;
  const unsure = it => (it.text.split(/\s+/).some(w => shaky.has(key(w))));
  const doubt = items.filter(it => !it.match || unsure(it));
  el.hidden = false;
  el.innerHTML = `<b>Check the list: ${items.filter(i => i.match).length} of ${items.length} names recognised.</b>` + doubt.map(it =>
    `<div class="doubt"><mark>${esc(it.text)}</mark> ` + (it.match ? "<small>blurry in the photo, please compare with the label</small>" :
      it.suggestions.length ? "Did you mean " + it.suggestions.map(s => `<button type="button" class="fix" data-from="${esc(it.text)}" data-to="${esc(s)}">${esc(s)}</button>`).join(" ") + "?" :
      "<small>not recognised: edit it above if it is misspelled</small>") + "</div>").join("");
}
$("review").onclick = e => { const b = e.target.closest(".fix"); if (!b) return;
  $("ings").value = $("ings").value.replace(b.dataset.from, () => b.dataset.to); $("results").hidden = true; review().catch(x => status(x.message, true)); };
let timer; $("ings").oninput = () => { clearTimeout(timer); $("results").hidden = true; timer = setTimeout(() => review().catch(() => {}), 500); };
$("pcat").onchange = () => { $("results").hidden = true; review().catch(() => {}); };

async function readPhoto() {
  const { text, heading } = await ocr();
  if (text.length < 10) throw new Error("Couldn\u2019t read an ingredient list in this photo. Drag to select only the ingredients, use a sharper photo, or type them.");
  $("ings").value = text;
  await review();
  status((heading ? "" : "No \u201cIngredients\u201d heading was found, so check that this really is the ingredient list. ") +
    ($("pcat").value ? "Check and correct the text, then press Analyze product." : "Choose a category, check the text, then press Analyze product."));
}

async function run(task) {
  $("go").disabled = $("demo").disabled = $("read").disabled = true;
  try { await task(); } catch (e) { status(e.message, true); }
  $("go").disabled = $("demo").disabled = $("read").disabled = false;
}
async function analyze(demo) {
  if (demo) { shaky = new Set(); $("ings").value = DEMO.text; $("pname").value = DEMO.name; $("pbrand").value = "Demo brand"; $("pcat").value = "Personal care"; $("ppack").value = "plastic"; await review(); }
  const text = $("ings").value.trim();
  if (!text && imgFile) return readPhoto(); // the user confirms the text before analysis
  if (!text) throw new Error("Add a photo or type the ingredients first.");
  if (!$("pcat").value) throw new Error("Choose a product category first.");
  status("Analyzing ingredients…", false, true);
  const j = await post("/api/analyze", { text, category: $("pcat").value, packaging: $("ppack").value || null, demo });
  render(j, demo); status("");
}
$("read").onclick = () => run(readPhoto);
$("go").onclick = () => run(() => analyze(false)); $("demo").onclick = () => run(() => analyze(true));

const DEMO = { name: "Herbal Care Shampoo (demo)", text: "Aqua, Sodium Laureth Sulfate, Cocamidopropyl Betaine, Dimethicone, Glycerin, Sodium Chloride, Disodium EDTA, Citric Acid, Phenoxyethanol, Methylisothiazolinone, Parfum, Polyquaternium-10" };
const color = v => v >= 70 ? "#a8c96b" : v >= 40 ? "#f2c94c" : "#f08a6b";
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const WORDS = { unknown: "Not assessed" };
const tag = v => `<span class="tag t-${v}">${WORDS[v] || v}</span>`;
const list = a => a.map(x => `<li>${x}</li>`).join("");
const link = s => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>${s.detail ? ", " + esc(s.detail) : ""}`;

function render(j, demo) {
  $("results").hidden = false;
  $("banner").hidden = !demo; $("banner").textContent = "Demo: this is an invented sample product. The ingredient ratings are the same reference data used for real scans.";
  $("product").innerHTML = `<h3>${esc($("pname").value.trim() || "Unnamed product")}</h3><p>${esc($("pbrand").value.trim() || "Brand not given")} · ${esc(j.category)}</p>`;
  const o = j.overall;
  $("ring").innerHTML = o === null ? "" : `<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="12"/><circle cx="60" cy="60" r="52" fill="none" stroke="${color(o)}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${3.267*o} 327" transform="rotate(-90 60 60)"/><text x="60" y="66" text-anchor="middle" font-family="Fraunces" font-size="30" font-weight="800" fill="#f3ead2">${o}</text><text x="60" y="84" text-anchor="middle" font-size="10" fill="#f3ead2">out of 100</text></svg>`;
  $("rating").textContent = j.rating || "Overall score: Not assessed";
  $("conf").innerHTML = (j.reason ? esc(j.reason) + "<br><br>" : "") +
    `<b>${j.matched}</b> ingredient(s) recognised, <b>${j.unmatched.length}</b> not identified.<br>Data confidence <b>${j.confidence}%</b>: ${j.verified} of ${j.assessable} non-water ingredients have sourced information.`;
  const bars = Object.entries(j.categories).map(([k, c]) => `<div class="bar"><div><span>${k}</span><span>${c.score === null ? "Not assessed" : c.score + "/100"}</span></div><div class="track">${c.score === null ? "" : `<div class="fill" style="width:${c.score}%;background:${color(c.score)}"></div>`}</div><small>Data for ${c.known} of ${c.of} non-water ingredients</small></div>`).join("");
  const p = j.packaging;
  $("cats").innerHTML = bars + `<div class="bar"><div><span>Packaging sustainability</span><span>Not scored</span></div><small>${p.text ? esc(p.text) : "Not assessed: no packaging material selected."}${p.source ? " Source: " + link(p.source) : ""}</small></div>`;
  $("method").innerHTML = list(j.method.map(esc));
  const plain = ["A higher score means fewer concerns for rivers and lakes after the product is washed away. It does not measure health or safety."];
  if (["Food", "Beverage", "Snack"].includes(j.category)) plain[0] = "Food and drinks are not scored here. The table below shows the few things the sources say about individual ingredients.";
  if (j.concerns.length) plain.push("Worth a closer look: " + esc(j.concerns.join(", ")) + ". Each is rated high for pollution or toxicity, or does not break down easily.");
  if (j.unmatched.length || j.verified < j.assessable) plain.push("Some ingredients have no data. That does not mean they are harmless.");
  $("plain").innerHTML = list(plain);
  $("aiBox").hidden = !j.ai_summary; if (j.ai_summary) $("ai").textContent = j.ai_summary;
  $("rows").innerHTML = j.ingredients.map(i => `<tr><td><b>${esc(i.name)}</b><br><small>${esc(i.category)}</small></td><td>${esc(i.function)}</td><td>${tag(i.water)}</td><td>${tag(i.biodeg)}</td><td>${tag(i.tox)}</td><td>${esc(i.impact)}<br><small>${i.status === "verified" ? "Sourced · " + esc(i.confidence) + " confidence · " + i.sources.map(link).join("; ") : "Needs verification · no source yet"}</small></td></tr>`).join("");
  $("unmatched").textContent = j.unmatched.length ? "Not identified (not scored): " + j.unmatched.map(u => u.text + (u.suggestions.length ? ` (similar to ${u.suggestions.join(" or ")}?)` : "")).join(", ") : "";
  $("tipsBox").hidden = !j.tips.length; $("tips").innerHTML = list(j.tips.map(esc));
  $("results").scrollIntoView({ behavior: "smooth" });
}
