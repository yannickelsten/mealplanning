// Recept-ideeën: wat weg dreigt te gaan (of wat een weekplan laat liggen), in combinaties die nog in
// geen recept zitten, met een tekst om er met Claude een recept van te maken (Engels, zie
// RECEPTEN-VOOR-CLAUDE.md, "Recipe idea from the app"). Alles wordt pas berekend als je het venster opent.
import { MOMENT_NAAM, dreigtWeg, ingVan, receptIdeeen, toonHoeveelheid, toonPartijen, vakantieVan } from "../planning.js";
import { datumNl, esc, houdbaar, melding, vandaag } from "../util.js";
import { ikoon } from "../iconen.js";

const LABEL = {
  samen: ["kent je samen", "Elk tweetal staat al samen in een van je recepten; alle samen nog in geen enkel."],
  keuken: ["zelfde keuken", "Ze komen allemaal voor in recepten uit dezelfde keuken."],
  avontuurlijk: ["avontuurlijk", "Deze staan nog nooit samen in je recepten: kan verrassend goed zijn, of niet. Claude zegt het eerlijk."],
};
const VAK = [["basis", "basis"], ["eiwit", "eiwit"], ["groente", "groente"], ["smaak", "smaak"]];
const VAK_EN = { basis: "base", eiwit: "protein", groente: "vegetables", smaak: "flavour" };
const MOMENT_EN = { ontbijt: "breakfast", lunch: "lunch", diner: "dinner", snack: "snack" };
const LABEL_EN = {
  samen: "each pair already appears together in one of my recipes, but never all of them in one",
  keuken: "they all appear in recipes from the same cuisine",
  avontuurlijk: "adventurous: these never appear together in my recipes",
};

const naamKort = (ing) => ing.naam.replace(/\s*\(.*?\)/g, "");
const engels = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

// Eén ding dat weg dreigt te gaan, als tekst: "200g open · nog 2 dagen".
function itemTekst(x, data) {
  return `${toonPartijen(x.partijen, data)} · ${x.rest ? "rest van wat het plan koopt · " : ""}${houdbaar(x.datum)}`;
}

// De tekst voor Claude (Engels): wat op moet, wat er verder is, je recepten die erop lijken, en de vraag.
export function ideePrompt(idee, data) {
  const reis = vakantieVan(data);
  const regels = idee.items.map((x) => {
    const hv = x.partijen.map((p) => toonHoeveelheid([p], data.eenheden, ingVan(data, p.ingredient))).join(" + ");
    return `- ${x.ing.naam} [${x.slug}]: ${hv}${x.open ? ", opened" : ""}, ${x.datum < vandaag() ? `past its use-by date (${engels(x.datum)})` : `use by ${engels(x.datum)}`}${x.rest ? " (the rest of a pack my week plan opens)" : ""}`;
  });
  const erbij = Object.entries(idee.erbij).filter(([, xs]) => xs.length).map(([vak, xs]) => `${VAK_EN[vak]}: ${xs.join(", ")}`);
  const moment = idee.momenten.includes("diner") ? "diner" : idee.momenten[0] || "diner";
  return [
    "I'd like a new recipe for my Mealplanning app (it lives in my Mealplanning folder; follow RECEPTEN-VOOR-CLAUDE.md there).",
    "",
    "Goal: use up these ingredients together in one dish, before they go bad:",
    ...regels,
    ...(reis?.voor ? ["", `I leave on holiday on ${engels(reis.vertrek)}, so everything has to be eaten by ${engels(reis.laatsteThuis)}.`] : []),
    "",
    `Meal: ${MOMENT_EN[moment]}${idee.momenten.length > 1 ? ` (also fits: ${idee.momenten.filter((m) => m !== moment).map((m) => MOMENT_EN[m]).join(", ")})` : ""}.`,
    ...(erbij.length ? [`Also at home (may be used): ${erbij.join("; ")}.`] : []),
    ...(idee.lijkt.length ? [`My closest recipes: ${idee.lijkt.map((x) => `${x.r.titel} [${x.r.id}] (uses ${x.n} of these)`).join(", ")}.`] : []),
    `The app's check: ${LABEL_EN[idee.label]}${idee.keuken ? ` (${idee.keuken})` : ""}.`,
    "",
    "Please:",
    "1. Propose 2-3 short options that use up as much of these as possible in one dish. Adventurous is fine, but say honestly whether each combination works.",
    "2. If an option is close to one of my recipes, suggest it as a variation of that recipe.",
    "3. When I pick one, write it following RECEPTEN-VOOR-CLAUDE.md, with the ingredient slugs above and amounts that use up what I have. Don't change my stock or menu.",
  ].join("\n");
}

// Het venster. `extra`/`tot`: een weekplan-voorstel en zijn laatste dag ("Dit plan laat liggen").
export function ideeVenster(data, { extra = [], tot = null } = {}) {
  const weg = dreigtWeg(data, { extra, tot });
  const ideeen = receptIdeeen(data, weg);
  const dlg = document.createElement("dialog");
  dlg.className = "dialoog ideeen";
  const kaart = (idee, i) => `<article class="idee">
    <h3 class="idee-kop">${esc(idee.items.map((x) => naamKort(x.ing)).join(" + "))}
      <span class="badge${idee.label === "avontuurlijk" ? " waarsch" : ""}" title="${esc(LABEL[idee.label][1])}">${esc(LABEL[idee.label][0])}${idee.keuken ? ` · ${esc(idee.keuken)}` : ""}</span></h3>
    <ul class="idee-items">${idee.items.map((x) => `<li><b>${esc(x.ing.naam)}</b> <small>${esc(itemTekst(x, data))}</small></li>`).join("")}</ul>
    ${VAK.some(([v]) => idee.erbij[v].length) ? `<p class="idee-regel"><span class="label">Erbij in huis</span> ${VAK.filter(([v]) => idee.erbij[v].length)
      .map(([v, naam]) => `${naam}: ${esc(idee.erbij[v].join(", "))}`).join(" · ")}</p>` : ""}
    ${idee.lijkt.length ? `<p class="idee-regel"><span class="label">Lijkt op</span> ${idee.lijkt.map((x) =>
      `<a href="#/recept/${esc(x.r.id)}">${esc(x.r.titel)}</a> <small>(${x.n} van ${idee.items.length})</small>`).join(", ")}</p>` : ""}
    <p class="idee-regel"><span class="label">Past bij</span> ${esc((idee.momenten.length ? idee.momenten : ["diner"]).map((m) => MOMENT_NAAM[m].toLowerCase()).join(", "))}</p>
    <button type="button" class="knop" data-kopieer="${i}">${ikoon("copy")}Kopieer voor Claude</button>
  </article>`;
  dlg.innerHTML = `<div class="kiezer">
    <h2 class="dl-kop">${ikoon("lightbulb")} Recept-idee</h2>
    <p class="hint">Wat ${tot ? "dit plan laat liggen" : "de komende week weg dreigt te gaan"}, in combinaties die nog in geen van je recepten
      samen zitten. Kopieer er één en plak het in een gesprek met Claude: die stelt een paar gerechten voor en schrijft het recept dat je kiest.</p>
    ${ideeen.length ? ideeen.map(kaart).join("") : `<p class="leeg-tekst">${weg.length < 2
      ? "Er dreigt (bijna) niets weg te gaan: geen idee nodig."
      : `Geen goede combinatie gevonden: ${esc(weg.map((x) => naamKort(x.ing).toLowerCase()).join(", "))} zitten al samen in een recept, of passen niet bij elkaar.`}</p>`}
    <div class="knoppen"><button class="knop" type="button" data-annuleer>Sluiten</button></div>
  </div>`;
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelector("[data-annuleer]").addEventListener("click", () => dlg.close());
  dlg.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => dlg.close()));
  dlg.querySelectorAll("[data-kopieer]").forEach((b) => b.addEventListener("click", () => {
    navigator.clipboard.writeText(ideePrompt(ideeen[Number(b.dataset.kopieer)], data))
      .then(() => melding("Gekopieerd: plak het in een gesprek met Claude"), () => melding("Kopiëren lukte niet"));
  }));
  dlg.showModal();
}

// "Dit plan laat liggen: spinazie, room" (voor de weekplan-balk), of "".
export function laatLiggen(data, extra, tot) {
  const weg = dreigtWeg(data, { extra, tot });
  if (!weg.length) return "";
  const namen = weg.map((x) => naamKort(x.ing).toLowerCase());
  return `${namen.slice(0, 4).join(", ")}${namen.length > 4 ? ` +${namen.length - 4}` : ""}`;
}
