-- v541 (Wunsch vom 22.12., 09:21: „… bei Plattformen, bei WattFox brauche ich ein Tracking-Feld … wo ich selber reinschreiben kann aus einem wöchentlichen
-- Meeting … wo wir gerade umsatztechnisch stehen und wo die Kosten liegen bei dem CPL … pro Lead für Photovoltaik oder Wärmepumpe … wie viel Umsatz …
-- und halt die Dublettenquote … die soll aber automatisch übernommen werden“): Wochenstand je Plattform-Konto. Je Meeting eine Zeile mit CPL Photovoltaik,
-- CPL Wärmepumpe, Umsatz und Notiz – von Hand eingetragen. Die Dublettenquote rechnet die Software beim Anzeigen selbst (7 Tage bis zum Meeting).
-- Neue, leere Tabelle – an bestehenden Daten ändert sich nichts.
CREATE TABLE `partnerWeekNotes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`tenantId` int NOT NULL,
	`accountId` int NOT NULL,
	`meetingDate` varchar(10) NOT NULL,
	`cplPv` decimal(10,2),
	`cplWp` decimal(10,2),
	`revenue` decimal(12,2),
	`note` varchar(500),
	`createdByUserId` int,
	`updatedByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `partnerWeekNotes_id` PRIMARY KEY(`id`),
	CONSTRAINT `partner_week_notes_day_unique` UNIQUE(`tenantId`,`accountId`,`meetingDate`)
);
