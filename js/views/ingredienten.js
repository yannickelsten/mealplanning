import { bewaarIngredient, laad } from "../store.js";
import { rekenIng, VOEDING_KEYS } from "../voeding.js";
import { datumNl, esc, euro, groepNaam, melding, nl, slugVan, terugNaar } from "../util.js";
import { pakVanLink } from "../planning.js";

const ROLLEN = ["eiwitbron", "peulvrucht", "groente", "fruit", "koolhydraat", "zuivel",
  "smaakmaker", "kruid", "vet", "snack", "overig"];
const f = { zoek: "", controleren: false };

function gebruik(data) {
  const m = {};
  for (const r of Object.values(data.recepten)) {
    const lijnen = [...(r.stappen || []).flatMap((s) => s.ingredienten || []),
      ...(r.keuzes?.opties || []).flatMap((o) => o.ingredienten || [])];
    for (const x of new Set(lijnen.map((l) => l.ingredient).filter(Boolean))) (m[x] ||= []).push(r);
  }
  return m;
}

// Varianten (merken) per algemene soort: {soort: [slug…]}
function variantenPer(data) {
  const m = {};
  for (const [s, i] of Object.entries(data.ingredienten)) if (i.soort) (m[i.soort] ||= []).push(s);
  return m;
}

const twijfel = (i) => i.controleren || (i.per_100g == null && !i.verwaarloosbaar);

export function ingredientenLijst(main, data) {
  const gebruikt = gebruik(data);
  const varianten = variantenPer(data);
  main.innerHTML = `
    <div class="kopregel"><h1 class="paginatitel">Ingrediënten</h1>
      <a class="knop" href="#/ingredient/nieuw">+ Nieuw ingrediënt</a></div>
    <div class="zoekbalk">
      <input type="search" id="zoek" placeholder="Zoek ingrediënt…" value="${esc(f.zoek)}" autocomplete="off">
      <label class="vink"><input type="checkbox" id="contr" ${f.controleren ? "checked" : ""}> alleen te controleren</label>
    </div>
    <div id="lijst"></div>`;
  const lijst = main.querySelector("#lijst");
  const opNaam = ([, a], [, b]) => a.naam.localeCompare(b.naam, "nl");
  const rijHtml = ([s, i], klasse = "") => {
    // Een algemene soort toont de waarden van zijn standaardmerk (grijs).
    const r = rekenIng(data.ingredienten, s);
    const geerfd = (veld) => i[veld] == null && r[veld] != null;
    const titel = i.standaard ? ` title="van ${esc(data.ingredienten[i.standaard]?.naam)}"` : "";
    const isStandaard = i.soort && data.ingredienten[i.soort]?.standaard === s;
    return `<tr data-slug="${esc(s)}"${klasse ? ` class="${klasse}"` : ""}>
      <td><a href="#/ingredient/${esc(s)}">${esc(i.naam)}</a>
        ${twijfel(r) ? `<span class="badge waarsch">controleren</span>` : ""}
        ${i.bron === "standaard" ? `<span class="badge">standaardwaarde</span>` : ""}
        ${varianten[s] ? `<span class="badge soort">${varianten[s].length} varianten</span>` : ""}
        ${isStandaard ? `<span class="badge" title="De algemene naam rekent met deze variant">standaard</span>` : ""}</td>
      ${VOEDING_KEYS.map((k) => `<td class="num${geerfd("per_100g") ? " geerfd" : ""}"${geerfd("per_100g") ? titel : ""}>${
        r.per_100g ? nl(r.per_100g[k], 1) : (r.verwaarloosbaar ? "–" : "?")}</td>`).join("")}
      <td class="num${geerfd("prijs_per_kg") ? " geerfd" : ""}">${r.prijs_per_kg != null ? nl(r.prijs_per_kg, 2) : ""}</td>
      <td class="num">${gebruikt[s]?.length || ""}</td></tr>`;
  };

  const toon = () => {
    const z = f.zoek.toLowerCase();
    const past = ([s, i]) => (!z || i.naam.toLowerCase().includes(z))
      && (!f.controleren || twijfel(rekenIng(data.ingredienten, s)));
    // Hoofdregels: alles wat geen variant is. Varianten komen eronder, op naam.
    // Past alleen een variant bij het zoeken, dan staat de algemene naam erboven (grijs).
    const blokken = Object.entries(data.ingredienten)
      .filter(([, i]) => !i.soort || !data.ingredienten[i.soort])
      .map(([s, i]) => {
        const kinderen = (varianten[s] || []).map((v) => [v, data.ingredienten[v]]).sort(opNaam);
        const zelf = past([s, i]);
        const zichtbaar = zelf ? kinderen : kinderen.filter(past);
        return zelf || zichtbaar.length ? { s, i, zelf, kinderen: zichtbaar } : null;
      })
      .filter(Boolean);
    const groepen = [...new Set(blokken.map((b) => b.i.groep))].sort((a, b) => a.localeCompare(b, "nl"));
    lijst.innerHTML = groepen.map((g) => `
      <section class="categorie"><h2>${esc(groepNaam(g))}</h2>
      <div class="tabel-wrap"><table class="tabel">
        <thead><tr><th>Naam</th><th>kcal</th><th>vet</th><th>kh</th><th>eiwit</th><th>€/kg</th><th>recepten</th></tr></thead>
        <tbody>${blokken.filter((b) => b.i.groep === g).sort((a, b) => opNaam([, a.i], [, b.i]))
          .map((b) => rijHtml([b.s, b.i], [b.kinderen.length ? "heeft-varianten" : "", b.zelf ? "" : "context"].filter(Boolean).join(" "))
            + b.kinderen.map((k, n) => rijHtml(k, `variant${n === b.kinderen.length - 1 ? " laatste" : ""}`)).join(""))
          .join("")}
        </tbody></table></div></section>`).join("")
      || `<p class="leeg-tekst">Geen ingrediënten gevonden.</p>`;
  };
  toon();
  main.querySelector("#zoek").addEventListener("input", (e) => { f.zoek = e.target.value; toon(); });
  main.querySelector("#contr").addEventListener("change", (e) => { f.controleren = e.target.checked; toon(); });
  lijst.addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-slug]");
    if (tr && !e.target.closest("a")) location.hash = `#/ingredient/${tr.dataset.slug}`;
  });
}

const veld = (label, html, hint = "") =>
  `<label class="veld"><span>${label}</span>${html}${hint ? `<small>${hint}</small>` : ""}</label>`;
const waarde = (v) => (v == null ? "" : esc(v));

// Winkelproducten (tools/prijzen.py) staan als webadres bij een ingrediënt: "product" = het
// Jumbo-product dat je normaal koopt (geeft de prijs), "alternatieven" = andere producten die
// meetellen voor aanbiedingen (alleen bij de algemene naam, niet bij een variant).
const WINKEL_URL = { jumbo: "https://www.jumbo.com/producten/", ah: "https://www.ah.nl/producten/product/" };
const WINKEL = { jumbo: "Jumbo", ah: "AH" };
const winkelVan = (url) => Object.keys(WINKEL_URL).find((w) => url?.startsWith(WINKEL_URL[w]) && url.length > WINKEL_URL[w].length) || null;
// Plakken mag slordig: zonder www, met ?zoekwoorden of #stukje erachter.
const schoonAdres = (t) => t.trim().replace(/[?#].*$/, "").replace(/\/+$/, "")
  .replace(/^(https?:\/\/)?(www\.)?(jumbo\.com|ah\.nl)\//, "https://www.$3/");
// Leesbare naam uit het adres, zonder iets op te halen: "Jumbo tofu naturel 375g", "Hak kikkererwten (AH)".
function productNaam(url) {
  const w = winkelVan(url);
  if (!w) return url;
  const l = url.slice(WINKEL_URL[w].length).replace(w === "ah" ? /^wi\d+\// : /-\d+[A-Z]+$/, "");
  let naam;
  try { naam = decodeURIComponent(l); } catch { naam = l; }
  naam = naam.replace(/-/g, " ").trim().replace(/^ah\b/i, "AH").replace(/^jumbo\b/i, "Jumbo");
  naam = naam.charAt(0).toUpperCase() + naam.slice(1);
  return naam.startsWith(WINKEL[w]) ? naam : `${naam} (${WINKEL[w]})`;
}
const productLink = (url) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(productNaam(url))} ↗</a>`;
// Iets tonen als tekst met "wijzigen" ernaast; pas na een klik verschijnt het invoerveld.
const wijzigbaar = (label, tekst, invoer, { open = false, knop = "wijzigen" } = {}) => `<div class="koop"><span>${label}</span>
    <div class="koop-waarde"${open ? " hidden" : ""}>${tekst}<button type="button" class="linkknop" data-wijzig>${knop}</button></div>
    <div class="koop-invoer veld"${open ? "" : " hidden"}>${invoer}</div></div>`;

export function ingredientForm(main, data, slug) {
  const nieuw = slug === "nieuw";
  const ing = nieuw ? { rol: "overig", groep: "", per_100g: null, prijs_per_kg: null } : data.ingredienten[slug];
  if (!ing) {
    main.innerHTML = `<p class="leeg-tekst">Ingrediënt niet gevonden. <a href="#/ingredienten">Terug</a></p>`;
    return;
  }
  const groepen = [...new Set(Object.values(data.ingredienten).map((i) => i.groep))].sort();
  const gebruikt = (gebruik(data)[slug] || []);
  const p = ing.per_100g || {};
  const verpakkingen = Object.keys(data.eenheden).filter((x) => data.eenheden[x].verpakking);
  const verpakking = Object.keys(ing.gram_per || {}).find((x) => data.eenheden[x]?.verpakking);
  const b = ing.bewaren || {};
  const groepAdvies = { ...data.bewaren.standaard, ...(data.bewaren.groepen[ing.groep] || {}) };
  const plekKeuze = (naam, gekozen, standaard) => `<select name="${naam}"><option value="">standaard (${standaard})</option>${
    ["koelkast", "vriezer", "kast"].map((x) => `<option ${x === gekozen ? "selected" : ""}>${x}</option>`).join("")}</select>`;

  // Wat je koopt. Een soort ("Tofu") heeft één normaal product en alternatieven: links (zelfde
  // product, andere maat/merk/winkel) of varianten (eigen voedingswaarde, verpakking of voorraad,
  // "Tofu (Jumbo)"…). Een variant hoort bij precies één soort; één niveau diep.
  const mijnVarianten = nieuw ? [] : (variantenPer(data)[slug] || []);
  const naamVan = (s) => data.ingredienten[s]?.naam || s;
  const isVariant = Boolean(ing.soort && data.ingredienten[ing.soort]);
  const std = ing.standaard && data.ingredienten[ing.standaard];
  const kandidaten = Object.entries(data.ingredienten)
    .filter(([s, i]) => s !== slug && !i.soort && (i.groep === ing.groep || s === ing.soort))
    .sort(([, a], [, b]) => a.naam.localeCompare(b.naam, "nl"));
  const variantVan = veld("Variant van", `<select name="soort"><option value="">geen: zelfstandig product</option>${kandidaten.map(([s, i]) =>
    `<option value="${esc(s)}" ${s === ing.soort ? "selected" : ""}>${esc(i.naam)}</option>`).join("")}</select>`,
    "Alleen als het een eigen voedingswaarde, verpakking of voorraad heeft. Voorraad en boodschappenlijst tellen ze dan samen.");
  const normaalKeuze = veld("Normaal koop je", `<select name="standaard"><option value="">dit product zelf</option>${mijnVarianten.map((s) =>
    `<option value="${esc(s)}" ${s === ing.standaard ? "selected" : ""}>${esc(naamVan(s))}</option>`).join("")}</select>`,
    `Recepten met "${esc(ing.naam)}" rekenen met de voedingswaarde, prijs en verpakking hiervan; aanbiedingen worden met die prijs vergeleken.`);
  const varianten = `<div class="koop"><span>Varianten</span><div class="koop-waarde">${mijnVarianten.map((s) => {
    const p = data.ingredienten[s].prijs_per_kg;
    return `<a href="#/ingredient/${esc(s)}">${esc(naamVan(s))}</a>${p != null ? ` <small>${esc(euro(p))}/kg</small>` : ""}`;
  }).join(" · ")}</div><small class="hint">Op de boodschappenlijst en in de voorraad tellen ze samen als "${esc(ing.naam)}".</small></div>`;
  const productVeld = `<div data-eigen-product${std ? " hidden" : ""}>${wijzigbaar(isVariant ? "Product bij Jumbo" : "Normaal product",
    ing.product ? productLink(ing.product) : "",
    `<input name="product" type="url" value="${waarde(ing.product)}" placeholder="plak hier de link van het product op jumbo.com">
     <small>Dit product geeft de prijs bij "Prijzen en aanbiedingen bijwerken" (Boodschappen). Leeg = de prijs zelf bijhouden.</small>`,
    { open: !ing.product })}</div>`;
  const prijsHint = ing.product
    ? (ing.prijs_datum ? `van Jumbo, bijgewerkt ${datumNl(ing.prijs_datum)}` : "komt van Jumbo bij de volgende keer bijwerken")
    : std && ing.prijs_per_kg == null ? `leeg = de prijs van ${std.naam}` : "zelf bijhouden";
  const prijsVeld = veld("Prijs (€/kg of €/l)", `<input name="prijs_per_kg" type="number" step="any" min="0" value="${waarde(ing.prijs_per_kg)}"${
    std && ing.prijs_per_kg == null && std.prijs_per_kg != null ? ` placeholder="${waarde(std.prijs_per_kg)}"` : ""}>`, `<span data-prijshint>${esc(prijsHint)}</span>`);
  const alt = ing.alternatieven || [];
  const altVeld = wijzigbaar("Telt ook mee voor aanbiedingen",
    alt.length ? alt.map(productLink).join(" · ") : `<span class="hint">nog niets</span>`,
    `<textarea name="alternatieven" rows="${Math.max(3, alt.length + 1)}" placeholder="één link per regel, van jumbo.com of ah.nl">${esc(alt.join("\n"))}</textarea>
     <small>Hetzelfde product in een andere maat, van een ander merk of van AH. Zelfde voedingswaarde en zo
       gewogen? Zet de link hier. Anders: maak er een variant van.</small>`,
    { knop: alt.length ? "wijzigen" : "toevoegen" });
  const koopVelden = mijnVarianten.length
    ? normaalKeuze + productVeld + prijsVeld + varianten + altVeld
    : isVariant
      ? variantVan + productVeld + prijsVeld + `<p class="hint">Andere producten, en de normale prijs waarmee aanbiedingen vergeleken
          worden: zie <a href="#/ingredient/${esc(ing.soort)}">${esc(naamVan(ing.soort))}</a>.</p>`
      : productVeld + prijsVeld + altVeld + variantVan;
  const geerfd = (k) => (std && ing.per_100g == null ? ` placeholder="${waarde(std.per_100g?.[k])}"` : "");
  // "Komt uit": je koopt het als iets anders (citroensap → citroenen). Niet bij varianten.
  const bronnen = Object.entries(data.ingredienten)
    .filter(([s, i]) => s !== slug && !i.komt_uit && !i.soort && !i.altijd_in_huis)
    .sort(([, a], [, b]) => a.naam.localeCompare(b.naam, "nl"));
  const komtUitVeld = isVariant || mijnVarianten.length ? "" : `<div class="vier">
    ${veld("Komt uit", `<select name="komt_uit"><option value="">niets: je koopt het zo</option>${bronnen.map(([s, i]) =>
      `<option value="${esc(s)}" ${s === ing.komt_uit ? "selected" : ""}>${esc(i.naam)}</option>`).join("")}</select>`,
      "bv. citroensap komt uit citroenen: op de boodschappenlijst en in de voorraad telt dan de citroen")}
    <span data-opbrengst${ing.komt_uit ? "" : " hidden"}>${veld("Eén stuk geeft (g of ml)",
      `<input name="opbrengst" type="number" step="any" min="0" value="${waarde(ing.komt_uit ? ing.gram_per?.stuk : null)}" placeholder="bv. 40">`,
      "het sap van één citroen is ±40 ml")}</span>
  </div>`;

  // Samenvatting bovenaan en bij elk ingeklapt blok: zo zie je alles zonder iets open te klikken
  // (bekijken eerst, aanpassen op verzoek). Een algemene soort toont de waarden van zijn standaardmerk.
  const rek = nieuw ? ing : rekenIng(data.ingredienten, slug);
  const pak = Object.keys(rek.gram_per || {}).find((x) => data.eenheden[x]?.verpakking);
  const bw = { ...groepAdvies, ...(rek.bewaren || {}) };
  const kort = {
    algemeen: [groepNaam(ing.groep || "–"), ing.rol, ing.tag && `label "${ing.tag}"`].filter(Boolean).join(" · "),
    koop: ing.altijd_in_huis ? "altijd in huis, nooit kopen"
      : ing.komt_uit ? `komt uit ${naamVan(ing.komt_uit).toLowerCase()} (één stuk geeft ${nl(ing.gram_per?.stuk || 0)} g)`
      : [rek.product ? productNaam(rek.product) : "geen product gekoppeld", rek.prijs_per_kg != null ? `${euro(rek.prijs_per_kg)}/kg` : "geen prijs",
        mijnVarianten.length && `${mijnVarianten.length} varianten`, isVariant && `variant van ${naamVan(ing.soort)}`].filter(Boolean).join(" · "),
    voeding: rek.per_100g ? `${nl(rek.per_100g.kcal)} kcal · ${nl(rek.per_100g.eiwit, 1)} g eiwit per 100 g` : rek.verwaarloosbaar ? "telt niet mee" : "ontbreekt",
    verpakking: [pak ? `${pak} van ${nl(rek.gram_per[pak])} g` : "geen verpakking", !ing.komt_uit && rek.gram_per?.stuk && `1 stuk = ${nl(rek.gram_per.stuk)} g`,
      rek.per_stuk && "per stuk", rek.dichtheid && `dichtheid ${nl(rek.dichtheid, 2)}`].filter(Boolean).join(" · "),
    bewaren: `${bw.plek}, dicht ±${bw.dagen} dagen, open ±${bw.open} dagen${bw.open_plek !== bw.plek ? ` in de ${bw.open_plek}` : ""}${ing.bewaren ? "" : " (groepsadvies)"}`,
    kenmerken: [ing.vlees && "vlees of vis", ing.verwaarloosbaar && "verwaarloosbaar", ing.altijd_in_huis && "altijd in huis",
      ing.tussendoor && "eet je ook tussendoor",
      ing.eigen_weging && "anders gewogen", ing.controleren && "nog controleren"].filter(Boolean).join(" · ") || "geen bijzonderheden",
  };
  const blok = (titel, samen, inhoud, open = nieuw) => `<details class="sectie"${open ? " open" : ""}>
    <summary><span class="s-kop">${titel}</span> <small>${esc(samen)}</small></summary><div class="s-inhoud">${inhoud}</div></details>`;

  main.innerHTML = `
    <a class="terug" href="#/ingredienten">← Ingrediënten</a>
    <h1 class="paginatitel">${nieuw ? "Nieuw ingrediënt" : esc(ing.naam)}</h1>
    <form class="formulier" novalidate>
      ${blok("Algemeen", kort.algemeen, `
        ${veld("Naam *", `<input name="naam" required value="${waarde(ing.naam)}">`,
          nieuw ? `Code: <code id="slug">–</code>` : `Code: <code>${esc(slug)}</code>`)}
        ${veld("Groep *", `<input name="groep" list="groepen" required value="${waarde(ing.groep)}">
          <datalist id="groepen">${groepen.map((g) => `<option value="${esc(g)}">`).join("")}</datalist>`)}
        ${veld("Rol *", `<select name="rol">${ROLLEN.map((r) => `<option ${r === ing.rol ? "selected" : ""}>${r}</option>`).join("")}</select>`)}
        ${veld("Filterlabel", `<input name="tag" value="${waarde(ing.tag)}">`, "bv. 'kip' of 'tofu', voor het filteren van recepten")}`)}
      ${blok("Wat je koopt", kort.koop, `
        ${komtUitVeld}
        <div data-koop${ing.komt_uit ? " hidden" : ""}>${koopVelden}</div>`)}
      <details class="sectie"${nieuw ? " open" : ""}><summary><span class="s-kop">Voedingswaarde per 100 g</span> <small>${esc(kort.voeding)}</small></summary><div class="s-inhoud">
        <div class="vier">
          ${veld("kcal", `<input name="kcal" type="number" step="any" min="0" value="${waarde(p.kcal)}"${geerfd("kcal")}>`)}
          ${veld("vet (g)", `<input name="vet" type="number" step="any" min="0" value="${waarde(p.vet)}"${geerfd("vet")}>`)}
          ${veld("koolhydraten (g)", `<input name="koolhydraten" type="number" step="any" min="0" value="${waarde(p.koolhydraten)}"${geerfd("koolhydraten")}>`)}
          ${veld("eiwit (g)", `<input name="eiwit" type="number" step="any" min="0" value="${waarde(p.eiwit)}"${geerfd("eiwit")}>`)}
        </div>
        ${std && ing.per_100g == null ? `<p class="hint">Leeg = de waarden van ${esc(std.naam)} (standaardvariant).</p>` : ""}
      </div></details>
      ${blok("Verpakking en gewicht", kort.verpakking, `
        <div class="vier">
          ${veld("Verpakking", `<select name="verpakking"><option value="">geen</option>${verpakkingen.map((x) =>
            `<option ${x === verpakking ? "selected" : ""}>${x}</option>`).join("")}</select>`, "zo koop je het, bv. blok")}
          ${veld("Gram per verpakking", `<input name="verpakking_g" type="number" step="any" min="0" value="${waarde(verpakking && ing.gram_per[verpakking])}">`, `bv. 500<span data-stuks></span>`)}
          <span data-gramstuk${ing.komt_uit ? " hidden" : ""}>${veld("Gram per stuk", `<input name="stuk" type="number" step="any" min="0" value="${waarde(ing.komt_uit ? null : ing.gram_per?.stuk)}">`, "bv. 1 ui = 100")}</span>
          ${veld("Dichtheid (g/ml)", `<input name="dichtheid" type="number" step="any" min="0" value="${waarde(ing.dichtheid)}">`, "alleen als niet ±1, bv. olie 0,92")}
        </div>
        <label class="vink"><input type="checkbox" name="per_stuk" ${ing.per_stuk ? "checked" : ""}> per stuk: je koopt een zak, net
          of bol, maar pakt er losse stuks uit (uien, citroenen, knoflook, aardappelen). Wat je eruit haalt
          maakt de rest niet "open": die blijft heel en even lang goed.</label>
        ${veld("Naam van één stuk", `<input name="stuknaam" value="${waarde(ing.stuknaam?.join(" / "))}" placeholder="bv. teentje / teentjes">`,
          "alleen als 'stuks' niet duidelijk is, zoals bij knoflook (enkelvoud / meervoud)")}`)}
      ${blok("Bewaren", kort.bewaren, `
        <div class="vier">
          ${veld("Bewaren in", plekKeuze("b_plek", b.plek, groepAdvies.plek))}
          ${veld("Dicht houdbaar (dagen)", `<input name="b_dagen" type="number" step="1" min="1" value="${waarde(b.dagen)}" placeholder="${groepAdvies.dagen}">`)}
          ${veld("Na openen (dagen)", `<input name="b_open" type="number" step="1" min="1" value="${waarde(b.open)}" placeholder="${groepAdvies.open}">`)}
          ${veld("Na openen in", plekKeuze("b_open_plek", b.open_plek, groepAdvies.open_plek))}
        </div>
        <p class="hint">Leeg = het advies voor de groep. De app rekent hiermee uit wanneer iets op moet,
          zodat je geen datums hoeft over te typen.</p>`)}
      <details class="sectie"${nieuw ? " open" : ""}><summary><span class="s-kop">Kenmerken</span> <small>${esc(kort.kenmerken)}</small></summary><div class="s-inhoud">
        <label class="vink"><input type="checkbox" name="vlees" ${ing.vlees ? "checked" : ""}> vlees of vis (niet vegetarisch)</label>
        <label class="vink"><input type="checkbox" name="verwaarloosbaar" ${ing.verwaarloosbaar ? "checked" : ""}> verwaarloosbaar (kruiden, zout: telt niet mee)</label>
        <label class="vink"><input type="checkbox" name="altijd_in_huis" ${ing.altijd_in_huis ? "checked" : ""}> altijd in huis (water): nooit op de boodschappenlijst of in de voorraad</label>
        ${isVariant ? "" : `<label class="vink"><input type="checkbox" name="tussendoor" ${ing.tussendoor ? "checked" : ""}> eet je ook tussendoor of op brood
          (brood, komkommer, pindakaas): de voorraad is dan "hooguit", en de app leert uit je aankopen hoe lang het meegaat</label>`}
        ${isVariant ? `<label class="vink"><input type="checkbox" name="eigen_weging" ${ing.eigen_weging ? "checked" : ""}> anders gewogen dan
          ${esc(naamVan(ing.soort))} (bv. incl. vocht): telt apart op de boodschappenlijst en in de voorraad</label>` : ""}
        <label class="vink"><input type="checkbox" name="controleren" ${ing.controleren ? "checked" : ""}> nog controleren</label>
        ${ing.bron ? `<p class="hint">Bron: ${esc(ing.bron)}</p>` : ""}
      </div></details>
      <p class="fout" hidden></p>
      <div class="knoppen"><button class="knop primair" type="submit">Opslaan</button>
        <a class="knop" href="#/ingredienten">Annuleren</a></div>
    </form>
    ${gebruikt.length ? `<section class="meta"><span class="label">Gebruikt in</span><ul>${gebruikt
      .map((r) => `<li><a href="#/recept/${esc(r.id)}">${esc(r.titel)}</a></li>`).join("")}</ul></section>` : ""}`;

  const form = main.querySelector("form");
  const foutEl = form.querySelector(".fout");
  const getalVeld = (n) => (form[n]?.value.trim() ? Number(form[n].value) : null);
  const slugEl = form.querySelector("#slug");
  if (slugEl) form.naam.addEventListener("input", () => { slugEl.textContent = slugVan(form.naam.value) || "–"; });
  // Hoeveel stuks er in een verpakking zitten: "= ±10 stuks".
  const stuksEl = form.querySelector("[data-stuks]");
  const stuksTonen = () => {
    const n = Number(form.verpakking_g.value) / Number(form.stuk.value);
    stuksEl.textContent = form.verpakking.value && n > 0 && Number.isFinite(n) ? ` · = ±${nl(Math.round(n * 4) / 4)} stuks` : "";
  };
  for (const v of ["verpakking", "verpakking_g", "stuk"]) form[v].addEventListener("input", stuksTonen);
  stuksTonen();
  // Wat je koopt: "wijzigen" toont het invoerveld; de standaardvariant bepaalt of dit een eigen product heeft.
  form.querySelectorAll("[data-wijzig]").forEach((b) => b.addEventListener("click", () => {
    const blok = b.closest(".koop");
    blok.querySelector(".koop-waarde").hidden = true;
    blok.querySelector(".koop-invoer").hidden = false;
    blok.querySelector("input, textarea").focus();
  }));
  form.standaard?.addEventListener("change", () => { form.querySelector("[data-eigen-product]").hidden = Boolean(form.standaard.value); });
  // Komt uit iets anders: dan koop je dat, dus geen eigen product, prijs of gewicht per stuk.
  form.komt_uit?.addEventListener("change", () => {
    const aan = Boolean(form.komt_uit.value);
    form.querySelector("[data-opbrengst]").hidden = !aan;
    form.querySelector("[data-koop]").hidden = aan;
    form.querySelector("[data-gramstuk]").hidden = aan;
  });
  // Een Jumbo-link geplakt en nog geen verpakking: die uit de link alvast invullen (controleer bij
  // blikken en potten het uitlekgewicht).
  form.product?.addEventListener("change", () => {
    if (form.verpakking.value) return;
    const l = pakVanLink({ product: schoonAdres(form.product.value), gram_per: { stuk: getalVeld("stuk") }, dichtheid: getalVeld("dichtheid") });
    if (!l) return;
    form.verpakking.value = l.eenheid;
    form.verpakking_g.value = l.gram;
    stuksTonen();
    melding(`Verpakking ingevuld uit de link: ${l.eenheid} van ${l.gram} g${["blik", "pot"].includes(l.eenheid) ? ". Recepten rekenen met het uitlekgewicht: klopt het?" : ""}`);
  });
  // Zelf een prijs getypt terwijl er een product is: die wordt bij bijwerken weer de Jumboprijs.
  form.prijs_per_kg.addEventListener("input", () => {
    if (form.product.value.trim() && !form.standaard?.value) form.querySelector("[data-prijshint]").textContent = "wordt bij bijwerken weer de Jumboprijs";
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const getal = (n) => (form[n].value.trim() === "" ? null : Number(form[n].value));
    const fout = (t) => { foutEl.textContent = t; foutEl.hidden = false; };
    const naam = form.naam.value.trim();
    const nieuweSlug = nieuw ? slugVan(naam) : slug;
    if (!naam || !form.groep.value.trim()) return fout("Naam en groep zijn verplicht.");
    if (nieuw && data.ingredienten[nieuweSlug]) return fout(`Er bestaat al een ingrediënt met code '${nieuweSlug}'.`);
    const voeding = Object.fromEntries(VOEDING_KEYS.map((k) => [k, getal(k)]));
    const ingevuld = Object.values(voeding).filter((v) => v != null).length;
    if (ingevuld && ingevuld < 4) return fout("Vul alle vier de voedingswaarden in, of geen enkele.");

    const uit = { ...ing, naam, groep: slugVan(form.groep.value) || form.groep.value.trim(), rol: form.rol.value };
    uit.per_100g = ingevuld ? voeding : null;
    // Zelf de voedingswaarden aangepast? Dan is het geen geschatte standaardwaarde meer.
    const oud = ing.per_100g;
    if (ingevuld && (!oud || VOEDING_KEYS.some((k) => voeding[k] !== oud[k]))) uit.bron = "handmatig";
    if (form.soort) { if (form.soort.value) uit.soort = form.soort.value; else delete uit.soort; }
    if (form.standaard) { if (form.standaard.value) uit.standaard = form.standaard.value; else delete uit.standaard; }
    uit.prijs_per_kg = getal("prijs_per_kg");
    // Product (Jumbo, geeft de prijs) en andere producten die meetellen voor aanbiedingen.
    const product = !form.standaard?.value && form.product.value.trim() ? schoonAdres(form.product.value) : null;
    if (product && winkelVan(product) !== "jumbo") return fout("Het product moet een link naar een product op jumbo.com zijn.");
    if (product) uit.product = product; else delete uit.product;
    if (product !== (ing.product ?? null)) delete uit.prijs_datum; // nieuwe prijs bij de volgende keer bijwerken
    if (form.alternatieven) {
      const alt = [...new Set(form.alternatieven.value.split(/\s+/).filter(Boolean).map(schoonAdres))].filter((u) => u !== product);
      const verkeerd = alt.find((u) => !winkelVan(u));
      if (verkeerd) return fout(`Dit is geen link naar een product van Jumbo of AH: ${verkeerd}`);
      if (alt.length && uit.soort) return fout(`Andere producten horen bij de algemene naam: zet ze bij ${naamVan(uit.soort)} en maak dit veld hier leeg.`);
      if (alt.length) uit.alternatieven = alt; else delete uit.alternatieven;
    }
    const gp = { ...(ing.gram_per || {}) };
    if (getal("stuk") != null) gp.stuk = getal("stuk"); else delete gp.stuk;
    // Komt uit iets anders: gram_per.stuk is wat één stuk daarvan oplevert (het sap van één citroen).
    if (form.komt_uit?.value) {
      if (!(getal("opbrengst") > 0)) return fout(`Vul in hoeveel één ${naamVan(form.komt_uit.value).toLowerCase()} oplevert (g of ml).`);
      gp.stuk = getal("opbrengst");
      uit.komt_uit = form.komt_uit.value;
    } else if (form.komt_uit) {
      delete uit.komt_uit;
    }
    for (const x of verpakkingen) delete gp[x];
    if (form.verpakking.value) {
      if (!(getal("verpakking_g") > 0)) return fout(`Vul in hoeveel gram één ${form.verpakking.value} weegt.`);
      gp[form.verpakking.value] = getal("verpakking_g");
    }
    if (Object.keys(gp).length) uit.gram_per = gp; else delete uit.gram_per;
    // inhoud (gram per verpakking voor de "bijna op"-schatting) staat niet in het formulier: bewaren.
    const bewaar = Object.fromEntries([["plek", form.b_plek.value || null], ["dagen", getal("b_dagen")],
      ["open", getal("b_open")], ["open_plek", form.b_open_plek.value || null], ["inhoud", b.inhoud ?? null]]
      .filter(([, v]) => v != null));
    if (Object.keys(bewaar).length) uit.bewaren = bewaar; else delete uit.bewaren;
    // "teentje / teentjes"; zonder meervoud: + s.
    const sn = form.stuknaam.value.split("/").map((x) => x.trim()).filter(Boolean);
    const opt = { tag: form.tag.value.trim() || null, dichtheid: getal("dichtheid"),
      vlees: form.vlees.checked || null, verwaarloosbaar: form.verwaarloosbaar.checked || null,
      altijd_in_huis: form.altijd_in_huis.checked || null, tussendoor: (!uit.soort && form.tussendoor?.checked) || null,
      eigen_weging: (uit.soort && form.eigen_weging?.checked) || null,
      controleren: form.controleren.checked || null, per_stuk: form.per_stuk.checked || null,
      stuknaam: sn.length ? [sn[0], sn[1] || `${sn[0]}s`] : null };
    for (const [k, v] of Object.entries(opt)) { if (v == null) delete uit[k]; else uit[k] = v; }
    if (nieuw) uit.bron = "handmatig";

    try {
      await bewaarIngredient(nieuweSlug, uit);
      await laad(true);
      melding("Opgeslagen");
      terugNaar("#/ingredienten");
    } catch (err) {
      fout(err.message);
    }
  });
}
