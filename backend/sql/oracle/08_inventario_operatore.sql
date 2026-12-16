-- ============================================================
-- Operator name typed on the Inventario page, shown instead of the IP address.
-- NULL for rows sent by a page that doesn't know it: the IP is shown then.
-- Run once, BEFORE restarting the backend.
-- ============================================================

ALTER TABLE wms_inventario ADD (operatore VARCHAR2(30 CHAR));
ALTER TABLE wms_inventario_locazioni ADD (operatore VARCHAR2(30 CHAR));
ALTER TABLE wms_inventari ADD (operatore VARCHAR2(30 CHAR));
