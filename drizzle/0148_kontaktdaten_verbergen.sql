-- v483 (Wunsch vom 10.12.: „Bei der Qualitätskontrolle: Wenn ich einen Mitarbeiter dort anlege, will ich die Option haben, dass er die
-- Kontaktdaten nicht sieht – die sollen zensiert werden, nur der Name soll da sein“): Schalter je Teammitglied der Qualitätskontrolle.
-- Standard: aus – bei allen, die schon angelegt sind, ändert sich nichts. Ein Inhaber oder Admin schaltet es ein (beim Anlegen oder unter „Ansicht“).
ALTER TABLE `memberOperationalSettings` ADD `qualityHideContacts` boolean DEFAULT false NOT NULL;
