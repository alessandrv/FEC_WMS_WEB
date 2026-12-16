-- ============================================================
-- Locations an operator declared completely counted, per inventory. The progress uses
-- these and not the WMS stock, which may be wrong: an empty shelf is completed too.
-- Run once, BEFORE restarting the backend.
-- ============================================================

CREATE TABLE wms_inventario_locazioni (
    id_inventario NUMBER(10)   NOT NULL REFERENCES wms_inventari (id),
    area          VARCHAR2(2)  NOT NULL,
    scaffale      VARCHAR2(2)  NOT NULL,
    colonna       VARCHAR2(3)  NOT NULL,
    piano         VARCHAR2(2)  NOT NULL,
    ins_ts        DATE DEFAULT SYSDATE NOT NULL,
    ip_address    VARCHAR2(50),
    PRIMARY KEY (id_inventario, area, scaffale, colonna, piano)
);
