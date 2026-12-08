-- v451 (08.12.): Einarbeitung je Kampagne – „entweder beide Kampagnen oder nur eine“. NULL = für alle Kampagnen (wie bisher);
-- sonst eine Liste der Kampagnennamen. Bestehende Einstellungen bleiben unverändert (NULL).
ALTER TABLE `callQaConfigs` ADD `trainingCampaigns` json;
