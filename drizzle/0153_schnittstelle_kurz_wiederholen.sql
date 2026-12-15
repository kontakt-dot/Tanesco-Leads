-- v515 (ergoflix anbinden, Wunsch vom 15.12.): Regel für neue Versuche je Schnittstelle. „kurz“ = höchstens 3 Versuche im Abstand von 5 Minuten,
-- auch bei einer Antwort 400 bis 599 (so verlangt es ergoflix). Leer = wie bisher (Störung: alle 2½ Stunden bis 2 Tage, nach einem Nein kein neuer Versuch).
-- Leer bei allen bestehenden Schnittstellen – nichts wird nachträglich gesetzt.
ALTER TABLE `deliveryEndpoints` ADD `retryPolicy` varchar(16) NULL;
