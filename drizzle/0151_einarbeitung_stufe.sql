-- v493 (Wunsch vom 11.12.: „In der Einarbeitung ein neues Level … Stufe 2: nicht alles abhören, nur die roten und orangen Stellen … und die grünen sollen
-- automatisch freigegeben werden“): Stufe der Einarbeitung je Kampagne. 1 = wie bisher (jedes Gespräch wartet, ganz anhören), 2 = grüne Gespräche gibt die KI
-- selbst frei, orange und rote prüft ein Mensch und hört dafür nur die roten und orangen Stellen. trainingLevelSince: seit wann Stufe 2 gilt – nur Gespräche,
-- die danach ankommen, gehen von selbst raus (nichts rückwirkend). Bestehende Kampagnen bleiben in Stufe 1.
ALTER TABLE `callQaCampaigns` ADD `trainingLevel` int DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `callQaCampaigns` ADD `trainingLevelSince` timestamp NULL;
