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
const setImg = f => { if (!f || !f.type.startsWith("image/")) return status("Choose an image file (JPG, PNG or WebP).", true);
  imgFile = f; $("preview").src = URL.createObjectURL(f); $("preview").hidden = false; $("empty").hidden = true; $("rm").hidden = false; status(""); };
$("upl").onclick = () => $("file").click(); $("frame").onclick = () => !imgFile && $("file").click();
$("camBtn").onclick = () => $("cam").click();
$("file").onchange = $("cam").onchange = e => setImg(e.target.files[0]);
$("rm").onclick = () => { imgFile = null; $("preview").hidden = true; $("empty").hidden = false; $("rm").hidden = true; $("file").value = $("cam").value = ""; };
const fr = $("frame");
["dragover","dragenter"].forEach(ev => fr.addEventListener(ev, e => { e.preventDefault(); fr.classList.add("drag"); }));
["dragleave","drop"].forEach(ev => fr.addEventListener(ev, e => { e.preventDefault(); fr.classList.remove("drag"); }));
fr.addEventListener("drop", e => setImg(e.dataTransfer.files[0]));

function status(msg, err, busy) { const s = $("status"); s.className = "status" + (err ? " err" : ""); s.innerHTML = (busy ? '<span class="spin"></span>' : "") + msg; }

// Upscale + grayscale + stretch contrast so small label print is easier for OCR.
async function prep(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(3, Math.max(1, 2400 / bmp.width));
  const c = document.createElement("canvas"); c.width = bmp.width * scale; c.height = bmp.height * scale;
  const g = c.getContext("2d"); g.drawImage(bmp, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height), px = d.data; let lo = 255, hi = 0;
  for (let i = 0; i < px.length; i += 4) { const v = .3 * px[i] + .59 * px[i + 1] + .11 * px[i + 2]; px[i] = v; if (v < lo) lo = v; if (v > hi) hi = v; }
  const r = Math.max(1, hi - lo);
  for (let i = 0; i < px.length; i += 4) { const v = Math.max(0, Math.min(255, (px[i] - lo) * 255 / r)); px[i] = px[i + 1] = px[i + 2] = v; }
  g.putImageData(d, 0, 0); return c;
}
async function ocr() {
  status("Reading the label… first run downloads the OCR model.", false, true);
  const { data } = await Tesseract.recognize(await prep(imgFile), "eng");
  const t = data.text.replace(/\n+/g, " ");
  const m = t.match(/ingredients?\s*[:\-]?(.*)/i);
  return (m ? m[1] : t).trim();
}

async function analyze(demo) {
  $("go").disabled = $("demo").disabled = true;
  try {
    let text = $("ings").value.trim();
    if (demo) { text = DEMO.text; $("ings").value = text; $("pname").value = DEMO.name; $("pbrand").value = "Demo brand"; $("ppack").value = "plastic"; }
    else if (!text && imgFile) { text = await ocr(); $("ings").value = text;
      if (text.length < 10) { $("ings").value = ""; throw new Error("Couldn\u2019t read an ingredient list in this photo. Crop closely to the ingredient text in good light, or type the ingredients."); } }
    else if (!text) throw new Error("Add a photo or type the ingredients first.");
    status("Analyzing ingredients…", false, true);
    let r; try { r = await fetch(API + "/api/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, packaging: $("ppack").value || null, demo }) }); }
    catch { throw new Error("Can't reach the EcoScan server. If it was idle it may need ~1 minute to wake up – try again shortly."); }
    const j = await r.json(); if (!r.ok) throw new Error(j.error || "Analysis failed.");
    render(j, demo); status("");
  } catch (e) { status(e.message, true); }
  $("go").disabled = $("demo").disabled = false;
}
$("go").onclick = () => analyze(false); $("demo").onclick = () => analyze(true);

const DEMO = { name: "Herbal Care Shampoo (demo)", text: "Aqua, Sodium Laureth Sulfate, Cocamidopropyl Betaine, Dimethicone, Glycerin, Sodium Chloride, Disodium EDTA, Citric Acid, Phenoxyethanol, Methylisothiazolinone, Parfum, Polyquaternium-10" };
const color = v => v >= 70 ? "#a8c96b" : v >= 40 ? "#f2c94c" : "#f08a6b";
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const tag = v => `<span class="tag t-${v}">${v}</span>`;

function render(j, demo) {
  $("results").hidden = false;
  $("banner").hidden = !demo; $("banner").textContent = "Demonstration data: this sample product and its results are illustrative, not verified measurements.";
  const o = j.overall;
  $("ring").innerHTML = o === null ? "<p>Not enough data to score.</p>" : `<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="12"/><circle cx="60" cy="60" r="52" fill="none" stroke="${color(o)}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${3.267*o} 327" transform="rotate(-90 60 60)"/><text x="60" y="66" text-anchor="middle" font-family="Fraunces" font-size="30" font-weight="800" fill="#f3ead2">${o}</text><text x="60" y="84" text-anchor="middle" font-size="10" fill="#f3ead2">out of 100</text></svg>`;
  $("rating").textContent = j.rating || "Not enough data to score";
  const food = $("pcat").value === "Food";
  $("conf").textContent = (o === null ? "None of the listed ingredients are in our database yet, so no score is given. " + (food ? "The database currently covers personal-care and cleaning ingredients, not food. " : "") : "") + `Confidence ${j.confidence}%: ${j.matched} of ${j.total} listed ingredients matched our database.`;
  $("cats").innerHTML = Object.entries(j.scores).map(([k, v]) => v === null ? `<div class="bar"><div><span>${k}</span><span>No data</span></div><div class="track"></div></div>` :
    `<div class="bar"><div><span>${k}</span><span>${v}/100</span></div><div class="track"><div class="fill" style="width:${v}%;background:${color(v)}"></div></div></div>`).join("");
  $("method").textContent = j.method;
  $("aiBox").hidden = !j.ai_summary; if (j.ai_summary) $("ai").textContent = j.ai_summary;
  $("rows").innerHTML = j.ingredients.map(i => `<tr><td><b>${esc(i.inci)}</b></td><td>${esc(i.func)}</td><td>${tag(i.water)}</td><td>${tag(i.biodeg)}</td><td>${tag(i.tox)}</td><td>${esc(i.note)}<br><small>Source: ${esc(i.source)}</small></td></tr>`).join("");
  $("unmatched").textContent = j.unmatched.length ? "Not in database (not scored): " + j.unmatched.join(", ") : "";
  $("altTitle").hidden = !j.alternatives.length;
  $("alts").innerHTML = j.alternatives.map(a => `<article class="glass"><div class="emoji">${a.emoji}</div><h3>${esc(a.name)}</h3><p><small>${esc(a.brand)}</small></p><p>${esc(a.why)}</p><p class="fine">${esc(a.demo_note)} No score is given because none has been measured.</p></article>`).join("");
  $("results").scrollIntoView({ behavior: "smooth" });
}
