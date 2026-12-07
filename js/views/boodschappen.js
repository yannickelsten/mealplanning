import { laad, taak, wijzig } from "../store.js";
import { gram } from "../voeding.js";
import { aanbiedingenVan, aanbiedingTekst, besteVerpakking, boodschappenlijst, eersteOptie, gaatMee, heeftAanbiedingen, ingekochtLoggen,
  ingVan, inVoorraad, koopAdvies, normaalPrijs, opTegen, partijenVan, PLEKKEN, prijsVan, prijsVanPakken, rond, sleutelExtra, soortVan,
  standaardPlek, teKoken, toonHoeveelheid, toonPartijen, tussendoor, verpakkingen, verpakkingOpties } from "../planning.js";
import { breuk, dagenTot, datumNl, esc, euro, groepNaam, melding, nieuwId, nl, rondMaat, vandaag } from "../util.js";
import { ikoon } from "../iconen.js";
import { ingredientKeuzelijst, vindIngredient } from "./voorraad.js";

const fout = (err) => melding(err.message);
// Uitkomst van de laatste keer "Prijzen en aanbiedingen bijwerken" (blijft staan tot je de pagina verlaat).
let verslag = null;
let bezig = false;

// "Jumbo Tofu Naturel 375g: € 1,00 (€ 2,67/kg, normaal € 3,60/kg), t/m di 24 nov"
const actieDetail = (a, data) => `${a.product}${a.hoeveelheid && !a.product.includes(a.hoeveelheid) ? ` (${a.hoeveelheid})` : ""}: ${euro(a.prijs)}${
  normaalPrijs(data, a) ? ` (${euro(a.per_kg)}/kg, normaal ${euro(normaalPrijs(data, a))}/kg)` : ""}, ${
  a.vanaf > vandaag() ? `vanaf ${datumNl(a.vanaf)} ` : ""}t/m ${datumNl(a.tot)}`;
const actieHtml = (a, data) => (a ? ` <span class="b-actie" title="${esc(actieDetail(a, data))}">${esc(aanbiedingTekst(a))}</span>` : "");

// Ongeveer de looproute door de supermarkt; onbekende groepen komen daarna.
const ROUTE = ["fruit-en-groente", "brood", "vlees-en-vleesvervangers", "zuivel-en-kaas", "pasta-en-rijst",
  "conserven-en-peulvruchten", "sauzen-en-smaakmakers", "kruiden-en-specerijen", "olie-en-vet",
  "ontbijt-en-bakken", "snacks", "diepvries", "overig"];
const ZONDER_GROEP = "~extra";
const groepTitel = (g) => (g === ZONDER_GROEP ? "Overig" : groepNaam(g));
const volgorde = (g) => (g === ZONDER_GROEP ? 999 : ROUTE.indexOf(g) === -1 ? 500 : ROUTE.indexOf(g));

// Verpakkingen voor een item van de lijst. Met vaste voorraad ("altijd 3 pakken"): het deel voor het
// menu zo passend mogelijk (pot of pak), de vaste voorraad in wat je normaal koopt.
function koopPakken(x, data) {
  const g = (lijst) => {
    let s = 0;
    for (const q of lijst) {
      const y = gram(q, x.ing, data.eenheden);
      if (y == null) return null;
      s += y;
    }
    return s;
  };
  const mg = x.minimum ? g([x.minimum]) : 0;
  const rg = g(x.rest);
  if (!x.minimum || mg == null || rg == null || rg <= mg + 1) return besteVerpakking(x.rest, x.slug, data, !!x.minimum);
  const menu = besteVerpakking([{ hoeveelheid: rg - mg, eenheid: "g" }], x.slug, data);
  const vast = besteVerpakking([x.minimum], x.slug, data, true);
  if (!menu || !vast) return besteVerpakking(x.rest, x.slug, data, true);
  const samen = [];
  for (const p of [...menu, ...vast]) {
    const zelfde = samen.find((y) => y.slug === p.slug && y.eenheid === p.eenheid);
    if (zelfde) { zelfde.hoeveelheid += p.hoeveelheid; zelfde.gram += p.gram; } else samen.push({ ...p });
  }
  return samen;
}

// Een regel "hoeveel + welke verpakking" (Klaar met winkelen).
const regelHtml = (opties, x) => `<div class="ar-regel">
    <input type="number" min="0" step="any" inputmode="decimal" value="${x.hoeveelheid}" placeholder="genoeg" aria-label="Hoeveel">
    <select aria-label="Wat">${opties.map((o) => `<option value="${esc(o.waarde)}" ${o.waarde === x.waarde ? "selected" : ""}>${esc(o.tekst)}</option>`).join("")}</select>
    <button type="button" class="mini" data-regelweg aria-label="Weghalen" title="Weghalen">×</button>
  </div>`;

// De regels in `el` lezen: [{optie, hoeveelheid|null}], of een foutmelding (tekst).
function leesRegels(el, opties, naam) {
  const uit = [];
  for (const r of el.querySelectorAll(".ar-regel")) {
    const t = r.querySelector("input").value.trim();
    const h = t === "" ? null : Number(t.replace(",", "."));
    if (h != null && !(h > 0)) return `${naam}: vul een hoeveelheid groter dan 0 in, of laat het leeg.`;
    uit.push({ optie: opties.find((o) => o.waarde === r.querySelector("select").value), hoeveelheid: h });
  }
  return uit;
}

// ---- In je mandje ----
// Afgevinkt = in je mandje. Daar staat bij elk ding per regel − hoeveel + en een keuzelijst met de
// verpakking: meer of iets anders gepakt dan de lijst zei is één tik, zonder venster. Het getal kun
// je ook intikken (handig bij gewicht). Zo staat het bij "Klaar met winkelen" al klaar.
// Bewaard in boodschappen.json: mandje = {sleutel: [{ingredient, hoeveelheid?, eenheid}]}
// (geen hoeveelheid = "genoeg": in huis, zonder te tellen).
// Wat je aanpast staat meteen op het scherm en wordt na een tel in één keer bewaard (op de telefoon is
// elke keer opslaan een upload); tot dan staat het in `wacht`.
const wacht = new Map();
let wachtTimer = null;
const mandjeVan = (data, sleutel) => wacht.get(sleutel) || data.boodschappen.mandje?.[sleutel];

function bewaarMandje() {
  clearTimeout(wachtTimer);
  wachtTimer = null;
  if (!wacht.size) return Promise.resolve(null);
  const wat = [...wacht];
  return wijzig("boodschappen", (doc) => {
    // Intussen uitgevinkt (ander apparaat)? Dan zit het ook niet meer in je mandje.
    for (const [k, lijst] of wat) if (doc.afgevinkt.includes(k)) (doc.mandje ||= {})[k] = lijst;
  }).then((d) => {
    for (const [k, lijst] of wat) if (wacht.get(k) === lijst) wacht.delete(k);
    return d;
  });
}
const straksBewaren = () => {
  clearTimeout(wachtTimer);
  wachtTimer = setTimeout(() => bewaarMandje().catch(fout), 1000);
};
// De app gaat naar de achtergrond (telefoon in je zak): meteen bewaren.
document.addEventListener("visibilitychange", () => { if (document.hidden) bewaarMandje().catch(fout); });

const mandjeRegel = (ingredient, eenheid, hoeveelheid) => ({ ingredient, ...(hoeveelheid != null ? { hoeveelheid } : {}), eenheid });
const telbaar = (eenheid, e) => eenheid === "stuk" || !!e[eenheid]?.verpakking;
// Eén tik op − of +: een verpakking of stuk, anders 50 g of ml.
const stapVan = (eenheid, e) => (telbaar(eenheid, e) ? 1 : eenheid === "kg" || eenheid === "l" ? 0.05 : 50);

// Wat er in je mandje zit: wat je zelf aanpaste (`eigen`), anders wat de lijst voorstelt, anders één
// verpakking. Alleen keuzes uit `opties` (verpakkingOpties). [{ingredient, hoeveelheid?, eenheid}]
function inMandje(data, r, opties, eigen = mandjeVan(data, r.sleutel)) {
  const e = data.eenheden;
  const kan = (q) => opties.some((o) => o.waarde === `${q.ingredient}|${q.eenheid}`);
  // Zoals op de lijst staat: "335g", niet 333.
  const zoalsLijst = (q) => (["g", "ml", "kg", "l"].includes(q.eenheid) ? rondMaat(q.hoeveelheid) : rond(q.hoeveelheid, q.eenheid, e));
  let lijst = (eigen || r.standaard.map((q) => mandjeRegel(q.slug, q.eenheid, zoalsLijst(q)))).filter(kan);
  if (!lijst.length) {
    const pak = eersteOptie(opties, r.slug);
    lijst = [mandjeRegel(pak.slug, pak.eenheid, pak.gram && (r.extraId || r.alleenOp) ? 1 : null)];
  }
  return lijst;
}

// Een andere verpakking gekozen: ongeveer evenveel, in de nieuwe eenheid (2 pakken van 230 g → 1 pot
// van 400 g; 1 blik → 400 g). Verpakkingen en stuks heel, minstens één.
function omzetten(q, o, data) {
  const e = data.eenheden;
  if (q.hoeveelheid == null) return mandjeRegel(o.slug, o.eenheid, null);
  const g = gram(q, ingVan(data, q.ingredient), e);
  const per = gram({ hoeveelheid: 1, eenheid: o.eenheid }, ingVan(data, o.slug), e);
  const n = g != null && per ? g / per : q.hoeveelheid;
  return mandjeRegel(o.slug, o.eenheid, telbaar(o.eenheid, e) ? Math.max(1, Math.round(n)) : rond(n, o.eenheid, e));
}

// Wat er in je mandje zit kost ongeveer (null als dat niet te zeggen is).
function prijsVanMandje(data, r, lijst) {
  const pakken = [];
  for (const q of lijst) {
    const g = gram(q, ingVan(data, q.ingredient), data.eenheden);
    if (g == null) return null;
    pakken.push({ slug: q.ingredient, gram: g });
  }
  return prijsVanPakken(pakken, r.slug, data);
}

// Kort in de keuzelijst ("pot (400g)"); de variant erbij alleen als twee keuzes anders hetzelfde heten.
const kortOfLang = (o, opties) => (o.kort && opties.filter((x) => x.kort === o.kort).length === 1 ? o.kort : o.tekst);
const mandjeRegelHtml = (opties) => `<span class="bm-regel">
    <button type="button" class="stapper" data-stap="-1">−</button>
    <input type="number" min="0" step="any" inputmode="decimal" placeholder="genoeg" aria-label="Hoeveel">
    <button type="button" class="stapper" data-stap="1" aria-label="Meer">+</button>
    <select aria-label="Welke verpakking">${opties.map((o) => `<option value="${esc(o.waarde)}" title="${esc(o.tekst)}">${esc(kortOfLang(o, opties))}</option>`).join("")}</select>
  </span>`;

// `lijst` tonen in het mandje `el`. De regels blijven staan waar dat kan, zodat een tik niet verloren
// gaat. Met meer regels haalt − de regel weg als er nog één (verpakking, of 50 g) van is.
function toonMandje(el, lijst, opties, e) {
  while (el.children.length > lijst.length) el.lastElementChild.remove();
  while (el.children.length < lijst.length) el.insertAdjacentHTML("beforeend", mandjeRegelHtml(opties));
  lijst.forEach((q, i) => {
    const rg = el.children[i];
    const opMin = q.hoeveelheid == null || q.hoeveelheid <= stapVan(q.eenheid, e) + 1e-9;
    rg.querySelector("input").value = q.hoeveelheid ?? "";
    rg.querySelector("select").value = `${q.ingredient}|${q.eenheid}`;
    const min = rg.querySelector("[data-stap='-1']");
    min.disabled = opMin && lijst.length === 1;
    min.setAttribute("aria-label", opMin && lijst.length > 1 ? "Weghalen" : "Minder");
  });
}

export function boodschappen(main, data) {
  const herteken = (d) => boodschappen(main, d);
  const lijst = boodschappenlijst(data);
  const af = new Set(data.boodschappen.afgevinkt);
  const gerechten = teKoken(data);
  const e = data.eenheden;

  // Alles wat je moet kopen: uit de recepten, plus wat je zelf hebt toegevoegd.
  const rijen = [
    ...lijst.filter((x) => x.status === "kopen").map((x) => {
      // In hele verpakkingen, met zo min mogelijk over: "1 pot (400g nodig)" (zie besteVerpakking).
      const alleenOp = x.opgemaakt && !x.rest.length;
      let pakken = koopPakken(x, data);
      // Op, of het hoeft er alleen te zijn (boterhammen), en verder niets nodig: één verpakking van
      // wat je normaal koopt (als bekend is hoe je het koopt).
      if (!x.rest.length) {
        const v = verpakkingen(data, x.slug)[0];
        pakken = v ? [{ slug: v.slug, hoeveelheid: 1, eenheid: v.eenheid, gram: v.gram }] : null;
      }
      const pakTekst = pakken && toonHoeveelheid(pakken, e);
      // Eén korte reden onder de naam; de rest (in huis, aanbieding, wanneer) achter ▾.
      const recepten = [...x.recepten];
      const kort = recepten.length ? `voor ${recepten.slice(0, 2).join(", ")}${recepten.length > 2 ? ` +${recepten.length - 2}` : ""}`
        : x.minimum ? "vaste voorraad" : x.opgemaakt ? `op sinds ${datumNl(x.opgemaakt)}` : "";
      const waarom = [
        recepten.length > 2 && `voor ${recepten.join(", ")}`,
        x.minimum && `vaste voorraad: minstens ${toonHoeveelheid([x.minimum], e, x.ing)}`,
        x.opgemaakt && recepten.length && `op sinds ${datumNl(x.opgemaakt)}`,
      ].filter(Boolean).join(" · ");
      // In de aanbieding ergens tussen nu en wanneer je het nodig hebt.
      const actie = aanbiedingenVan(data, x.slug, vandaag(), x.dag > vandaag() ? x.dag : vandaag())[0];
      return {
        sleutel: x.sleutel, slug: x.slug, ing: x.ing, naam: x.ing.naam, groep: x.ing.groep,
        // Wat je koopt: verpakkingen (met de variant: pot of pak), of de hoeveelheden zelf.
        standaard: pakken || x.rest.map((q) => ({ ...q, slug: x.slug })),
        later: x.later, naVakantie: x.naVakantie, prijs: pakken ? prijsVanPakken(pakken, x.slug, data) : prijsVan(x.rest, x.ing, e), alleenOp, actie,
        hv: alleenOp ? pakTekst || "is op" : pakTekst || toonHoeveelheid(x.rest, e, x.ing),
        kort,
        detail: [waarom,
          pakken && !alleenOp && `nodig: ${toonHoeveelheid(x.rest, e, x.ing)}`,
          x.later && `nodig op ${datumNl(x.dag)}, koop vanaf ${datumNl(x.later)}`,
          x.partijen.length && `in huis: ${toonPartijen(x.partijen, data)}`,
          actie && `aanbieding ${actieDetail(actie, data)}`].filter(Boolean).join(" · "),
      };
    }),
    ...data.boodschappen.extra.map((x) => {
      const ing = data.ingredienten[x.ingredient];
      const actie = ing ? aanbiedingenVan(data, soortVan(data, x.ingredient))[0] : null;
      return { sleutel: sleutelExtra(x.id), extraId: x.id, slug: ing ? x.ingredient : null, ing,
        naam: x.naam, groep: ing?.groep || ZONDER_GROEP, standaard: [], hv: "", actie, kort: "",
        detail: actie ? `aanbieding ${actieDetail(actie, data)}` : "", prijs: null };
    }),
  ];
  // Wat zelf al op de lijst staat (extra's), per soort.
  const extraSoorten = new Set(data.boodschappen.extra.filter((x) => x.ingredient && data.ingredienten[x.ingredient])
    .map((x) => soortVan(data, x.ingredient)));
  // Even nakijken: "in huis" en naar schatting bijna op. Nog genoeg, of kopen?
  const nakijken = lijst.filter((x) => x.status === "nakijken" && !x.naVakantie && !extraSoorten.has(x.slug))
    .sort((a, b) => a.ing.naam.localeCompare(b.ing.naam, "nl"));
  // Slim inslaan: in de aanbieding, blijft lang goed, gebruik je vaak. Niet wat al op de lijst staat.
  const inslaan = koopAdvies(data, lijst).filter((x) => !extraSoorten.has(x.slug));
  // De knop alleen als er producten gekoppeld zijn (anders doet hij niets).
  const gekoppeld = Object.values(data.ingredienten).some((i) => i.product || i.alternatieven);
  const opgehaald = data.aanbiedingen?.opgehaald;
  const inHuis = lijst.filter((x) => x.status === "genoeg" || x.status === "onzeker");
  // Nu kopen, en verse dingen die pas later in de week nodig zijn apart.
  const nu = rijen.filter((r) => !r.later);
  const later = rijen.filter((r) => r.later && !r.naVakantie).sort((a, b) => a.later.localeCompare(b.later));
  // Vlak voor een vakantie: wat niet voor een gerecht is en de reis niet overleeft (vaste voorraad,
  // bijna op, op) wacht tot je terug bent. Telt niet mee en gaat niet mee bij Kopiëren.
  const naVakantie = [...rijen.filter((r) => r.naVakantie), ...lijst.filter((x) => x.naVakantie && x.status === "nakijken")
    .map((x) => ({ naam: x.ing.naam, kort: "bijna op?" }))].sort((a, b) => a.naam.localeCompare(b.naam, "nl"));
  // Terug van vakantie: wat je meestal in huis hebt en nu niet (voorstellen, één tik op de lijst).
  const thuis = lijst.thuis.filter((x) => !extraSoorten.has(x.slug));
  const groepen = [...new Set(nu.map((r) => r.groep))]
    .sort((a, b) => volgorde(a) - volgorde(b) || a.localeCompare(b, "nl"));
  const aantalAf = rijen.filter((r) => af.has(r.sleutel)).length;
  const metPrijs = nu.filter((r) => r.prijs != null && !af.has(r.sleutel));
  const zonderPrijs = nu.filter((r) => r.prijs == null && !r.extraId && !af.has(r.sleutel)).length;
  const totaal = metPrijs.reduce((s, r) => s + r.prijs, 0);
  const onderdelen = lijst.onderdelen.reduce((m, o) => m.set(o.recept, (m.get(o.recept) || 0) + o.keer), new Map());

  // In je mandje (afgevinkt): per ingrediënt de verpakkingen en wat erin zit; de prijs is dan die
  // van wat je pakte. De − en + staan er altijd, maar zijn alleen te zien als het afgevinkt is.
  for (const r of rijen) {
    if (!r.ing) continue;
    r.opties = verpakkingOpties(data, r.slug);
    if (af.has(r.sleutel)) r.prijs = prijsVanMandje(data, r, inMandje(data, r, r.opties));
  }
  const prijsTekst = (p) => (p != null ? `±${euro(p)}` : "");
  // Eén regel: vinkje, naam, hoeveel, prijs. Eronder één korte reden; ▾ toont de rest.
  // "Niet nodig" doet wat past: iets dat op was niet opnieuw voorstellen, anders "heb ik al" (in huis).
  const rijHtml = (r) => `<li class="b-item${af.has(r.sleutel) ? " af" : ""}" data-sleutel="${esc(r.sleutel)}">
    <label class="b-vink"><input type="checkbox" ${af.has(r.sleutel) ? "checked" : ""}>
      <span class="b-tekst"><span class="b-naam">${esc(r.naam)}</span>${r.hv ? ` <span class="b-hv">${esc(r.hv)}</span>` : ""}${actieHtml(r.actie, data)}</span></label>
    <span class="b-prijs" ${r.prijs == null ? "hidden" : ""}>${esc(prijsTekst(r.prijs))}</span>
    ${r.opties ? `<div class="b-mandje" role="group" aria-label="In je mandje"></div>` : ""}
    <span class="b-acties">
      ${r.detail ? `<button class="ikoonknop stil draai" data-meer aria-expanded="false" aria-label="Meer over ${esc(r.naam)}" title="Meer">${ikoon("chevron-down")}</button>` : ""}
      ${r.slug && !r.extraId ? `<button class="ikoonknop" data-nietnodig title="${r.alleenOp ? "Niet nodig: niet opnieuw kopen" : "Heb ik al (in huis)"}" aria-label="${r.alleenOp ? "Niet nodig" : "Heb ik al"}">${ikoon("house")}</button>` : ""}
      ${r.extraId ? `<button class="ikoonknop stil" data-extraweg aria-label="Weghalen" title="Weghalen">${ikoon("x")}</button>` : ""}
    </span>
    ${r.kort ? `<small class="b-detail">${esc(r.kort)}</small>` : ""}
    ${r.detail ? `<small class="b-detail b-extra" hidden>${esc(r.detail)}</small>` : ""}</li>`;

  // "Voor 5 maaltijden (wo–vr)", open te klappen naar de gerechten zelf.
  const dagenMenu = gerechten.map((g) => g.dag).filter(Boolean).sort();
  const periode = dagenMenu.length ? ` (${datumNl(dagenMenu[0]).split(" ")[0]}${dagenMenu.at(-1) !== dagenMenu[0] ? `–${datumNl(dagenMenu.at(-1)).split(" ")[0]}` : ""})` : "";
  // Aanbiedingen: één regel onderaan (met de vermelding van de bron, zoals PrijsProfeet vraagt).
  const winkel = gekoppeld ? `<div class="b-winkel">
      <span class="b-winkelstatus" title="Alleen wat per kg minstens 10% goedkoper is dan normaal. Controleer de prijs in de winkel.">${ikoon("badge-percent")}
        ${heeftAanbiedingen(data) ? `Aanbiedingen AH en Jumbo, ${esc(datumNl(opgehaald))}`
          : opgehaald ? `Aanbiedingen van ${esc(datumNl(opgehaald))} verlopen` : "Nog geen aanbiedingen"}
        · via <a href="https://www.prijsprofeet.nl" target="_blank" rel="noopener">PrijsProfeet</a></span>
      <span class="alleen-laptop b-winkelknoppen">
        <button class="knop klein" data-taak="bijwerken" ${bezig ? "disabled" : ""}
          title="Haalt de gewone Jumboprijzen en de aanbiedingen van AH en Jumbo op (±2 minuten)">${ikoon("refresh-cw")}${bezig ? "Bezig…" : "Prijzen bijwerken"}</button>
        <span class="b-taakstatus" aria-live="polite"></span>
      </span>
    </div>` : "";

  main.innerHTML = `
    <div class="kopregel"><h1 class="paginatitel">Boodschappen</h1>
      ${rijen.length ? `<button class="knop klein" id="kopieer" title="Kopiëren, om in een berichtje of notitie te plakken">${ikoon("copy")}Kopiëren</button>` : ""}</div>
    ${gerechten.length ? `<details class="voor"><summary>${ikoon("calendar")} ${gerechten.length} ${gerechten.length === 1 ? "maaltijd" : "maaltijden"}${esc(periode)}${
      metPrijs.length ? ` · ±${esc(euro(totaal))}${zonderPrijs ? ` <small title="${zonderPrijs} zonder prijs">+ ?</small>` : ""}` : ""}</summary>
      <p>${gerechten.map((g) => `<a href="#/recept/${esc(g.recept)}">${esc(data.recepten[g.recept].titel)}</a> <small>(${g.porties}${g.dag ? `, ${esc(datumNl(g.dag))}` : ""})</small>`).join(", ")}
        · <a href="#/">menu aanpassen</a></p>
      ${onderdelen.size ? `<p class="hint">Al gemaakt: ${[...onderdelen].map(([id, keer]) =>
        `${esc(data.recepten[id]?.titel || id)} (${breuk(keer)}×)`).join(", ")}; daarvoor hoef je niets te kopen.</p>` : ""}</details>`
      : `<p class="voor">Nog niets op het menu. <a href="#/">Kies wat je gaat eten</a>.</p>`}
    <form class="b-toevoegen" autocomplete="off">
      <input name="naam" list="b-ingredienten" placeholder="Zelf iets toevoegen…" aria-label="Zelf iets toevoegen">
      ${ingredientKeuzelijst(data, "b-ingredienten")}
      <button class="knop" type="submit" aria-label="Toevoegen">${ikoon("plus")}<span class="breed-tekst">Toevoegen</span></button>
    </form>
    ${rijen.length ? `<p class="legenda"><span>${ikoon("house")} heb ik al</span><span>${ikoon("chevron-down")} meer</span></p>` : ""}
    ${nu.length ? groepen.map((g) => `<section class="categorie"><h2>${esc(groepTitel(g))}</h2>
      <ul class="blijst">${nu.filter((r) => r.groep === g).sort((a, b) => a.naam.localeCompare(b.naam, "nl")).map(rijHtml).join("")}</ul></section>`).join("")
      : gerechten.length && !later.length ? `<p class="leeg-tekst">Je hebt alles in huis.</p>` : ""}
    ${thuis.length ? `<section class="categorie b-slim"><h2 class="met-ik">${ikoon("house")}Meestal in huis <small>terug van vakantie: nu niet in huis</small></h2>
      <ul class="blijst">${thuis.map((x) => `<li class="b-item" data-slug="${esc(x.slug)}">
        <span class="b-naam" title="${esc(`Koop je meestal elke ±${nl(gaatMee(data, x.slug))} dagen`)}">${esc(x.ing.naam)}</span>
        <span class="b-acties"><button class="ikoonknop" data-inslaan title="Op de lijst" aria-label="Op de lijst">${ikoon("shopping-cart")}</button></span></li>`).join("")}</ul></section>` : ""}
    ${later.length ? `<section class="categorie later"><h2 class="met-ik">${ikoon("clock")}Later kopen <small>vers, pas later nodig</small></h2>
      <ul class="blijst">${later.map(rijHtml).join("")}</ul></section>` : ""}
    ${naVakantie.length ? `<details class="b-inhuis b-navakantie"><summary>${ikoon("plane")} Na je vakantie (${naVakantie.length})</summary>
      <p class="hint">Niet voor een gerecht en het blijft niet goed tot je terug bent: na je vakantie staat het hier vanzelf weer.</p>
      <ul class="blijst">${naVakantie.map((r) => r.sleutel ? rijHtml(r) : `<li class="b-item"><span class="b-naam">${esc(r.naam)}</span>
        <small class="b-detail">${esc(r.kort)}</small></li>`).join("")}</ul></details>` : ""}
    ${aantalAf ? `<div class="knoppen b-klaar"><button class="knop primair" id="naar-voorraad">${ikoon("check")}Klaar met winkelen (${aantalAf})</button></div>` : ""}
    ${nakijken.length ? `<section class="categorie b-nakijken"><h2 class="met-ik">${ikoon("circle-help")}Even nakijken <small>bijna op?</small></h2>
      <ul class="blijst">${nakijken.map((x) => `<li class="b-item" data-slug="${esc(x.slug)}">
        <span class="b-naam" title="${esc(tussendoor(data, x.slug) ? `Gaat meestal ±${nl(gaatMee(data, x.slug))} dagen mee (uit je aankopen)`
          : `Naar schatting ±${nl(Math.min(100, Math.round(x.bijnaOp * 10) * 10))}% gebruikt sinds het kopen`)}">${esc(x.ing.naam)}</span>
        <span class="b-acties"><button class="ikoonknop" data-genoeg title="Nog genoeg (de app begint opnieuw met tellen)" aria-label="Nog genoeg">${ikoon("check")}</button>
          <button class="ikoonknop" data-kopen title="Op de lijst" aria-label="Op de lijst">${ikoon("shopping-cart")}</button></span></li>`).join("")}</ul></section>` : ""}
    ${inHuis.length ? `<details class="b-inhuis"><summary>Al in huis (${inHuis.length})</summary>
      <ul class="blijst">${inHuis.sort((a, b) => a.ing.naam.localeCompare(b.ing.naam, "nl")).map((x) => `<li class="b-item">
        <span class="b-naam">${esc(x.ing.naam)}</span>
        <small class="b-detail">${x.nodig.length ? `nodig ${esc(toonHoeveelheid(x.nodig, e, x.ing))} · ` : ""}in huis${x.partijen.some((p) => p.hoeveelheid != null)
          ? `: ${esc(toonPartijen(x.partijen.filter((p) => p.hoeveelheid != null), data))}` : ""}${x.status === "onzeker" ? " (genoeg?)" : ""}</small>
      </li>`).join("")}</ul>
      <p class="hint">Klopt iets niet? Pas het aan bij <a href="#/voorraad">Voorraad</a>.</p></details>` : ""}
    ${inslaan.length ? `<section class="categorie b-slim"><h2 class="met-ik">${ikoon("badge-percent")}Slim inslaan <small>aanbieding, lang houdbaar</small></h2>
      <ul class="blijst">${inslaan.map((x) => `<li class="b-item" data-slug="${esc(x.slug)}">
        <span class="b-naam" title="${esc(actieDetail(x.a, data))}">${esc(x.ing.naam)}</span>${actieHtml(x.a, data)}
        <span class="b-acties"><button class="ikoonknop" data-inslaan title="Op de lijst" aria-label="Op de lijst">${ikoon("shopping-cart")}</button></span></li>`).join("")}</ul></section>` : ""}
    ${winkel}
    ${verslag ? `<details class="b-verslag" open><summary>${esc(verslag.kop)}</summary>${verslag.html}</details>` : ""}`;

  // Prijzen en aanbiedingen bijwerken: alleen als je op de knop drukt.
  main.querySelector("[data-taak]")?.addEventListener("click", async (ev) => {
    const status = main.querySelector(".b-taakstatus");
    bezig = true;
    ev.currentTarget.disabled = true;
    ev.currentTarget.textContent = "Bezig…";
    try {
      const u = await taak("bijwerken", (st) => { status.textContent = `${Math.round(st.voortgang * 100)}% · ${st.tekst}`; });
      const lijst = (xs, f) => (xs.length ? `<ul>${xs.map((x) => `<li>${esc(f(x))}</li>`).join("")}</ul>` : "");
      const p = u.prijzen, a = u.aanbiedingen;
      verslag = {
        kop: [p && `${p.veranderd.length} prijzen veranderd${p.verdacht.length ? `, ${p.verdacht.length} om te controleren` : ""}`,
          a && `${a.aantal} aanbiedingen voor ${a.ingredienten} ingrediënten`, u.fouten.length && "niet alles gelukt"]
          .filter(Boolean).join(" · "),
        html: (p ? lijst(p.veranderd, (x) => `${x.naam}: ${x.oud == null ? "nog geen prijs" : euro(x.oud)} → ${euro(x.nieuw)} per kg`)
            + (p.verdacht.length ? `<p>Niet overgenomen (heel andere prijs, misschien een ander product):</p>${lijst(p.verdacht, (x) => x)}` : "")
            + (p.niet_gevonden.length ? `<p>Niet meer gevonden bij Jumbo (prijs blijft zoals hij was):</p>${lijst(p.niet_gevonden, (x) => x)}` : "")
          : "")
          + (u.fouten.length ? `<p>Niet gelukt (de oude gegevens blijven staan):</p>${lijst(u.fouten, (x) => x)}` : ""),
      };
    } catch (err) {
      melding(err.message);
    }
    bezig = false;
    laad(true).then(herteken, fout);
  });

  // Als extra op de lijst (Slim inslaan, of "Kopen" bij Even nakijken).
  const opDeLijst = (slug) => {
    const item = { id: nieuwId(), naam: data.ingredienten[slug].naam, ingredient: slug };
    return wijzig("boodschappen", (doc) => { doc.extra.push(item); }).then(herteken, fout);
  };
  main.querySelectorAll("[data-inslaan], [data-kopen]").forEach((b) => b.addEventListener("click", () => opDeLijst(b.closest("li").dataset.slug)));

  // In je mandje: − en +, zelf een getal intikken, een andere verpakking kiezen.
  const mandjes = new Map(); // sleutel → {terug(): weer wat de lijst voorstelt}
  main.querySelectorAll(".b-mandje").forEach((el) => {
    const li = el.closest("li");
    const r = rijen.find((x) => x.sleutel === li.dataset.sleutel);
    const prijsEl = li.querySelector(".b-prijs");
    let lijst = inMandje(data, r, r.opties);
    toonMandje(el, lijst, r.opties, e);
    const zet = (nieuw) => {
      lijst = nieuw;
      toonMandje(el, lijst, r.opties, e);
      const p = prijsVanMandje(data, r, lijst);
      prijsEl.textContent = prijsTekst(p);
      prijsEl.hidden = p == null;
      wacht.set(r.sleutel, lijst);
      straksBewaren();
    };
    // Uitgevinkt: het mandje is weer wat de lijst voorstelt.
    mandjes.set(r.sleutel, { terug: () => { lijst = inMandje(data, r, r.opties, null); toonMandje(el, lijst, r.opties, e); } });
    const waar = (t) => [...el.children].indexOf(t.closest(".bm-regel"));
    const zonder = (i) => lijst.filter((_, k) => k !== i);
    const met = (i, q) => lijst.map((x, k) => (k === i ? q : x));
    el.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-stap]");
      if (!b) return;
      const i = waar(b);
      const q = lijst[i];
      const s = stapVan(q.eenheid, e);
      const n = q.hoeveelheid;
      // Naar het volgende hele getal (1,5 blik → 2 of 1; 230 g → 250 of 200).
      if (b.dataset.stap === "1") return zet(met(i, mandjeRegel(q.ingredient, q.eenheid, rond(n == null ? s : (Math.floor(n / s + 1e-9) + 1) * s, q.eenheid, e))));
      if (n != null && n > s + 1e-9) return zet(met(i, mandjeRegel(q.ingredient, q.eenheid, rond((Math.ceil(n / s - 1e-9) - 1) * s, q.eenheid, e))));
      if (lijst.length > 1) zet(zonder(i));
    });
    el.addEventListener("change", (ev) => {
      const i = waar(ev.target);
      const q = lijst[i];
      if (ev.target.matches("select")) {
        const nieuw = omzetten(q, r.opties.find((o) => o.waarde === ev.target.value), data);
        // Die verpakking stond er al: samen één regel.
        const j = lijst.findIndex((x, k) => k !== i && x.ingredient === nieuw.ingredient && x.eenheid === nieuw.eenheid);
        if (j === -1) return zet(met(i, nieuw));
        const som = nieuw.hoeveelheid == null && lijst[j].hoeveelheid == null ? null : (nieuw.hoeveelheid ?? 0) + (lijst[j].hoeveelheid ?? 0);
        return zet(met(j, mandjeRegel(nieuw.ingredient, nieuw.eenheid, som)).filter((_, k) => k !== i));
      }
      // Zelf ingetikt. Leeg = "genoeg" (in huis, zonder te tellen); 0 haalt een van meer regels weg.
      const t = ev.target.value.trim();
      const v = t === "" ? null : rond(Number(t.replace(",", ".")), q.eenheid, e);
      if (ev.target.validity.badInput || Number.isNaN(v) || v < 0) return toonMandje(el, lijst, r.opties, e); // terug naar wat er stond
      if (v === 0) return lijst.length > 1 ? zet(zonder(i)) : toonMandje(el, lijst, r.opties, e);
      zet(met(i, mandjeRegel(q.ingredient, q.eenheid, v)));
    });
  });

  // Afvinken
  const huidige = new Set(rijen.map((r) => r.sleutel));
  main.querySelectorAll(".blijst input[type=checkbox]").forEach((cb) => cb.addEventListener("change", () => {
    const sleutel = cb.closest("li").dataset.sleutel;
    cb.closest("li").classList.toggle("af", cb.checked);
    if (!cb.checked) {
      wacht.delete(sleutel);
      mandjes.get(sleutel)?.terug();
    }
    wijzig("boodschappen", (doc) => {
      const s = new Set(doc.afgevinkt.filter((k) => huidige.has(k)));
      if (cb.checked) s.add(sleutel); else s.delete(sleutel);
      doc.afgevinkt = [...s];
      // In je mandje: alleen wat afgevinkt is.
      if (doc.mandje) for (const k of Object.keys(doc.mandje)) if (!s.has(k)) delete doc.mandje[k];
      if (doc.mandje && !Object.keys(doc.mandje).length) delete doc.mandje;
      delete doc.gekocht; // van vroeger: hoeveel je kocht vul je nu in bij "Klaar met winkelen"
    }).then(herteken, fout);
  }));

  // ▾: de rest van de uitleg (in huis, aanbieding, wanneer nodig).
  main.querySelectorAll("[data-meer]").forEach((b) => b.addEventListener("click", () => {
    const extra = b.closest("li").querySelector(".b-extra");
    extra.hidden = !extra.hidden;
    b.setAttribute("aria-expanded", String(!extra.hidden));
  }));

  // "Niet nodig" bij iets voor het menu of de vaste voorraad: "heb ik al", in de voorraad als genoeg in huis.
  const hebIkAl = (r) => {
    wijzig("voorraad", (doc) => {
      // Een partij zonder hoeveelheid = "genoeg in huis".
      if (!doc.ingredienten.some((p) => soortVan(data, p.ingredient) === r.slug && p.hoeveelheid == null)) {
        // Met datum: vanaf vandaag telt de app hoeveel je ervan gebruikt.
        doc.ingredienten.push({ id: nieuwId(), ingredient: r.slug, plek: standaardPlek(r.ing, data), gekocht: vandaag() });
      }
    }).then((d) => { melding(`${r.naam} staat in de voorraad`); herteken(d); }, fout);
  };

  // "Nog genoeg": de schatting klopte niet; vanaf vandaag opnieuw tellen.
  main.querySelectorAll("[data-genoeg]").forEach((b) => b.addEventListener("click", () => {
    const slug = b.closest("li").dataset.slug;
    const naam = data.ingredienten[slug]?.naam || slug;
    const vanSoort = (p) => soortVan(data, p.ingredient) === slug && (p.hoeveelheid == null || tussendoor(data, slug));
    const voor = data.voorraad.ingredienten.filter(vanSoort).map((p) => ({ ...p }));
    wijzig("voorraad", (doc) => {
      for (const p of doc.ingredienten.filter(vanSoort)) p.geteld = vandaag();
    }).then((d) => {
      melding(`${naam}: de app vraagt het later opnieuw`, () => wijzig("voorraad", (doc) => {
        doc.ingredienten = [...doc.ingredienten.filter((p) => !vanSoort(p)), ...voor];
      }));
      herteken(d);
    }, fout);
  }));

  // "Niet nodig" bij iets dat alleen op de lijst staat omdat het op was: niet meer voorstellen
  // (de regel in het logboek blijft). Anders: heb ik al.
  main.querySelectorAll("[data-nietnodig]").forEach((b) => b.addEventListener("click", () => {
    const r = rijen.find((x) => x.sleutel === b.closest("li").dataset.sleutel);
    if (!r.alleenOp) return hebIkAl(r);
    const ids = new Set((data.logboek.opgemaakt || [])
      .filter((o) => !o.niet_kopen && soortVan(data, o.ingredient) === r.slug).map((o) => o.id));
    const zet = (aan) => wijzig("logboek", (doc) => {
      for (const o of doc.opgemaakt || []) if (ids.has(o.id)) { if (aan) o.niet_kopen = true; else delete o.niet_kopen; }
    });
    zet(true).then((d) => { melding(`${r.naam} staat niet meer op de lijst`, () => zet(false)); herteken(d); }, fout);
  }));

  main.querySelectorAll("[data-extraweg]").forEach((b) => b.addEventListener("click", () => {
    const sleutel = b.closest("li").dataset.sleutel;
    const id = rijen.find((x) => x.sleutel === sleutel).extraId;
    wacht.delete(sleutel);
    wijzig("boodschappen", (doc) => {
      doc.extra = doc.extra.filter((x) => x.id !== id);
      doc.afgevinkt = doc.afgevinkt.filter((k) => k !== sleutel);
    }).then(herteken, fout);
  }));

  main.querySelector(".b-toevoegen").addEventListener("submit", (e) => {
    e.preventDefault();
    const tekst = e.target.naam.value.trim();
    if (!tekst) return;
    const slug = vindIngredient(data, tekst);
    const item = { id: nieuwId(), naam: slug ? data.ingredienten[slug].naam : tekst, ...(slug ? { ingredient: slug } : {}) };
    wijzig("boodschappen", (doc) => { doc.extra.push(item); }).then((d) => {
      herteken(d);
      main.querySelector(".b-toevoegen input").focus();
    }, fout);
  });

  // Na het winkelen: nakijken wat je kocht, dan in de voorraad. Eerst bewaren wat er nog in je mandje wachtte.
  main.querySelector("#naar-voorraad")?.addEventListener("click", () => bewaarMandje()
    .then((d) => afrekenen(d || data, rijen.filter((r) => af.has(r.sleutel)), herteken), fout));

  main.querySelector("#kopieer")?.addEventListener("click", () => {
    const regel = (r) => `- ${r.naam}${r.hv ? ` (${r.hv})` : ""}`;
    const laterOpen = later.filter((r) => !af.has(r.sleutel));
    const tekst = [...groepen.map((g) => {
      const open = nu.filter((r) => r.groep === g && !af.has(r.sleutel));
      return open.length ? `${groepTitel(g)}\n${open.map(regel).join("\n")}` : "";
    }), laterOpen.length ? `Later kopen\n${laterOpen.map((r) => `${regel(r)}, vanaf ${datumNl(r.later)}`).join("\n")}` : ""]
      .filter(Boolean).join("\n\n");
    navigator.clipboard.writeText(tekst || "Alles is afgevinkt.")
      .then(() => melding("Gekopieerd: plak het in een berichtje of notitie"), () => melding("Kopiëren lukte niet"));
  });
}

// "Klaar met winkelen": per afgevinkt ingrediënt wat je kocht (welke verpakking, dus ook welke
// variant: pot of pak), hoeveel en waar het heen gaat; alles al ingevuld zoals op de lijst. Leeg =
// "in huis, genoeg". Niet gekocht (uitgevinkt) blijft op de lijst. Dingen zonder ingrediënt
// (wc-papier) gaan gewoon van de lijst.
// Van iets dat je ook tussendoor eet: wat er nog lag (een "hooguit"-voorraad). Waarschijnlijk op als
// het over datum is of langer ligt dan het meestal meegaat; dat staat dan al aangevinkt.
function vorigeKeer(data, slug) {
  if (!tussendoor(data, slug)) return null;
  const oud = partijenVan(data, slug);
  if (!oud.length) return null;
  const n = gaatMee(data, soortVan(data, slug));
  const weg = (p) => (opTegen(p, data) && dagenTot(opTegen(p, data)) < 0) || (n && (p.geteld || p.gekocht) && -dagenTot(p.geteld || p.gekocht) >= n);
  const sinds = oud.map((p) => p.gekocht).filter(Boolean).sort()[0];
  return { oud, op: oud.every(weg), tekst: `${toonPartijen(oud, data)}${sinds ? `, gekocht ${datumNl(sinds)}` : ""}` };
}

function afrekenen(data, gekocht, klaar) {
  const e = data.eenheden;
  const items = gekocht.filter((r) => r.ing).map((r) => {
    const opties = verpakkingOpties(data, r.slug);
    // Beginstand: wat je in je mandje zette, anders wat de lijst voorstelde, anders één verpakking.
    const regels = inMandje(data, r, opties).map((q) => ({ waarde: `${q.ingredient}|${q.eenheid}`, hoeveelheid: q.hoeveelheid ?? "" }));
    const eerste = opties.find((o) => o.waarde === regels[0].waarde);
    return { r, opties, regels, plek: standaardPlek(ingVan(data, eerste?.slug || r.slug), data), vorige: vorigeKeer(data, r.slug) };
  });
  const zonder = gekocht.filter((r) => !r.ing);

  const dlg = document.createElement("dialog");
  dlg.className = "dialoog";
  dlg.innerHTML = `<form novalidate>
    <h2 class="dl-kop">Klaar met winkelen</h2>
    <p class="hint">Pas aan wat je anders kocht. Leeg = "in huis"; uitgevinkt blijft op de lijst.</p>
    <ul class="afrekenen">${items.map((it, i) => `<li data-i="${i}">
      <label class="vink ar-naam"><input type="checkbox" data-mee checked> <b>${esc(it.r.naam)}</b></label>
      <div class="ar-regels">${it.regels.map((x) => regelHtml(it.opties, x)).join("")}</div>
      <div class="ar-onder"><button type="button" class="linkknop" data-regel>+ nog iets</button>
        <select data-plek aria-label="Waar">${PLEKKEN.map(([p, n]) => `<option value="${p}" ${p === it.plek ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      ${it.vorige ? `<label class="vink ar-vorige" title="Je eet het ook tussendoor, dus de app weet niet precies wat er nog is"><input type="checkbox" data-vorige ${it.vorige.op ? "checked" : ""}>
        <small>Wat er nog lag is op: ${esc(it.vorige.tekst)}</small></label>` : ""}
    </li>`).join("")}</ul>
    ${zonder.length ? `<p class="hint">Gaat ook van de lijst: ${esc(zonder.map((r) => r.naam).join(", "))}.</p>` : ""}
    <p class="fout" hidden></p>
    <div class="knoppen"><button class="knop primair" type="submit">In de voorraad</button>
      <button class="knop" type="button" data-annuleer>Annuleren</button></div>
  </form>`;
  document.body.append(dlg);
  const form = dlg.querySelector("form");
  const foutEl = dlg.querySelector(".fout");
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelector("[data-annuleer]").addEventListener("click", () => dlg.close());
  form.addEventListener("click", (ev) => {
    const li = ev.target.closest("li[data-i]");
    if (!li) return;
    const it = items[li.dataset.i];
    if (ev.target.closest("[data-regel]")) {
      li.querySelector(".ar-regels").insertAdjacentHTML("beforeend", regelHtml(it.opties, { waarde: it.opties[0].waarde, hoeveelheid: "" }));
    } else if (ev.target.closest("[data-regelweg]") && li.querySelectorAll(".ar-regel").length > 1) {
      ev.target.closest(".ar-regel").remove();
    }
  });
  form.addEventListener("change", (ev) => {
    const li = ev.target.closest("li[data-i]");
    if (li && ev.target.matches("[data-mee]")) li.classList.toggle("niet", !ev.target.checked);
  });

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const knop = form.querySelector("[type=submit]");
    // Wat er gekocht is: [{r, plek, regels: [{optie, hoeveelheid|null}]}]
    const mee = [];
    for (const li of form.querySelectorAll("li[data-i]")) {
      if (!li.querySelector("[data-mee]").checked) continue;
      const it = items[li.dataset.i];
      const regels = leesRegels(li, it.opties, it.r.naam);
      if (typeof regels === "string") {
        foutEl.textContent = regels;
        foutEl.hidden = false;
        return;
      }
      mee.push({ r: it.r, plek: li.querySelector("[data-plek]").value, regels, vorigeOp: !!li.querySelector("[data-vorige]")?.checked });
    }
    knop.disabled = true;
    try {
      let d = data;
      const voorVoorraad = d.voorraad.ingredienten.map((p) => ({ ...p }));
      const voorLijst = { extra: d.boodschappen.extra.map((x) => ({ ...x })), afgevinkt: [...d.boodschappen.afgevinkt],
        mandje: d.boodschappen.mandje ? JSON.parse(JSON.stringify(d.boodschappen.mandje)) : null };
      // Wat er van vorige keer nog lag en op is (alleen bij wat je ook tussendoor eet).
      const opSoorten = new Set(mee.filter((x) => x.vorigeOp).map((x) => soortVan(data, x.r.slug)));
      d = await wijzig("voorraad", (doc) => {
        doc.ingredienten = doc.ingredienten.filter((p) => !opSoorten.has(soortVan(data, p.ingredient)));
        for (const x of mee) {
          for (const { optie, hoeveelheid } of x.regels) {
            inVoorraad(doc.ingredienten, optie.slug, hoeveelheid == null ? [] : [{ hoeveelheid, eenheid: optie.eenheid }], d, vandaag(), x.plek);
          }
        }
      });
      // In het logboek: wat je kocht (daaruit leert de app hoe lang iets meegaat) en wat op was.
      const logIds = new Set();
      d = await wijzig("logboek", (doc) => {
        logIds.clear();
        for (const id of ingekochtLoggen(doc, data, mee.flatMap((x) => x.regels.map((y) => y.optie.slug)))) logIds.add(id);
        for (const s of opSoorten) {
          const id = nieuwId();
          logIds.add(id);
          (doc.opgemaakt ||= []).push({ id, datum: vandaag(), ingredient: s });
        }
      });
      // Van de lijst: wat gekocht is, en de extra's zonder ingrediënt. Afvinken begint opnieuw.
      const weg = new Set([...mee.map((x) => x.r.sleutel), ...zonder.map((r) => r.sleutel)]);
      d = await wijzig("boodschappen", (doc) => {
        doc.extra = doc.extra.filter((x) => !weg.has(sleutelExtra(x.id)));
        doc.afgevinkt = [];
        delete doc.mandje;
        delete doc.gekocht;
      });
      dlg.close();
      melding(`${mee.length} ${mee.length === 1 ? "ding" : "dingen"} in de voorraad gezet`, async () => {
        await wijzig("logboek", (doc) => {
          doc.ingekocht = (doc.ingekocht || []).filter((x) => !logIds.has(x.id));
          doc.opgemaakt = (doc.opgemaakt || []).filter((x) => !logIds.has(x.id));
        });
        await wijzig("voorraad", (doc) => { doc.ingredienten = voorVoorraad; });
        await wijzig("boodschappen", (doc) => {
          doc.extra = voorLijst.extra;
          doc.afgevinkt = voorLijst.afgevinkt;
          if (voorLijst.mandje) doc.mandje = voorLijst.mandje;
        });
      });
      klaar(d);
    } catch (err) {
      foutEl.textContent = err.message;
      foutEl.hidden = false;
      knop.disabled = false;
    }
  });
  dlg.showModal();
}
