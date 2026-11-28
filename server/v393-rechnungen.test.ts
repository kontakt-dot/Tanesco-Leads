import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { buildInvoicePdf, INVOICE_BRAND, invoiceFileName } from "../shared/invoice-pdf";
import { billingLines, dunningText, fillInvoiceText, formatInvoiceNumber, invoiceEmailHtml, invoiceState, invoiceTotals, lexofficeContactPayload, lexofficeDate, lexofficeInvoiceLink, lexofficeVoucherPayload, missingIssuerFields, missingRecipientFields, monthPeriod, nextInvoiceSequence, normalizeProfile, statusFromLexoffice, suggestTaxMode, taxNote, type BillableDelivery } from "../shared/invoices";
import { isDuplicateKeyError } from "./invoicing";
import { createLexofficeVoucher, findLexofficeContact, LexofficeError, lexofficeRequest } from "./lexoffice";

/**
 * Version 393 – Wunsch vom 28.11.2026: Rechnungen „extrem professionell“ mit allem, was eine Rechnung braucht, und eine Schnittstelle zu lexoffice.
 * Gerechnet wird in shared/invoices.ts (Beträge, Status, Nummern, Zeiträume in deutscher Zeit, Steuerfall, Abrechnung aus den Lieferungen,
 * Belege für lexoffice); server/lexoffice.ts spricht mit lexoffice (hier gegen ein nachgebautes lexoffice); der Schlüssel kommt nie in den Browser.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const NOW = new Date("2026-11-28T10:00:00.000Z");

describe("Beträge und Steuer", () => {
  it("netto, Steuer, brutto – Gutschriften ziehen ab, Textzeilen zählen nicht, gerundet wird auf Cent", () => {
    expect(invoiceTotals([{ quantity: 30, unitPrice: 45 }], 19, "standard")).toEqual({ net: 1350, taxRate: 19, tax: 256.5, gross: 1606.5 });
    expect(invoiceTotals([{ quantity: 30, unitPrice: 45 }, { kind: "gutschrift", quantity: 2, unitPrice: -45 }, { kind: "text", quantity: 5, unitPrice: 100 }], 19, "standard")).toEqual({ net: 1260, taxRate: 19, tax: 239.4, gross: 1499.4 });
    expect(invoiceTotals([{ quantity: 1, unitPrice: 0.1 }, { quantity: 1, unitPrice: 0.2 }], 19, "standard")).toEqual({ net: 0.3, taxRate: 19, tax: 0.06, gross: 0.36 });
    expect(invoiceTotals([{ quantity: 3, unitPrice: 33.333 }], 7, "standard").net).toBe(100);
  });
  it("ohne Umsatzsteuer bei Reverse Charge, Kleinunternehmer und Drittland – der Steuersatz steht dann auf 0", () => {
    for (const mode of ["reverse_charge", "kleinunternehmer", "steuerfrei"] as const) expect(invoiceTotals([{ quantity: 2, unitPrice: 26 }], 19, mode), mode).toEqual({ net: 52, taxRate: 0, tax: 0, gross: 52 });
  });
  it("Steuerfall nach Land und USt-IdNr. des Kunden – mit dem Hinweis, der auf der Rechnung stehen muss", () => {
    expect(suggestTaxMode({ country: "DE", vatId: "DE123456789" })).toBe("standard");
    expect(suggestTaxMode({ country: "at", vatId: "ATU12345678" })).toBe("reverse_charge");
    expect(suggestTaxMode({ country: "AT", vatId: "" })).toBe("standard"); // Privatkunde in der EU: deutsche Umsatzsteuer
    expect(suggestTaxMode({ country: "CH", vatId: "CHE-123" })).toBe("steuerfrei");
    expect(suggestTaxMode({ country: "DE", smallBusiness: true })).toBe("kleinunternehmer");
    expect(taxNote("reverse_charge")).toContain("§ 13b UStG"); expect(taxNote("kleinunternehmer")).toContain("§ 19 UStG"); expect(taxNote("steuerfrei")).toContain("§ 3a Abs. 2 UStG"); expect(taxNote("standard")).toBe("");
  });
});

describe("Stand einer Rechnung", () => {
  const base = { status: "offen", kind: "rechnung", amount: 1606.5 };
  it("offen, überfällig, teilbezahlt, bezahlt – aus Fälligkeit und Zahlungen", () => {
    expect(invoiceState({ ...base, status: "entwurf" }, NOW)).toMatchObject({ status: "entwurf", open: 1606.5, dueInDays: null });
    expect(invoiceState({ ...base, dueAt: "2026-12-01T10:00:00Z" }, NOW)).toMatchObject({ status: "offen", open: 1606.5, dueInDays: 3, daysOverdue: 0 });
    expect(invoiceState({ ...base, dueAt: "2026-11-28T22:00:00Z" }, NOW)).toMatchObject({ status: "offen", dueInDays: 0 });
    expect(invoiceState({ ...base, dueAt: "2026-11-07T10:00:00Z" }, NOW)).toMatchObject({ status: "überfällig", daysOverdue: 21 });
    expect(invoiceState({ ...base, paidAmount: 800, dueAt: "2026-12-01T10:00:00Z" }, NOW)).toMatchObject({ status: "teilbezahlt", open: 806.5 });
    expect(invoiceState({ ...base, paidAmount: 800, dueAt: "2026-11-01T10:00:00Z" }, NOW)).toMatchObject({ status: "überfällig", open: 806.5, daysOverdue: 27 });
    expect(invoiceState({ ...base, paidAmount: "1606.50", dueAt: "2026-11-01T10:00:00Z" }, NOW)).toMatchObject({ status: "bezahlt", open: 0 });
  });
  it("storniert bleibt storniert; eine Stornorechnung ist mit der Stornierung erledigt", () => {
    expect(invoiceState({ ...base, status: "storniert", dueAt: "2026-11-01T10:00:00Z" }, NOW)).toMatchObject({ status: "storniert", open: 0 });
    expect(invoiceState({ status: "offen", kind: "storno", amount: -214.2 }, NOW)).toMatchObject({ status: "bezahlt", open: 0 });
  });
});

describe("Fortlaufende Nummern", () => {
  const nov = new Date("2026-11-28T10:00:00Z");
  it("Aufbau nach Vorlage – Kürzel, Jahr, Monat, laufende Nummer mit führenden Nullen", () => {
    expect(formatInvoiceNumber("RE", nov, 146)).toBe("RE-2026-0146");
    expect(formatInvoiceNumber("TD", nov, 7, "{PREFIX}{JJ}{MM}-{NNN}")).toBe("TD2611-007");
    expect(formatInvoiceNumber("", nov, 12345)).toBe("RE-2026-12345");
  });
  it("nächste Nummer: höchste des Jahres + 1 – Entwürfe, andere Kürzel und andere Jahre zählen nicht; eine bewusst gesetzte Startnummer gilt", () => {
    const existing = ["RE-2026-0140", "RE-2026-0145", "RE-2025-0999", "ENTWURF-HELIOS2611", "AB-2026-0500"];
    expect(nextInvoiceSequence(existing, "RE", nov)).toBe(146);
    expect(nextInvoiceSequence(existing, "RE", nov, undefined, 500)).toBe(500);
    expect(nextInvoiceSequence(existing, "RE", nov, undefined, 100)).toBe(146);
    expect(nextInvoiceSequence(existing, "RE", new Date("2027-01-02T10:00:00Z"))).toBe(1);
    expect(nextInvoiceSequence(["RE-2026-10-004", "RE-2026-11-002"], "RE", nov, "{PREFIX}-{JJJJ}-{MM}-{NNN}")).toBe(5); // je Jahr weiter, auch wenn der Monat in der Nummer steht
    expect(nextInvoiceSequence(["R/E-2026-0003"], "R/E", nov)).toBe(4); // Sonderzeichen im Kürzel
  });
  it("Jahreswechsel nach deutscher Zeit: Silvester 23:30 Uhr UTC ist in Berlin schon das neue Jahr", () => {
    expect(formatInvoiceNumber("RE", new Date("2026-12-31T23:30:00Z"), 1)).toBe("RE-2027-0001");
    expect(nextInvoiceSequence(["RE-2026-0200"], "RE", new Date("2026-12-31T23:30:00Z"))).toBe(1);
  });
});

describe("Zeiträume und Datum in deutscher Zeit", () => {
  it("ein Monat reicht vom 1. um 0 Uhr bis zum letzten Tag 23:59:59 – auch über die Zeitumstellung", () => {
    expect(monthPeriod(2026, 10)).toEqual({ start: new Date("2026-09-30T22:00:00.000Z"), end: new Date("2026-10-31T22:59:59.999Z") });
    expect(monthPeriod(2026, 3)).toEqual({ start: new Date("2026-02-28T23:00:00.000Z"), end: new Date("2026-03-31T21:59:59.999Z") });
    expect(monthPeriod(2026, 12).end).toEqual(new Date("2026-12-31T22:59:59.999Z"));
  });
  it("lexoffice bekommt Datum mit Millisekunden und deutschem Zeitversatz", () => {
    expect(lexofficeDate(new Date("2026-11-30T23:00:00Z"))).toBe("2026-12-01T00:00:00.000+01:00");
    expect(lexofficeDate(new Date("2026-07-01T10:00:00Z"))).toBe("2026-07-01T12:00:00.000+02:00");
  });
});

describe("Pflichtangaben und Texte", () => {
  it("ohne Firma, Anschrift und Steuernummer oder USt-IdNr. lässt sich nichts festschreiben", () => {
    expect(missingIssuerFields(normalizeProfile({}))).toEqual(["Firmenname", "Anschrift", "Steuernummer oder USt-IdNr."]);
    expect(missingIssuerFields(normalizeProfile({ company: "Muster GmbH", street: "Weg 1", postalCode: "10115", city: "Berlin", vatId: "de 123 456 789" }))).toEqual([]);
    expect(normalizeProfile({ vatId: "de 123 456 789", iban: "de02 1203 0000 0000 2020 51" })).toMatchObject({ vatId: "DE123456789", iban: "DE02120300000000202051" });
    expect(missingRecipientFields({ recipientName: "Eva Muster" }).length).toBeGreaterThan(0);
    expect(missingRecipientFields({ recipientName: "Eva Muster", recipientStreet: "Hafenweg 8", recipientPostalCode: "20457", recipientCity: "Hamburg" })).toEqual([]);
  });
  it("Platzhalter im Schlusstext und die drei Mahnstufen", () => {
    expect(fillInvoiceText("bis zum {faellig} unter Angabe der Rechnungsnummer {nummer} – {betrag}", { nummer: "RE-2026-0146", faellig: "12.12.2026", betrag: "52,00 €" })).toBe("bis zum 12.12.2026 unter Angabe der Rechnungsnummer RE-2026-0146 – 52,00 €");
    const values = { nummer: "RE-2026-0142", faellig: "31.10.2026", betrag: "867,51 €", firma: "Muster GmbH" };
    expect(dunningText(1, values)).toContain("sicher ist es Ihnen nur entgangen"); expect(dunningText(2, values)).toContain("innerhalb von 7 Tagen"); expect(dunningText(3, values)).toContain("spätestens innerhalb von 5 Tagen");
  });
  it("die E-Mail zur Rechnung: Nummer, Betrag, Fälligkeit, PDF im Anhang – Eingaben werden maskiert", () => {
    const html = invoiceEmailHtml({ company: "Muster <GmbH>", paragraphs: ["anbei erhalten Sie unsere Rechnung."], number: "RE-2026-0146", amount: "52,00 €", due: "12.12.2026", footer: "Muster GmbH" });
    expect(html).toContain("RE-2026-0146"); expect(html).toContain("Fällig am"); expect(html).toContain("PDF im Anhang"); expect(html).toContain("Muster &lt;GmbH&gt;"); expect(html).not.toContain("<GmbH>");
  });
});

describe("Abrechnung aus den Lieferungen", () => {
  const period = monthPeriod(2026, 10);
  const at = (day: number, month = 10) => new Date(Date.UTC(2026, month - 1, day, 9));
  const row = (id: number, leadId: number, values: Partial<BillableDelivery>): BillableDelivery => ({ id, leadId, result: "angenommen", unitPrice: "45.00", occurredAt: at(id), categoryId: 1, categoryName: "Photovoltaik", invoiceId: null, creditInvoiceId: null, ...values });
  it("je Kategorie und Preis eine Zeile, jeder Lead einmal, Abgerechnetes nie doppelt, Gutschrift für früher berechnete und reklamierte Leads", () => {
    const rows = [
      row(1, 1, {}), row(1, 1, {}), // dieselbe Lieferung über Bestellung und Station
      row(2, 1, {}), // derselbe Lead noch einmal geliefert
      row(3, 2, { result: "angeboten" }), row(4, 3, { unitPrice: "39.00" }),
      row(5, 4, { result: "abgelehnt" }), row(6, 5, { unitPrice: "0.00" }),
      row(7, 6, { invoiceId: 9 }), row(12, 6, {}), // Lead 6 steht schon auf einer Rechnung
      row(8, 7, { occurredAt: at(20, 9) }), // September
      row(9, 8, { result: "reklamiert", invoiceId: 5 }), row(10, 9, { result: "reklamiert", invoiceId: 5, creditInvoiceId: 6 }),
      row(11, 10, { unitPrice: "60.00", categoryId: 2, categoryName: "Wärmepumpe" }),
    ];
    const lines = billingLines(rows, period);
    expect(lines.items.map((item) => [item.kind, item.title, item.quantity, item.unitPrice])).toEqual([
      ["leistung", "Leads Photovoltaik", 2, 45], ["leistung", "Leads Photovoltaik", 1, 39], ["leistung", "Leads Wärmepumpe", 1, 60], ["gutschrift", "Gutschrift reklamierte Leads Photovoltaik", 1, -45],
    ]);
    expect(lines.items[0]).toMatchObject({ unitName: "Leads", description: "Leistungszeitraum 01.10.2026 – 31.10.2026", categoryId: 1 });
    expect(lines).toMatchObject({ billIds: [1, 3, 4, 11], creditIds: [9], leads: 4, credits: 1, net: 144 });
  });
  it("sind die Gutschriften größer als die neuen Leads, bleiben sie für den nächsten Monat liegen – keine Rechnung wird negativ", () => {
    expect(billingLines([row(1, 1, { result: "reklamiert", invoiceId: 3 }), row(2, 2, { result: "reklamiert", invoiceId: 3 }), row(4, 4, { unitPrice: "20.00" })], period)).toMatchObject({ creditIds: [], credits: 0, leads: 1, net: 20 });
  });
});

describe("Belege für lexoffice", () => {
  const invoice = { kind: "rechnung" as const, recipientName: "Eva Muster", recipientCompany: "Muster Solar GmbH", recipientStreet: "Hafenweg 8", recipientPostalCode: "20457", recipientCity: "Hamburg", recipientCountry: "DE", invoiceDate: new Date("2026-11-28T10:00:00Z"), periodStart: monthPeriod(2026, 10).start, periodEnd: monthPeriod(2026, 10).end, taxRate: 19, taxMode: "standard" as const, paymentTermsDays: 14, intro: "vielen Dank für Ihren Auftrag.", remark: null, invoiceNumber: "RE-2026-0146" };
  const items = [{ kind: "leistung" as const, title: "Leads Photovoltaik", description: "Leistungszeitraum 01.10.2026 – 31.10.2026", quantity: 30, unitName: "Leads", unitPrice: 45 }, { kind: "text" as const, title: "Hinweis", quantity: 0, unitPrice: 0 }];
  it("Rechnung mit einmaliger Anschrift: Positionen netto mit Steuersatz, Leistungszeitraum, Zahlungsziel, unsere Nummer im Bemerkungsfeld", () => {
    const payload = lexofficeVoucherPayload(invoice, items);
    expect(payload.address).toEqual({ name: "Muster Solar GmbH", supplement: "z. Hd. Eva Muster", street: "Hafenweg 8", zip: "20457", city: "Hamburg", countryCode: "DE" });
    expect(payload.lineItems[0]).toEqual({ type: "custom", name: "Leads Photovoltaik", description: "Leistungszeitraum 01.10.2026 – 31.10.2026", quantity: 30, unitName: "Leads", unitPrice: { currency: "EUR", netAmount: 45, taxRatePercentage: 19 }, discountPercentage: 0 });
    expect(payload.lineItems[1]).toMatchObject({ type: "text", name: "Hinweis" });
    expect(payload).toMatchObject({ voucherDate: "2026-11-28T11:00:00.000+01:00", totalPrice: { currency: "EUR" }, taxConditions: { taxType: "net" }, title: "Rechnung", paymentConditions: { paymentTermDuration: 14 } });
    expect(payload.shippingConditions).toEqual({ shippingType: "serviceperiod", shippingDate: "2026-10-01T00:00:00.000+02:00", shippingEndDate: "2026-10-31T23:59:59.999+01:00" });
    expect(payload.remark).toContain("Unsere Rechnungsnummer: RE-2026-0146");
  });
  it("Reverse Charge mit Kontakt aus lexoffice: Steuerart §13b, Steuersatz 0 – Stornorechnung als Gutschrift mit positiven Beträgen", () => {
    const reverse = lexofficeVoucherPayload({ ...invoice, taxMode: "reverse_charge", recipientCountry: "AT" }, items, "kontakt-1");
    expect(reverse.address).toEqual({ contactId: "kontakt-1" }); expect(reverse.taxConditions).toEqual({ taxType: "externalService13b" }); expect(reverse.lineItems[0]).toMatchObject({ unitPrice: { taxRatePercentage: 0 } });
    const storno = lexofficeVoucherPayload({ ...invoice, kind: "storno" }, [{ ...items[0], unitPrice: -45 }]);
    expect(storno.lineItems[0]).toMatchObject({ unitPrice: { netAmount: 45 } }); expect(storno.title).toBe("Stornorechnung"); expect("paymentConditions" in storno).toBe(false);
    expect(lexofficeVoucherPayload({ ...invoice, taxMode: "kleinunternehmer" }, items).taxConditions.taxType).toBe("vatfree");
    expect(lexofficeVoucherPayload({ ...invoice, taxMode: "steuerfrei" }, items).taxConditions.taxType).toBe("thirdPartyCountryService");
  });
  it("Kontakt: Firma mit Ansprechpartner, USt-IdNr., Rechnungsanschrift und E-Mail – oder eine Person", () => {
    expect(lexofficeContactPayload({ name: "Eva Maria Muster", company: "Muster Solar GmbH", email: "buchhaltung@muster.example", street: "Hafenweg 8", postalCode: "20457", city: "Hamburg", country: "de", vatId: "DE123456789" })).toEqual({
      version: 0, roles: { customer: {} },
      company: { name: "Muster Solar GmbH", vatRegistrationId: "DE123456789", contactPersons: [{ firstName: "Eva", lastName: "Maria Muster", primary: true, emailAddress: "buchhaltung@muster.example" }] },
      addresses: { billing: [{ street: "Hafenweg 8", zip: "20457", city: "Hamburg", countryCode: "DE" }] }, emailAddresses: { business: ["buchhaltung@muster.example"] },
    });
    expect(lexofficeContactPayload({ name: "Eva Muster" })).toEqual({ version: 0, roles: { customer: {} }, person: { firstName: "Eva", lastName: "Muster" } });
  });
  it("Stand aus lexoffice: nur bezahlt oder storniert ändern etwas; Verweis auf den Beleg in lexoffice", () => {
    expect(statusFromLexoffice({ voucherStatus: "voided" })).toBe("storniert"); expect(statusFromLexoffice({ voucherStatus: "paid" })).toBe("bezahlt"); expect(statusFromLexoffice({ voucherStatus: "open", paymentStatus: "balanced" })).toBe("bezahlt"); expect(statusFromLexoffice({ voucherStatus: "open", paymentStatus: "openRevenue", openAmount: 52 })).toBe("offen");
    expect(lexofficeInvoiceLink("abc-1")).toBe("https://app.lexware.de/permalink/invoices/view/abc-1"); expect(lexofficeInvoiceLink("abc-2", "storno")).toBe("https://app.lexware.de/permalink/credit-notes/view/abc-2");
  });
});

describe("Schnittstelle zu lexoffice (gegen ein nachgebautes lexoffice)", () => {
  const KEY = "testschluessel-fuer-lexoffice-0000000000";
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  let calls: Array<{ url: string; init: RequestInit }> = []; let answers: Array<Response | Error> = [];
  beforeEach(() => {
    process.env.LEXOFFICE_API_URL = "https://lexoffice.test/"; process.env.LEXOFFICE_MIN_GAP_MS = "0"; process.env.LEXOFFICE_RETRY_MS = "0";
    calls = []; answers = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { calls.push({ url, init }); const next = answers.shift() ?? json(500, {}); if (next instanceof Error) throw next; return next; }));
  });
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.LEXOFFICE_API_URL; delete process.env.LEXOFFICE_MIN_GAP_MS; delete process.env.LEXOFFICE_RETRY_MS; });

  it("Anfrage mit Bearer-Schlüssel an die eingestellte Adresse; Antwort als JSON", async () => {
    answers.push(json(200, { companyName: "Muster GmbH", taxType: "net" }));
    await expect(lexofficeRequest(KEY, "GET", "/v1/profile")).resolves.toEqual({ companyName: "Muster GmbH", taxType: "net" });
    expect(calls[0].url).toBe("https://lexoffice.test/v1/profile");
    expect(calls[0].init.headers).toMatchObject({ Authorization: `Bearer ${KEY}`, Accept: "application/json" });
    answers.push(json(200, { id: "neu" }));
    await lexofficeRequest(KEY, "POST", "/v1/contacts", { body: { version: 0 } });
    expect(calls[1].init).toMatchObject({ method: "POST", body: "{\"version\":0}" }); expect(calls[1].init.headers).toMatchObject({ "Content-Type": "application/json" });
  });
  it("„zu viele Anfragen“ (429): bis zu dreimal neu versuchen – danach eine verständliche Meldung", async () => {
    answers.push(json(429, {}), json(200, { ok: true }));
    await expect(lexofficeRequest(KEY, "GET", "/v1/profile")).resolves.toEqual({ ok: true }); expect(calls).toHaveLength(2);
    calls = []; answers.push(json(429, {}), json(429, {}), json(429, {}), json(429, {}));
    const error = await lexofficeRequest(KEY, "GET", "/v1/profile").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LexofficeError); expect((error as LexofficeError).status).toBe(429); expect((error as Error).message).toContain("nimmt gerade keine weiteren Anfragen an"); expect(calls).toHaveLength(4);
  });
  it("Fehler in Klartext – nie mit dem Schlüssel", async () => {
    const cases: Array<[Response | Error, RegExp]> = [
      [json(401, { message: `Unauthorized ${KEY}` }), /lehnt den Schlüssel ab.*24 Monate/],
      [json(402, {}), /Lexware Office XL/], [json(403, {}), /fehlen Rechte/], [json(404, {}), /kennt diesen Beleg nicht/], [json(409, {}), /Konflikt/], [json(503, {}), /nicht erreichbar/],
      [json(400, { IssueList: [{ i18nKey: "missing_entity", source: "voucherDate" }, { i18nKey: "invalid_value", source: "lineItems[0].unitPrice" }] }), /^lexoffice meldet: voucherDate fehlt, lineItems\[0\]\.unitPrice ist ungültig$/],
      [new TypeError("fetch failed"), /lexoffice ist nicht erreichbar/],
    ];
    for (const [answer, message] of cases) { answers.push(answer); const error = (await lexofficeRequest(KEY, "GET", "/v1/profile").catch((caught: unknown) => caught)) as Error; expect(error.message, String(message)).toMatch(message); expect(error.message).not.toContain(KEY); }
    await expect(lexofficeRequest("", "GET", "/v1/profile")).rejects.toThrow("Kein lexoffice-Schlüssel hinterlegt.");
  });
  it("Beleg anlegen (festgeschrieben oder mit Bezug als Gutschrift) und danach mit Nummer abrufen", async () => {
    answers.push(json(200, { id: "rechnung-1" }), json(200, { id: "rechnung-1", voucherNumber: "RE0042", voucherStatus: "open" }));
    await expect(createLexofficeVoucher(KEY, "invoice", { title: "Rechnung" }, { finalize: true })).resolves.toMatchObject({ id: "rechnung-1", voucherNumber: "RE0042", voucherStatus: "open" });
    expect(calls.map((call) => `${call.init.method} ${call.url}`)).toEqual(["POST https://lexoffice.test/v1/invoices?finalize=true", "GET https://lexoffice.test/v1/invoices/rechnung-1"]);
    calls = []; answers.push(json(200, { id: "gutschrift-1" }), json(200, { id: "gutschrift-1", voucherStatus: "draft" }));
    await createLexofficeVoucher(KEY, "credit-note", { title: "Stornorechnung" }, { finalize: false, precedingId: "rechnung-1" });
    expect(calls[0].url).toBe("https://lexoffice.test/v1/credit-notes?precedingSalesVoucherId=rechnung-1");
  });
  it("Kunden in lexoffice wiederfinden: erst über die E-Mail, dann über den Namen (ab 3 Zeichen)", async () => {
    answers.push(json(200, { content: [] }), json(200, { content: [{ id: "lieferant-9" }, { id: "kunde-7", roles: { customer: {} } }] }));
    await expect(findLexofficeContact(KEY, { email: "buchhaltung@muster.example", name: "Muster Solar" })).resolves.toBe("kunde-7");
    expect(calls.map((call) => call.url)).toEqual(["https://lexoffice.test/v1/contacts?email=buchhaltung%40muster.example&customer=true&size=5", "https://lexoffice.test/v1/contacts?name=Muster%20Solar&customer=true&size=5"]);
    calls = []; await expect(findLexofficeContact(KEY, { name: "AB" })).resolves.toBeNull(); expect(calls).toHaveLength(0);
  });
});

describe("Beleg als PDF", () => {
  const profile = normalizeProfile({ company: "Muster GmbH", street: "Weg 1", postalCode: "10115", city: "Berlin", vatId: "DE123456789", taxNumber: "12/345/67890", iban: "DE02120300000000202051", bic: "BYLADEM1001", bankName: "Beispielbank", email: "rechnung@muster.example" });
  const invoice = { invoiceNumber: "RE-2026-0146", kind: "rechnung" as const, status: "offen", recipientName: "Eva Muster", recipientCompany: "Muster Solar GmbH", recipientStreet: "Hafenweg 8", recipientPostalCode: "20457", recipientCity: "Hamburg", recipientCountry: "DE", invoiceDate: NOW, dueAt: new Date("2026-12-12T10:00:00Z"), periodStart: monthPeriod(2026, 10).start, periodEnd: monthPeriod(2026, 10).end, netAmount: 1350, taxRate: 19, taxAmount: 256.5, amount: 1606.5, taxMode: "standard" as const, intro: "vielen Dank für Ihren Auftrag.", customerNumber: "#000002" };
  it("A4 mit allen Pflichtangaben – Entwürfe tragen „ENTWURF“, Dateiname nach Belegart und Nummer", () => {
    const doc = buildInvoicePdf({ invoice, items: [{ kind: "leistung", title: "Leads Photovoltaik", quantity: 30, unitName: "Leads", unitPrice: 45 }], profile });
    const text = doc.output(); // ohne Kompression lesbar
    for (const part of ["RE-2026-0146", "Muster Solar GmbH", "Hafenweg 8", "Leads Photovoltaik", "1.606,50", "256,50", "DE123456789", "12/345/67890", "BYLADEM1001", "12.12.2026"]) expect(text, part).toContain(part);
    expect(text).not.toContain("ENTWURF");
    const draft = buildInvoicePdf({ invoice: { ...invoice, status: "entwurf", invoiceNumber: "ENTWURF-AB12" }, items: [{ title: "Leads", quantity: 1, unitPrice: 10 }], profile }).output();
    expect(draft).toContain("ENTWURF"); expect(draft).toContain("Festschreiben");
    const reverse = buildInvoicePdf({ invoice: { ...invoice, taxMode: "reverse_charge", taxRate: 0, taxAmount: 0, amount: 1350, recipientVatId: "ATU12345678", recipientCountry: "AT" }, items: [{ title: "Leads", quantity: 30, unitPrice: 45 }], profile }).output();
    expect(reverse).toContain("13b UStG"); expect(reverse).toContain("ATU12345678");
    expect(invoiceFileName({ invoiceNumber: "RE-2026-0146", kind: "rechnung", status: "offen" })).toBe("Rechnung_RE-2026-0146.pdf");
    expect(invoiceFileName({ invoiceNumber: "ENTWURF-AB12", kind: "rechnung", status: "entwurf" })).toBe("Rechnung_Entwurf.pdf");
    expect(invoiceFileName({ invoiceNumber: "RE-2026-0147", kind: "storno", status: "bezahlt" })).toBe("Stornorechnung_RE-2026-0147.pdf");
    expect(INVOICE_BRAND).toBe("#bc001d");
  });
});

describe("Rechte, Schlüssel und Datenbank", () => {
  const routers = read("./routers.ts");
  const set = (name: string) => routers.match(new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]`))?.[1] ?? "";
  it("Rechnungen sind Sache der Administratoren; Käufer sehen nur ihre festgeschriebenen Rechnungen – und nur mit dem Bereich „Rechnungen“", () => {
    for (const name of ["invoiceOverview", "invoiceDetail", "invoicePdf", "invoiceSettings", "billingPreview", "customerBillingInfo", "lexofficePdf"]) { expect(set("ADMIN_ONLY_QUERIES"), name).toContain(`"${name}"`); expect(set("RESTRICTED_QUERIES"), name).toContain(`"${name}"`); }
    for (const name of ["saveInvoiceDraft", "deleteInvoiceDraft", "finalizeInvoice", "recordInvoicePayment", "deleteInvoicePayment", "cancelInvoice", "sendInvoiceEmail", "remindInvoice", "runBilling", "saveInvoiceSettings", "saveLexofficeSettings", "testLexoffice", "pushInvoiceToLexoffice", "syncLexoffice"]) expect(set("ADMIN_ONLY_MUTATIONS"), name).toContain(`"${name}"`);
    expect(routers).toMatch(/customerInvoices: leadopsProcedure[^\n]*access\.pages\.includes\("Rechnungen"\)/); expect(routers).toMatch(/customerInvoicePdf: leadopsProcedure[^\n]*access\.pages\.includes\("Rechnungen"\)/);
    expect(read("./invoicing.ts")).toContain('if (row.membershipId !== membershipId || row.status === "entwurf") fail("Rechnung nicht gefunden.");');
  });
  it("der lexoffice-Schlüssel wird geprüft, verschlüsselt gespeichert und nie zurückgegeben – auch nicht in den Einstellungen oder in der Vorschau", () => {
    const invoicing = read("./invoicing.ts");
    expect(invoicing).toContain("const profile = await getLexofficeProfile(key); // prüft den Schlüssel, bevor er gespeichert wird");
    expect(invoicing).toContain("lexofficeApiKey: encryptIntegrationSecret(key)");
    expect(invoicing).toContain('keySaved: row.lexofficeApiKey ? SAVED_SECRET : ""'); expect(invoicing.match(/export const lexofficeStatusOf = [^\n]*/)?.[0]).not.toMatch(/decrypt|lexofficeApiKey,|apiKey:/);
    expect(routers).toContain("const { lexofficeApiKey, ...settings } = row; return { tenant, settings: { ...settings, lexofficeConnected: Boolean(lexofficeApiKey) } };");
    const demo = read("../client/src/demo/invoicing.ts"); expect(demo).toContain('lexofficeApiKey: "vorschau"'); expect(demo).not.toMatch(/lexofficeApiKey: (input\.)?apiKey/);
    expect(read("../client/src/components/InvoiceSettingsPanel.tsx")).toContain('type="password" autoComplete="off"');
  });
  it("Migration 0129 mit Tabellen für Positionen, Zahlungen und Verlauf, Verknüpfung der Lieferungen – und Eintrag im Journal", () => {
    const sql = read("../drizzle/0129_rechnungen_lexoffice.sql");
    for (const part of ["CREATE TABLE `invoiceItems`", "CREATE TABLE `invoicePayments`", "CREATE TABLE `invoiceEvents`", "'teilbezahlt'", "`lexofficeId`", "`lexofficeApiKey` text", "`creditInvoiceId`", "`billingVatId`", "`lexofficeContactId`"]) expect(sql, part).toContain(part);
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string }> };
    expect(journal.entries.find((entry) => entry.idx === 129)?.tag).toBe("0129_rechnungen_lexoffice");
  });
  it("gleichzeitig festgeschrieben: eine doppelte Nummer wird erkannt – auch wenn Drizzle den MySQL-Fehler einpackt", () => {
    expect(isDuplicateKeyError(Object.assign(new Error("Failed query: update `invoices`"), { cause: Object.assign(new Error("Duplicate entry '1-RE-2026-0146' for key 'invoice_tenant_number_unique'"), { code: "ER_DUP_ENTRY" }) }))).toBe(true);
    expect(isDuplicateKeyError(new Error("Failed query: update `invoices`"))).toBe(false);
  });
});

describe("Oberfläche", () => {
  const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* ───────── Version 393"));
  const rules = Array.from(block.matchAll(/([^{}]+)\{([^{}]*)\}/g)).map((match) => ({ selector: match[1].replace(/\s+/g, " ").trim(), body: match[2].replace(/\s+/g, "") })).filter((rule) => !rule.selector.startsWith("@"));
  it("Rot nur im hellen Design, Lila nur im dunklen; der Beleg steht in beiden auf weißem Papier, das Rot kommt aus der Markenfarbe", () => {
    const light = (rule: { selector: string }) => rule.selector.split(",").every((part) => part.trim().startsWith("html:not(.dark)")); const dark = (rule: { selector: string }) => rule.selector.split(",").every((part) => part.trim().startsWith("html.dark"));
    expect(rules.filter((rule) => /#bc001d|#fb2c36|#fff1f2|#fff5f5|#fde8ea|#d92d20|rgba\(188,0,29|rgba\(220,38,38/i.test(rule.body) && !light(rule)).map((rule) => rule.selector)).toEqual([]);
    expect(rules.filter((rule) => /#8278ff|#6258df|#7a70f5|#a39bff|#7c3aed|rgba\(98,88,223/i.test(rule.body) && !dark(rule)).map((rule) => rule.selector)).toEqual([]);
    expect(block).toMatch(/\.iv-paper\{[^}]*background:#ffffff;color:#101828/);
    const paper = read("../client/src/components/InvoiceDetail.tsx"); expect(paper).toContain('<div className="iv-paper-band" style={{ background: INVOICE_BRAND }} />'); expect(paper).toContain('<table className="iv-paper-items no-stack">');
  });
  it("Felder wie überall (fx-field), Status im dunklen Kopf als Glas, auf dem Handy eine kompakte Zeile je Rechnung", () => {
    for (const file of ["InvoiceDetail", "InvoiceSettingsPanel", "BillingRun"]) { const source = read(`../client/src/components/${file}.tsx`); expect(source, file).not.toMatch(/<Input[\s>]/); expect(source, file).toContain('className="fx-field'); }
    expect(block).toContain("html.dark .iv-hero-status .lp-status{background:rgba(255,255,255,.16)!important;color:#ffffff!important");
    expect(block).toContain(".iv-list-table tr.iv-row{display:grid;grid-template-columns:minmax(0,1fr) auto");
    expect(read("../client/src/components/InvoicesWorkspace.tsx")).toContain('<table className="em-table iv-table iv-list-table no-stack">');
  });
  it("Stornorechnungen heißen „Storno“ – in der Liste wie im Kundenbereich", () => {
    expect(read("../client/src/components/InvoicesWorkspace.tsx")).toContain('kind === "storno" || kind === "gutschrift" ? <span className="lp-status" style={catPill("#98a2b3")}><i />{kind === "storno" ? "Storno" : "Gutschrift"}</span>');
    expect(read("../client/src/components/CustomerWorkspace.tsx")).toContain('{row.kind === "storno" ? "Storno" : "Gutschrift"}');
  });
  it("Einstellungen → Rechnung & Rechtliches verweist auf die Rechnungs-Einstellungen statt doppelter Felder", () => {
    const legal = read("../client/src/components/LegalSettingsPanel.tsx");
    expect(legal).toContain('window.location.assign("/?page=Rechnungen&view=einstellungen")'); expect(legal).not.toContain("Kürzel vor der Rechnungsnummer");
  });
  it("die Hilfe kennt Rechnungen, Abrechnungslauf und lexoffice – samt Weg zum Schlüssel", () => {
    expect(helpAnswer("Wie bekomme ich den lexoffice-Schlüssel?")).toContain("app.lexware.de/addons/public-api");
    expect(helpAnswer("Wie schreibe ich eine Rechnung fest?")).toContain("fortlaufende Nummer");
    expect(helpAnswer("Abrechnungslauf für Oktober machen")).toContain("„Entwürfe anlegen“");
    expect(helpAnswer("Wie storniere ich eine Rechnung?")).toContain("Stornorechnung");
    expect(helpAnswer("Was bedeutet Reverse Charge?")).toContain("mit deinem Steuerberater abstimmen");
  });
});
