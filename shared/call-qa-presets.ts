/**
 * Vorlagen für die Gesprächsbewertung: Kriterien (gewichtete KI-Bewertung), Anweisung an die KI und Prüffragen (Ja/Nein mit Regel).
 * „Photovoltaik & Wärmepumpe – HausKompass“: Der Mitarbeiter ruft im Namen von HausKompass an und muss das sagen; am Ende muss der Kunde wissen, dass sich
 * „Photovoltaik Angebotsvergleich“ meldet und er bis zu 3 Angebote von Fachpartnern bekommt; Umsetzung in höchstens 6 Monaten; Eigentümer/Entscheider wird abgefragt.
 * v451: „Aroundhome – Photovoltaik & Wärmepumpe“ für eine eigene Kampagne „Aroundhome“ (Leads an Aroundhome).
 * v467: „Aroundhome – Energieberatung & Wintergarten“ – eine eigene Vorlage für die zwei weiteren Produkte.
 * v485: „Wärmekraft – Wärmepumpe“ für eine eigene Kampagne „Wärmekraft“ (Leads an die Wärmekraft GmbH).
 * v498: „Hyper Energie Solutions – Photovoltaik“ für eine eigene Kampagne „Hyper Energie Solutions“.
 */
import type { QualificationQuestion } from "./call-qualification";

/** v488: eine Angabe zum Lead, die der Dialer schickt – Schlüssel wie bei uns gespeichert, Name für Menschen, erlaubte Antworten (leer = freie Angabe). */
export type PresetLeadField = { fieldKey: string; label: string; fieldType: "auswahl" | "zahl" | "text"; options?: readonly string[]; example?: string; /** Antworten für Testleads – nur solche, die der Käufer nimmt */ testValues?: readonly string[] };
export type CallQaPreset = {
  key: string; label: string; description: string;
  criteria: Array<{ key: string; label: string; weight: number; description: string }>;
  instructions: string;
  questions: QualificationQuestion[];
  /** Früher enthaltene, inzwischen gestrichene Fragen/Kriterien – Kampagnen, die sie noch haben, werden auf den aktuellen Stand gebracht. */
  retiredQuestionKeys?: string[]; retiredCriteriaKeys?: string[];
  /** v451: Kampagnen, deren Name eines dieser Wörter enthält (ohne Leerzeichen, z. B. „Around Home“ = „aroundhome“), bekommen diese Vorlage („Vorlage übernehmen“, neue Kampagne). */
  matchWords?: string[];
  /** v451: Vorlage für genau eine Kampagne (ein Kunde) – unter „Vorlagen“ heißt der Knopf „Als Kampagne anlegen“, nicht „Vorlage übernehmen“ für alles. */
  campaignName?: string;
  /** v452: Gewichte früherer Fassungen – hat eine Kampagne noch genau diese (nie selbst geändert), bekommt sie beim Nachziehen die neuen Gewichte. */
  previousWeights?: Array<Record<string, number>>;
  /** v454: „Woher haben Sie meine Daten?“ – darf der Mitarbeiter einmal nachhaken (Aroundhome ja, Wattfox nein)? Gilt, solange die Kampagne keine eigene Einstellung hat. */
  dataOriginFollowUp?: boolean;
  /**
   * v488: Die Angaben zum Lead, die der Dialer für diese Kampagne schickt (Name im Feld `contact.fields`, erlaubte Antworten) – so bekommt sie der Käufer
   * unter „answers“. Daraus entstehen die Nachricht an den Dialer und die Testleads zum Abholen.
   */
  leadFields?: ReadonlyArray<PresetLeadField>;
  /**
   * v467: Wörter für ein Produkt (z. B. „wintergarten“). Am Namen einer Kampagne sind sie genauer als der Kunde: „Aroundhome Wintergarten“ und
   * „Golden Leads Energieberatung“ bekommen diese Vorlage vorgeschlagen. `productOf`: die Vorlage desselben Kunden, vor der sie Vorrang hat – steht
   * ein anderer Kunde im Namen („Wattfox Wintergarten“), bleibt es bei dessen Vorlage.
   */
  productWords?: string[]; productOf?: string;
};

export const PV_HAUSKOMPASS_PRESET: CallQaPreset = {
  key: "pv-hauskompass",
  label: "Photovoltaik & Wärmepumpe – HausKompass",
  description: "Gilt für Photovoltaik UND Wärmepumpe. HausKompass im Gespräch nennen · Eigentümer/Entscheider abfragen · Umsetzung in höchstens 6 Monaten · am Ende: „Photovoltaik Angebotsvergleich“ meldet sich (auch bei Wärmepumpen-Anfragen) und der Kunde bekommt bis zu 3 Angebote von Fachpartnern.",
  criteria: [
    { key: "hauskompass", label: "HausKompass genannt", weight: 15, description: "Der Mitarbeiter nennt HausKompass als Firma (er ruft im Namen von HausKompass an). Der Name reicht – volle Punktzahl, sobald er fällt. Auch ein nur ähnlich klingender Name zählt voll – es zählt der Klang (z. B. „Haus Campus“, „House Compass“, „Hauskompas“): Die Spracherkennung verhört sich oft, und der Kunde ordnet es trotzdem richtig zu. Bei einem Rückruf (Kunde und Mitarbeiter hatten schon Kontakt) muss der Name nicht noch einmal fallen – dann volle Punktzahl. Ob er dazu sagt, der Kunde habe sich informiert oder eingetragen, ist egal – beides ist in Ordnung, nichts davon ist ein Mangel." },
    { key: "entscheider", label: "Eigentümer / Entscheider abgefragt", weight: 20, description: "Der Mitarbeiter fragt, ob der Gesprächspartner Eigentümer des Hauses ist bzw. selbst entscheidet – und bekommt eine klare Antwort." },
    { key: "bedarf", label: "Bedarf & Interesse (PV oder Wärmepumpe)", weight: 15, description: "Der Kunde hat echtes Interesse an einer Photovoltaikanlage oder einer Wärmepumpe – eines von beiden reicht (Dach/Heizung, Verbrauch, Motivation werden besprochen)." },
    { key: "zeitrahmen", label: "Umsetzung in höchstens 6 Monaten", weight: 20, description: "Der Kunde will zeitnah umsetzen (innerhalb von etwa 6 Monaten). Ein genauer Termin muss NICHT genannt werden: Antworten wie „so schnell wie möglich“, „zeitnah“, „bald“ oder „kommt auf das Angebot an, dann gehe ich davon aus“ sind voll erfüllt. Nicht erfüllt nur, wenn der Kunde ausdrücklich später will (länger als 6 Monate, „nächstes Jahr“, „irgendwann“)." },
    { key: "uebergabe", label: "Übergabe angekündigt: „Photovoltaik Angebotsvergleich“ und bis zu 3 Angebote", weight: 20, description: "Am Ende weiß der Kunde zweierlei: 1) dass sich „Photovoltaik Angebotsvergleich“ bei ihm meldet und 2) dass er bis zu 3 Angebote von Fachpartnern (Fachbetrieben) bekommt – andere Worte mit demselben Sinn zählen (z. B. „bis zu drei Fachbetriebe aus Ihrer Region melden sich mit Angeboten“, „Sie bekommen bis zu drei Angebote“). Der Name passt auch bei Wärmepumpen-Anfragen (dieselbe Firma ist für beides zuständig) – das ist kein Widerspruch und kein Abzug. Volle Punktzahl, wenn beides klar gesagt wurde; fehlt eines von beiden, die Hälfte. Ein ausdrückliches „Ja“ des Kunden ist schön, aber nicht nötig, solange er nicht widerspricht." },
    { key: "kontaktdaten", label: "Name, Adresse, Erreichbarkeit", weight: 10, description: "Name und Adresse (mindestens Ort) wurden bestätigt oder aufgenommen und es ist klar, wann der Kunde erreichbar ist. Die Telefonnummer zählt NICHT dazu – wir rufen auf dieser Nummer an, sie muss nicht bestätigt werden." },
  ],
  instructions: "Es geht um Photovoltaik ODER Wärmepumpe – beides ist gleichwertig, eines von beiden reicht. Hintergrund: Der Kunde hat sich informiert (z. B. im Internet), deshalb rufen wir an. Der Mitarbeiter DARF sagen, der Kunde habe sich informiert oder eingetragen – das ist in Ordnung und KEIN Mangel; es ist ebenso kein Mangel, wenn die Herkunft gar nicht erklärt wird. Ablauf, der im Gespräch vorkommen muss: 1) HausKompass muss als Firma genannt werden (der Mitarbeiter ruft im Namen von HausKompass an) – der Name reicht. Das Transkript kommt aus automatischer Spracherkennung, Firmennamen sind darin oft falsch geschrieben: Steht dort etwas, das sich wie HausKompass anhört (z. B. „Haus Campus“, „Hauskompas“, „Haus Kompaß“), gilt der Name als genannt – KEIN Mangel. Handelt es sich erkennbar um einen RÜCKRUF (Kunde und Mitarbeiter hatten schon Kontakt, z. B. „wie besprochen“, „ich rufe zurück“, „wir hatten ja schon telefoniert“), muss der Firmenname nicht noch einmal fallen – ebenfalls KEIN Mangel. 2) Fragen, ob der Gesprächspartner Eigentümer bzw. Entscheider ist. 3) Zeitrahmen: Der Kunde will zeitnah umsetzen (innerhalb von etwa 6 Monaten). Ein konkretes Zeitfenster muss NICHT genannt werden – „so schnell wie möglich“, „zeitnah“, „bald“ oder „kommt auf das Angebot an, dann gehe ich davon aus“ reicht und ist KEIN Mangel. Nicht verkaufbar nur, wenn der Kunde ausdrücklich später als in 6 Monaten oder „irgendwann“ sagt. 4) Zum Schluss muss der Kunde wissen, dass sich „Photovoltaik Angebotsvergleich“ bei ihm meldet UND dass er bis zu 3 Angebote von Fachpartnern bekommt (andere Worte mit demselben Sinn zählen, z. B. „bis zu drei Fachbetriebe melden sich“). Diese Firma ist für Photovoltaik UND Wärmepumpen zuständig – bei einer Wärmepumpen-Anfrage ist der Name also richtig und KEIN Widerspruch, KEIN Mangel. Die Telefonnummer muss NICHT bestätigt oder abgefragt werden – wir rufen auf genau dieser Nummer an; nie als Mangel werten. Fehlt die Übergabe-Ankündigung, der Hinweis auf bis zu 3 Angebote oder die Eigentümer-Frage, höchstens „nachfassen“. Der Service ist für den Kunden immer kostenlos und unverbindlich – sagt der Mitarbeiter das, ist es richtig und KEIN Mangel. Bewerte nur, was im Transkript vorkommt (Namen dürfen wie oben beschrieben ähnlich klingen).",
  questions: [
    { key: "hauskompass_genannt", label: "Hat der Mitarbeiter HausKompass genannt?", rule: "required", hint: "Der Name muss im Gespräch fallen, z. B. „… von HausKompass“. Es zählt der Klang, nicht die Schreibweise: „Haus Kompass“, „Haus Campus“, „House Compass“, „Hauskompas“, „Auskompass“ = Ja – die Spracherkennung verhört sich oft. Bei einem Rückruf (es gab schon Kontakt, z. B. „wie besprochen“, „ich rufe zurück“) ebenfalls Ja, auch ohne Namen" },
    { key: "eigentuemer_entscheider", label: "Wurde abgefragt, ob der Kunde Eigentümer bzw. Entscheider ist – und ist er es?", rule: "ko", hint: "Gehört das Haus dem Ehepartner, Lebenspartner, den Eltern oder Kindern und entscheidet der Kunde mit, ist das Ja. Nein = Mieter oder allein jemand anderes entscheidet → zurückgewiesen. Auch Freundin oder Freund (Lebensgefährte) zählen. Ist der Eigentümer beim Termin dabei oder einverstanden oder sagt der Kunde „ich bin Eigentümer“, ist das Ja. Schiebt er die Entscheidung ab („das entscheidet mein Sohn“), Nein." },
    { key: "interesse", label: "Hat der Kunde Interesse an einer Photovoltaikanlage oder Wärmepumpe?", rule: "ko", hint: "Eines von beiden reicht. „Schicken Sie mir was zu“, „nur Preise, keine Beratung“ oder Skepsis im ganzen Gespräch: unklar, nicht Ja." },
    { key: "umsetzung_6_monate", label: "Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?", rule: "ko", hint: "Kein genauer Termin nötig: „so schnell wie möglich“, „zeitnah“, „bald“ oder „kommt auf das Angebot an“ = Ja. Nein nur, wenn der Kunde ausdrücklich später als in 6 Monaten oder „irgendwann“ sagt. Jahreszeiten und Feste zählen vom Tag des Gesprächs aus: Beginnt der genannte Zeitraum in höchstens 6 Monaten, ist das Ja – bei einem Gespräch im Dezember also auch „im Frühjahr“, „nach dem Winter“ oder „Anfang nächsten Jahres“. Unklar nur, wenn gar nicht über den Zeitpunkt gesprochen wurde." },
    { key: "uebergabe_angebotsvergleich", label: "Weiß der Kunde am Ende, dass sich „Photovoltaik Angebotsvergleich“ bei ihm meldet?", rule: "required", hint: "Der Sinn zählt, nicht der genaue Wortlaut und nicht die Stelle: Der Kunde muss erfahren, dass sich (der) „Photovoltaik Angebotsvergleich“ bei ihm meldet. Ähnlich klingende Schreibweisen zählen („Fotovoltec“, „Foto Voltaik Angebots Vergleich“). Auch bei Wärmepumpe (gleiche Firma)." },
    { key: "bis_zu_3_angebote", label: "Wurde am Ende gesagt, dass der Kunde bis zu 3 Angebote von Fachpartnern bekommt?", rule: "required", hint: "Andere Worte mit demselben Sinn zählen: „bis zu drei Angebote“, „bis zu drei Fachbetriebe melden sich“, „drei Fachpartner aus Ihrer Region“. Nein, wenn nichts über die Zahl der Angebote bzw. Fachpartner gesagt wurde" },
    { key: "telefonische_kontaktaufnahme", label: "Ist eine telefonische Kontaktaufnahme erwünscht?", rule: "required", hint: "Reicht, wenn der Kunde dem Rückruf zustimmt – die Nummer muss nicht bestätigt werden" },
    { key: "alle_fragen_gestellt", label: "Wurden alle Fragen gestellt?", rule: "info" },
  ],
};

/**
 * „Wattfox – Photovoltaik & Wärmepumpe“: Regeln der Kampagne „Wattfox PV und WP“.
 * Entscheidend: Umsetzung in höchstens 6 Monaten, Interesse am Produkt, Entscheider/Eigentümer;
 * bei Wärmepumpe keine Erdgas-Wärmepumpe als Hauptinteresse. Interesse an Photovoltaik ODER Wärmepumpe reicht.
 * Kriterien (rechts, mit Punkten) und Prüffragen (links) sind dieselben Punkte in derselben Reihenfolge (WATTFOX_MIRROR).
 */
export const WATTFOX_PRESET: CallQaPreset = {
  key: "wattfox-pv-wp",
  label: "Wattfox – Photovoltaik & Wärmepumpe",
  matchWords: ["wattfox"],
  description: "Umsetzung in höchstens 6 Monaten, Interesse an Photovoltaik oder Wärmepumpe (eines reicht), Eigentümer/Entscheider; bei Wärmepumpe keine Erdgas-Wärmepumpe; am Ende die Übergabe an „Photovoltaik Angebotsvergleich“ mit bis zu 3 Angeboten. Die Software erkennt selbst, ob es ein PV- oder WP-Gespräch ist.",
  criteria: [
    { key: "zeitrahmen", label: "Umsetzung in höchstens 6 Monaten", weight: 25, description: "Der Kunde will zeitnah umsetzen (innerhalb von etwa 6 Monaten). Ein genauer Termin muss NICHT genannt werden: „so schnell wie möglich“, „zeitnah“, „bald“ oder „kommt auf das Angebot an“ sind voll erfüllt. Nicht erfüllt nur, wenn der Kunde ausdrücklich später will." },
    { key: "interesse", label: "Interesse am Produkt (Photovoltaik bzw. Wärmepumpe)", weight: 25, description: "Der Kunde hat echtes Interesse an Photovoltaik ODER an einer Wärmepumpe – eines von beiden reicht völlig und ist ein klares Interessenssignal (volle Punktzahl). Nicht erfüllt nur bei Ablehnung von beidem." },
    { key: "entscheider", label: "Eigentümer bzw. Entscheider", weight: 25, description: "Der Gesprächspartner ist Eigentümer der Immobilie bzw. der Entscheider – auch, wenn das Haus dem Ehepartner, Lebenspartner, den Eltern oder Kindern gehört und er mitentscheidet. Mieter oder wenn allein jemand anderes entscheidet = nicht erfüllt." },
    { key: "wp_kein_erdgas", label: "Wärmepumpe: keine Erdgas-Wärmepumpe", weight: 15, description: "Nur bei Wärmepumpe: Der Kunde interessiert sich NICHT in erster Linie für eine Erdgas-/Gas-Wärmepumpe (Gas-Hybrid). Abzug nur, wenn der Kunde sie ausdrücklich nennt – heizt er heute mit Gas, Flüssiggas oder Öl, ist das der Normalfall und kein Abzug. Geht es im Gespräch gar nicht um eine Wärmepumpe, gilt das Kriterium als voll erfüllt (10 Punkte)." },
    { key: "uebergabe", label: "Übergabe am Ende: „Photovoltaik Angebotsvergleich“ meldet sich, bis zu 3 Angebote", weight: 10, description: "Am Ende weiß der Kunde zweierlei: 1) dass sich „Photovoltaik Angebotsvergleich“ bei ihm meldet und 2) dass er bis zu 3 Angebote von Fachpartnern bekommt – andere Worte mit demselben Sinn zählen (z. B. „bis zu drei Fachbetriebe melden sich mit Angeboten“), ähnlich klingende Schreibweisen aus der Abschrift ebenso. Gilt auch bei Wärmepumpe (dieselbe Firma) – kein Widerspruch. Volle Punktzahl, wenn beides gesagt wurde; fehlt eines von beiden, die Hälfte; fehlt beides, 0." },
  ],
  instructions: [
    "Kampagne Wattfox – Photovoltaik und Wärmepumpe. Erkenne zuerst selbst, worum es im Gespräch geht: Photovoltaik, Wärmepumpe oder beides.",
    "Geprüft wird – dieselben Punkte als Kriterien und als Prüffragen:",
    "1) Umsetzung: Der Kunde will zeitnah umsetzen (innerhalb von etwa 6 Monaten). Ein konkretes Zeitfenster muss NICHT genannt werden – „so schnell wie möglich“, „zeitnah“, „bald“ oder „kommt auf das Angebot an, dann gehe ich davon aus“ reicht. Nicht verkaufbar nur, wenn der Kunde ausdrücklich später als in 6 Monaten oder „irgendwann“ sagt.",
    "2) Interesse am Produkt: Der Kunde hat Interesse an Photovoltaik ODER an einer Wärmepumpe. Eines von beiden reicht – auch „nur Wärmepumpe“ oder „nur Photovoltaik“ ist ein klares Interessenssignal und voll erfüllt.",
    "3) Eigentümer bzw. Entscheider: Der Kunde ist Eigentümer der Immobilie oder der Entscheider. Ehepartner, Lebenspartner, Eltern oder Kinder, die mitentscheiden, zählen mit.",
    "4) Nur bei Wärmepumpe: Eine Erdgas-/Gas-Wärmepumpe darf NICHT das Hauptinteresse des Kunden sein. Das gilt nur als verletzt, wenn der Kunde sie ausdrücklich nennt – dass er heute mit Gas, Flüssiggas oder Öl heizt, ist der Normalfall und KEIN Hinweis darauf. Bei einem reinen Photovoltaik-Gespräch entfällt dieser Punkt (voll erfüllt).",
    "5) Übergabe am Ende: Der Kunde erfährt, dass sich „Photovoltaik Angebotsvergleich“ bei ihm meldet UND dass er bis zu 3 Angebote von Fachpartnern bekommt (andere Worte mit demselben Sinn zählen). Diese Firma ist für Photovoltaik UND Wärmepumpen zuständig – bei einer Wärmepumpen-Anfrage ist der Name richtig, KEIN Widerspruch. Dieser Punkt gibt Punkte für die Qualitätsnote, entscheidet aber nicht über die Freigabe.",
    "Der Mitarbeiter darf sagen, der Kunde habe sich informiert oder eingetragen – KEIN Mangel. Die Telefonnummer muss nicht bestätigt werden.",
    "Der Service ist für den Kunden immer kostenlos und unverbindlich – sagt der Mitarbeiter das, ist es richtig und KEIN Mangel und kein Warnhinweis.",
    "Die Dachfläche, eine ausdrückliche Zustimmung zum Anruf, der Firmenname, mit dem sich der Mitarbeiter meldet, oder „alle Fragen gestellt“ werden in dieser Kampagne NICHT geprüft – nicht als Mangel werten.",
    "Schreibe die Belege vollständig aus (ganze Sätze, nicht abgeschnitten).",
  ].join("\n"),
  questions: [
    { key: "umsetzung_6_monate", label: "Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?", rule: "ko", hint: "Kein genauer Termin nötig: „so schnell wie möglich“, „zeitnah“, „bald“ oder „kommt auf das Angebot an“ = Ja. Nein nur, wenn der Kunde ausdrücklich später als in 6 Monaten oder „irgendwann“ sagt. Jahreszeiten und Feste zählen vom Tag des Gesprächs aus: Beginnt der genannte Zeitraum in höchstens 6 Monaten, ist das Ja – bei einem Gespräch im Dezember also auch „im Frühjahr“, „nach dem Winter“ oder „Anfang nächsten Jahres“. Unklar nur, wenn gar nicht über den Zeitpunkt gesprochen wurde." },
    { key: "interesse_produkt", label: "Hat der Kunde Interesse am Produkt (Photovoltaik bzw. Wärmepumpe)?", rule: "ko", hint: "Interesse an Photovoltaik ODER Wärmepumpe – eines von beiden reicht für Ja (auch „nur Wärmepumpe“ oder „nur Photovoltaik“). Es zählt, was der Kunde am Ende sagt: Lehnt er zuerst ab, beantwortet dann aber die Fragen und ist mit einem Angebot einverstanden, ist das Ja. Nein nur, wenn der Kunde bis zum Schluss beides ablehnt. „Schicken Sie mir was zu“, „nur Preise, keine Beratung“ oder Skepsis im ganzen Gespräch: unklar, nicht Ja." },
    { key: "eigentuemer_entscheider", label: "Ist der Kunde Eigentümer bzw. Entscheider?", rule: "ko", hint: "Eigentümer der Immobilie oder Entscheider. Gehört das Haus dem Ehepartner, Lebenspartner, den Eltern oder Kindern und entscheidet der Kunde mit (z. B. „das bespreche ich mit meiner Frau“), ist das Ja. Nein nur bei Mietern oder wenn allein jemand anderes entscheidet. Auch Freundin oder Freund (Lebensgefährte) zählen. Ist der Eigentümer beim Termin dabei oder einverstanden oder sagt der Kunde „ich bin Eigentümer“, ist das Ja. Schiebt er die Entscheidung ab („das entscheidet mein Sohn“), Nein." },
    { key: "wp_kein_erdgas", label: "Wärmepumpe: Geht es um eine normale Wärmepumpe (keine Erdgas-Wärmepumpe als Hauptinteresse)?", rule: "ko", onlyFor: "waermepumpe", hint: "Nur bei Wärmepumpe. Nein nur, wenn der Kunde ausdrücklich eine Erdgas-/Gas-Wärmepumpe (Gas-Hybrid) als Hauptinteresse nennt. Dass der Kunde heute mit Gas, Flüssiggas oder Öl heizt, ist KEIN Hinweis darauf – das ist der Normalfall. Nicht eindeutig: unklar, nicht Nein. Sonst Ja. Geht es nicht um eine Wärmepumpe: Ja mit Hinweis „entfällt“." },
    // Übergabe am Ende – „Photovoltaik Angebotsvergleich“ ist die Marke von Wattfox. Erst nur zur Auswertung: Wird sie Pflicht, bevor die Agenten den Satz sagen, ginge kein Lead mehr raus.
    { key: "uebergabe", label: "Wurde am Ende gesagt, dass sich „Photovoltaik Angebotsvergleich“ meldet und der Kunde bis zu 3 Angebote von Fachpartnern bekommt?", rule: "info", hint: "Nur zur Auswertung – entscheidet nicht. Ja, wenn beides sinngemäß gesagt wurde – Wortlaut und Stelle im Gespräch sind egal; andere Worte mit demselben Sinn zählen („bis zu drei Fachbetriebe melden sich“), ähnlich klingende Schreibweisen aus der Abschrift ebenso (z. B. „Fotovoltec“, „Foto Voltaik Angebots Vergleich“; „3-fach-Fahrt“ steht oft für „drei Fachbetriebe“). Auch bei Wärmepumpe (gleiche Firma). Fehlt eines von beiden: Nein, im Beleg steht, was fehlt." },
  ],
  retiredQuestionKeys: ["pv_dachflaeche_20qm", "uebergabe_angebotsvergleich", "bis_zu_3_angebote"], retiredCriteriaKeys: ["pv_dachflaeche", "hauskompass"],
};
/** Welche Prüffrage gehört zu welchem Kriterium (Wattfox): links und rechts dieselben Punkte in derselben Reihenfolge. */
export const WATTFOX_MIRROR: Array<[question: string, criterion: string]> = [["umsetzung_6_monate", "zeitrahmen"], ["interesse_produkt", "interesse"], ["eigentuemer_entscheider", "entscheider"], ["wp_kein_erdgas", "wp_kein_erdgas"], ["uebergabe", "uebergabe"]];

/**
 * „Aroundhome – Photovoltaik & Wärmepumpe“ (v451, Wunsch vom 08.12.: „bau bei Gespräche eine neue Kampagne bzw. einen neuen Kunden ein – es geht um Aroundhome“).
 * v452 (08.12., „hier nochmal die Punkte – bei Aroundhome anpassen als Kriterien“): HausKompass · Eigentümer · Umsetzung bis 6 Monate · nach der Wärmepumpe
 * fragen (Pflicht) · ob er Photovoltaik hat oder möchte · Vor-Ort-Termin · Aroundhome meldet sich · „Liegt Ihnen noch etwas am Herzen?“ · bei einem Nein einmal
 * nachbohren – mehr als zweimal muss man individuell prüfen (Regel „Prüfen“). „Woher haben Sie meine Daten?“ prüft die Software in jeder Kampagne ohnehin.
 * v459 (08.12., „pass diese Sachen noch an“):
 *  1. Am Ende der Satz „Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden“ – Pflichtangabe ist das Wort „telefonisch“
 *     (dieselbe Frage wie bisher, nur strenger: anruf_aroundhome).
 *  2. Umsetzung: Der Mitarbeiter muss nach „zeitnah“ fragen – am besten 1 bis 3 Monate, das Maximum sind 6 Monate. Ist der Kunde unsicher, muss der Satz
 *     „Im Endeffekt entscheiden Sie, ob Sie eine PV-Anlage besitzen wollen oder nicht“ fallen (neue Frage, Regel „Prüfen“: satz_bei_unsicherheit).
 *  3. „Asbest-Dach muss raus“: neues K.-o. nur bei Photovoltaik (kein_asbest).
 *  4. Photovoltaik: nur fragen, ob noch Interesse besteht – nicht, ob der Kunde schon eine Anlage hat (photovoltaik_gefragt).
 * Die zwei neuen Fragen gelten nur für Gespräche ab der Umstellung (QUESTION_SINCE in shared/call-qualification.ts) – nichts wirkt rückwirkend.
 * Kriterien und Prüffragen sind dieselben Punkte in derselben Reihenfolge (AROUNDHOME_MIRROR).
 */
export const AROUNDHOME_PRESET: CallQaPreset = {
  key: "aroundhome-pv-wp",
  label: "Aroundhome – Photovoltaik & Wärmepumpe",
  matchWords: ["aroundhome"],
  campaignName: "Aroundhome",
  dataOriginFollowUp: true, // v454 (Wunsch 08.12.): „bei Aroundhome darf der Agent einmal nachhaken, wenn er fragt, woher die Daten sind – bei Wattfox nicht“
  description: "Für die Kampagne „Aroundhome“ – die Leads gehen an Aroundhome. HausKompass genannt · Eigentümer · Kein Asbest-Dach (K.-o.) · Umsetzung in höchstens 6 Monaten, am besten in 1 bis 3 · Unsicherer Kunde: „Im Endeffekt entscheiden Sie …“ · Nach der Wärmepumpe gefragt (Hinweis für die Schulung) · Nach dem Interesse an Photovoltaik gefragt · Einverstanden mit einem Vor-Ort-Termin · Aroundhome meldet sich telefonisch („telefonisch“, „ruft Sie an“ oder „Anruf“, Stelle egal) · „Liegt Ihnen noch etwas am Herzen?“ · Nach einem Nein höchstens zweimal nachgehakt",
  criteria: [
    { key: "hauskompass", label: "HausKompass genannt", weight: 10, description: "Der Mitarbeiter nennt HausKompass als Firma (er ruft im Namen von HausKompass an). Der Name reicht – volle Punktzahl, sobald er fällt. Auch ein nur ähnlich klingender Name zählt voll – es zählt der Klang (z. B. „Haus Campus“, „House Compass“, „Hauskompas“): Die Spracherkennung verhört sich oft. Bei einem Rückruf (Kunde und Mitarbeiter hatten schon Kontakt) muss der Name nicht noch einmal fallen – dann volle Punktzahl." },
    { key: "eigentuemer", label: "Eigentümer", weight: 10, description: "Der Gesprächspartner ist Eigentümer der Immobilie – auch Miteigentümer (z. B. zusammen mit dem Ehepartner) oder wenn das Haus dem Ehepartner, Lebenspartner, den Eltern oder Kindern gehört und er mitentscheidet. Ebenso, wenn er die Angebote für den Eigentümer einholt oder das Haus gerade gekauft wird (Notartermin). Mieter = nicht erfüllt." },
    { key: "kein_asbest", label: "Kein Asbest-Dach (nur bei Photovoltaik)", weight: 5, description: "Nur bei Photovoltaik: Das Dach enthält kein Asbest. Sagt der Kunde, dass sein Dach Asbest enthält (z. B. „Asbestdach“, „Asbestzement“, „asbesthaltige Wellplatten“), 0 Punkte – der Lead ist nicht verkaufbar. Fällt nur „Eternit“, „Faserzement“ oder „Wellplatten“ und bleibt offen, ob Asbest enthalten ist, die Hälfte. Volle Punktzahl, wenn nichts auf Asbest hindeutet – auch wenn über das Dachmaterial nicht gesprochen wurde oder es nur um eine Wärmepumpe geht." },
    { key: "zeitrahmen", label: "Umsetzung: am besten in 1 bis 3 Monaten, höchstens 6", weight: 15, description: "Der Mitarbeiter fragt nach der zeitnahen Umsetzung. Volle Punktzahl, wenn der Kunde in 1 bis 3 Monaten umsetzen will oder „so schnell wie möglich“, „zeitnah“, „bald“ sagt („kommt auf das Angebot an“, „je nach Preis“ und „hängt von der Förderung ab“ zählen ebenso) – ein genauer Termin muss NICHT genannt werden. Bei 4 bis 6 Monaten etwa zwei Drittel. Die Hälfte, wenn nicht nach dem Zeitpunkt gefragt wurde oder der Kunde bis zum Schluss unsicher bleibt. 0 Punkte, wenn der Kunde später als in 6 Monaten oder „irgendwann“ will." },
    { key: "satz_bei_unsicherheit", label: "Unsicherer Kunde: „Im Endeffekt entscheiden Sie …“ gesagt", weight: 5, description: "Ist der Kunde unsicher, ob oder wann er umsetzen will (z. B. „weiß ich noch nicht“, „mal sehen“, „muss ich überlegen“), sagt der Mitarbeiter: „Im Endeffekt entscheiden Sie, ob Sie eine PV-Anlage besitzen wollen oder nicht.“ Kleine Abweichungen zählen (z. B. „Photovoltaikanlage“ statt „PV-Anlage“, „haben“ statt „besitzen“, bei einer Wärmepumpe „Wärmepumpe“). Volle Punktzahl, wenn der Satz gefallen ist oder der Kunde gar nicht unsicher war. 0 Punkte, wenn der Kunde unsicher war und der Satz fehlt." },
    { key: "waermepumpe_gefragt", label: "Nach der Wärmepumpe gefragt", weight: 10, description: "Der Mitarbeiter fragt, ob der Kunde Interesse an einer Wärmepumpe hat – egal, was der Kunde antwortet. Hat der Kunde die Wärmepumpe selbst angesprochen und der Mitarbeiter ist darauf eingegangen, ist das ebenfalls voll erfüllt. Auch „Wärme Pumpe“, „WP“ oder „neue Heizung“ zählen." },
    { key: "photovoltaik_gefragt", label: "Nach dem Interesse an Photovoltaik gefragt", weight: 5, description: "Der Mitarbeiter fragt, ob (noch) Interesse an einer Photovoltaikanlage besteht – egal, wie die Antwort lautet. Hat der Kunde sein Interesse von sich aus gesagt, ist das ebenfalls voll erfüllt. Ob der Kunde schon eine Anlage hat, muss der Mitarbeiter NICHT fragen – diese Frage allein zählt hier nicht." },
    { key: "vor_ort_termin", label: "Einverstanden mit einem Vor-Ort-Termin", weight: 15, description: "Der Kunde ist einverstanden, dass jemand zu ihm nach Hause kommt (Besichtigung bzw. Beratung vor Ort) – auch, wenn es erst später passt („ja, aber erst nach Weihnachten“). Ein klares „Ja“ reicht – auch später im Gespräch oder als Wunschzeit („im Januar“, „nachmittags“). 0 Punkte, wenn er einen Termin vor Ort ablehnt (z. B. „nur telefonisch“) oder nicht darüber gesprochen wurde." },
    { key: "anruf_aroundhome", label: "Aroundhome meldet sich telefonisch – der Kunde ist einverstanden", weight: 15, description: "Der Mitarbeiter sagt – Stelle und Wortlaut egal –, dass sich Aroundhome telefonisch beim Kunden meldet (z. B. „Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden.“). Es muss klar werden, dass Aroundhome anruft: „telefonisch“, „ruft Sie an“, „Anruf“ und „per Telefon“ zählen gleich (seit Version 513). Der Kunde ist einverstanden: Ein kurzes „ja“, „okay“, „gerne“, „passt“ oder „mhm“ reicht – auch später im Gespräch, eine Zeit, wann er erreichbar ist, oder sein Ja zum Termin vor Ort. Den Namen nach dem Klang werten („Around Home“, „Arend Ome“, „Auer und Horn“, „Oranthon“, „Euronorm“): Es reicht, wenn vermutlich diese Firma gemeint ist. Volle Punktzahl nur, wenn klar wird, dass Aroundhome anruft; sonst höchstens die Hälfte. 0 Punkte, wenn der Kunde ablehnt oder Aroundhome gar nicht angesprochen wurde." },
    { key: "herzensfrage", label: "„Liegt Ihnen noch etwas am Herzen?“ gefragt", weight: 5, description: "Der Mitarbeiter fragt am Ende, ob dem Kunden noch etwas am Herzen liegt – andere Worte mit demselben Sinn zählen („Haben Sie noch Fragen?“, „Gibt es sonst noch etwas?“)." },
    { key: "nachhaken", label: "Nach einem Nein höchstens zweimal nachgehakt", weight: 5, description: "Sagt der Kunde Nein, hakt der Mitarbeiter einmal nach (erwünscht) – höchstens zweimal. Volle Punktzahl, wenn er nach einem Nein einmal nachhakt oder der Kunde nie Nein sagt. Hakt er nach einem Nein gar nicht nach, die Hälfte. Hakt er nach demselben Nein öfter als zweimal nach, 0 Punkte." },
  ],
  instructions: [
    "Kampagne Aroundhome – Photovoltaik und Wärmepumpe. Der Mitarbeiter ruft im Namen von HausKompass an. Die Leads gehen an Aroundhome: Aroundhome meldet sich danach telefonisch beim Kunden, und es gibt einen Termin vor Ort. Erkenne zuerst selbst, worum es im Gespräch geht: Photovoltaik, Wärmepumpe oder beides.",
    "Geprüft wird – dieselben Punkte als Kriterien und als Prüffragen:",
    "1) HausKompass genannt: Der Name reicht. Es zählt der Klang („Haus Campus“, „House Compass“, „Hauskompas“) – KEIN Mangel. Bei einem RÜCKRUF (Kunde und Mitarbeiter hatten schon Kontakt, z. B. „wie besprochen“, „ich rufe zurück“) muss der Name nicht noch einmal fallen.",
    "2) Eigentümer: Der Kunde ist Eigentümer der Immobilie – auch Miteigentümer oder wenn das Haus Ehepartner, Eltern oder Kindern gehört und er mitentscheidet. Mieter = nicht erfüllt.",
    "3) Kein Asbest-Dach (nur bei Photovoltaik): Sagt der Kunde, dass sein Dach Asbest enthält („Asbestdach“, „Asbestzement“, „asbesthaltige Wellplatten“), ist der Lead nicht verkaufbar. Fällt nur „Eternit“, „Faserzement“ oder „Wellplatten“ und bleibt offen, ob Asbest enthalten ist: unklar. Kein Wort über das Dachmaterial oder nur Wärmepumpe: KEIN Mangel.",
    "4) Umsetzung: Der Mitarbeiter muss nach der zeitnahen Umsetzung fragen. Am besten sind 1 bis 3 Monate, das Maximum sind 6 Monate. Ein genaues Datum muss der Kunde NICHT nennen – „so schnell wie möglich“, „zeitnah“, „bald“ oder „kommt auf das Angebot an“ reicht. Nicht verkaufbar, wenn der Kunde später als in 6 Monaten oder „irgendwann“ will. Wurde nicht danach gefragt oder bleibt der Kunde bis zum Schluss unsicher: unklar.",
    "5) Unsicherer Kunde: Ist der Kunde unsicher, ob oder wann er umsetzen will, muss der Mitarbeiter sagen: „Im Endeffekt entscheiden Sie, ob Sie eine PV-Anlage besitzen wollen oder nicht.“ Kleine Abweichungen zählen. War der Kunde nicht unsicher, entfällt der Punkt – KEIN Mangel.",
    "6) Nach der Wärmepumpe gefragt (nur Hinweis): Der Mitarbeiter fragt, ob der Kunde Interesse an einer Wärmepumpe hat – die Antwort des Kunden ist dafür egal.",
    "7) Photovoltaik: Der Mitarbeiter fragt, ob (noch) Interesse an einer Photovoltaikanlage besteht – die Antwort ist dafür egal. Ob der Kunde schon eine Anlage hat, muss er NICHT fragen.",
    "8) Termin vor Ort: Der Kunde ist einverstanden, dass jemand zu ihm nach Hause kommt (Besichtigung bzw. Beratung vor Ort) – auch erst später („nach Weihnachten“). Lehnt er einen Termin vor Ort ab (z. B. „nur telefonisch“), ist der Lead nicht verkaufbar. Wurde nicht darüber gesprochen: unklar.",
    "9) Aroundhome meldet sich telefonisch: Der Mitarbeiter sagt – Stelle und Wortlaut egal –: „… und Aroundhome wird sich telefonisch bei Ihnen melden.“ Klar werden muss, dass Aroundhome anruft („telefonisch“, „ruft Sie an“, „Anruf“); ein „ja“ oder „okay“ reicht, auch später. Den Namen nach dem Klang werten („Around Home“, „Arend Ome“, „Auer und Horn“) – KEIN Mangel. Fällt nichts zum Anruf oder lehnt der Kunde ab: nicht verkaufbar. Aroundhome gar nicht angesprochen: unklar.",
    "10) Am Ende fragt der Mitarbeiter, ob dem Kunden noch etwas am Herzen liegt (andere Worte mit demselben Sinn zählen).",
    "11) Nachhaken: Sagt der Kunde Nein, soll der Mitarbeiter einmal nachhaken – das ist erwünscht und KEIN Mangel; zweimal ist noch in Ordnung. Hakt er nach demselben Nein öfter als zweimal nach, muss ein Mensch das Gespräch prüfen. Nach einem Nachhaken zählt die letzte Antwort des Kunden: Sagt er danach doch Ja, gilt Ja.",
    "Der Mitarbeiter darf sagen, der Kunde habe sich informiert oder eingetragen – KEIN Mangel. Die Telefonnummer muss nicht bestätigt werden.",
    "Der Service ist für den Kunden kostenlos und unverbindlich – sagt der Mitarbeiter das, ist es richtig und KEIN Mangel und kein Warnhinweis.",
    "Die Dachfläche, eine Erdgas-Wärmepumpe, „Photovoltaik Angebotsvergleich“, die Zahl der Angebote oder „alle Fragen gestellt“ werden in dieser Kampagne NICHT geprüft – nicht als Mangel werten.",
    "Schreibe die Belege vollständig aus (ganze Sätze, nicht abgeschnitten).",
  ].join("\n"),
  questions: [
    { key: "hauskompass_genannt", label: "Hat der Mitarbeiter HausKompass genannt?", rule: "required", hint: "Der Name muss im Gespräch fallen, z. B. „… von HausKompass“. Es zählt der Klang, nicht die Schreibweise: „Haus Kompass“, „Haus Campus“, „House Compass“, „Hauskompas“, „Auskompass“ = Ja – die Spracherkennung verhört sich oft. Bei einem Rückruf (es gab schon Kontakt, z. B. „wie besprochen“, „ich rufe zurück“) ebenfalls Ja, auch ohne Namen" },
    { key: "eigentuemer", label: "Ist der Kunde Eigentümer der Immobilie?", rule: "ko", hint: "Auch Miteigentümer = Ja. Ebenso Ja, wenn das Haus dem Ehepartner, Freundin oder Freund, den Eltern oder Kindern gehört und der Kunde mitentscheidet, wenn er die Angebote für den Eigentümer einholt („mein Mann kümmert sich darum“), wenn der Eigentümer einverstanden oder beim Termin dabei ist, wenn das Haus gerade gekauft oder übertragen wird (Notartermin) oder wenn es klar ist („ich bin Eigentümer“, „unser Haus“). Mieter = Nein. Schiebt er die Entscheidung ab („das entscheidet mein Sohn“), Nein." },
    // v459 „Asbest-Dach muss raus“: K.-o. nur bei Photovoltaik. Ohne ein Wort über Asbest gilt Ja (applyAsbestosRule) – sonst ginge jedes Gespräch zur Prüfung
    { key: "kein_asbest", label: "Photovoltaik: Ist das Dach frei von Asbest (kein Asbest-Dach)?", rule: "ko", onlyFor: "photovoltaik", hint: "Nur bei Photovoltaik. Nein, wenn der Kunde sagt, dass sein Dach Asbest enthält (z. B. „Asbestdach“, „Asbestzement“, „asbesthaltige Wellplatten“) – solche Leads gehen nicht raus. Unklar, wenn nur „Eternit“, „Faserzement“ oder „Wellplatten“ fällt und offen bleibt, ob Asbest enthalten ist. Sonst Ja – auch wenn über das Dachmaterial nicht gesprochen wurde. Will der Kunde keine Photovoltaik (nur Wärmepumpe): Ja mit Hinweis „entfällt“." },
    { key: "umsetzung_6_monate", label: "Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?", rule: "ko", hint: "Am besten 1 bis 3 Monate, höchstens 6 (ein halbes Jahr). Ja bei jeder Frist bis 6 Monate – auch „in sechs Wochen“, „zeitnah“, „bald“, „kommt auf das Angebot an“, „je nach Preis“, „hängt von der Förderung ab“ und Jahreszeiten, die in höchstens 6 Monaten beginnen (im Dezember: „im Frühjahr“). Nein, wenn der Kunde später als in 6 Monaten oder „irgendwann“ will. Unklar, wenn über den Zeitpunkt nicht gesprochen wurde oder der Kunde bis zum Schluss unsicher bleibt („mal sehen“)." },
    // v459: Pflichtsatz bei einem unsicheren Kunden – Regel „Prüfen“ (Nein = zur Prüfung, nie zurückgewiesen): Ob ein Kunde „unsicher“ war, ist Auslegungssache
    { key: "satz_bei_unsicherheit", label: "Kunde unsicher: Hat der Mitarbeiter gesagt „Im Endeffekt entscheiden Sie, ob Sie eine PV-Anlage besitzen wollen oder nicht“?", rule: "review", hint: "Nur wenn der Kunde unsicher ist, ob oder wann er umsetzen will (z. B. „weiß ich noch nicht“, „mal sehen“, „muss ich überlegen“): Dann muss dieser Satz fallen. Kleine Abweichungen zählen (z. B. „Photovoltaikanlage“ statt „PV-Anlage“, „haben“ statt „besitzen“, bei einer Wärmepumpe „Wärmepumpe“). Ja, wenn der Satz gefallen ist – oder der Kunde gar nicht unsicher war (Hinweis „entfällt“). Nein, wenn der Kunde unsicher war und der Satz fehlt – dann prüft ein Mensch das Gespräch." },
    // „WP fragen Pflicht“: gefragt werden muss – die Antwort des Kunden entscheidet hier nichts.
    // v513 (Auswertung der KI-Abweichungen vom 14.12., Entscheidung C des Nutzers): nur noch ein Hinweis für die Schulung – 31 Photovoltaik-Gespräche waren deswegen
    // zurückgewiesen und wurden alle freigegeben. Der Lead geht raus, der Agent sieht den Fehler.
    { key: "waermepumpe_gefragt", label: "Hat der Mitarbeiter nach einer Wärmepumpe gefragt?", rule: "info", hint: "Nur ein Hinweis für die Schulung – entscheidet nichts (seit Version 513). Ja, wenn der Mitarbeiter gefragt hat, ob der Kunde Interesse an einer Wärmepumpe hat – egal, was der Kunde antwortet; auch „Wärme Pumpe“, „WP“, „neue Heizung“ oder „Wie heizen Sie?“ zählen. Hat der Kunde die Wärmepumpe selbst angesprochen und der Mitarbeiter ist darauf eingegangen, ebenfalls Ja. Nein, wenn über eine Wärmepumpe gar nicht gesprochen wurde." },
    // v459: „Photovoltaik soll er einfach nur fragen, ob noch Interesse besteht – nicht, ob er eine PV-Anlage hat“
    { key: "photovoltaik_gefragt", label: "Hat der Mitarbeiter gefragt, ob noch Interesse an einer Photovoltaikanlage besteht?", rule: "info", hint: "Ja, wenn der Mitarbeiter gefragt hat, ob (noch) Interesse an Photovoltaik besteht – egal, wie die Antwort lautet. Hat der Kunde sein Interesse von sich aus gesagt, ebenfalls Ja. Ob der Kunde schon eine Anlage hat, muss der Mitarbeiter nicht fragen – diese Frage allein zählt hier nicht." },
    { key: "vor_ort_termin", label: "Ist der Kunde mit einem Vor-Ort-Termin einverstanden?", rule: "required", hint: "Ja, wenn der Kunde zustimmt, dass jemand zu ihm nach Hause kommt (Besichtigung bzw. Beratung vor Ort) – auch erst nach einem Nachhaken, später im Gespräch oder mit einer Wunschzeit („ja, aber erst nach Weihnachten“, „im Januar“, „nachmittags“). Ein „okay“ auf „Aroundhome macht einen Termin bei Ihnen vor Ort“ reicht. Nein, wenn er einen Termin vor Ort ablehnt (z. B. „nur telefonisch“). Unklar, wenn nicht darüber gesprochen wurde." },
    // v459: der Satz am Ende mit dem Pflichtwort „telefonisch“ – dieselbe Frage wie bisher („Kd muss mit Anruf von Aroundhome einverstanden sein“), nur strenger.
    // v513 (Entscheidung A vom 14.12.): „ruft Sie an“, „Anruf“ und „per Telefon“ zählen wie „telefonisch“; die Zustimmung darf später im Gespräch kommen.
    // Pflicht: Nein = zurückgewiesen, unklar = zur Prüfung. Ein „Ja“ der KI zählt nur, wenn „telefonisch“ im Gesprächstext steht (requirePhoneWord)
    { key: "anruf_aroundhome", label: "Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?", rule: "required", hint: "Stelle und Wortlaut egal, z. B. „… und Aroundhome wird sich telefonisch bei Ihnen melden“. Es muss klar werden, dass Aroundhome anruft: „telefonisch“, „ruft Sie an“, „Anruf“ und „per Telefon“ zählen gleich. Ja, wenn der Kunde einverstanden ist – „ja“, „okay“, „mhm“, auch später im Gespräch, eine Zeit, wann er erreichbar ist, oder sein Ja zum Termin vor Ort. Nein, wenn nichts zum Anruf fällt oder der Kunde ablehnt. Unklar, wenn Aroundhome nicht vorkommt. Den Namen nach dem Klang werten." },
    { key: "herzensfrage", label: "Hat der Mitarbeiter am Ende gefragt, ob dem Kunden noch etwas am Herzen liegt?", rule: "info", hint: "Andere Worte mit demselben Sinn zählen, z. B. „Haben Sie noch Fragen?“ oder „Gibt es sonst noch etwas?“." },
    // „Einmal bei Nein nachbohren – mehr als zweimal muss man individuell prüfen“: Regel „Prüfen“ (Nein = zur Prüfung, nie zurückgewiesen)
    { key: "nachhaken", label: "Hat der Mitarbeiter nach einem Nein des Kunden höchstens zweimal nachgehakt?", rule: "review", hint: "Einmal nachhaken ist erwünscht, zweimal in Ordnung. Ja, wenn der Kunde nie Nein gesagt hat oder der Mitarbeiter nach einem Nein höchstens zweimal nachgehakt hat. Nein, wenn er nach demselben Nein öfter als zweimal nachhakt – dann prüft ein Mensch das Gespräch." },
  ],
  // Gewichte früherer Fassungen: v451 (fünf Punkte) und v452 (neun Punkte) – eine Kampagne, die sie nie selbst geändert hat, bekommt die neuen
  previousWeights: [{ zeitrahmen: 20, anruf_aroundhome: 25, vor_ort_termin: 25, eigentuemer: 20, hauskompass: 10 }, { hauskompass: 10, eigentuemer: 15, zeitrahmen: 15, waermepumpe_gefragt: 10, photovoltaik_gefragt: 5, vor_ort_termin: 15, anruf_aroundhome: 15, herzensfrage: 5, nachhaken: 10 }],
};
/** Welche Prüffrage gehört zu welchem Kriterium (Aroundhome): links und rechts dieselben Punkte in derselben Reihenfolge. */
export const AROUNDHOME_MIRROR: Array<[question: string, criterion: string]> = [["hauskompass_genannt", "hauskompass"], ["eigentuemer", "eigentuemer"], ["kein_asbest", "kein_asbest"], ["umsetzung_6_monate", "zeitrahmen"], ["satz_bei_unsicherheit", "satz_bei_unsicherheit"], ["waermepumpe_gefragt", "waermepumpe_gefragt"], ["photovoltaik_gefragt", "photovoltaik_gefragt"], ["vor_ort_termin", "vor_ort_termin"], ["anruf_aroundhome", "anruf_aroundhome"], ["herzensfrage", "herzensfrage"], ["nachhaken", "nachhaken"]];

/**
 * „Aroundhome – Energieberatung & Wintergarten“ (v467, Frage vom 09.12.: „wenn ich jetzt beispielsweise noch Energieberatung, Wintergarten für Aroundhome
 * einfügen möchte“ – „ja, von Golden Leads kommen die, bereite das extra vor“). Eine eigene Vorlage für eine eigene Kampagne: An den laufenden Kampagnen
 * ändert sich nichts, bis jemand die Vorlage übernimmt.
 * Die allgemeinen Punkte sind dieselben wie bei „Aroundhome – Photovoltaik & Wärmepumpe“ (Wünsche vom 08.12., derselbe Kunde): HausKompass · Eigentümer ·
 * Umsetzung bis 6 Monate · Satz bei einem unsicheren Kunden · Vor-Ort-Termin · am Ende „Aroundhome meldet sich telefonisch“ · „Liegt Ihnen noch etwas am
 * Herzen?“ · Nachhaken – sie kommen wörtlich aus jener Vorlage (ändert sich dort etwas, gilt es hier mit).
 * Dazu je Produkt: Interesse am Produkt (K.-o. – eines von beiden reicht; bewusst EINE Frage: Fragt der Mitarbeiter in einem Wintergarten-Gespräch
 * nebenbei nach einer Energieberatung und der Kunde sagt Nein, darf das kein K.-o. sein) und was der Kunde braucht (nur Auswertung, je Produkt eine
 * Frage – sie entfällt, wenn es im Gespräch nicht um dieses Produkt geht).
 * Die Fragen je Produkt sind ein Vorschlag – die genauen Vorgaben von Aroundhome für diese zwei Produkte liegen noch nicht vor. Unter „Einstellen“
 * lassen sie sich ändern. Kriterien und Prüffragen sind dieselben Punkte in derselben Reihenfolge (AROUNDHOME_EW_MIRROR).
 */
const aroundhomeCriterion = (key: string, weight: number) => ({ ...AROUNDHOME_PRESET.criteria.find((item) => item.key === key)!, weight });
const aroundhomeQuestion = (key: string): QualificationQuestion => AROUNDHOME_PRESET.questions.find((item) => item.key === key)!;
/** Eine Zeile aus der Anweisung von „Aroundhome – Photovoltaik & Wärmepumpe“ – ohne die Nummer davor. */
const aroundhomeRule = (start: string) => (AROUNDHOME_PRESET.instructions.split("\n").map((line) => line.replace(/^\d+\) /, "")).find((line) => line.startsWith(start)) ?? "");
export const AROUNDHOME_EW_PRESET: CallQaPreset = {
  key: "aroundhome-energie-wintergarten",
  label: "Aroundhome – Energieberatung & Wintergarten",
  productWords: ["energieberatung", "energieberater", "wintergarten"], productOf: AROUNDHOME_PRESET.key,
  campaignName: "Aroundhome Energieberatung und Wintergarten",
  dataOriginFollowUp: true, // wie bei Aroundhome (v454): Der Mitarbeiter darf bei „Woher haben Sie meine Daten?“ einmal nachhaken
  description: "Für eine eigene Kampagne – die Leads gehen an Aroundhome. HausKompass genannt · Eigentümer · Interesse an einer Energieberatung oder einem Wintergarten (eines reicht, K.-o.) · Energieberatung: Anlass geklärt · Wintergarten: Vorhaben geklärt · Umsetzung in höchstens 6 Monaten, am besten in 1 bis 3 · Unsicherer Kunde: „Im Endeffekt entscheiden Sie …“ · Einverstanden mit einem Vor-Ort-Termin · Aroundhome meldet sich telefonisch („telefonisch“, „ruft Sie an“ oder „Anruf“, Stelle egal) · „Liegt Ihnen noch etwas am Herzen?“ · Nach einem Nein höchstens zweimal nachgehakt",
  criteria: [
    aroundhomeCriterion("hauskompass", 10),
    aroundhomeCriterion("eigentuemer", 15),
    { key: "interesse", label: "Interesse am Produkt (Energieberatung bzw. Wintergarten)", weight: 15, description: "Der Kunde hat echtes Interesse an einer Energieberatung ODER an einem Wintergarten – eines von beiden reicht völlig und ist ein klares Interessenssignal (volle Punktzahl). Es zählt, was der Kunde am Ende sagt. Nicht erfüllt nur, wenn er bis zum Schluss beides ablehnt." },
    { key: "bedarf_energieberatung", label: "Energieberatung: Anlass geklärt", weight: 5, description: "Nur bei Energieberatung: Der Mitarbeiter klärt, worum es dem Kunden geht – z. B. eine geplante Sanierung (Dämmung, Fenster, Heizung), Fördermittel, ein Energieausweis oder ein Sanierungsfahrplan. Ein Anlass reicht für die volle Punktzahl. Geht es im Gespräch nicht um eine Energieberatung, gilt das Kriterium als voll erfüllt (5 Punkte)." },
    { key: "bedarf_wintergarten", label: "Wintergarten: Vorhaben geklärt", weight: 5, description: "Nur bei Wintergarten: Der Mitarbeiter klärt, was der Kunde plant – z. B. Warm- oder Kaltwintergarten, Terrassenüberdachung, die ungefähre Größe oder wo er stehen soll. Eine Angabe reicht für die volle Punktzahl. Geht es im Gespräch nicht um einen Wintergarten, gilt das Kriterium als voll erfüllt (5 Punkte)." },
    aroundhomeCriterion("zeitrahmen", 15),
    { key: "satz_bei_unsicherheit", label: "Unsicherer Kunde: „Im Endeffekt entscheiden Sie …“ gesagt", weight: 5, description: "Ist der Kunde unsicher, ob oder wann er umsetzen will (z. B. „weiß ich noch nicht“, „mal sehen“, „muss ich überlegen“), sagt der Mitarbeiter: „Im Endeffekt entscheiden Sie, ob Sie das möchten oder nicht.“ – auch mit dem Produkt, z. B. „… ob Sie einen Wintergarten haben wollen oder nicht“. Kleine Abweichungen zählen. Volle Punktzahl, wenn der Satz gefallen ist oder der Kunde gar nicht unsicher war. 0 Punkte, wenn der Kunde unsicher war und der Satz fehlt." },
    aroundhomeCriterion("vor_ort_termin", 10),
    aroundhomeCriterion("anruf_aroundhome", 10),
    aroundhomeCriterion("herzensfrage", 5),
    aroundhomeCriterion("nachhaken", 5),
  ],
  instructions: [
    "Kampagne Aroundhome – Energieberatung und Wintergarten. Der Mitarbeiter ruft im Namen von HausKompass an. Die Leads gehen an Aroundhome: Aroundhome meldet sich danach telefonisch beim Kunden, und es gibt einen Termin vor Ort. Erkenne zuerst selbst, worum es im Gespräch geht: Energieberatung, Wintergarten oder beides.",
    "Geprüft wird – dieselben Punkte als Kriterien und als Prüffragen:",
    `1) ${aroundhomeRule("HausKompass genannt:")}`,
    `2) ${aroundhomeRule("Eigentümer:")}`,
    "3) Interesse am Produkt: Der Kunde hat Interesse an einer Energieberatung ODER an einem Wintergarten – eines von beiden reicht. Es zählt, was er am Ende sagt. Nicht verkaufbar nur, wenn er bis zum Schluss beides ablehnt.",
    "4) Nur bei Energieberatung – Anlass: Der Mitarbeiter klärt, worum es dem Kunden geht (z. B. Sanierung, Dämmung, Fördermittel, Energieausweis). Zählt nur für die Qualitätsnote, nicht für die Freigabe. Geht es nicht um eine Energieberatung: entfällt (voll erfüllt).",
    "5) Nur bei Wintergarten – Vorhaben: Der Mitarbeiter klärt, was der Kunde plant (z. B. Warm- oder Kaltwintergarten, Terrassenüberdachung, Größe). Zählt nur für die Qualitätsnote, nicht für die Freigabe. Geht es nicht um einen Wintergarten: entfällt (voll erfüllt).",
    `6) ${aroundhomeRule("Umsetzung:")}`,
    "7) Unsicherer Kunde: Ist der Kunde unsicher, ob oder wann er umsetzen will, muss der Mitarbeiter sagen: „Im Endeffekt entscheiden Sie, ob Sie das möchten oder nicht.“ (auch mit dem Produkt genannt). Kleine Abweichungen zählen. War der Kunde nicht unsicher, entfällt der Punkt – KEIN Mangel.",
    `8) ${aroundhomeRule("Termin vor Ort:")}`,
    `9) ${aroundhomeRule("Aroundhome meldet sich telefonisch:")}`,
    `10) ${aroundhomeRule("Am Ende fragt der Mitarbeiter")}`,
    "11) Nachhaken: Nach einem Nein des Kunden soll der Mitarbeiter einmal nachhaken – erwünscht, KEIN Mangel; zweimal ist noch in Ordnung. Öfter als zweimal nach demselben Nein: Ein Mensch muss das Gespräch prüfen. Es zählt die letzte Antwort des Kunden: Sagt er danach doch Ja, gilt Ja.",
    aroundhomeRule("Der Mitarbeiter darf sagen"),
    aroundhomeRule("Der Service ist"),
    "Photovoltaik, Wärmepumpe, Dachfläche, Asbest, die Zahl der Angebote oder „alle Fragen gestellt“ werden in dieser Kampagne NICHT geprüft – nicht als Mangel werten.",
    aroundhomeRule("Schreibe die Belege"),
  ].join("\n"),
  questions: [
    aroundhomeQuestion("hauskompass_genannt"),
    aroundhomeQuestion("eigentuemer"),
    // EINE Frage für beide Produkte (wie bei Wattfox „Photovoltaik bzw. Wärmepumpe“): Ein Nein zu dem Produkt, nach dem nur nebenbei gefragt wurde, ist kein K.-o.
    { key: "interesse_produkt", label: "Hat der Kunde Interesse am Produkt (Energieberatung bzw. Wintergarten)?", rule: "ko", hint: "Interesse an einer Energieberatung ODER an einem Wintergarten – eines von beiden reicht für Ja. Es zählt, was der Kunde am Ende sagt: Lehnt er zuerst ab, beantwortet dann aber die Fragen und ist mit dem Anruf von Aroundhome einverstanden, ist das Ja. Nein nur, wenn der Kunde bis zum Schluss beides ablehnt. „Schicken Sie mir was zu“, „nur Preise, keine Beratung“ oder Skepsis im ganzen Gespräch: unklar, nicht Ja." },
    { key: "bedarf_energieberatung", label: "Energieberatung: Wurde geklärt, worum es dem Kunden geht (z. B. Sanierung, Förderung, Energieausweis)?", rule: "info", onlyFor: "energieberatung", hint: "Nur bei Energieberatung, nur zur Auswertung – entscheidet nicht. Ja, wenn ein Anlass genannt wurde: z. B. eine geplante Sanierung (Dämmung, Fenster, Heizung), Fördermittel, ein Energieausweis oder ein Sanierungsfahrplan. Nein, wenn nicht darüber gesprochen wurde. Geht es nicht um eine Energieberatung: Ja mit Hinweis „entfällt“." },
    { key: "bedarf_wintergarten", label: "Wintergarten: Wurde geklärt, was der Kunde plant (z. B. Warm- oder Kaltwintergarten, Größe)?", rule: "info", onlyFor: "wintergarten", hint: "Nur bei Wintergarten, nur zur Auswertung – entscheidet nicht. Ja, wenn mindestens eine Angabe zum Vorhaben fällt: z. B. Warm- oder Kaltwintergarten, Terrassenüberdachung, die ungefähre Größe oder wo er stehen soll. Nein, wenn nicht darüber gesprochen wurde. Geht es nicht um einen Wintergarten: Ja mit Hinweis „entfällt“." },
    aroundhomeQuestion("umsetzung_6_monate"),
    // der Satz bei einem unsicheren Kunden – hier ohne „PV-Anlage“; erkannt wird er am Wortlaut „entscheiden Sie“ (isDecideSentenceQuestion)
    { key: "satz_bei_unsicherheit", label: "Kunde unsicher: Hat der Mitarbeiter gesagt „Im Endeffekt entscheiden Sie, ob Sie das möchten oder nicht“?", rule: "review", hint: "Nur wenn der Kunde unsicher ist, ob oder wann er umsetzen will (z. B. „weiß ich noch nicht“, „mal sehen“, „muss ich überlegen“): Dann muss dieser Satz fallen – auch mit dem Produkt, z. B. „… ob Sie einen Wintergarten haben wollen oder nicht“. Kleine Abweichungen zählen. Ja, wenn der Satz gefallen ist – oder der Kunde gar nicht unsicher war (Hinweis „entfällt“). Nein, wenn der Kunde unsicher war und der Satz fehlt – dann prüft ein Mensch das Gespräch." },
    aroundhomeQuestion("vor_ort_termin"),
    aroundhomeQuestion("anruf_aroundhome"),
    aroundhomeQuestion("herzensfrage"),
    aroundhomeQuestion("nachhaken"),
  ],
};
/** Welche Prüffrage gehört zu welchem Kriterium (Aroundhome – Energieberatung & Wintergarten): links und rechts dieselben Punkte in derselben Reihenfolge. */
export const AROUNDHOME_EW_MIRROR: Array<[question: string, criterion: string]> = [["hauskompass_genannt", "hauskompass"], ["eigentuemer", "eigentuemer"], ["interesse_produkt", "interesse"], ["bedarf_energieberatung", "bedarf_energieberatung"], ["bedarf_wintergarten", "bedarf_wintergarten"], ["umsetzung_6_monate", "zeitrahmen"], ["satz_bei_unsicherheit", "satz_bei_unsicherheit"], ["vor_ort_termin", "vor_ort_termin"], ["anruf_aroundhome", "anruf_aroundhome"], ["herzensfrage", "herzensfrage"], ["nachhaken", "nachhaken"]];

/**
 * v526 (Wunsch vom 18.12.: „bei Aroundhome … Alarmanlage, Treppenlifts – diese Leads will ich jetzt auch ausliefern … die kommen auch von OnDialer“).
 * Eigene Vorlage für eine eigene Kampagne – wie „Energieberatung & Wintergarten“ (v467): die allgemeinen Punkte wörtlich aus „Aroundhome – Photovoltaik
 * & Wärmepumpe“, dazu je Produkt das Interesse (EINE Frage für beide, K.-o.) und was der Kunde braucht (nur Auswertung, je Produkt eine Frage).
 * Anders als dort: Eigentümer ist hier KEIN K.-o., sondern „Prüfen“ – laut Aroundhome geht ein Treppenlift auch zur Miete (mit Zustimmung von Vermieter
 * oder Eigentümergemeinschaft) und eine Alarmanlage auch in der Wohnung. Ein Nein geht deshalb zu einem Menschen. Will Aroundhome nur Eigentümer: Regel
 * unter „Einstellen“ auf K.-o. stellen. Die Fragen je Produkt sind ein Vorschlag – die Vorgaben von Aroundhome für diese zwei Produkte liegen noch nicht vor.
 */
export const AROUNDHOME_AT_PRESET: CallQaPreset = {
  key: "aroundhome-alarmanlage-treppenlift",
  label: "Aroundhome – Alarmanlage & Treppenlift",
  productWords: ["alarmanlage", "treppenlift"], productOf: AROUNDHOME_PRESET.key,
  campaignName: "Aroundhome Alarmanlage und Treppenlift",
  dataOriginFollowUp: true, // wie bei Aroundhome (v454): einmal nachhaken bei „Woher haben Sie meine Daten?“
  description: "Für eine eigene Kampagne – die Leads gehen an Aroundhome. HausKompass genannt · Eigentümer oder Zustimmung des Eigentümers (Prüfen – bei Treppenlift und Alarmanlage geht es auch zur Miete) · Interesse an einer Alarmanlage oder einem Treppenlift (eines reicht, K.-o.) · Alarmanlage: Vorhaben geklärt · Treppenlift: Bedarf geklärt · Umsetzung in höchstens 6 Monaten, am besten in 1 bis 3 · Unsicherer Kunde: „Im Endeffekt entscheiden Sie …“ · Einverstanden mit einem Vor-Ort-Termin · Aroundhome meldet sich telefonisch · „Liegt Ihnen noch etwas am Herzen?“ · Nach einem Nein höchstens zweimal nachgehakt",
  criteria: [
    aroundhomeCriterion("hauskompass", 10),
    { key: "eigentuemer", label: "Eigentümer oder Zustimmung des Eigentümers", weight: 15, description: "Der Gesprächspartner ist Eigentümer der Immobilie – auch Miteigentümer oder wenn das Haus Ehepartner, Eltern oder Kindern gehört und er mitentscheidet oder die Angebote für sie einholt. Bei Treppenlift und Alarmanlage reicht auch: Er wohnt zur Miete und der Vermieter (bzw. die Eigentümergemeinschaft) ist einverstanden oder er klärt das. Nicht erfüllt, wenn der Vermieter ablehnt." },
    { key: "interesse", label: "Interesse am Produkt (Alarmanlage bzw. Treppenlift)", weight: 15, description: "Der Kunde hat echtes Interesse an einer Alarmanlage ODER an einem Treppenlift (auch Plattform- oder Hublift) – eines reicht für die volle Punktzahl. Es zählt, was der Kunde am Ende sagt. Nicht erfüllt nur, wenn er bis zum Schluss ablehnt." },
    { key: "bedarf_alarmanlage", label: "Alarmanlage: Vorhaben geklärt", weight: 5, description: "Nur bei Alarmanlage: Der Mitarbeiter klärt, wo die Anlage hin soll (Haus, Wohnung, Gewerbe) oder was sie können soll (z. B. Funk oder Kabel, Kamera, Aufschaltung). Eine Angabe reicht. Geht es nicht um eine Alarmanlage: voll erfüllt (5 Punkte)." },
    { key: "bedarf_treppenlift", label: "Treppenlift: Bedarf geklärt", weight: 5, description: "Nur bei Treppenlift: Der Mitarbeiter klärt, für wen der Lift ist oder welcher passt (Sitz-, Plattform- oder Hublift, gerade oder kurvige Treppe, innen oder außen, wie viele Etagen). Eine Angabe reicht. Geht es nicht um einen Treppenlift: voll erfüllt (5 Punkte)." },
    aroundhomeCriterion("zeitrahmen", 15),
    { key: "satz_bei_unsicherheit", label: "Unsicherer Kunde: „Im Endeffekt entscheiden Sie …“ gesagt", weight: 5, description: "Ist der Kunde unsicher, ob oder wann er umsetzen will, sagt der Mitarbeiter: „Im Endeffekt entscheiden Sie, ob Sie das möchten oder nicht.“ – auch mit dem Produkt, z. B. „… ob Sie einen Treppenlift haben wollen oder nicht“. Volle Punktzahl, wenn der Satz gefallen ist oder der Kunde nicht unsicher war. 0 Punkte, wenn der Kunde unsicher war und der Satz fehlt." },
    aroundhomeCriterion("vor_ort_termin", 10),
    aroundhomeCriterion("anruf_aroundhome", 10),
    aroundhomeCriterion("herzensfrage", 5),
    aroundhomeCriterion("nachhaken", 5),
  ],
  instructions: [
    "Kampagne Aroundhome – Alarmanlage und Treppenlift. Der Mitarbeiter ruft im Namen von HausKompass an. Die Leads gehen an Aroundhome: Aroundhome meldet sich danach telefonisch beim Kunden, und es gibt einen Termin vor Ort. Erkenne zuerst, worum es geht: Alarmanlage, Treppenlift oder beides.",
    "Geprüft wird – dieselben Punkte als Kriterien und als Prüffragen:",
    `1) ${aroundhomeRule("HausKompass genannt:")}`,
    "2) Eigentümer: Der Kunde ist Eigentümer – auch Miteigentümer oder wenn das Haus Ehepartner, Eltern oder Kindern gehört und er mitentscheidet. Bei Treppenlift und Alarmanlage geht es auch zur Miete: Ja, wenn Vermieter bzw. Eigentümergemeinschaft einverstanden sind oder der Kunde das klärt. Nein, wenn der Vermieter ablehnt. Ein Nein prüft ein Mensch.",
    "3) Interesse am Produkt: Der Kunde hat Interesse an einer Alarmanlage ODER an einem Treppenlift – eines reicht. Es zählt, was er am Ende sagt. Nicht verkaufbar nur, wenn er bis zum Schluss ablehnt.",
    "4) Nur bei Alarmanlage – Vorhaben: Der Mitarbeiter klärt, wo sie hin soll (Haus, Wohnung, Gewerbe) oder was sie können soll (Funk, Kabel, Kamera). Zählt nur für die Qualitätsnote, nicht für die Freigabe. Sonst: entfällt (voll erfüllt).",
    "5) Nur bei Treppenlift – Bedarf: Der Mitarbeiter klärt, für wen er ist oder welcher passt (Sitz-, Plattform-, Hublift, gerade oder kurvige Treppe, innen oder außen). Zählt nur für die Qualitätsnote, nicht für die Freigabe. Sonst: entfällt (voll erfüllt).",
    `6) ${aroundhomeRule("Umsetzung:")}`,
    "7) Unsicherer Kunde: Ist er unsicher, ob oder wann er umsetzen will, muss der Mitarbeiter sagen: „Im Endeffekt entscheiden Sie, ob Sie das möchten oder nicht.“ (auch mit dem Produkt). Kleine Abweichungen zählen. War er nicht unsicher, entfällt der Punkt – KEIN Mangel.",
    `8) ${aroundhomeRule("Termin vor Ort:")}`,
    `9) ${aroundhomeRule("Aroundhome meldet sich telefonisch:")}`,
    `10) ${aroundhomeRule("Am Ende fragt der Mitarbeiter")}`,
    "11) Nachhaken: Nach einem Nein soll der Mitarbeiter einmal nachhaken – erwünscht, KEIN Mangel; zweimal ist noch in Ordnung. Öfter als zweimal nach demselben Nein: Ein Mensch muss prüfen. Es zählt die letzte Antwort des Kunden.",
    aroundhomeRule("Der Mitarbeiter darf sagen"),
    aroundhomeRule("Der Service ist"),
    "Photovoltaik, Wärmepumpe, Dachfläche, Asbest, die Zahl der Angebote oder „alle Fragen gestellt“ werden hier NICHT geprüft – kein Mangel.",
    aroundhomeRule("Schreibe die Belege"),
  ].join("\n"),
  questions: [
    aroundhomeQuestion("hauskompass_genannt"),
    // anders als bei Photovoltaik & Wärmepumpe: kein K.-o. – ein Nein (z. B. Mieter ohne Zustimmung) geht zu einem Menschen
    { key: "eigentuemer", label: "Ist der Kunde Eigentümer der Immobilie (oder ist der Eigentümer einverstanden)?", rule: "review", hint: "Ja wie bei Aroundhome: Eigentümer, Miteigentümer, das Haus gehört Ehepartner, Freundin oder Freund, Eltern oder Kindern und der Kunde entscheidet mit oder holt die Angebote für sie ein, oder der Eigentümer ist dabei oder einverstanden. Bei Treppenlift und Alarmanlage auch Ja, wenn der Kunde zur Miete wohnt und der Vermieter bzw. die Eigentümergemeinschaft einverstanden ist oder er das klärt. Nein, wenn der Vermieter ablehnt. Ein Nein prüft ein Mensch – kein K.-o." },
    // EINE Frage für beide Produkte: Ein Nein zu dem Produkt, nach dem nur nebenbei gefragt wurde, ist kein K.-o.
    { key: "interesse_produkt", label: "Hat der Kunde Interesse am Produkt (Alarmanlage bzw. Treppenlift)?", rule: "ko", hint: "Interesse an einer Alarmanlage ODER an einem Treppenlift (auch Plattform- oder Hublift) – eines reicht für Ja. Es zählt, was der Kunde am Ende sagt: Lehnt er zuerst ab, beantwortet dann aber die Fragen und ist mit dem Anruf von Aroundhome einverstanden, ist das Ja. Nein nur, wenn er bis zum Schluss ablehnt. „Schicken Sie mir was zu“, „nur Preise“ oder Skepsis im ganzen Gespräch: unklar, nicht Ja." },
    { key: "bedarf_alarmanlage", label: "Alarmanlage: Wurde geklärt, wo sie hin soll oder was sie können soll (z. B. Haus oder Wohnung, Funk, Kamera)?", rule: "info", onlyFor: "alarmanlage", hint: "Nur bei Alarmanlage, nur zur Auswertung – entscheidet nicht. Ja, wenn mindestens eine Angabe fällt: Haus, Wohnung oder Gewerbe, Funk oder Kabel, Kamera, Aufschaltung auf eine Leitstelle. Nein, wenn nicht darüber gesprochen wurde. Geht es nicht um eine Alarmanlage: Ja mit Hinweis „entfällt“." },
    { key: "bedarf_treppenlift", label: "Treppenlift: Wurde geklärt, für wen er ist oder welcher passt (z. B. Sitz- oder Plattformlift, gerade oder kurvige Treppe)?", rule: "info", onlyFor: "treppenlift", hint: "Nur bei Treppenlift, nur zur Auswertung – entscheidet nicht. Ja, wenn mindestens eine Angabe fällt: für wen (z. B. für die Mutter), Sitz-, Plattform- oder Hublift, gerade oder kurvige Treppe, innen oder außen, wie viele Etagen. Nein, wenn nicht darüber gesprochen wurde. Geht es nicht um einen Treppenlift: Ja mit Hinweis „entfällt“." },
    aroundhomeQuestion("umsetzung_6_monate"),
    // der Satz bei einem unsicheren Kunden – erkannt am Wortlaut „entscheiden Sie“ (isDecideSentenceQuestion)
    { key: "satz_bei_unsicherheit", label: "Kunde unsicher: Hat der Mitarbeiter gesagt „Im Endeffekt entscheiden Sie, ob Sie das möchten oder nicht“?", rule: "review", hint: "Nur wenn der Kunde unsicher ist, ob oder wann er umsetzen will (z. B. „weiß ich noch nicht“, „mal sehen“, „muss ich überlegen“): Dann muss dieser Satz fallen – auch mit dem Produkt, z. B. „… ob Sie einen Treppenlift haben wollen oder nicht“. Kleine Abweichungen zählen. Ja, wenn der Satz gefallen ist – oder der Kunde gar nicht unsicher war (Hinweis „entfällt“). Nein, wenn der Kunde unsicher war und der Satz fehlt – dann prüft ein Mensch." },
    aroundhomeQuestion("vor_ort_termin"),
    aroundhomeQuestion("anruf_aroundhome"),
    aroundhomeQuestion("herzensfrage"),
    aroundhomeQuestion("nachhaken"),
  ],
};
/** Welche Prüffrage gehört zu welchem Kriterium (Aroundhome – Alarmanlage & Treppenlift): dieselben Punkte in derselben Reihenfolge. */
export const AROUNDHOME_AT_MIRROR: Array<[question: string, criterion: string]> = [["hauskompass_genannt", "hauskompass"], ["eigentuemer", "eigentuemer"], ["interesse_produkt", "interesse"], ["bedarf_alarmanlage", "bedarf_alarmanlage"], ["bedarf_treppenlift", "bedarf_treppenlift"], ["umsetzung_6_monate", "zeitrahmen"], ["satz_bei_unsicherheit", "satz_bei_unsicherheit"], ["vor_ort_termin", "vor_ort_termin"], ["anruf_aroundhome", "anruf_aroundhome"], ["herzensfrage", "herzensfrage"], ["nachhaken", "nachhaken"]];

/**
 * v488 – Die Angaben zum Lead für Wärmekraft (Filterkriterien vom 11.12.). Der Dialer schickt sie in `contact.fields` genau unter diesen Namen und mit
 * diesen Antworten; Wärmekraft bekommt sie so unter „answers“. Wärmekraft nimmt nur Eigentümer und einen Projektstart in höchstens 6 Monaten – das prüft
 * die Bewertung des Gesprächs, der Dialer schickt trotzdem jede Antwort.
 */
export const WAERMEKRAFT_LEAD_FIELDS: ReadonlyArray<PresetLeadField> = [
  { fieldKey: "gebaeudetyp", label: "Gebäudetyp", fieldType: "auswahl", options: ["Ein-/Zweifamilienhaus", "Mehrfamilienhaus", "Firmengelände"] },
  { fieldKey: "haustyp", label: "Haustyp", fieldType: "auswahl", options: ["freistehend", "Doppelhaushälfte", "Reihenmittelhaus", "Reihenendhaus", "keine Angabe"] },
  { fieldKey: "ist_eigentuemer", label: "Eigentümer", fieldType: "auswahl", options: ["Ja", "Nein"], testValues: ["Ja"] },
  { fieldKey: "baujahr", label: "Baujahr der Immobilie", fieldType: "zahl", example: "1985" },
  { fieldKey: "beheizte_flaeche", label: "Wohnfläche in m²", fieldType: "zahl", example: "140" },
  { fieldKey: "aktuelles_heizsystem", label: "Aktuelle Heizung", fieldType: "auswahl", options: ["Gas", "Öl", "Strom", "Holz/Pellets", "Sonstiges"] },
  { fieldKey: "alter_heizung", label: "Alter der Heizung in Jahren", fieldType: "zahl", example: "18" },
  { fieldKey: "bevorzugte_waermepumpe", label: "Gewünschte Wärmepumpe", fieldType: "auswahl", options: ["Luftwärmepumpe", "Beratung benötigt", "offen für alles", "keine Angabe"] },
  { fieldKey: "personen_im_haushalt", label: "Personen im Haushalt", fieldType: "zahl", example: "4" },
  { fieldKey: "installationszeitraum", label: "Projektstart", fieldType: "auswahl", options: ["so schnell wie möglich", "in 1 bis 3 Monaten", "in 3 bis 6 Monaten", "in 6 bis 12 Monaten", "in mehr als 12 Monaten"], testValues: ["so schnell wie möglich", "in 1 bis 3 Monaten", "in 3 bis 6 Monaten"] },
  { fieldKey: "waermepumpe_solar", label: "Wärmepumpe & Solar", fieldType: "auswahl", options: ["Ja", "Nein", "Beides", "Weiß nicht"] },
];

/**
 * v485 – „Wärmekraft – Wärmepumpe“ (11.12.: neuer Kunde Wärmekraft GmbH; die Filterkriterien des Kunden kamen im Chat, die Doku der Schnittstelle folgt).
 * Wärmekraft nimmt nur Eigentümer und einen Projektstart in höchstens 6 Monaten („so schnell wie möglich“, „in 1 bis 3“ oder „3 bis 6 Monaten“ – nicht
 * „6 bis 12“ oder „mehr als 12“). Alles andere nimmt Wärmekraft in jeder Antwort (Gebäude- und Haustyp, Alter und Größe der Immobilie, Heizung und ihr
 * Alter, gewünschte Wärmepumpe, Haushaltsgröße, Wärmepumpe & Solar) – diese Punkte zählen nur für die Qualitätsnote (Regel „Nur Auswertung“).
 * Die Übergabe („ein Fachbetrieb meldet sich“) erst nur zur Auswertung – wie bei Wattfox: Wird sie Pflicht, bevor die Agenten den Satz sagen, ginge kein
 * Lead mehr raus. Kriterien und Prüffragen sind dieselben Punkte in derselben Reihenfolge (WAERMEKRAFT_MIRROR).
 * v498 (Wunsch vom 13.12.: „am Anfang HausKompass oder alles in diesem Wortklang wie bei Aroundhome oder Wattfox – und am Ende muss die Firma Wärmekraft
 * genannt werden und alles, was in diesem Wortlaut ist“): zwei Pflichtfragen dazu – vorne HausKompass, hinten Wärmekraft, beide nach dem Klang. Kampagnen mit
 * den Gewichten von v485 bekommen die neuen Gewichte (previousWeights); das gilt nur für neue Bewertungen.
 */
export const WAERMEKRAFT_PRESET: CallQaPreset = {
  key: "waermekraft-wp",
  label: "Wärmekraft – Wärmepumpe",
  matchWords: ["waermekraft"],
  campaignName: "Wärmekraft",
  description: "Für eine eigene Kampagne – die Leads gehen an die Wärmekraft GmbH. Am Anfang HausKompass nennen · Interesse an einer Wärmepumpe (welche, ist egal) · Eigentümer · Projektstart in höchstens 6 Monaten (so schnell wie möglich, in 1 bis 3 oder 3 bis 6 Monaten) · Abgefragt: Gebäude- und Haustyp, Alter und Größe der Immobilie · Abgefragt: aktuelle Heizung und ihr Alter · Abgefragt: gewünschte Wärmepumpe, Haushaltsgröße, Solar dazu · Ein Fachbetrieb meldet sich – Kunde einverstanden (erst nur zur Auswertung) · Am Ende die Firma Wärmekraft nennen",
  criteria: [
    { key: "hauskompass", label: "Am Anfang HausKompass genannt", weight: 10, description: "Der Mitarbeiter nennt am Anfang HausKompass als Firma (er ruft im Namen von HausKompass an). Der Name reicht – volle Punktzahl, sobald er fällt. Auch ein nur ähnlich klingender Name zählt voll – es zählt der Klang (z. B. „Haus Campus“, „House Compass“, „Hauskompas“): Die Spracherkennung verhört sich oft. Bei einem Rückruf (Kunde und Mitarbeiter hatten schon Kontakt) muss der Name nicht noch einmal fallen – dann volle Punktzahl." },
    { key: "interesse", label: "Interesse an einer Wärmepumpe", weight: 15, description: "Der Kunde hat echtes Interesse an einer Wärmepumpe. Welche, ist egal: Luftwärmepumpe, „Beratung benötigt“ oder „ich bin offen für alles“ sind voll erfüllt. Es zählt, was der Kunde am Ende sagt. Nicht erfüllt nur, wenn er bis zum Schluss ablehnt." },
    { key: "eigentuemer", label: "Eigentümer der Immobilie", weight: 15, description: "Wärmekraft nimmt nur Eigentümer. Erfüllt auch, wenn das Haus dem Ehepartner, Lebenspartner, den Eltern oder Kindern gehört und der Kunde mitentscheidet. Mieter oder wenn allein jemand anderes entscheidet = nicht erfüllt." },
    { key: "zeitrahmen", label: "Projektstart in höchstens 6 Monaten", weight: 20, description: "Wärmekraft nimmt „so schnell wie möglich“, „in 1 bis 3 Monaten“ und „in 3 bis 6 Monaten“. Ein genauer Termin muss NICHT genannt werden – „zeitnah“, „bald“ oder „kommt auf das Angebot an“ sind voll erfüllt. Nicht erfüllt bei „in 6 bis 12 Monaten“, „in mehr als 12 Monaten“ oder wenn der Kunde ausdrücklich später will." },
    { key: "angaben_haus", label: "Abgefragt: Gebäude- und Haustyp, Alter und Größe der Immobilie", weight: 10, description: "Der Mitarbeiter fragt nach dem Gebäudetyp, dem Haustyp, dem Alter und der Größe der Immobilie. Jede Antwort passt: Ein-/Zweifamilienhaus, Mehrfamilienhaus oder Firmengelände; freistehend, Doppelhaushälfte, Reihenmittel- oder Reihenendhaus. Will der Kunde den Haustyp nicht sagen, ist das in Ordnung. Zählt nur für die Qualitätsnote." },
    { key: "angaben_heizung", label: "Abgefragt: aktuelle Heizung und ihr Alter", weight: 10, description: "Der Mitarbeiter fragt, womit der Kunde heute heizt und wie alt die Heizung ist. Jede Heizung passt: Gas, Öl, Strom, Holz/Pellets oder Sonstiges – Gas oder Öl ist der Normalfall und KEIN Mangel. Zählt nur für die Qualitätsnote." },
    { key: "angaben_wunsch", label: "Abgefragt: gewünschte Wärmepumpe, Haushaltsgröße, Solar dazu", weight: 5, description: "Der Mitarbeiter fragt, welche Wärmepumpe der Kunde möchte, wie viele Personen im Haushalt leben und ob Solar dazukommen soll. Jede Antwort passt (Luftwärmepumpe, Beratung benötigt, offen für alles; Solar: ja, nein, beides, weiß nicht). Zählt nur für die Qualitätsnote." },
    { key: "uebergabe", label: "Ein Fachbetrieb meldet sich – Kunde einverstanden", weight: 5, description: "Der Kunde weiß, dass sich ein Fachbetrieb für Wärmepumpen (z. B. Wärmekraft) telefonisch bei ihm meldet, und ist einverstanden. Wortlaut und Stelle im Gespräch sind egal; „ja“, „okay“ oder „mhm“ reichen. Zählt nur für die Qualitätsnote." },
    { key: "waermekraft", label: "Am Ende die Firma Wärmekraft genannt", weight: 10, description: "Am Ende nennt der Mitarbeiter die Firma Wärmekraft (z. B. „Die Firma Wärmekraft meldet sich bei Ihnen“). Der Name reicht – volle Punktzahl, sobald er am Ende fällt. Auch ein nur ähnlich klingender Name zählt voll – es zählt der Klang (z. B. „Wärme Kraft“, „Werme Kraft“, „Warmekraft“): Die Spracherkennung verhört sich oft. Fällt Wärmekraft nur am Anfang oder gar nicht, keine Punkte." },
  ],
  previousWeights: [{ interesse: 20, eigentuemer: 20, zeitrahmen: 25, angaben_haus: 10, angaben_heizung: 10, angaben_wunsch: 5, uebergabe: 10 }], // v485 bis v497
  instructions: [
    "Kampagne Wärmekraft – Wärmepumpe. Die Leads gehen an die Wärmekraft GmbH, einen Fachbetrieb für Wärmepumpen. Es geht immer um eine Wärmepumpe.",
    "Geprüft wird – dieselben Punkte als Kriterien und als Prüffragen:",
    "0) Am Anfang HausKompass: Der Mitarbeiter ruft im Namen von HausKompass an und muss das am Anfang sagen – der Name reicht. Das Transkript kommt aus automatischer Spracherkennung: Steht dort etwas, das sich wie HausKompass anhört (z. B. „Haus Campus“, „House Compass“, „Hauskompas“), gilt der Name als genannt – KEIN Mangel. Bei einem RÜCKRUF (es gab schon Kontakt, z. B. „wie besprochen“, „ich rufe zurück“) muss der Name nicht noch einmal fallen.",
    "1) Interesse an einer Wärmepumpe: Welche, ist egal – Luftwärmepumpe, „Beratung benötigt“ oder „ich bin offen für alles“ zählen. Es zählt, was der Kunde am Ende sagt. Nicht verkaufbar nur, wenn er bis zum Schluss ablehnt.",
    "2) Eigentümer: Wärmekraft nimmt nur Eigentümer. Ehepartner, Lebenspartner, Eltern oder Kinder, die mitentscheiden, zählen mit. Mieter oder wenn allein jemand anderes entscheidet = nicht verkaufbar.",
    "3) Projektstart in höchstens 6 Monaten: Wärmekraft nimmt „so schnell wie möglich“, „in 1 bis 3 Monaten“ und „in 3 bis 6 Monaten“. „In 6 bis 12 Monaten“, „in mehr als 12 Monaten“ oder ausdrücklich später = nicht verkaufbar. Ein genauer Termin muss NICHT genannt werden – „zeitnah“, „bald“ oder „kommt auf das Angebot an“ reicht.",
    "4) Angaben zum Haus: Gebäudetyp, Haustyp, Alter und Größe der Immobilie wurden abgefragt. Jede Antwort passt (Ein-/Zweifamilienhaus, Mehrfamilienhaus, Firmengelände; freistehend, Doppelhaushälfte, Reihenmittel- oder Reihenendhaus). Will der Kunde den Haustyp nicht sagen, ist das in Ordnung. Zählt nur für die Qualitätsnote.",
    "5) Angaben zur Heizung: aktuelle Heizung und ihr Alter wurden abgefragt. Jede Heizung passt (Gas, Öl, Strom, Holz/Pellets, Sonstiges) – Gas oder Öl ist der Normalfall und KEIN Mangel. Zählt nur für die Qualitätsnote.",
    "6) Wunsch: gewünschte Wärmepumpe, Haushaltsgröße und Solar dazu (ja, nein, beides, weiß nicht) wurden abgefragt. Jede Antwort passt, auch keine Angabe. Zählt nur für die Qualitätsnote.",
    "7) Übergabe: Der Kunde weiß, dass sich ein Fachbetrieb für Wärmepumpen (z. B. Wärmekraft) telefonisch bei ihm meldet, und ist einverstanden. Wortlaut und Stelle egal; „ja“, „okay“ oder „mhm“ reichen. Zählt nur für die Qualitätsnote, entscheidet nicht über die Freigabe.",
    "8) Am Ende die Firma Wärmekraft: Zum Schluss muss der Mitarbeiter die Firma Wärmekraft nennen (z. B. „Die Firma Wärmekraft meldet sich bei Ihnen“). Es zählt der Klang, nicht die Schreibweise: „Wärme Kraft“, „Werme Kraft“, „Warmekraft“ oder „Wärmekraft GmbH“ gelten als genannt – KEIN Mangel. Fällt Wärmekraft nur am Anfang oder gar nicht, ist das ein Nein.",
    "Der Mitarbeiter darf sagen, der Kunde habe sich informiert oder eingetragen – KEIN Mangel. Die Telefonnummer muss nicht bestätigt werden.",
    "Der Service ist für den Kunden immer kostenlos und unverbindlich – sagt der Mitarbeiter das, ist es richtig und KEIN Mangel und kein Warnhinweis.",
    "Photovoltaik als eigenes Produkt, die Dachfläche, eine Erdgas-Wärmepumpe, die Zahl der Angebote oder „alle Fragen gestellt“ werden in dieser Kampagne NICHT geprüft – nicht als Mangel werten.",
    "Schreibe die Belege vollständig aus (ganze Sätze, nicht abgeschnitten).",
  ].join("\n"),
  questions: [
    { key: "hauskompass_genannt", label: "Hat der Mitarbeiter am Anfang HausKompass genannt?", rule: "required", hint: "Am Anfang, in der Vorstellung, muss der Name fallen, z. B. „… von HausKompass“. Es zählt der Klang, nicht die Schreibweise: „Haus Kompass“, „Haus Campus“, „House Compass“, „Hauskompas“, „Auskompass“ = Ja – die Spracherkennung verhört sich oft. Bei einem Rückruf (es gab schon Kontakt, z. B. „wie besprochen“, „ich rufe zurück“) ebenfalls Ja, auch ohne Namen" },
    { key: "interesse_waermepumpe", label: "Hat der Kunde Interesse an einer Wärmepumpe?", rule: "ko", hint: "Welche Wärmepumpe, ist egal: Luftwärmepumpe, „Beratung benötigt“ oder „ich bin offen für alles“ = Ja. Es zählt, was der Kunde am Ende sagt: Lehnt er zuerst ab, beantwortet dann aber die Fragen und ist einverstanden, ist das Ja. Nein nur, wenn er bis zum Schluss ablehnt. „Schicken Sie mir was zu“, „nur Preise, keine Beratung“ oder Skepsis im ganzen Gespräch: unklar, nicht Ja." },
    { key: "eigentuemer", label: "Ist der Kunde Eigentümer der Immobilie?", rule: "ko", hint: "Wärmekraft nimmt nur Eigentümer. Gehört das Haus dem Ehepartner, Lebenspartner, den Eltern oder Kindern und entscheidet der Kunde mit (z. B. „das bespreche ich mit meiner Frau“), ist das Ja. Nein bei Mietern oder wenn allein jemand anderes entscheidet. Auch Freundin oder Freund (Lebensgefährte) zählen. Ist der Eigentümer beim Termin dabei oder einverstanden oder sagt der Kunde „ich bin Eigentümer“, ist das Ja. Schiebt er die Entscheidung ab („das entscheidet mein Sohn“), Nein." },
    { key: "umsetzung_6_monate", label: "Ist der Projektstart innerhalb von höchstens 6 Monaten geplant?", rule: "ko", hint: "Wärmekraft nimmt „so schnell wie möglich“, „in 1 bis 3 Monaten“ und „in 3 bis 6 Monaten“ = Ja. „In 6 bis 12 Monaten“ oder „in mehr als 12 Monaten“ = Nein. Kein genauer Termin nötig: „zeitnah“, „bald“ oder „kommt auf das Angebot an“ = Ja. Jahreszeiten und Feste zählen vom Tag des Gesprächs aus." },
    { key: "angaben_haus", label: "Wurden Gebäudetyp, Haustyp sowie Alter und Größe der Immobilie abgefragt?", rule: "info", hint: "Nur zur Auswertung – entscheidet nicht. Jede Antwort passt: Ein-/Zweifamilienhaus, Mehrfamilienhaus oder Firmengelände; freistehend, Doppelhaushälfte, Reihenmittel- oder Reihenendhaus. Will der Kunde den Haustyp nicht sagen, ist das in Ordnung. Ja, wenn danach gefragt wurde." },
    { key: "angaben_heizung", label: "Wurden die aktuelle Heizung und ihr Alter abgefragt?", rule: "info", hint: "Nur zur Auswertung – entscheidet nicht. Jede Heizung passt: Gas, Öl, Strom, Holz/Pellets oder Sonstiges. Dass der Kunde heute mit Gas oder Öl heizt, ist der Normalfall und KEIN Mangel. Ja, wenn danach gefragt wurde." },
    { key: "angaben_wunsch", label: "Wurden die gewünschte Wärmepumpe, die Haushaltsgröße und Solar dazu abgefragt?", rule: "info", hint: "Nur zur Auswertung – entscheidet nicht. Jede Antwort passt, auch keine Angabe: Luftwärmepumpe, Beratung benötigt, offen für alles; Solar: ja, nein, beides oder weiß nicht. Ja, wenn danach gefragt wurde." },
    { key: "uebergabe_fachbetrieb", label: "Weiß der Kunde, dass sich ein Fachbetrieb für Wärmepumpen bei ihm meldet – und ist er einverstanden?", rule: "info", hint: "Nur zur Auswertung – entscheidet nicht. Ja, wenn der Mitarbeiter sinngemäß sagt, dass sich ein Fachbetrieb (z. B. Wärmekraft) telefonisch beim Kunden meldet, und der Kunde zustimmt – „ja“, „okay“ oder „mhm“ reichen. Wortlaut und Stelle im Gespräch sind egal." },
    { key: "waermekraft_genannt", label: "Hat der Mitarbeiter am Ende die Firma Wärmekraft genannt?", rule: "required", hint: "Am Ende muss der Name fallen, z. B. „Die Firma Wärmekraft meldet sich bei Ihnen“. Es zählt der Klang, nicht die Schreibweise: „Wärme Kraft“, „Werme Kraft“, „Warmekraft“, „Wärmekraft GmbH“ = Ja – die Spracherkennung verhört sich oft. Nein, wenn Wärmekraft nur am Anfang oder gar nicht fällt" },
  ],
  // v488 (11.12.: „Wir müssen auch OnDialer sagen, dass sie uns die Fragen der Leads von Wärmekraft so schicken müssen“): die Angaben zum Lead, wie der Dialer
  // sie schickt und Wärmekraft sie unter „answers“ bekommt – Schlüssel wie die Felder der Kategorie Wärmepumpe, wo es sie gibt; Antworten in den Worten von Wärmekraft
  leadFields: WAERMEKRAFT_LEAD_FIELDS,
};
/** Welche Prüffrage gehört zu welchem Kriterium (Wärmekraft): links und rechts dieselben Punkte in derselben Reihenfolge. */
export const WAERMEKRAFT_MIRROR: Array<[question: string, criterion: string]> = [["hauskompass_genannt", "hauskompass"], ["interesse_waermepumpe", "interesse"], ["eigentuemer", "eigentuemer"], ["umsetzung_6_monate", "zeitrahmen"], ["angaben_haus", "angaben_haus"], ["angaben_heizung", "angaben_heizung"], ["angaben_wunsch", "angaben_wunsch"], ["uebergabe_fachbetrieb", "uebergabe"], ["waermekraft_genannt", "waermekraft"]];

/**
 * v498 – Die Angaben zum Lead für Hyper Energie Solutions (die acht Fragen vom 13.12.). Der Dialer schickt sie in `contact.fields` unter diesen Namen;
 * so bekommt der Käufer sie unter „answers“, und die Testleads zum Abholen sehen genauso aus. Feste Antworten nur, wo sie klar sind (Ja/Nein, Zeitraum) –
 * Dachart, Hausart und Gebäudetyp in den Worten des Kunden, bis Hyper eigene Antworten vorgibt.
 */
/*
 * v527 (Wunsch vom 21.12., 15:02 – „OnDialer schickt uns hier diese ganzen Werte zu … Du musst jetzt nicht nochmal PV nennen, aber halt, was danach steht.
 * Das sollten wir ihnen auf jeden Fall ausliefern“; Beispiel-Lead von 15:06): alle Angaben, die OnDialer für Hyper schickt – Namen ohne „pv_“ davor
 * (der Dialer schickt „pv_stromverbrauch“, die Zuordnung zu den Feldern bei GoHighLevel findet beides). Nicht dabei: die Aufnahme (pv_recording_1) und
 * das Freitextfeld „Info“ (pv_info, die Quali-Notizen – bleiben bei Hyper leer). „Wie viele Angebote“ heißt wie beim Dialer (vorher „anzahl_angebote“).
 * Antworten wie beim Dialer im Beispiel (z. B. „So schnell wie möglich“, „Ja, wird aber vor der Neuinstallation selbst demontiert.“) – darum Text.
 */
export const HYPER_LEAD_FIELDS: ReadonlyArray<PresetLeadField> = [
  { fieldKey: "stromverbrauch", label: "Stromverbrauch pro Jahr in kWh", fieldType: "zahl", example: "4000" },
  { fieldKey: "monatliche_stromkosten", label: "Monatliche Stromkosten", fieldType: "text", example: "120 €" },
  { fieldKey: "waermepumpe", label: "Wärmepumpe", fieldType: "auswahl", options: ["Ja", "Nein"] },
  { fieldKey: "wallbox", label: "Wallbox", fieldType: "auswahl", options: ["Ja", "Nein"] },
  { fieldKey: "dachart", label: "Dachart", fieldType: "text", example: "Satteldach" },
  { fieldKey: "hausart", label: "Hausart", fieldType: "text", example: "Ein-/Zweifamilienhaus" },
  { fieldKey: "dachflaeche", label: "Dachfläche", fieldType: "text", example: "60 m²" },
  { fieldKey: "dachalter", label: "Dachalter", fieldType: "text", example: "Unter 30 Jahre" },
  { fieldKey: "finanzierung", label: "Finanzierung", fieldType: "auswahl", options: ["Ja", "Nein"] },
  { fieldKey: "umsetzung", label: "Umsetzung", fieldType: "text", example: "So schnell wie möglich" },
  { fieldKey: "erreichbarkeit", label: "Erreichbarkeit", fieldType: "text", example: "Vormittags" },
  { fieldKey: "lieferant", label: "Lieferant", fieldType: "text", example: "Beispiel" },
  { fieldKey: "kundenalter", label: "Kundenalter", fieldType: "text", example: "52" },
  { fieldKey: "personen_im_haushalt", label: "Personen im Haushalt", fieldType: "text", example: "3" },
  { fieldKey: "wie_viele_angebote", label: "Wie viele Angebote", fieldType: "text", example: "3" },
  { fieldKey: "hauptmotivation", label: "Hauptmotivation", fieldType: "text", example: "Unabhängigkeit" },
  { fieldKey: "dach_aelter_als_30_jahre", label: "Dach älter als 30 Jahre", fieldType: "auswahl", options: ["Ja", "Nein"] },
  { fieldKey: "dachausrichtung", label: "Dachausrichtung", fieldType: "text", example: "Süd" },
  { fieldKey: "stromspeicher", label: "Stromspeicher", fieldType: "auswahl", options: ["Ja", "Nein"] },
  { fieldKey: "dachmaterial", label: "Dachmaterial", fieldType: "text", example: "Unbefestigte Dachziegel / Dachpfannen" },
  { fieldKey: "entscheider", label: "Entscheider", fieldType: "auswahl", options: ["Ja", "Nein"], testValues: ["Ja"] },
  { fieldKey: "bestandsanlage", label: "Bestandsanlage", fieldType: "text", example: "Nein" },
  { fieldKey: "gebaeudetyp", label: "Gebäudetyp", fieldType: "text", example: "Freistehendes" },
];

/**
 * v498 – „Hyper Energie Solutions – Photovoltaik“ (Wunsch vom 13.12.: „Baue eine neue Gesprächssektion ein für Hyper Energie Solutions – Stromverbrauch
 * mindestens 2500 / Dachart / Hausart / Umsetzung / Wie viele Angebote / Entscheider / Bestandsanlage / Gebäudetyp“). Entscheidend: mindestens 2.500 kWh
 * Stromverbrauch im Jahr und der Kunde ist Entscheider (K.-o.). Die übrigen sechs Fragen werden abgefragt – jede Antwort passt, sie zählen nur für die
 * Qualitätsnote. Kriterien und Prüffragen sind dieselben Punkte in derselben Reihenfolge (HYPER_MIRROR).
 */
export const HYPER_PRESET: CallQaPreset = {
  key: "hyper-energie-pv",
  label: "Hyper Energie Solutions – Photovoltaik",
  matchWords: ["hyper"],
  campaignName: "Hyper Energie Solutions",
  description: "Für eine eigene Kampagne – die Leads gehen an Hyper Energie Solutions. Photovoltaik · Stromverbrauch mindestens 2.500 kWh im Jahr · Entscheider · Abgefragt: Dachart, Hausart, Gebäudetyp · Abgefragt: Umsetzung, wie viele Angebote, Bestandsanlage (nur zur Auswertung)",
  criteria: [
    { key: "stromverbrauch", label: "Stromverbrauch mindestens 2.500 kWh im Jahr", weight: 20, description: "Der Kunde verbraucht mindestens 2.500 kWh Strom im Jahr – Hyper Energie Solutions nimmt nur solche Kunden. Es zählt die Zahl, die der Kunde nennt (z. B. „etwa 4.000 kWh“). Nennt er weniger als 2.500 kWh, nicht erfüllt. Wurde nicht danach gefragt, keine Punkte." },
    { key: "dachart", label: "Abgefragt: Dachart", weight: 10, description: "Der Mitarbeiter fragt nach der Dachart (z. B. Satteldach, Flachdach, Pultdach, Walmdach). Jede Antwort passt. Zählt nur für die Qualitätsnote." },
    { key: "hausart", label: "Abgefragt: Hausart", weight: 10, description: "Der Mitarbeiter fragt nach der Hausart (z. B. freistehend, Doppelhaushälfte, Reihenhaus). Jede Antwort passt. Zählt nur für die Qualitätsnote." },
    { key: "umsetzung", label: "Abgefragt: Umsetzung", weight: 10, description: "Der Mitarbeiter fragt, wann der Kunde die Anlage umsetzen möchte. Jede Antwort passt – ein genauer Termin ist nicht nötig. Zählt nur für die Qualitätsnote." },
    { key: "anzahl_angebote", label: "Abgefragt: wie viele Angebote", weight: 10, description: "Der Mitarbeiter fragt, wie viele Angebote der Kunde bekommen möchte. Jede Antwort passt. Zählt nur für die Qualitätsnote." },
    { key: "entscheider", label: "Entscheider", weight: 20, description: "Der Kunde ist Entscheider – Eigentümer oder er entscheidet mit (Ehepartner, Lebenspartner, Eltern oder Kinder, denen das Haus gehört, zählen mit). Mieter oder wenn allein jemand anderes entscheidet = nicht erfüllt." },
    { key: "bestandsanlage", label: "Abgefragt: Bestandsanlage", weight: 10, description: "Der Mitarbeiter fragt, ob es schon eine Photovoltaikanlage gibt (Bestandsanlage). Jede Antwort passt – auch mit einer bestehenden Anlage ist der Kunde willkommen. Zählt nur für die Qualitätsnote." },
    { key: "gebaeudetyp", label: "Abgefragt: Gebäudetyp", weight: 10, description: "Der Mitarbeiter fragt nach dem Gebäudetyp (z. B. Einfamilienhaus, Zweifamilienhaus, Mehrfamilienhaus, Firmengebäude). Jede Antwort passt. Zählt nur für die Qualitätsnote." },
  ],
  instructions: [
    "Kampagne Hyper Energie Solutions – Photovoltaik. Die Leads gehen an Hyper Energie Solutions. Es geht um eine Photovoltaikanlage.",
    "Geprüft wird – dieselben Punkte als Kriterien und als Prüffragen:",
    "1) Stromverbrauch: mindestens 2.500 kWh im Jahr. Es zählt die Zahl, die der Kunde nennt (z. B. „etwa 4.000 kWh“, „3.500“). Nennt er weniger als 2.500 kWh = nicht verkaufbar. Nennt er nur die Stromkosten oder gar keine Zahl, ist es unklar.",
    "2) Dachart abgefragt – jede Antwort passt (z. B. Satteldach, Flachdach, Pultdach, Walmdach). Zählt nur für die Qualitätsnote.",
    "3) Hausart abgefragt – jede Antwort passt (z. B. freistehend, Doppelhaushälfte, Reihenhaus). Zählt nur für die Qualitätsnote.",
    "4) Umsetzung abgefragt: wann der Kunde umsetzen möchte – jede Antwort passt, ein genauer Termin ist nicht nötig. Zählt nur für die Qualitätsnote.",
    "5) Wie viele Angebote der Kunde möchte – abgefragt, jede Antwort passt. Zählt nur für die Qualitätsnote.",
    "6) Entscheider: Der Kunde ist Eigentümer oder entscheidet mit. Ehepartner, Lebenspartner, Eltern oder Kinder, die mitentscheiden, zählen mit. Mieter oder wenn allein jemand anderes entscheidet = nicht verkaufbar.",
    "7) Bestandsanlage abgefragt: Gibt es schon eine Photovoltaikanlage? Jede Antwort passt. Zählt nur für die Qualitätsnote.",
    "8) Gebäudetyp abgefragt – jede Antwort passt (z. B. Einfamilienhaus, Zweifamilienhaus, Mehrfamilienhaus, Firmengebäude). Zählt nur für die Qualitätsnote.",
    "Der Mitarbeiter darf sagen, der Kunde habe sich informiert oder eingetragen – KEIN Mangel. Die Telefonnummer muss nicht bestätigt werden.",
    "Der Service ist für den Kunden immer kostenlos und unverbindlich – sagt der Mitarbeiter das, ist es richtig und KEIN Mangel und kein Warnhinweis.",
    "Der Firmenname, mit dem sich der Mitarbeiter meldet, eine Frist von 6 Monaten, die Dachfläche oder „alle Fragen gestellt“ werden in dieser Kampagne NICHT geprüft – nicht als Mangel werten.",
    "Schreibe die Belege vollständig aus (ganze Sätze, nicht abgeschnitten).",
  ].join("\n"),
  questions: [
    { key: "stromverbrauch_2500", label: "Liegt der Stromverbrauch des Kunden bei mindestens 2.500 kWh im Jahr?", rule: "ko", hint: "Hyper Energie Solutions nimmt nur Kunden mit mindestens 2.500 kWh im Jahr. Es zählt die Zahl, die der Kunde nennt: „etwa 4.000 kWh“, „3500“, „über 2.500“ = Ja. „2.000 kWh“, „unter 2.500“ = Nein. Nennt er nur die Stromkosten, die Personen im Haushalt oder gar keine Zahl: unklar." },
    { key: "dachart_abgefragt", label: "Wurde die Dachart abgefragt?", rule: "info", hint: "Nur zur Auswertung – entscheidet nicht. Jede Antwort passt: Satteldach, Flachdach, Pultdach, Walmdach oder eine andere. Ja, wenn danach gefragt wurde." },
    { key: "hausart_abgefragt", label: "Wurde die Hausart abgefragt?", rule: "info", hint: "Nur zur Auswertung – entscheidet nicht. Jede Antwort passt: freistehend, Doppelhaushälfte, Reihenhaus oder eine andere. Ja, wenn danach gefragt wurde." },
    { key: "umsetzung_abgefragt", label: "Wurde abgefragt, wann der Kunde umsetzen möchte?", rule: "info", hint: "Nur zur Auswertung – entscheidet nicht. Jede Antwort passt, ein genauer Termin ist nicht nötig („so schnell wie möglich“, „im Frühjahr“, „nächstes Jahr“). Ja, wenn danach gefragt wurde." },
    { key: "angebote_abgefragt", label: "Wurde abgefragt, wie viele Angebote der Kunde möchte?", rule: "info", hint: "Nur zur Auswertung – entscheidet nicht. Jede Antwort passt (z. B. eins, zwei oder drei Angebote). Ja, wenn danach gefragt wurde." },
    { key: "entscheider", label: "Ist der Kunde Entscheider (Eigentümer oder entscheidet mit)?", rule: "ko", hint: "Gehört das Haus dem Ehepartner, Lebenspartner, den Eltern oder Kindern und entscheidet der Kunde mit, ist das Ja. Auch Freundin oder Freund (Lebensgefährte) zählen. Sagt der Kunde „ich bin Eigentümer“, ist das Ja. Nein bei Mietern oder wenn allein jemand anderes entscheidet („das entscheidet mein Sohn“)." },
    { key: "bestandsanlage_abgefragt", label: "Wurde abgefragt, ob es schon eine Anlage gibt (Bestandsanlage)?", rule: "info", hint: "Nur zur Auswertung – entscheidet nicht. Jede Antwort passt: mit oder ohne bestehende Photovoltaikanlage. Ja, wenn danach gefragt wurde." },
    { key: "gebaeudetyp_abgefragt", label: "Wurde der Gebäudetyp abgefragt?", rule: "info", hint: "Nur zur Auswertung – entscheidet nicht. Jede Antwort passt: Einfamilienhaus, Zweifamilienhaus, Mehrfamilienhaus, Firmengebäude oder ein anderes. Ja, wenn danach gefragt wurde." },
  ],
  leadFields: HYPER_LEAD_FIELDS,
};
/** Welche Prüffrage gehört zu welchem Kriterium (Hyper Energie Solutions): links und rechts dieselben Punkte in derselben Reihenfolge. */
export const HYPER_MIRROR: Array<[question: string, criterion: string]> = [["stromverbrauch_2500", "stromverbrauch"], ["dachart_abgefragt", "dachart"], ["hausart_abgefragt", "hausart"], ["umsetzung_abgefragt", "umsetzung"], ["angebote_abgefragt", "anzahl_angebote"], ["entscheider", "entscheider"], ["bestandsanlage_abgefragt", "bestandsanlage"], ["gebaeudetyp_abgefragt", "gebaeudetyp"]];

export const CALL_QA_PRESETS: CallQaPreset[] = [PV_HAUSKOMPASS_PRESET, WATTFOX_PRESET, AROUNDHOME_PRESET, AROUNDHOME_EW_PRESET, /* v526 */ AROUNDHOME_AT_PRESET, WAERMEKRAFT_PRESET, HYPER_PRESET];
export const presetByKey = (key: string) => CALL_QA_PRESETS.find((preset) => preset.key === key) ?? null;
/** Name ohne Leerzeichen und Zeichen dazwischen, klein: „Around Home PV“ → „aroundhomepv“. */
const compactName = (value: string) => value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]/g, "");
/** Vorlage, die allein der Name des Kunden bestimmt („Aroundhome …“, „Wattfox …“) – so wie `presetMatchingName` bis v466. */
export function customerPresetMatchingName(name: string): CallQaPreset | null {
  const compact = compactName(name); if (!compact) return null;
  return CALL_QA_PRESETS.find((preset) => (preset.matchWords ?? []).some((word) => compact.includes(compactName(word)))) ?? null;
}
/**
 * v451: Vorlage, deren Name im Kampagnennamen steckt (z. B. „Aroundhome PV“ → Aroundhome) – oder null.
 * v467: Ein Produkt-Wort ist genauer als der Kunde – „Aroundhome Wintergarten“ und „Golden Leads Energieberatung“ → „Aroundhome – Energieberatung &
 * Wintergarten“. Steht ein anderer Kunde im Namen („Wattfox Wintergarten“), bleibt es bei dessen Vorlage.
 */
export function presetMatchingName(name: string): CallQaPreset | null {
  const compact = compactName(name); if (!compact) return null;
  const customer = customerPresetMatchingName(name);
  const product = CALL_QA_PRESETS.find((preset) => (preset.productWords ?? []).some((word) => compact.includes(compactName(word)))) ?? null;
  return product && (!customer || customer.key === product.productOf) ? product : customer;
}
/** Vorlage für „Vorlage übernehmen“ in einer Kampagne: die zum Namen passende, sonst die allgemeine (HausKompass) – wie bis v450. */
export const presetForCampaign = (name: string): CallQaPreset => presetMatchingName(name) ?? PV_HAUSKOMPASS_PRESET;
/**
 * v454 – „Woher haben Sie meine Daten?“: Darf der Mitarbeiter in dieser Kampagne einmal nachhaken? Die eigene Einstellung der Kampagne (Häkchen unter
 * Prüffragen) geht vor; sonst entscheidet die Vorlage – über den Vorlagen-Bezug oder den Namen (Aroundhome ja; Wattfox, HausKompass und alle anderen nein).
 * v467: Am Namen zählt hier nur der Kunde (wie bisher) – ein Produkt-Wort im Namen („… Wintergarten“) stellt bei keiner Kampagne still etwas um.
 */
export function dataOriginFollowUpOf(row: { dataOriginFollowUp?: boolean | null; presetKey?: string | null } | null | undefined, campaign: string | null | undefined): boolean {
  if (typeof row?.dataOriginFollowUp === "boolean") return row.dataOriginFollowUp;
  return Boolean((row?.presetKey ? presetByKey(row.presetKey)?.dataOriginFollowUp : false) || customerPresetMatchingName(campaign ?? "")?.dataOriginFollowUp);
}
/**
 * v456 – „einmal nachhaken“ stellt sich nie still um. Ohne eigene Einstellung hängt es an der Vorlage (Vorlagen-Bezug oder Name der Kampagne).
 * Seit v456 kann jede Kampagne jede Vorlage bekommen (z. B. „Golden Leads“ die von Aroundhome) – dann trägt nur noch der Bezug. Fällt er weg
 * (eigene Fragen oder Kriterien gespeichert), wird die Kampagne umbenannt oder übernimmt eine neue Kampagne die Regeln einer anderen, liefert das
 * hier den Stand von vorher als eigene Einstellung der Kampagne – und nichts, wenn er ohnehin gleich bleibt.
 */
export function carriedFollowUp(before: { name: string; presetKey?: string | null; dataOriginFollowUp?: boolean | null } | null | undefined, after: { name: string; presetKey?: string | null }): { dataOriginFollowUp?: boolean } {
  if (!before) return {};
  const was = dataOriginFollowUpOf(before, before.name);
  return was === dataOriginFollowUpOf({ presetKey: after.presetKey ?? null }, after.name) ? {} : { dataOriginFollowUp: was };
}
