-- ============================================================
-- Multiple inventories: wms_inventari has one row per inventory, every count in
-- wms_inventario belongs to one of them. The existing counts become inventory 1.
-- Run once, BEFORE restarting the backend. DEFAULT 1 keeps the previous backend
-- version working until then; the new one always sets id_inventario.
-- ============================================================

CREATE TABLE wms_inventari (
    id          NUMBER(10) PRIMARY KEY,
    ins_ts      DATE DEFAULT SYSDATE NOT NULL,
    ip_address  VARCHAR2(50)
);
INSERT INTO wms_inventari (id, ins_ts)
SELECT 1, COALESCE(MIN(ins_ts), SYSDATE) FROM wms_inventario;
ALTER TABLE wms_inventario ADD (id_inventario NUMBER(10) DEFAULT 1 NOT NULL REFERENCES wms_inventari (id));
CREATE INDEX wms_inventario_inv_ix ON wms_inventario (id_inventario, ins_ts);
