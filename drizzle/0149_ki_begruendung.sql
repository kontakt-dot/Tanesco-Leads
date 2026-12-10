-- v484 (Auswertung der KI-Abweichungen vom 10.12. – „Excel mit der Begründung der KI“): Zu jeder Abweichung bleibt stehen, wie die KI begründet hat
-- (bei einer Prüffrage ihr Beleg, bei einer Entscheidung ihr Grund) – auch wenn ein Mensch die Antwort später ändert. Ältere Zeilen bleiben ohne.
ALTER TABLE `callAiFeedback` ADD `aiNote` text;
