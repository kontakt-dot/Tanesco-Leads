-- v434 (03.12.): Art des Kunden – unter Kunden → Stammdaten wählbar: Firmenkunde oder Plattform. Leer = automatisch erkannt
-- (Plattform = Partnerkonto mit Rückmeldung, z. B. WattFox). Bestimmt, wo der Kunde im Dashboard steht. Bestehende Kunden bleiben automatisch.
ALTER TABLE `memberOperationalSettings` ADD `customerKind` enum('firma','plattform');
