/**
 * v455 – Fragebögen von Aroundhome (vom Nutzer am 08.12.2026 geschickt, Stand aus der gemeinsamen Slack-Gruppe: „1_inquiry_api_solaranlagen“ und
 * „2_inquiry_api_heizung_MQ“ – verglichen mit zwei älteren Fassungen: Kennungen gleich, Heizung ausführlicher, bei Solar ohne „Beratungstermin“): Fragen und Antworten
 * je Produkt mit ihren Kennungen. Angaben aus dem Lead gehen als `questions` (Kennung der Frage → Kennungen der Antworten) und, wo die Antwort ein freier
 * Text ist (Dachfläche), zusätzlich als `texts` mit. So steht es in der „Inquiry API Documentation“ von Aroundhome.
 *  - Solaranlagen (30) und Heizung (586 = Wärmepumpe). Andere Produkte: keine Fragen.
 *  - Unsere Felder der Lead-Kategorien (server/category-fields.ts) folgen diesen Fragebögen – fast alle Werte passen eins zu eins.
 *  - Nur, was eindeutig passt: Ein „Ja“ beim Bestand ohne Angabe, ob kombiniert wird, oder „Ziegel“ ohne „befestigt/unbefestigt“ geht nicht mit – lieber keine
 *    Antwort als eine falsche. Nie dabei (wie immer): Aufnahme, Gespräch, Bewertung, Agent, Einwilligung.
 *  - Die Zuordnung nennt Fragen und Antworten über ihren Text, nicht über die Kennung – so kann sich keine Kennung vertippen (Test v455).
 */
import { categoryProducts } from "./dialer-contact";

export type AroundhomeQuestion = { uuid: string; label: string; answers: Array<{ uuid: string; label: string }> };

/** Solaranlagen – Produkt 30 (Liste „inquiry_api_solaranlagen_de“). */
export const AROUNDHOME_SOLAR_QUESTIONS: AroundhomeQuestion[] = [
  { uuid: "3f4b73c0b8af012d2fdb38ac6f7d89ab", label: "[EIGNUNG DACH] Wie groß ist Ihre nutzbare Dachfläche? (Adresse erfragen für Berechnung mit Dachflächen Tool)", answers: [{ uuid: "3f526740b8af012d2fdc38ac6f7d89ab", label: "Länge x Breite (in Meter):" }, { uuid: "3f573740b8af012d2fdd38ac6f7d89ab", label: "Dachfläche in Quadratmeteranzahl (Alternativ):" }, { uuid: "3f5c0c50b8af012d2fde38ac6f7d89ab", label: "Weiß nicht genau" }] },
  { uuid: "3ec7ea70b8af012d2fb638ac6f7d89ab", label: "[EIGNUNG DACH] Leistung in kWp:", answers: [{ uuid: "3ec9ed30b8af012d2fb738ac6f7d89ab", label: "Bis 3 kWp" }, { uuid: "8facd8a077520130be6c00188bf91b36", label: "3 bis 4 kWp" }, { uuid: "3ed4dfb0b8af012d2fb938ac6f7d89ab", label: "4 bis 7 kWp" }, { uuid: "3ed61820b8af012d2fba38ac6f7d89ab", label: "7 bis 13 kWp" }, { uuid: "3ed755e0b8af012d2fbb38ac6f7d89ab", label: "13 bis 20 kWp" }, { uuid: "3ed8a490b8af012d2fbc38ac6f7d89ab", label: "20 bis 30 kWp" }, { uuid: "3eda0630b8af012d2fbd38ac6f7d89ab", label: "30 bis 100 kWp" }, { uuid: "3edb72d0b8af012d2fbe38ac6f7d89ab", label: "Über 100 kWp" }] },
  { uuid: "a3800cb00840013a89f8362219053693", label: "[EIGNUNG DACH] Wo möchten Sie die Photovoltaik installieren?", answers: [{ uuid: "bf47a3800840013a89f9362219053693", label: "Ein-/Zweifamilienhaus" }, { uuid: "c27167300840013a89fa362219053693", label: "Mehrfamilienhaus" }, { uuid: "c7f917900840013ae83b1ab74394affc", label: "Firmengebäude" }, { uuid: "ced352600840013ae83c1ab74394affc", label: "Freilandfläche" }, { uuid: "d1dbf8100840013a78f6669d3f7783d0", label: "Sonstiges" }] },
  { uuid: "4a0aecd01664013be627328828ddc05b", label: "[EIGNUNG DACH] Um welchen Gebäudetyp* handelt es sich?", answers: [{ uuid: "7408d0d01664013be628328828ddc05b", label: "Freistehendes Haus" }, { uuid: "773a3d501664013be629328828ddc05b", label: "Doppelhaushälfte" }, { uuid: "8067f4f01664013be62a328828ddc05b", label: "Reihenmittelhaus" }, { uuid: "8464b6c01664013b523a66db3246e55f", label: "Reihenendhaus" }] },
  { uuid: "db989cb01664013be62e328828ddc05b", label: "[EIGNUNG DACH] Um welchen Gebäudetyp handelt es sich?", answers: [{ uuid: "ec9aa2d01664013bd35a4e7f8ffd3b5f", label: "Freistehende Garage" }, { uuid: "ef34f8401664013be62f328828ddc05b", label: "Garage am Haus" }, { uuid: "f187f9901664013b523c66db3246e55f", label: "Gartenhaus" }, { uuid: "f3c997c01664013bd35b4e7f8ffd3b5f", label: "Stall" }, { uuid: "f69190101664013bd35c4e7f8ffd3b5f", label: "Sonstiges" }] },
  { uuid: "77a7d5c0799a01398fde3628c8dfbfe7", label: "[EIGNUNG DACH] Wie alt ist Ihr Dach?", answers: [{ uuid: "8d06e630799a0139c39022f6e5ebf9c5", label: "Unter 30 Jahre" }, { uuid: "92056430799a013917c36239fec03ad9", label: "30-70 Jahre" }, { uuid: "97c66fb0799a0139dd677eb8737aa054", label: "Über 70 Jahre" }] },
  { uuid: "feb36d3079b90135e9883ca82a146178", label: "[EIGNUNG DACH] Welche Dachform hat Ihr Haus?", answers: [{ uuid: "0b85f83079ba0135ce533ca82a128a24", label: "Satteldach" }, { uuid: "111516a079ba0135ce543ca82a128a24", label: "Pultdach" }, { uuid: "18cf9d8079ba0135e9893ca82a146178", label: "Flachdach" }, { uuid: "44a1f9c00841013ae83d1ab74394affc", label: "Walmdach" }, { uuid: "20f9f0f079ba0135e98a3ca82a146178", label: "Sonstiges" }] },
  { uuid: "684ecc50e72601356fdf3ca82a146178", label: "[EIGNUNG DACH] Womit ist ihr Dach gedeckt? (Dachdeckungstyp)", answers: [{ uuid: "c1c1b930e72601356fe03ca82a146178", label: "Unbefestigte Dachziegel / Dachpfannen" }, { uuid: "4b3fb410896e013916c2621d2efa80e7", label: "Befestigte Dachziegel / Dachpfannen (zb. vermörtelt)" }, { uuid: "3ad8f2f0631d0136b5953ca82a146178", label: "Bitumen / Teerpappe" }, { uuid: "e54c30a0e72601356bc43ca82a128a24", label: "Blechdach / Metalldach" }, { uuid: "020ad720e72701356bc83ca82a128a24", label: "Naturschiefer" }, { uuid: "cc0be2405c08013644f13ca82a146178", label: "Asbest / Faserzementwolle / Eternit / Welleternit / Kunstschiefer" }, { uuid: "072ac760e72701356fe13ca82a146178", label: "Sonstiges" }] },
  { uuid: "517f3980e72801356fe33ca82a146178", label: "[EIGNUNG DACH] Haben Sie bereits eine Bestandsanlage?", answers: [{ uuid: "5cffb2f0e72801356bd03ca82a128a24", label: "Ja, wird aber vor der Neuinstallation selbst demontiert." }, { uuid: "e802d4a01b1f013b524066db3246e55f", label: "Ja, soll mit der neuen kombiniert werden." }, { uuid: "2200da203cde013bad001205644bcef7", label: "Ja, soll aber nicht mit der neuen Anlage kombiniert werden." }, { uuid: "0d3311701b20013b524166db3246e55f", label: "Nein" }] },
  { uuid: "0b3655a072c201346c7344a8421949bc", label: "[EIGNUNG KUNDE] Handelt es sich bei dem Interessenten um den Eigentümer/Entscheider?", answers: [{ uuid: "3c646b3072c401346c7444a8421949bc", label: "Ja" }, { uuid: "e2df15602bc9013d2fa47e19ec7cbc2e", label: "Ja, Eigentümergemeinschaft" }, { uuid: "3e83b73072c401346c7544a8421949bc", label: "Nein" }] },
  { uuid: "ac388df01664013be62c328828ddc05b", label: "[EIGNUNG KUNDE] Sind Sie alleiniger Eigentümer der Immobilie?", answers: [{ uuid: "b5a88a101664013be62d328828ddc05b", label: "Ja" }, { uuid: "b83d6d201664013b523b66db3246e55f", label: "Nein, Eigentümergemeinschaft" }] },
  { uuid: "afa15ad0fe970135b37a3ca82a146178", label: "[EIGNUNG KUNDE] Bewohnt der Interessent die Immobilie selbst?", answers: [{ uuid: "b7880cb0fe970135b37b3ca82a146178", label: "Ja" }, { uuid: "bad52c40fe970135b37c3ca82a146178", label: "Nein" }] },
  { uuid: "3f6413e0b8af012d2fdf38ac6f7d89ab", label: "[EIGNUNG KUNDE] Wann soll die Photovoltaik installiert werden?", answers: [{ uuid: "403619d0b8af012d2ff238ac6f7d89ab", label: "So schnell wie möglich" }, { uuid: "7585a1700842013ae83e1ab74394affc", label: "1-3 Monate" }, { uuid: "7bd613800842013a78f7669d3f7783d0", label: "4-6 Monate" }, { uuid: "82cb20600842013a89fb362219053693", label: "Mehr als 6 Monate" }] },
  { uuid: "49a93f6037c50134332644a842192646", label: "[EIGNUNG KUNDE] Welche Finanzierung kommt für Sie in Frage?", answers: [{ uuid: "502fd41037c50134f08944a8421949bc", label: "Mieten" }, { uuid: "523d8f8037c50134f08a44a8421949bc", label: "Kaufen" }, { uuid: "56ae194037c50134f08b44a8421949bc", label: "Beides Interessant" }, { uuid: "1ce229a0741e013420d644a8421949bc", label: "Weiß nicht" }] },
  { uuid: "d55f2da03491013572723ca82a146178", label: "[EIGNUNG KUNDE] Wie hoch ist Ihr jährlicher Stromverbrauch?", answers: [{ uuid: "dd8008c03491013572733ca82a146178", label: "Bis 3.000 kWh / Abschlag unter 80€ monatlich bzw. 1000€ jährlich" }, { uuid: "8fabef70d69401399262367435b68e30", label: "Unter 3.000 kWh ABER zeitnah steigender Stromverbrauch zu erwarten (z.B. Anschaffung E-Auto, Wärmepumpe o.Ä.)" }, { uuid: "dffa18a03491013572743ca82a146178", label: "3.001 - 4.000 kWh / Abschlag zwischen 80€ - 120€ monatlich bzw. 1.000€ - 1.400€ jährlich" }, { uuid: "54815470d69501391031227839047262", label: "4.001 - 6.000 kWh / Abschlag zwischen 121€ - 165€ monatlich bzw. 1.401€ - 2.000€ jährlich" }, { uuid: "e27df0d03491013572753ca82a146178", label: "Über 6.000 kWh / Abschlag über 165€ monatlich bzw. 2.001€ jährlich" }, { uuid: "cd50d46043a0013ee2ed0e4a0b882dab", label: "[nur MFH/Gewerbe] bis 20.000 kWh - z.B. kleines Büro" }, { uuid: "d30754f043a0013ee308729c13186d82", label: "[nur MFH/Gewerbe] 20.001 - 100.000 kWh - z.B. Gastronomie" }, { uuid: "d8a1cd6043a0013e50382efbd9a98b17", label: "[nur MFH/Gewerbe] 100.001 - 300.000 kWh - z.B. Werkstatt" }, { uuid: "dc946be043a0013ee2ed0e4a0b882dab", label: "[nur MFH/Gewerbe] über 300.001 kWh - z.B. Produktion" }] },
  { uuid: "52fc79f0abc401373c863ca82a128a24", label: "[EIGNUNG KUNDE] Möchten Sie Ihre Photovoltaik Anlage durch einen Stromspeicher ergänzen?", answers: [{ uuid: "7a193cc0abc4013705073ca82a146178", label: "Ja" }, { uuid: "7d63b200abc4013705083ca82a146178", label: "Nein" }, { uuid: "880396b0abc401373c873ca82a128a24", label: "Weiß nicht" }] },
];

/** Heizung – Produkt 586, bei Aroundhome die Wärmepumpe (Liste „inquiry_api_heizung_de“; die Trennzeile „WÄRMEPUMPE“ ohne Antworten ist weggelassen). */
export const AROUNDHOME_HEATING_QUESTIONS: AroundhomeQuestion[] = [
  { uuid: "686c127006fa013567e43ca82a146178", label: "Wann wären Sie bereit die neue Heizung einbauen zu lassen?", answers: [{ uuid: "c2895a50e92d0139b8de4e211779ad82", label: "Sofort" }, { uuid: "e0713530b7510135fe493ca82a128a24", label: "1 bis 3 Monate" }, { uuid: "e472a950b7510135fe4a3ca82a128a24", label: "4 bis 6 Monate" }, { uuid: "cadad070e92d013955da06ae4b627523", label: "7 bis 12 Monate" }, { uuid: "d2d52530e92d0139b8df4e211779ad82", label: "Später als 12 Monate" }] },
  { uuid: "4e55bf5006fa01354f133ca82a128a24", label: "Handelt es sich bei dem Interessenten um den Eigentümer/Entscheider?", answers: [{ uuid: "510aca4006fa01354f143ca82a128a24", label: "Ja" }, { uuid: "528f58e006fa013567df3ca82a146178", label: "Nein" }] },
  { uuid: "b700de9006f9013567cb3ca82a146178", label: "Womit möchten Sie in Zukunft heizen?", answers: [{ uuid: "e6cf7950b32c013598023ca82a146178", label: "Wärmepumpe" }, { uuid: "e2e112a0b32c0135f8603ca82a128a24", label: "Holz/Pellets" }, { uuid: "a4b9954010ad0136f6193ca82a146178", label: "Erdgas" }, { uuid: "b69ccb6058ae0135b3ea3ca82a128a24", label: "Heizöl" }, { uuid: "bd7b20d058ae0135b3eb3ca82a128a24", label: "Strom" }] },
  { uuid: "9dc541f006f9013567c93ca82a146178", label: "Womit heizen Sie aktuell?", answers: [{ uuid: "46bc6ae0b32c013598003ca82a146178", label: "Holz/Pellets" }, { uuid: "4dcd41a0b32c013598013ca82a146178", label: "Wärmepumpe" }, { uuid: "792b071010ad01367b533ca82a128a24", label: "Erdgas" }, { uuid: "87a5311010ad0136f6183ca82a146178", label: "Flüssiggas" }, { uuid: "a728fc4006f901354ef73ca82a128a24", label: "Heizöl" }, { uuid: "a9375a8006f901354ef83ca82a128a24", label: "Strom" }, { uuid: "ac17cc2006f901354ef93ca82a128a24", label: "Sonstiges" }, { uuid: "4b7b5c8076bf013a46433a569657e271", label: "Erstinstallation/ Neubauprojekt" }] },
  { uuid: "e15aa41006f901354f053ca82a128a24", label: "Wie groß ist die zu beheizende Fläche?", answers: [{ uuid: "e48fa28006f9013567d13ca82a146178", label: "Bis 100 m²" }, { uuid: "cdfeb940b4e4013aec333eac1d33c6f3", label: "101 - 140 m²" }, { uuid: "d3d2b950b4e4013aec343eac1d33c6f3", label: "141 - 180 m²" }, { uuid: "d82def80b4e4013aed100a29f9404f70", label: "181 - 250 m²" }, { uuid: "deb9fed0b4e4013aed110a29f9404f70", label: "251 - 400 m²" }, { uuid: "90032f007ac40135eb323ca82a146178", label: "Mehr als 400 m²" }] },
  { uuid: "0548d39006fa01354f093ca82a128a24", label: "Wie werden die Räume derzeit beheizt?", answers: [{ uuid: "0b0ff35006fa013567d93ca82a146178", label: "Heizkörper" }, { uuid: "0e6dde0006fa01354f0a3ca82a128a24", label: "Fußbodenheizung" }, { uuid: "11457fa006fa01354f0b3ca82a128a24", label: "Heizkörper & Fußbodenheizung" }, { uuid: "26571730b4e5013a79b226236c224e67", label: "Sonstiges" }] },
  { uuid: "b77656d0b4e5013a79b326236c224e67", label: "Wie wird aktuell bei Ihnen Warmwasser erzeugt?", answers: [{ uuid: "c6fb5260b4e5013aec353eac1d33c6f3", label: "Zentral über Heizung" }, { uuid: "cc3661d0b4e5013aed120a29f9404f70", label: "Separat (z.B. Durchlauferhitzer oder Boiler)" }, { uuid: "cf2cf2f0b4e5013aec363eac1d33c6f3", label: "Solarthermie" }, { uuid: "d519f770b4e5013ade6a4a96cf4698d2", label: "Weiß nicht/ Sonstiges" }] },
  { uuid: "aa6edb3079e10135e9d13ca82a146178", label: "Welches Baujahr hat das Gebäude?", answers: [{ uuid: "b0ca717079e1013548643ca82a128a24", label: "vor 1978" }, { uuid: "b63cfdf079e1013548653ca82a128a24", label: "1978 - 1994" }, { uuid: "b9e7d6d079e1013548663ca82a128a24", label: "1995 - 2001" }, { uuid: "2c84be8025f7013675b33ca82a146178", label: "2002 - 2024" }, { uuid: "dead679079e10135e9d33ca82a146178", label: "Neubau" }] },
  { uuid: "b812a300de7b013a3756020f478813a2", label: "Um welchen Gebäudetyp handelt es sich?", answers: [{ uuid: "0f16a5f0de7c013a8b357e05eb95479e", label: "Einfamilienhaus / Zweifamilienhaus" }, { uuid: "13002830de7c013a375b020f478813a2", label: "Doppelhaus / Reihenhaus" }, { uuid: "1496f1c0de7c013adced326f6eb74d75", label: "Mehrfamilienhaus" }, { uuid: "16057c40de7c013a9ac976b00eea55b5", label: "Eigentumswohnung" }, { uuid: "1903a8e0de7c013adcee326f6eb74d75", label: "Gewerbe" }] },
  { uuid: "1123ac10b4ea013a79b426236c224e67", label: "[Wärmepumpe] Für welche Art von Wärmepumpe interessieren Sie sich?", answers: [{ uuid: "1d366cf0b4ea013ade6b4a96cf4698d2", label: "Luftwärmepumpe" }, { uuid: "20357200b4ea013aec373eac1d33c6f3", label: "Erdwärmepumpe" }, { uuid: "2438c7f0b4ea013aed140a29f9404f70", label: "Beides interessant" }] },
  { uuid: "e7756f40b4ea013a79b726236c224e67", label: "[Wärmepumpe & Gebäudebaujahr vor 1995] Wann wurde Ihr Gebäude zuletzt energetisch saniert oder ist eine Sanierung geplant? (insbesondere Außenwanddämmung / Dachdämmung)", answers: [{ uuid: "111103b0b4eb013ade714a96cf4698d2", label: "Energetische Sanierung in den letzten 30 Jahren" }, { uuid: "284d4350b4eb013aec3a3eac1d33c6f3", label: "KEINE energetische Sanierung in den letzten 30 Jahren" }, { uuid: "33619a90b4eb013ade724a96cf4698d2", label: "Energetische Sanierung zeitnah geplant" }] },
  { uuid: "d8bc5b10b4eb013aec3b3eac1d33c6f3", label: "[Pellet/Holz] Haben Sie etwa 5 m² Platz im Keller oder im Außenbereich des Hauses, um Pellets zu lagern?", answers: [{ uuid: "e7e16e10b4eb013aed1b0a29f9404f70", label: "Ja" }, { uuid: "ebbde170b4eb013ade734a96cf4698d2", label: "Nein, nicht möglich" }, { uuid: "f489b9f0b4eb013aec3c3eac1d33c6f3", label: "Weiß nicht/ Beraten Sie mich" }] },
  { uuid: "e0baeb1010ad0136f61c3ca82a146178", label: "[Erdgas] Ist bei Ihnen ein Erdgas-Anschluss verfügbar?", answers: [{ uuid: "70c5f840e92d0139cfda6a736ca7c81f", label: "Gasanschluss im Haus" }, { uuid: "756c19a0e92d013955d806ae4b627523", label: "Gasanschluss in der Straße" }, { uuid: "7bd946e0e92d013955d906ae4b627523", label: "Kein Gasanschluss an Haus/ Straße" }, { uuid: "8037e480e92d01397fb21e5f2946414a", label: "Weiß nicht/ noch nicht geprüft" }, { uuid: "d7c3f3700e3b013a78fd669d3f7783d0", label: "Gasanschluss im Haus" }, { uuid: "dd0f34d00e3b013ab72f726b108c030e", label: "Gasanschluss in der Straße" }, { uuid: "e17dfe700e3b013a78fe669d3f7783d0", label: "Kein Gasanschluss an Haus/ Straße" }, { uuid: "e57cb2a00e3b013a8a01362219053693", label: "Weiß nicht/ noch nicht geprüft" }] },
  { uuid: "91906a30b4ec013ade754a96cf4698d2", label: "[Strom] Wie viele Räume wollen Sie beheizen?", answers: [{ uuid: "1402a4b0c86f013a10c106575adf814a", label: "Weiß noch nicht" }, { uuid: "a79dd8f0b4ec013ade764a96cf4698d2", label: "1" }, { uuid: "ac610e00b4ec013a79ba26236c224e67", label: "2 bis 3" }, { uuid: "b67d1ae0b4ec013a79bb26236c224e67", label: "Gesamtes Haus / Wohnung" }] },
  { uuid: "73616210b4ed013ade7a4a96cf4698d2", label: "[Strom] Welche Art der Elektroheizung wünschen Sie?", answers: [{ uuid: "7f8fb940b4ed013a79c426236c224e67", label: "Elektroheizung / Infrarotheizung" }, { uuid: "86b0d080b4ed013aec3e3eac1d33c6f3", label: "Elektrische Fußbodenheizung" }, { uuid: "8d7d0250b4ed013ade7b4a96cf4698d2", label: "Durchlauferhitzer" }, { uuid: "9ab8d060b4ed013ade7c4a96cf4698d2", label: "Weiß nicht / Beratung erwünscht" }] },
];

export const AROUNDHOME_QUESTIONNAIRES: Record<number, AroundhomeQuestion[]> = { 30: AROUNDHOME_SOLAR_QUESTIONS, 586: AROUNDHOME_HEATING_QUESTIONS };

type Values = Record<string, unknown>;
export type AroundhomeAnswers = { questions: Record<string, string[]>; texts: Record<string, string>; /** lesbar: welche Frage mit welcher Antwort (für Tests und das Lead-Log) */ picked: Array<{ question: string; answer: string; text?: string }> };

const plain = (value: string) => value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
const norm = (value: string) => plain(value).replace(/[^a-z0-9]+/g, "");
const text = (value: unknown): string => (typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "string" ? value : typeof value === "boolean" ? (value ? "Ja" : "Nein") : "").replace(/\s+/g, " ").trim();
const yes = (value: string | null) => Boolean(value && /^(ja|yes|true|1|x|j|y)\b/i.test(value.trim()));
const no = (value: string | null) => Boolean(value && /^(nein|no|false|0|n|keine?)\b/i.test(value.trim()));
/** erste Zahl („4.000 kWh“ → 4000, „ca. 52,5 qm“ → 52.5) */
const numberIn = (value: string): number | null => { const match = /(\d+(?:[.,]\d+)?)/.exec(value.replace(/(\d)\.(\d{3})\b/g, "$1$2")); return match ? Number(match[1].replace(",", ".")) : null; };
/** obere Grenze einer Spanne („3.000 - 4.000 kWh“ → 4000), sonst die Zahl */
const upperOf = (value: string): number | null => { const cleaned = value.replace(/(\d)\.(\d{3})\b/g, "$1$2"); const range = /(\d+(?:[.,]\d+)?)\s*(?:-|–|bis)\s*(\d+(?:[.,]\d+)?)/.exec(cleaned); return range ? Number(range[2].replace(",", ".")) : numberIn(cleaned); };

/** Angaben des Leads (custom_data.<schlüssel>) – über verschiedene Schreibweisen der Schlüssel (auch „pv_“/„wp_“ vom Dialer). */
function leadFields(values: Values) {
  const map = new Map<string, string>();
  for (const [key, value] of Object.entries(values)) {
    if (!key.startsWith("custom_data.")) continue;
    const content = Array.isArray(value) ? value.map((item) => (item && typeof item === "object" ? "" : text(item))).filter(Boolean).join(", ") : value && typeof value === "object" ? "" : text(value);
    const name = norm(key.slice("custom_data.".length)); if (content && name && !map.has(name)) map.set(name, content);
  }
  return { get: (...names: string[]) => { for (const name of names) { const found = map.get(norm(name)); if (found) return found; } return null; } };
}

/** Frage über ihren Text (ohne „[EIGNUNG …]“ davor), Antwort über ihren Text (genau – sonst der Anfang) */
function answerOf(list: AroundhomeQuestion[], questionStart: string, answerLabel: string): { question: AroundhomeQuestion; answer: { uuid: string; label: string } } | null {
  const question = list.find((item) => item.label.replace(/^\[[^\]]+\]\s*/, "").startsWith(questionStart)); if (!question) return null;
  const answer = question.answers.find((item) => item.label === answerLabel) ?? question.answers.find((item) => item.label.startsWith(answerLabel)); return answer ? { question, answer } : null;
}

/* ───────── Solaranlagen (30) ───────── */
function solarAnswers(fields: ReturnType<typeof leadFields>, pick: (question: string, answer: string | null, freeText?: string) => void) {
  const Q = { roof: "Wie groß ist Ihre nutzbare Dachfläche?", power: "Leistung in kWp:", where: "Wo möchten Sie die Photovoltaik installieren?", house: "Um welchen Gebäudetyp* handelt es sich?", other: "Um welchen Gebäudetyp handelt es sich?", age: "Wie alt ist Ihr Dach?", shape: "Welche Dachform hat Ihr Haus?", cover: "Womit ist ihr Dach gedeckt?", existing: "Haben Sie bereits eine Bestandsanlage?", owner: "Handelt es sich bei dem Interessenten um den Eigentümer/Entscheider?", sole: "Sind Sie alleiniger Eigentümer der Immobilie?", lives: "Bewohnt der Interessent die Immobilie selbst?", when: "Wann soll die Photovoltaik installiert werden?", finance: "Welche Finanzierung kommt für Sie in Frage?", consumption: "Wie hoch ist Ihr jährlicher Stromverbrauch?", storage: "Möchten Sie Ihre Photovoltaik Anlage durch einen Stromspeicher ergänzen?" };
  // Dachfläche: Länge x Breite, Quadratmeter oder „weiß nicht“ – als freier Text
  const roof = fields.get("dachflaeche", "pv_dachflaeche", "dachflaeche_m2", "nutzbare_dachflaeche", "sonnige_flaeche");
  if (roof) { const value = plain(roof); const sides = /(\d+(?:[.,]\d+)?)\s*(?:x|×|\*|mal)\s*(\d+(?:[.,]\d+)?)/.exec(value); const area = numberIn(value);
    if (/weiss nicht|unklar|keine ahnung|unbekannt/.test(value)) pick(Q.roof, "Weiß nicht genau");
    else if (sides) pick(Q.roof, "Länge x Breite (in Meter):", `${sides[1]} x ${sides[2]}`);
    else if (area !== null) pick(Q.roof, "Dachfläche in Quadratmeteranzahl (Alternativ):", String(area)); }
  const power = fields.get("anlagenleistung", "pv_anlagenleistung", "kwp", "leistung_kwp"); const kwp = power ? numberIn(power) : null;
  if (kwp !== null) pick(Q.power, kwp <= 3 ? "Bis 3 kWp" : kwp <= 4 ? "3 bis 4 kWp" : kwp <= 7 ? "4 bis 7 kWp" : kwp <= 13 ? "7 bis 13 kWp" : kwp <= 20 ? "13 bis 20 kWp" : kwp <= 30 ? "20 bis 30 kWp" : kwp <= 100 ? "30 bis 100 kWp" : "Über 100 kWp");
  // Gebäude: wo installiert wird – dazu die Hausform bzw. das Nebengebäude, wenn es genannt ist
  const building = fields.get("hausart", "pv_hausart", "pv_gebaeudetyp", "gebaeudetyp", "wp_gebaeudetyp", "haustyp"); const b = building ? plain(building) : "";
  // v472: Steht ein Wohnhaus dabei, ist das Haus gemeint – „Einfamilienhaus mit Garage“ ist kein Nebengebäude, „Einfamilienhaus mit Einliegerwohnung“ kein Mehrfamilienhaus
  const family = /einfamilien|zweifamilien|doppelhaus|reihen|bungalow|\befh\b|\bzfh\b/.test(b) && !/mehrfamilien|\bmfh\b|eigentumswohnung/.test(b);
  const outbuilding = !family && /garage|gartenhaus|stall|carport|scheune|nebengebaeude/.test(b);
  const where = !b ? null : family ? "Ein-/Zweifamilienhaus" : /eigentumswohnung|wohnung|mehrfamilien|mfh/.test(b) ? "Mehrfamilienhaus" : /firm|gewerb|halle|betrieb|buero|landwirt/.test(b) ? "Firmengebaeude" : /freiland|freiflaeche/.test(b) ? "Freilandflaeche" : outbuilding || /sonstig/.test(b) ? "Sonstiges" : /zweifamilien|einfamilien|doppel|reihen|bungalow|freistehend|efh|zfh|haus/.test(b) ? "Ein-/Zweifamilienhaus" : null;
  pick(Q.where, where === "Firmengebaeude" ? "Firmengebäude" : where === "Freilandflaeche" ? "Freilandfläche" : where);
  if (b && !outbuilding) pick(Q.house, /reihenmittel|mittelhaus/.test(b) ? "Reihenmittelhaus" : /reihenend|endhaus|endreihen/.test(b) ? "Reihenendhaus" : /doppelhaush|doppelhaus(?!.*reihen)/.test(b) ? "Doppelhaushälfte" : /freistehend/.test(b) ? "Freistehendes Haus" : null);
  if (outbuilding) pick(Q.other, /freistehende garage/.test(b) ? "Freistehende Garage" : /garage am haus|angebaute garage/.test(b) ? "Garage am Haus" : /gartenhaus/.test(b) ? "Gartenhaus" : /stall/.test(b) ? "Stall" : null);
  // Dach
  const age = fields.get("dachalter", "pv_dachalter", "alter_dach"); const older = fields.get("dach_aelter_als_30_jahre", "pv_dach_aelter_als_30_jahre");
  if (age) { const value = plain(age); const years = numberIn(value); pick(Q.age, /ueber 70|aelter als 70|mehr als 70/.test(value) ? "Über 70 Jahre" : /30\s*(-|–|bis)\s*70/.test(value) ? "30-70 Jahre" : /unter 30|juenger als 30|weniger als 30/.test(value) ? "Unter 30 Jahre" : years === null ? null : years < 30 ? "Unter 30 Jahre" : years <= 70 ? "30-70 Jahre" : "Über 70 Jahre"); }
  else if (no(older)) pick(Q.age, "Unter 30 Jahre");
  const shape = fields.get("dachart", "pv_dachart", "dachform"); if (shape) { const value = plain(shape); pick(Q.shape, /sattel/.test(value) ? "Satteldach" : /pult/.test(value) ? "Pultdach" : /flach/.test(value) ? "Flachdach" : /walm/.test(value) ? "Walmdach" : /weiss nicht|unklar/.test(value) ? null : "Sonstiges"); }
  const cover = fields.get("dachmaterial", "pv_dachmaterial", "dachdeckung", "dacheindeckung");
  if (cover) { const value = plain(cover); pick(Q.cover, /unbefestigt/.test(value) ? "Unbefestigte Dachziegel / Dachpfannen" : /befestigt|vermoertel/.test(value) ? "Befestigte Dachziegel / Dachpfannen (zb. vermörtelt)" : /bitumen|teerpappe|dachpappe/.test(value) ? "Bitumen / Teerpappe" : /asbest|faserzement|eternit|kunstschiefer|wellplatte/.test(value) ? "Asbest / Faserzementwolle / Eternit / Welleternit / Kunstschiefer" : /blech|metall|trapez|zink|alu/.test(value) ? "Blechdach / Metalldach" : /schiefer/.test(value) ? "Naturschiefer" : /sonstig/.test(value) ? "Sonstiges" : null); }
  const existing = fields.get("bestandsanlage", "pv_bestandsanlage", "vorhandene_anlage");
  if (existing) { const value = plain(existing); pick(Q.existing, /demontier/.test(value) ? "Ja, wird aber vor der Neuinstallation selbst demontiert." : /nicht[^.]{0,30}kombin/.test(value) ? "Ja, soll aber nicht mit der neuen Anlage kombiniert werden." : /kombin/.test(value) ? "Ja, soll mit der neuen kombiniert werden." : no(existing) ? "Nein" : null); }
  // Kunde
  // v499 (Datei „API-Fehler“ vom 13.12.: alle 15 Photovoltaik-Leads mit „Eigentümer: Nein“ an Aroundhome, obwohl 13 „PV Eigentümer: Ja“ hatten):
  // OnDialer schickt bei Photovoltaik auch die Felder der Wärmepumpe mit, dort steht „Nein“ – bis v498 kam „wp_ist_eigentuemer“ vor dem PV-Feld dran.
  // Jetzt zuerst die Felder der Photovoltaik, dann die allgemeinen, das Feld der Wärmepumpe nur noch, wenn sonst nichts da ist.
  const owner = fields.get("entscheider", "pv_entscheider", "pv_ist_eigentuemer", "pv_eigentuemer", "ist_eigentuemer", "eigentuemer", "wp_ist_eigentuemer");
  if (owner) { const community = /gemeinschaft/.test(plain(owner)); pick(Q.owner, community ? "Ja, Eigentümergemeinschaft" : yes(owner) ? "Ja" : no(owner) ? "Nein" : null); if (community) pick(Q.sole, "Nein, Eigentümergemeinschaft"); }
  const sole = fields.get("alleiniger_eigentuemer", "pv_alleiniger_eigentuemer"); if (sole) pick(Q.sole, yes(sole) ? "Ja" : /gemeinschaft/.test(plain(sole)) || no(sole) ? "Nein, Eigentümergemeinschaft" : null);
  const lives = fields.get("selbst_bewohnt", "bewohnt_selbst", "eigennutzung", "pv_selbst_bewohnt", "pv_selbst_behownt", "selbst_behownt"); /* v499: so (verschrieben) kommt es von OnDialer */ if (lives) pick(Q.lives, yes(lives) ? "Ja" : no(lives) ? "Nein" : null);
  const when = fields.get("umsetzung", "pv_umsetzung", "umsetzungszeitraum", "installationszeitraum", "pv_installationszeitraum", "zeitpunkt");
  if (when) { const value = plain(when); pick(Q.when, /so schnell|sofort|asap|umgehend|zeitnah|naechsten wochen/.test(value) ? "So schnell wie möglich" : /(^|\D)1\s*(-|–|bis)\s*3(\D|$)|ein bis drei/.test(value) ? "1-3 Monate" : /(^|\D)[34]\s*(-|–|bis)\s*6(\D|$)|drei bis sechs|vier bis sechs/.test(value) ? "4-6 Monate" : /mehr als 6|ueber 6|spaeter|7\s*(-|–|bis)\s*12|12 monat|jahr/.test(value) ? "Mehr als 6 Monate" : null); }
  const acquisition = fields.get("erwerb", "pv_erwerb", "kauf_oder_miete", "miete_oder_kauf", "art_des_erwerbs");
  if (acquisition) { const value = plain(acquisition); const buy = /kauf/.test(value); const rent = /miet|pacht|leasing/.test(value); pick(Q.finance, /beide/.test(value) || (buy && rent) ? "Beides Interessant" : rent ? "Mieten" : buy ? "Kaufen" : /weiss nicht|unklar/.test(value) ? "Weiß nicht" : null); }
  // Stromverbrauch – sonst über die monatlichen Stromkosten (die Antworten von Aroundhome nennen beides)
  const consumption = fields.get("stromverbrauch", "pv_stromverbrauch", "jahresverbrauch"); const business = where === "Mehrfamilienhaus" || where === "Firmengebaeude";
  const kwh = consumption ? (/ueber|mehr als/.test(plain(consumption)) ? numberIn(consumption) : upperOf(consumption)) : null;
  if (consumption && kwh !== null) { const over = /ueber|mehr als/.test(plain(consumption));
    pick(Q.consumption, business && (kwh > 6000 || (over && kwh >= 6000)) ? (kwh <= 20000 ? "[nur MFH/Gewerbe] bis 20.000 kWh" : kwh <= 100000 ? "[nur MFH/Gewerbe] 20.001 - 100.000 kWh" : kwh <= 300000 ? "[nur MFH/Gewerbe] 100.001 - 300.000 kWh" : "[nur MFH/Gewerbe] über 300.001 kWh") : over && kwh >= 6000 ? "Über 6.000 kWh" : kwh <= 3000 ? "Bis 3.000 kWh" : kwh <= 4000 ? "3.001 - 4.000 kWh" : kwh <= 6000 ? "4.001 - 6.000 kWh" : "Über 6.000 kWh"); }
  else { const costs = fields.get("monatliche_stromkosten", "pv_monatliche_stromkosten", "stromkosten", "abschlag"); const euro = costs ? numberIn(costs) : null; if (euro !== null) pick(Q.consumption, euro < 80 ? "Bis 3.000 kWh" : euro <= 120 ? "3.001 - 4.000 kWh" : euro <= 165 ? "4.001 - 6.000 kWh" : "Über 6.000 kWh"); }
  const storage = fields.get("stromspeicher", "pv_stromspeicher", "speicher"); if (storage) pick(Q.storage, yes(storage) ? "Ja" : no(storage) ? "Nein" : /weiss nicht|unklar|vielleicht|beratung/.test(plain(storage)) ? "Weiß nicht" : null);
}

/* ───────── Heizung (586) ───────── */
function heatingAnswers(fields: ReturnType<typeof leadFields>, values: Values, pick: (question: string, answer: string | null) => void) {
  const Q = { future: "Womit möchten Sie in Zukunft heizen?", now: "Womit heizen Sie aktuell?", area: "Wie groß ist die zu beheizende Fläche?", rooms: "Wie werden die Räume derzeit beheizt?", water: "Wie wird aktuell bei Ihnen Warmwasser erzeugt?", when: "Wann wären Sie bereit die neue Heizung einbauen zu lassen?", owner: "Handelt es sich bei dem Interessenten um den Eigentümer/Entscheider?", year: "Welches Baujahr hat das Gebäude?", pump: "Für welche Art von Wärmepumpe interessieren Sie sich?", house: "Um welchen Gebäudetyp handelt es sich?" };
  const fuel = (value: string) => /fluessiggas/.test(value) ? "Flüssiggas" : /erdgas|(^|\W)gas/.test(value) ? "Erdgas" : /heizoel|(^|\W)oel/.test(value) ? "Heizöl" : /waermepumpe/.test(value) ? "Wärmepumpe" : /holz|pellet/.test(value) ? "Holz/Pellets" : /brennstoffzell/.test(value) ? "Brennstoffzellenheizung" : /strom|elektro|infrarot|nachtspeicher/.test(value) ? "Strom" : null;
  // künftige Heizung: aus dem Feld – sonst die Lead-Kategorie (Wärmepumpe)
  const futureRaw = fields.get("geplantes_heizsystem", "wp_geplantes_heizsystem", "zukuenftige_heizung"); const fromCategory = categoryProducts(`${text(values.lead_type)} ${text(values.lead_type_shortcode)}`).wp;
  const future = futureRaw ? fuel(plain(futureRaw)) : fromCategory ? "Wärmepumpe" : null;
  pick(Q.future, future); // Flüssiggas und Brennstoffzelle stehen nicht (mehr) in der Liste – dann geht keine Antwort mit
  const nowRaw = fields.get("aktuelles_heizsystem", "wp_aktuelles_heizsystem", "aktuelle_heizsystem", "wp_aktuelle_heizsystem", "bisherige_heizung", "heizungsart"); /* v504: OnDialer schickt es oft als „wp_aktuelle_heizsystem“ (ohne s) – bis v503 ging die heutige Heizung dann nicht mit */ const newBuild = yes(fields.get("ist_neubau", "wp_ist_neubau"));
  if (nowRaw || newBuild) { const value = nowRaw ? plain(nowRaw) : ""; pick(Q.now, newBuild || /erstinstallation|neubau/.test(value) ? "Erstinstallation/ Neubauprojekt" : fuel(value.split(/,|;| und |&/)[0] ?? "") ?? (/sonstig|fernwaerme|kohle|kamin|andere/.test(value) ? "Sonstiges" : null)); }
  const areaRaw = fields.get("beheizte_flaeche", "wp_beheizte_flaeche", "wohnflaeche"); const area = areaRaw ? (/mehr als|ueber/.test(plain(areaRaw)) ? Math.max(401, numberIn(areaRaw) ?? 401) : upperOf(areaRaw)) : null;
  if (area !== null) pick(Q.area, area <= 100 ? "Bis 100 m²" : area <= 140 ? "101 - 140 m²" : area <= 180 ? "141 - 180 m²" : area <= 250 ? "181 - 250 m²" : area <= 400 ? "251 - 400 m²" : "Mehr als 400 m²");
  const rooms = fields.get("aktuelle_waermeverteilung", "wp_aktuelle_waermeverteilung", "waermeverteilung"); if (rooms) { const value = plain(rooms); pick(Q.rooms, (/heizk/.test(value) && /fussboden/.test(value)) || /beide/.test(value) ? "Heizkörper & Fußbodenheizung" : /fussboden/.test(value) ? "Fußbodenheizung" : /heizk/.test(value) ? "Heizkörper" : /sonstig/.test(value) ? "Sonstiges" : null); }
  const water = fields.get("warmwasser_system", "wp_warmwasser_system", "warmwasser"); if (water) { const value = plain(water); pick(Q.water, /solarthermie/.test(value) ? "Solarthermie" : /separat|durchlauf|boiler/.test(value) ? "Separat (z.B. Durchlauferhitzer oder Boiler)" : /zentral|ueber heizung|ueber die heizung/.test(value) ? "Zentral über Heizung" : /weiss nicht|sonstig/.test(value) ? "Weiß nicht/ Sonstiges" : null); }
  const when = fields.get("installationszeitraum", "wp_installationszeitraum", "umsetzung", "umsetzungszeitraum", "zeitpunkt");
  if (when) { const value = plain(when); pick(Q.when, /sofort|so schnell|asap|umgehend|zeitnah/.test(value) ? "Sofort" : /(^|\D)1\s*(-|–|bis)\s*3(\D|$)/.test(value) ? "1 bis 3 Monate" : /(^|\D)[34]\s*(-|–|bis)\s*6(\D|$)/.test(value) ? "4 bis 6 Monate" : /(^|\D)7\s*(-|–|bis)\s*12(\D|$)/.test(value) ? "7 bis 12 Monate" : /spaeter als 12|ueber 12|mehr als 12|jahr/.test(value) ? "Später als 12 Monate" : null); }
  const owner = fields.get("ist_eigentuemer", "wp_ist_eigentuemer", "entscheider", "wp_entscheider", "eigentuemer", "pv_ist_eigentuemer", "pv_eigentuemer"); /* v499: das Feld der Photovoltaik nur, wenn sonst nichts da ist */ if (owner) pick(Q.owner, yes(owner) ? "Ja" : no(owner) ? "Nein" : null);
  const yearRaw = fields.get("baujahr", "wp_baujahr", "baujahr_gebaeude", "baujahr_haus"); const yearNumber = yearRaw ? numberIn(yearRaw.replace(/(\d)\.(\d{3})\b/g, "$1$2")) : null;
  // v472: „vor 1978“ meint die Jahre davor, „nach 2001“ die danach – die Zahl ist dann die Grenze, nicht das Baujahr
  const year = yearNumber === null || !yearRaw ? yearNumber : /(^|\s)(vor|aelter als)\s/.test(plain(yearRaw)) ? yearNumber - 1 : /(^|\s)(nach|juenger als)\s/.test(plain(yearRaw)) ? yearNumber + 1 : yearNumber;
  if (newBuild || (yearRaw && /neubau/.test(plain(yearRaw)))) pick(Q.year, "Neubau"); else if (year !== null && year > 1700) pick(Q.year, year < 1978 ? "vor 1978" : year <= 1994 ? "1978 - 1994" : year <= 2001 ? "1995 - 2001" : year <= 2024 ? "2002 - 2024" : "Neubau");
  const house = fields.get("gebaeudetyp", "wp_gebaeudetyp", "hausart", "pv_hausart"); if (house) { const value = plain(house); pick(Q.house, /(einfamilien|zweifamilien|\befh\b|\bzfh\b)/.test(value) && !/mehrfamilien|\bmfh\b|eigentumswohnung/.test(value) ? (/doppel|reihen/.test(value) ? "Doppelhaus / Reihenhaus" : "Einfamilienhaus / Zweifamilienhaus") /* v472: „Einfamilienhaus mit Einliegerwohnung“ ist keine Eigentumswohnung */ : /eigentumswohnung|wohnung/.test(value) ? "Eigentumswohnung" : /mehrfamilien|mfh/.test(value) ? "Mehrfamilienhaus" : /gewerb|firm|buero|halle|betrieb/.test(value) ? "Gewerbe" : /doppel|reihen/.test(value) ? "Doppelhaus / Reihenhaus" : /zweifamilien|einfamilien|efh|zfh|freistehend|bungalow/.test(value) ? "Einfamilienhaus / Zweifamilienhaus" : null); }
  // Abschnitt „Wärmepumpe“ nur, wenn es um eine Wärmepumpe geht (Sanierung, Pellets, Erdgas, Strom: dazu haben wir keine Angaben)
  if (future !== "Wärmepumpe") return;
  const pump = fields.get("bevorzugte_waermepumpe", "wp_bevorzugte_waermepumpe", "art_waermepumpe"); if (pump) { const value = plain(pump); pick(Q.pump, /beide/.test(value) ? "Beides interessant" : /luft/.test(value) ? "Luftwärmepumpe" : /erd|sole/.test(value) ? "Erdwärmepumpe" : null); }
}

/**
 * v458 – welches Feld des Leads zu welcher Frage von Aroundhome gehört (Frage vom 08.12.: „Was ist mit den benutzerdefinierten Feldern?“).
 * Für die Übersicht im Endpoint: „geht in den Fragebogen“ / „geht nicht mit“. Dieselben Schlüssel, die solarAnswers und heatingAnswers lesen –
 * der Test v458 vergleicht die Liste mit dem Quelltext, damit sie nicht auseinanderläuft. Frage = ihr Text ohne „[EIGNUNG …]“ davor.
 */
export const AROUNDHOME_FIELD_QUESTIONS: Record<number, Array<{ question: string; keys: string[] }>> = {
  30: [
    { question: "Wie groß ist Ihre nutzbare Dachfläche?", keys: ["dachflaeche", "pv_dachflaeche", "dachflaeche_m2", "nutzbare_dachflaeche", "sonnige_flaeche"] },
    { question: "Leistung in kWp", keys: ["anlagenleistung", "pv_anlagenleistung", "kwp", "leistung_kwp"] },
    { question: "Wo möchten Sie die Photovoltaik installieren? (und der Gebäudetyp)", keys: ["hausart", "pv_hausart", "pv_gebaeudetyp", "gebaeudetyp", "wp_gebaeudetyp", "haustyp"] },
    { question: "Wie alt ist Ihr Dach?", keys: ["dachalter", "pv_dachalter", "alter_dach", "dach_aelter_als_30_jahre", "pv_dach_aelter_als_30_jahre"] },
    { question: "Welche Dachform hat Ihr Haus?", keys: ["dachart", "pv_dachart", "dachform"] },
    { question: "Womit ist ihr Dach gedeckt?", keys: ["dachmaterial", "pv_dachmaterial", "dachdeckung", "dacheindeckung"] },
    { question: "Haben Sie bereits eine Bestandsanlage?", keys: ["bestandsanlage", "pv_bestandsanlage", "vorhandene_anlage"] },
    { question: "Handelt es sich bei dem Interessenten um den Eigentümer/Entscheider?", keys: ["entscheider", "pv_entscheider", "pv_ist_eigentuemer", "pv_eigentuemer", "ist_eigentuemer", "eigentuemer", "wp_ist_eigentuemer"] },
    { question: "Sind Sie alleiniger Eigentümer der Immobilie?", keys: ["alleiniger_eigentuemer", "pv_alleiniger_eigentuemer"] },
    { question: "Bewohnt der Interessent die Immobilie selbst?", keys: ["selbst_bewohnt", "bewohnt_selbst", "eigennutzung", "pv_selbst_bewohnt", "pv_selbst_behownt", "selbst_behownt"] },
    { question: "Wann soll die Photovoltaik installiert werden?", keys: ["umsetzung", "pv_umsetzung", "umsetzungszeitraum", "installationszeitraum", "pv_installationszeitraum", "zeitpunkt"] },
    { question: "Welche Finanzierung kommt für Sie in Frage? (Kaufen oder Mieten)", keys: ["erwerb", "pv_erwerb", "kauf_oder_miete", "miete_oder_kauf", "art_des_erwerbs"] },
    { question: "Wie hoch ist Ihr jährlicher Stromverbrauch?", keys: ["stromverbrauch", "pv_stromverbrauch", "jahresverbrauch", "monatliche_stromkosten", "pv_monatliche_stromkosten", "stromkosten", "abschlag"] },
    { question: "Möchten Sie Ihre Photovoltaik Anlage durch einen Stromspeicher ergänzen?", keys: ["stromspeicher", "pv_stromspeicher", "speicher"] },
  ],
  586: [
    { question: "Womit möchten Sie in Zukunft heizen?", keys: ["geplantes_heizsystem", "wp_geplantes_heizsystem", "zukuenftige_heizung"] },
    { question: "Womit heizen Sie aktuell?", keys: ["aktuelles_heizsystem", "wp_aktuelles_heizsystem", "aktuelle_heizsystem", "wp_aktuelle_heizsystem", "bisherige_heizung", "heizungsart", "ist_neubau", "wp_ist_neubau"] },
    { question: "Wie groß ist die zu beheizende Fläche?", keys: ["beheizte_flaeche", "wp_beheizte_flaeche", "wohnflaeche"] },
    { question: "Wie werden die Räume derzeit beheizt?", keys: ["aktuelle_waermeverteilung", "wp_aktuelle_waermeverteilung", "waermeverteilung"] },
    { question: "Wie wird aktuell bei Ihnen Warmwasser erzeugt?", keys: ["warmwasser_system", "wp_warmwasser_system", "warmwasser"] },
    { question: "Wann wären Sie bereit die neue Heizung einbauen zu lassen?", keys: ["installationszeitraum", "wp_installationszeitraum", "umsetzung", "umsetzungszeitraum", "zeitpunkt"] },
    { question: "Handelt es sich bei dem Interessenten um den Eigentümer/Entscheider?", keys: ["ist_eigentuemer", "wp_ist_eigentuemer", "entscheider", "wp_entscheider", "eigentuemer", "pv_ist_eigentuemer", "pv_eigentuemer"] },
    { question: "Welches Baujahr hat das Gebäude?", keys: ["baujahr", "wp_baujahr", "baujahr_gebaeude", "baujahr_haus"] },
    { question: "Um welchen Gebäudetyp handelt es sich?", keys: ["gebaeudetyp", "wp_gebaeudetyp", "hausart", "pv_hausart"] },
    { question: "Für welche Art von Wärmepumpe interessieren Sie sich?", keys: ["bevorzugte_waermepumpe", "wp_bevorzugte_waermepumpe", "art_waermepumpe"] },
  ],
};
/** Hat das Produkt bei Aroundhome einen Fragebogen? (Solaranlagen und Heizung) */
export const aroundhomeHasQuestionnaire = (product: number | null | undefined): boolean => Boolean(product && AROUNDHOME_FIELD_QUESTIONS[product]);
/** Zu welcher Frage von Aroundhome ein Feld des Leads gehört – null, wenn Aroundhome dazu keine Frage hat (das Feld geht dann nicht mit). Schreibweise des Schlüssels egal („Dach-Art“, „pv_dachart“). */
export function aroundhomeFieldQuestion(product: number | null | undefined, fieldKey: string): string | null {
  const list = product ? AROUNDHOME_FIELD_QUESTIONS[product] : undefined; if (!list) return null;
  const key = norm(fieldKey); if (!key) return null;
  return list.find((item) => item.keys.some((name) => norm(name) === key))?.question ?? null;
}

/** Antworten auf den Fragebogen des Produkts aus den Angaben des Leads (leadTemplateValues). Ohne passenden Fragebogen oder ohne Angaben: leer. */
export function aroundhomeAnswers(values: Values, product: number | null): AroundhomeAnswers {
  const out: AroundhomeAnswers = { questions: {}, texts: {}, picked: [] };
  const list = product ? AROUNDHOME_QUESTIONNAIRES[product] : undefined; if (!list) return out;
  const fields = leadFields(values);
  const pick = (questionStart: string, answerLabel: string | null, freeText?: string) => {
    if (!answerLabel) return; const found = answerOf(list, questionStart, answerLabel); if (!found || out.questions[found.question.uuid]) return; // eine Antwort je Frage
    out.questions[found.question.uuid] = [found.answer.uuid]; if (freeText) out.texts[found.answer.uuid] = freeText.slice(0, 255);
    out.picked.push({ question: found.question.label, answer: found.answer.label, ...(freeText ? { text: freeText.slice(0, 255) } : {}) });
  };
  if (product === 30) solarAnswers(fields, pick); else heatingAnswers(fields, values, pick);
  return out;
}
