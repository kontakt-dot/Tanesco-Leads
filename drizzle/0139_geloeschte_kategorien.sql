-- v437 (04.12.): Gelöschte Lead-Kategorien merken. Die Software legt eine Kategorie, die jemand gelöscht hat, nie wieder von selbst an
-- (z. B. „Photovoltaik & Wärmepumpe“ für die Vertriebspipeline oder eine Kategorie, die die KI aus einem Gespräch erkennt).
-- Legt man sie von Hand wieder an, gilt das nicht mehr. Bestehende Kategorien bleiben unverändert.
ALTER TABLE `tenantSettings` ADD `removedCategoryNames` json;
