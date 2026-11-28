-- „Fluxora“ verschwindet aus der Plattform (v392): Der Name des Arbeitsbereichs stand als „<Name> – Fluxora“ in den Mails
-- („Willkommen bei Tanesco Admin – Fluxora“). Künftig heißt er „Tanesco Leads“ – wie die Plattform.
UPDATE `tenants` SET `name` = 'Tanesco Leads' WHERE `name` LIKE '%Fluxora%';
