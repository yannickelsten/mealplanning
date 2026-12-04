import { wijzig } from "../store.js";
import { afvinken, kiesKeuze, kookInVoorraad, kookVerdeling, momentVan, portiesNemen, restenNaKoken, toonPartijen,
  verbruik, zonderKoken } from "../planning.js";
import { breuk, esc, melding, nieuwId, vandaag } from "../util.js";

// Wat er met de porties kan gebeuren. Basisrecepten (porties null: hoemoes, crispy tofu…)
// hebben geen porties, die verdeel je per keer dat je ze gemaakt hebt.
const VOOR_PORTIES = [["ik", "Zelf gegeten"], ["ander", "Door iemand anders gegeten"],
  ["koelkast", "In de koelkast"], ["vriezer", "In de vriezer"]];
const VOOR_BASIS = [["op", "Meteen opgebruikt"], ["koelkast", "In de koelkast"], ["vriezer", "In de vriezer"]];
// Waar een portie vandaan komt als je elders op + drukt terwijl alles al verdeeld is.
const BRONNEN = ["koelkast", "op", "ik", "vriezer", "ander"];

const som = (v) => Object.values(v).reduce((a, b) => a + b, 0);

// Beginstand van de verdeling. Staat het gerecht op het menu met resten voor later (of met
// een deel voor de vriezer), dan volgt die het plan: wat je nu eet, de resten in de koelkast,
// de rest in de vriezer. Eet je met meer mensen, dan is één portie van jou.
function beginVerdeling(n, basis, plan) {
  if (basis) return { koelkast: n };
  if (!plan || (!plan.resten && !plan.vriezer)) return { ik: Math.min(1, n), koelkast: Math.max(0, n - 1) };
  const nu = Math.min(n, plan.nu);
  const koelkast = Math.min(n - nu, plan.resten);
  const ik = Math.min(1, nu);
  return { ik, ander: nu - ik, koelkast, vriezer: n - nu - koelkast };
}

// Het koken opslaan: voorraad (afboeken, porties bewaren), logboek en menu (afvinken, resten).
// kookbeurten: [{recept, porties, keuze?, datum, verdeling, metOnderdelen?, alleen?, menuId?, afvinken?}];
// eten: [{recept, porties, datum, menuId?, keuze?, vrij?}] = bewaarde porties die je opat (na het koken,
// op volgorde); `vrij` = zonder koken (boterhammen): alleen in het logboek, de voorraad blijft zoals hij is.
// Eén keer schrijven per bestand. Geeft {data, terug}: `terug` draait alles weer terug (Ongedaan maken).
async function vastleggen(data, kookbeurten, eten = []) {
  let voorVoorraad = null;
  const logIds = new Set();
  // Op het menu: wat er veranderde of verdween, zoals het vooraf was; en wat erbij kwam.
  let voorMenu = [];
  const menuIds = new Set();
  const opMenu = kookbeurten.some((k) => k.menuId) || eten.some((e) => e.menuId);
  const regels = { gekookt: [], maaltijden: [] };
  // Zonder koken: één portie voor jou, de rest voor wie meeat.
  const vrijeRegels = eten.filter((e) => e.vrij).flatMap((e) => [["ik", Math.min(1, e.porties)], ["ander", e.porties - Math.min(1, e.porties)]]
    .filter(([, n]) => n > 0).map(([door, n]) => ({ id: nieuwId(), datum: e.datum, recept: e.recept, porties: n, door, ...(e.keuze ? { keuze: e.keuze } : {}) })));
  const uitVoorraad = eten.filter((e) => !e.vrij);

  let d = data;
  if (kookbeurten.length || uitVoorraad.length) d = await wijzig("voorraad", (doc) => {
    voorVoorraad = JSON.parse(JSON.stringify(doc));
    regels.gekookt = [];
    regels.maaltijden = [];
    for (const k of kookbeurten) {
      const kookId = nieuwId();
      const metKeuze = k.keuze ? { keuze: k.keuze } : {};
      const weg = kookInVoorraad(doc, data, { ...k, kookId });
      regels.gekookt.push({ id: kookId, datum: k.datum, recept: k.recept.id, porties: k.porties, ...metKeuze, verdeling: k.verdeling,
        ...(weg.afgeboekt.length ? { afgeboekt: weg.afgeboekt } : {}), ...(weg.onderdelen.length ? { onderdelen: weg.onderdelen } : {}) });
      for (const wie of ["ik", "ander"]) {
        if (k.verdeling[wie]) regels.maaltijden.push({ id: nieuwId(), datum: k.datum, recept: k.recept.id, porties: k.verdeling[wie], door: wie, kookId, ...metKeuze });
      }
    }
    for (const e of uitVoorraad) {
      // Eén portie is van jou, de rest van wie meeat; per plek waar het vandaan kwam een regel.
      // Lag er minder bewaard dan gepland, dan is de rest gewoon gegeten (zonder plek).
      let mij = Math.min(1, e.porties), rest = e.porties;
      const genomen = portiesNemen(doc.porties, e.recept, e.porties);
      if (rest - genomen.reduce((s, x) => s + x.aantal, 0) > 1e-9) genomen.push({ aantal: rest - genomen.reduce((s, x) => s + x.aantal, 0) });
      for (const x of genomen) {
        let n = x.aantal;
        for (const wie of ["ik", "ander"]) {
          const deel = wie === "ik" ? Math.min(mij, n) : n;
          if (deel <= 1e-9) continue;
          if (wie === "ik") mij -= deel;
          n -= deel;
          rest -= deel;
          regels.maaltijden.push({ id: nieuwId(), datum: e.datum, recept: e.recept, porties: deel, door: wie,
            ...(x.plek ? { uit: x.plek } : {}), ...(x.kookId ? { kookId: x.kookId } : {}) });
        }
      }
    }
  });
  regels.maaltijden.push(...vrijeRegels);
  for (const r of [...regels.gekookt, ...regels.maaltijden]) logIds.add(r.id);
  d = await wijzig("logboek", (doc) => {
    doc.gekookt.push(...regels.gekookt);
    doc.maaltijden.push(...regels.maaltijden);
  });
  if (opMenu) {
    d = await wijzig("menu", (doc) => {
      const vooraf = new Map(doc.gerechten.map((g) => [g.id, JSON.stringify(g)]));
      for (const k of kookbeurten) {
        if (!k.menuId) continue;
        restenNaKoken(doc, data, k.menuId, k.datum, k.verdeling.koelkast || 0);
        if (k.afvinken !== false) afvinken(doc, k.menuId, k.datum);
      }
      for (const e of eten) if (e.menuId) afvinken(doc, e.menuId, e.datum);
      menuIds.clear();
      const na = new Map(doc.gerechten.map((g) => [g.id, JSON.stringify(g)]));
      for (const id of new Set([...vooraf.keys(), ...na.keys()])) if (vooraf.get(id) !== na.get(id)) menuIds.add(id);
      voorMenu = [...vooraf].filter(([id]) => menuIds.has(id)).map(([, g]) => JSON.parse(g));
    });
  }
  const terug = async () => {
    await wijzig("logboek", (doc) => {
      doc.gekookt = doc.gekookt.filter((x) => !logIds.has(x.id));
      doc.maaltijden = doc.maaltijden.filter((x) => !logIds.has(x.id));
    });
    if (voorVoorraad) await wijzig("voorraad", (doc) => { doc.ingredienten = voorVoorraad.ingredienten; doc.porties = voorVoorraad.porties; });
    if (menuIds.size) {
      await wijzig("menu", (doc) => { doc.gerechten = [...doc.gerechten.filter((g) => !menuIds.has(g.id)), ...voorMenu]; });
    }
  };
  return { data: d, terug };
}

// Beginstand van "wat gebeurde er" voor een gerecht op het menu, zoals gepland.
const volgensPlan = (g, recept, gerechten) => Object.fromEntries(Object.entries(
  beginVerdeling(g.porties, !recept.porties, kookVerdeling(g, gerechten))).filter(([, n]) => n > 0));

// "Gegeten zoals gepland": alles wat op een voorbije dag op het menu stond en niet is afgevinkt,
// in één keer vastleggen op de geplande dag, alsof je bij elk gerecht ✓ had gedrukt.
// Kookbeurten volgens plan (resten in de koelkast, de rest in de vriezer); resten en porties uit
// de voorraad opgegeten. Een rest van iets dat hier niet gekookt wordt, blijft staan.
export async function alsGepland(data, gerechten) {
  const rang = (g) => `${g.dag}|${["ontbijt", "lunch", "diner", "snack"].indexOf(momentVan(g, data))}|${g.uit || g.van ? 1 : 0}`;
  const lijst = [...gerechten].filter((g) => g.dag && data.recepten[g.recept]).sort((a, b) => rang(a).localeCompare(rang(b)));
  const vrij = (g) => zonderKoken(data.recepten[g.recept], data) && !g.uit && !g.van;
  const kook = lijst.filter((g) => !g.uit && !g.van && !vrij(g));
  const kookIds = new Set(kook.map((g) => g.id));
  const kookbeurten = kook.map((g) => {
    const r = data.recepten[g.recept];
    return { recept: r, porties: g.porties, keuze: kiesKeuze(r, data, g.keuze), datum: g.dag,
      verdeling: volgensPlan(g, r, data.menu.gerechten), menuId: g.id };
  });
  // Resten van wat hier gekookt wordt staan na restenNaKoken als "uit de voorraad" op het menu; die
  // van een voorbije dag eten we hier meteen op. Andere porties uit de voorraad ook. Zonder koken
  // (boterhammen): alleen in het logboek.
  const eten = lijst.filter((g) => g.uit === "voorraad" || kookIds.has(g.van) || vrij(g))
    .map((g) => ({ recept: g.recept, porties: g.porties, datum: g.dag, menuId: g.id,
      ...(vrij(g) ? { vrij: true, keuze: kiesKeuze(data.recepten[g.recept], data, g.keuze) } : {}) }));
  return { ...(await vastleggen(data, kookbeurten, eten)), aantal: kookbeurten.length + eten.length };
}

// Iets zonder koken (boterhammen) gegeten: één tik, geen venster. In het logboek met het beleg dat
// past bij wat in huis is (kiesKeuze), en op het menu afgevinkt. Geeft {data, terug}.
export function gegeten(data, { recept, porties = 1, keuze = null, datum = vandaag(), menuId = null }) {
  return vastleggen(data, [], [{ recept: recept.id, porties, datum, menuId, vrij: true, keuze: kiesKeuze(recept, data, keuze) }]);
}

// Venster "Gekookt": zet het koken en wie wat gegeten heeft in het logboek, haalt de gebruikte
// ingrediënten uit de voorraad, zet bewaarde porties in de koelkast/vriezer en haalt het
// gerecht op het menu af (het blijft grijs staan). Daarna wordt `klaar(data)` aangeroepen.
// `datum`: de dag die vooraf ingevuld staat (een voorbij gerecht: de geplande dag).
export function gekookt({ data, recept, porties, keuze, menuId = null, datum: begindatum = vandaag(), klaar }) {
  const basis = !recept.porties;
  const soorten = basis ? VOOR_BASIS : VOOR_PORTIES;
  const opMenu = menuId && data.menu.gerechten.find((g) => g.id === menuId);
  const plan = opMenu ? kookVerdeling(opMenu, data.menu.gerechten) : null;
  let verdeling = beginVerdeling(porties, basis, plan);

  const dlg = document.createElement("dialog");
  dlg.className = "dialoog";
  dlg.innerHTML = `<form novalidate>
    <h2 class="dl-kop">Gekookt</h2>
    <p class="dl-titel">${esc(recept.titel)}${recept.ondertitel ? ` <small>${esc(recept.ondertitel)}</small>` : ""}</p>
    <div class="twee">
      <label class="veld"><span>Datum</span><input type="date" name="datum" value="${begindatum}" max="${vandaag()}"></label>
      <label class="veld"><span>${basis ? "Keer gemaakt" : "Porties"}</span>
        <input type="number" name="porties" min="1" step="1" value="${porties}"></label>
    </div>
    <div>
      <span class="label">${basis ? "Wat heb je ermee gedaan?" : "Wat is er met de porties gebeurd?"}</span>
      <ul class="verdeling"></ul>
      <p class="dl-rest hint"></p>
    </div>
    <div class="dl-voorraad"></div>
    ${menuId ? `<label class="vink"><input type="checkbox" name="menu" checked> op het menu afvinken</label>` : ""}
    <p class="fout" hidden></p>
    <div class="knoppen"><button class="knop primair" type="submit">Opslaan</button>
      <button class="knop" type="button" data-annuleer>Annuleren</button></div>
  </form>`;
  document.body.append(dlg);
  const form = dlg.querySelector("form");
  const lijst = dlg.querySelector(".verdeling");
  const restEl = dlg.querySelector(".dl-rest");
  const box = dlg.querySelector(".dl-voorraad");
  const foutEl = dlg.querySelector(".fout");
  const opslaanKnop = form.querySelector("[type=submit]");
  const aantal = () => Math.max(1, Math.round(Number(form.porties.value) || 1));

  const toonVerdeling = () => {
    const n = aantal(), s = som(verdeling);
    lijst.innerHTML = soorten.map(([k, label]) => `<li><span>${label}</span>
      <span class="stapjes">
        <button type="button" class="stapper" data-k="${k}" data-d="-1" aria-label="Minder" ${verdeling[k] ? "" : "disabled"}>−</button>
        <b>${verdeling[k] || 0}</b>
        <button type="button" class="stapper" data-k="${k}" data-d="1" aria-label="Meer">+</button>
      </span></li>`).join("");
    restEl.textContent = s === n ? "" : s < n ? `Nog ${n - s} te verdelen.` : `${s - n} te veel verdeeld.`;
    opslaanKnop.disabled = s !== n;
  };

  // Zelfgemaakte onderdelen (crispy tofu, hoemoes) die al klaarstaan: gebruiken, tenzij uitgevinkt.
  let metOnderdelen = true;
  let lijstOpen = false; // het lijstje ingrediënten blijft open als je het opende
  // Vinkjes die je zelf veranderde, blijven zo (ook als het aantal porties verandert).
  const gekozen = new Map();
  const aan = (x) => (gekozen.has(x.slug) ? gekozen.get(x.slug) : !!x.na);
  const toonVoorraad = () => {
    const v = verbruik(recept, aantal(), keuze, data, metOnderdelen);
    const kan = metOnderdelen ? v.onderdelen : verbruik(recept, aantal(), keuze, data, true).onderdelen;
    // Ingedeeld: één regel "Uit de voorraad: ui, citroen, kikkererwten (+3) · aanpassen".
    const namen = v.filter(aan).map((x) => x.ing.naam.toLowerCase());
    box.innerHTML = `${kan.length ? `<span class="label">Al gemaakt</span>
      <ul class="dl-lijst"><li><label class="vink"><input type="checkbox" data-onderdelen ${metOnderdelen ? "checked" : ""}>
        <span>${esc(kan.map((o) => `${data.recepten[o.recept]?.titel || o.recept} (${breuk(o.keer)}×)`).join(", "))}</span>
        <small>uit de koelkast/vriezer gebruiken</small></label></li></ul>` : ""}
      ${v.length ? `<details class="dl-uitvoorraad"${lijstOpen ? " open" : ""}><summary>Uit de voorraad: ${esc(namen.slice(0, 3).join(", ") || "niets")}${
        namen.length > 3 ? ` (+${namen.length - 3})` : ""} · <span class="linkknop">aanpassen</span></summary>
      <ul class="dl-lijst">${v.map((x) => `<li><label class="vink">
        <input type="checkbox" data-slug="${esc(x.slug)}" ${aan(x) ? "checked" : ""}>
        <span>${esc(x.ing.naam)}</span>
        <small>${x.na
          ? `${esc(toonPartijen(x.voor, data))} → ${esc(toonPartijen(x.na, data))}`
          : "is op (uit de voorraad halen)"}</small></label></li>`).join("")}</ul></details>` : ""}`;
    box.querySelector("[data-onderdelen]")?.addEventListener("change", (e) => {
      metOnderdelen = e.target.checked;
      toonVoorraad();
    });
    box.querySelector("details")?.addEventListener("toggle", (e) => { lijstOpen = e.target.open; });
    box.querySelectorAll("input[data-slug]").forEach((i) => i.addEventListener("change", () => {
      gekozen.set(i.dataset.slug, i.checked);
      toonVoorraad();
    }));
  };

  toonVerdeling();
  toonVoorraad();
  form.porties.addEventListener("input", () => {
    verdeling = beginVerdeling(aantal(), basis, plan);
    toonVerdeling();
    toonVoorraad();
  });
  lijst.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-k]");
    if (!b) return;
    const k = b.dataset.k;
    if (b.dataset.d === "-1") {
      verdeling[k] = Math.max(0, (verdeling[k] || 0) - 1);
    } else {
      // Alles al verdeeld? Dan schuift er een portie van een andere bestemming hierheen.
      if (som(verdeling) >= aantal()) {
        const van = BRONNEN.find((x) => x !== k && verdeling[x] > 0);
        if (!van) return;
        verdeling[van]--;
      }
      verdeling[k] = (verdeling[k] || 0) + 1;
    }
    toonVerdeling();
  });
  dlg.querySelector("[data-annuleer]").addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => dlg.remove());

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const datum = form.datum.value;
    const fout = (t) => { foutEl.textContent = t; foutEl.hidden = false; };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) return fout("Kies een datum.");
    const n = aantal();
    if (som(verdeling) !== n) return fout("Verdeel eerst alle porties.");
    const v = Object.fromEntries(Object.entries(verdeling).filter(([, x]) => x > 0));
    // De vinkjes: welke soorten uit de voorraad gaan (opnieuw uitgerekend op de nieuwste voorraad).
    const aan = new Set([...box.querySelectorAll("input[data-slug]:checked")].map((i) => i.dataset.slug));
    opslaanKnop.disabled = true;
    try {
      // De geplande resten worden porties "uit de voorraad", vanaf de echte kookdag (restenNaKoken).
      const { data: d, terug } = await vastleggen(data, [{ recept, porties: n, keuze, datum, verdeling: v, metOnderdelen,
        alleen: aan, menuId: menuId || null, afvinken: !!form.menu?.checked }]);
      dlg.close();
      melding(v.koelkast || v.vriezer ? "In het logboek gezet, porties bewaard" : "In het logboek gezet", terug);
      klaar(d);
    } catch (err) {
      fout(err.message);
      opslaanKnop.disabled = false;
    }
  });
  dlg.showModal();
}
