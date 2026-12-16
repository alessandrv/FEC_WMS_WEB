import React, { useRef, useState, useEffect, useCallback } from 'react';
import { Input, Table, Button, Typography, Card, Row, Col, Modal, message, Tooltip, Space, Popconfirm, Tag, Select, Alert } from 'antd';
import { CloseCircleOutlined, DeleteOutlined, DownloadOutlined, EnvironmentOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import axios from 'axios';
import * as XLSX from 'xlsx';
import './FiveInputPage.css';
import WarehouseMap from './map/WarehouseMap';
import { isEtichetta, parseEtichetta } from './barcode';

const { Title } = Typography;

const API = `${process.env.REACT_APP_API_URL}/api/inventario`;
const API_INVENTARI = `${process.env.REACT_APP_API_URL}/api/inventari`;
const REFRESH_MS = 5000;

// Inventories are shown by date; the time is added only when another one has the same date
const nomeInventario = (id, inventari) => {
  const data = (inv) => new Date(inv.timestamp).toLocaleDateString('it-IT');
  const inventario = inventari.find((inv) => inv.id === id);
  if (!inventario) return '';
  const giorno = data(inventario);
  if (!inventari.some((inv) => inv.id !== id && data(inv) === giorno)) return giorno;
  return `${giorno} ${new Date(inventario.timestamp).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`;
};

// Inventory counts are saved in wms_inventario (one row per count) and exported to Excel from here.
// Every count belongs to one inventory (wms_inventari): the page opens on the latest one.
// Movement: ADAPTA number ('83754') or Skyline document ('2026/CA/48'); a scanned package label fills both
// the article and the movement.
const FiveInputPage = () => {
  const [articolo, setArticolo] = useState('');
  const [movimento, setMovimento] = useState('');
  const [locazione, setLocazione] = useState('');
  const [quantita, setQuantita] = useState('');
  const [saving, setSaving] = useState(false);
  const [isMapOpen, setIsMapOpen] = useState(false);
  const [stock, setStock] = useState(null);
  const [stockLoading, setStockLoading] = useState(false);
  const [stockError, setStockError] = useState(false);
  const [differences, setDifferences] = useState(null);
  const [differencesTime, setDifferencesTime] = useState(null);
  const [comparing, setComparing] = useState(false);
  const [differenceSearch, setDifferenceSearch] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [creating, setCreating] = useState(false);
  const [inventari, setInventari] = useState([]);
  const [inventarioId, setInventarioId] = useState(null);
  const [skylineComparison, setSkylineComparison] = useState(null);
  const [skylineLoading, setSkylineLoading] = useState(false);
  const [skylineSearch, setSkylineSearch] = useState('');
  const skylineRequest = useRef(0);
  const differencesRequest = useRef(0);
  const rowsRequest = useRef(0);
  const inventarioRef = useRef(null);
  const latestRef = useRef(null);

  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [searchText, setSearchText] = useState('');

  const articoloRef = useRef(null);
  const movimentoRef = useRef(null);
  const locazioneRef = useRef(null);
  const quantitaRef = useRef(null);

  const scannedArticle = isEtichetta(articolo) ? parseEtichetta(articolo) : null;
  const stockArticle = (scannedArticle?.articolo || articolo).trim();
  const stockMovement = (scannedArticle?.movimento || movimento).trim();

  useEffect(() => {
    let active = true;
    let inFlight = false;
    setStock(null);
    setStockError(false);
    const parts = locazione.split('-').map((part) => part.trim());
    const validLocation = [3, 4].includes(parts.length) && parts.every(Boolean);
    setStockLoading(Boolean(stockArticle && validLocation));
    if (!stockArticle || !validLocation) return undefined;

    const fetchStock = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await axios.get(`${API}/stock`, {
          params: { codice_articolo: stockArticle, movimento: stockMovement, locazione },
        });
        if (active) {
          setStock(response.data.quantita);
          setStockError(false);
        }
      } catch (error) {
        if (active) {
          setStock(null);
          setStockError(true);
        }
      } finally {
        inFlight = false;
        if (active) setStockLoading(false);
      }
    };
    const timer = setTimeout(fetchStock, 300);
    const refresh = setInterval(fetchStock, REFRESH_MS);
    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(refresh);
    };
  }, [stockArticle, stockMovement, locazione]);

  useEffect(() => {
    locazioneRef.current?.focus();
  }, []);

  // Everything shown belongs to one inventory: drop it, and any response still in flight, when switching
  const selectInventario = useCallback((id) => {
    inventarioRef.current = id;
    rowsRequest.current += 1;
    differencesRequest.current += 1;
    skylineRequest.current += 1;
    setInventarioId(id);
    setRows([]);
    setTotal(0);
    setCurrentPage(1);
    setDifferences(null);
    setDifferencesTime(null);
    setComparing(false);
    setSkylineComparison(null);
    setSkylineLoading(false);
  }, []);

  // Opens on the latest inventory and follows it when another operator starts a new one;
  // an older inventory chosen from the menu stays selected
  useEffect(() => {
    let active = true;
    const fetchInventari = async () => {
      try {
        const list = (await axios.get(API_INVENTARI)).data.inventari || [];
        if (!active || !list.length) return;
        setInventari(list);
        const latest = list[0].id;
        const current = inventarioRef.current;
        if (current === null || (current === latestRef.current && latest > current)) {
          selectInventario(latest);
          if (current !== null) message.info(`È iniziato un nuovo inventario (${nomeInventario(latest, list)}): ora è quello selezionato`, 6);
        }
        latestRef.current = Math.max(latest, latestRef.current || 0);
      } catch (error) {
        console.error('Error fetching inventories:', error);
        if (active && inventarioRef.current === null) {
          message.error({ key: 'inventari', content: 'Errore nel caricamento degli inventari' });
        }
      }
    };
    fetchInventari();
    const timer = setInterval(fetchInventari, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [selectInventario]);

  const fetchRows = useCallback(async (showLoading = false) => {
    if (inventarioId === null) return;
    const requestId = ++rowsRequest.current;
    if (showLoading) setLoading(true);
    try {
      const response = await axios.get(API, {
        params: { inventario: inventarioId, page: currentPage, per_page: pageSize, search_text: searchText.trim() },
      });
      if (requestId !== rowsRequest.current) return;
      setRows(response.data.rows || []);
      setTotal(response.data.total || 0);
    } catch (error) {
      console.error('Error fetching inventory:', error);
      if (showLoading) message.error('Errore nel caricamento delle righe di inventario');
    } finally {
      // A newer request may be a silent refresh, so always clear the spinner
      setLoading(false);
    }
  }, [inventarioId, currentPage, pageSize, searchText]);

  // Live view: rows inserted by every operator appear without reloading
  useEffect(() => {
    fetchRows(true);
    const timer = setInterval(() => fetchRows(false), REFRESH_MS);
    return () => clearInterval(timer);
  }, [fetchRows]);

  const focusNext = (e, nextRef) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      nextRef.current?.focus();
    }
  };

  // A scanned package label carries the movement too: fill it and go straight to the quantity
  const handleArticoloKeyDown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (isEtichetta(articolo)) {
      const etichetta = parseEtichetta(articolo);
      setArticolo(etichetta.articolo);
      if (etichetta.movimento) {
        setMovimento(etichetta.movimento);
        quantitaRef.current?.focus();
        return;
      }
    }
    movimentoRef.current?.focus();
  };

  const handleSubmit = async () => {
    if (saving) return;
    if (!articolo.trim() || !locazione.trim() || !quantita.trim()) {
      message.error('Compila codice articolo, locazione e quantità.');
      return;
    }

    if (inventarioId === null) {
      message.error('Nessun inventario selezionato.');
      return;
    }

    setSaving(true);
    try {
      const scannedLabel = isEtichetta(articolo) ? parseEtichetta(articolo) : null;
      const response = await axios.post(API, {
        inventario: inventarioId,
        codice_articolo: scannedLabel?.articolo || articolo,
        movimento: scannedLabel?.movimento || movimento,
        locazione,
        quantita,
      });
      if (response.data.warning) {
        message.warning(response.data.warning);
      } else {
        message.success('Riga aggiunta');
      }
      // The location stays: the next counts are usually on the same shelf
      setLocazione(response.data.locazione || locazione);
      setArticolo('');
      setMovimento('');
      setQuantita('');
      articoloRef.current?.focus();
      if (currentPage === 1) {
        fetchRows(false);
      } else {
        setCurrentPage(1);
      }
    } catch (error) {
      console.error('Error saving inventory row:', error);
      message.error(error.response?.data?.error || 'Errore durante il salvataggio della riga');
    } finally {
      setSaving(false);
    }
  };

  const handleQuantitaKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    }
  };

  const clearLocazione = () => {
    setLocazione('');
    locazioneRef.current?.focus();
  };

  // Map shelves are 'C-01-1' (area A)
  const handleShelfSelected = (shelfId) => {
    setLocazione(`A-${shelfId}`);
    setIsMapOpen(false);
    setTimeout(() => (articolo.trim() ? quantitaRef : articoloRef).current?.focus(), 0);
  };

  const handleDelete = async (id) => {
    try {
      await axios.delete(`${API}/${id}`);
      message.success('Riga eliminata');
      fetchRows(false);
    } catch (error) {
      console.error('Error deleting inventory row:', error);
      message.error(error.response?.data?.error || 'Errore durante l\'eliminazione della riga');
    }
  };

  const compareInventory = async () => {
    const requestId = ++differencesRequest.current;
    setComparing(true);
    setDifferences(null);
    try {
      const response = await axios.get(`${API}/differenze`, { params: { inventario: inventarioId } });
      if (requestId !== differencesRequest.current) return;
      setDifferences(response.data.rows);
      setDifferencesTime(response.data.timestamp);
    } catch (error) {
      if (requestId === differencesRequest.current) message.error('Errore nel confronto inventario e WMS');
    } finally {
      if (requestId === differencesRequest.current) setComparing(false);
    }
  };

  const createInventario = async () => {
    if (confirmation !== 'confermo' || creating) return;
    setCreating(true);
    try {
      const { id } = (await axios.post(API_INVENTARI, { confirmation })).data;
      setNewOpen(false);
      setConfirmation('');
      setInventari((list) => [{ id, timestamp: new Date().toISOString(), righe: 0 }, ...list.filter((inv) => inv.id !== id)]);
      latestRef.current = id;
      selectInventario(id);
      message.success('Nuovo inventario iniziato');
    } catch (error) {
      message.error(error.response?.data?.error || 'Errore durante la creazione dell’inventario');
    } finally {
      setCreating(false);
    }
  };

  const compareSkyline = async () => {
    const requestId = ++skylineRequest.current;
    setSkylineLoading(true);
    setSkylineComparison(null);
    try {
      const response = await axios.get(`${API}/differenze-skyline`, { params: { inventario: inventarioId } });
      if (requestId === skylineRequest.current) setSkylineComparison(response.data);
    } catch (error) {
      if (requestId === skylineRequest.current) message.error('Errore nel confronto con Skyline');
    } finally {
      if (requestId === skylineRequest.current) setSkylineLoading(false);
    }
  };

  const exportExcel = async () => {
    setExporting(true);
    try {
      const response = await axios.get(API, { params: { inventario: inventarioId, per_page: 0 } });
      const data = (response.data.rows || []).map((row) => ({
        INVENTARIO: nomeInventario(inventarioId, inventari),
        DATA: row.timestamp,
        CODICE_ARTICOLO: row.codice_articolo,
        DESCRIZIONE: row.descrizione || '',
        MOVIMENTO: row.movimento || '',
        LOCAZIONE: row.locazione,
        QUANTITA: row.quantita,
        IP: row.ip_address || '',
      }));
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(data), 'Inventario');
      const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '');
      XLSX.writeFile(workbook, `inventario_${nomeInventario(inventarioId, inventari).replace(/\//g, '-').replace(/[ :]/g, '')}_export_${stamp}.xlsx`);
      message.success(`Esportate ${data.length} righe`);
    } catch (error) {
      console.error('Error exporting inventory:', error);
      message.error('Errore durante l\'esportazione');
    } finally {
      setExporting(false);
    }
  };

  const columns = [
    {
      title: 'Data',
      dataIndex: 'timestamp',
      key: 'timestamp',
      render: (value) => (value ? new Date(value.replace(' ', 'T')).toLocaleString('it-IT') : '-'),
    },
    { title: 'Codice Articolo', dataIndex: 'codice_articolo', key: 'codice_articolo' },
    { title: 'Descrizione', dataIndex: 'descrizione', key: 'descrizione', ellipsis: true },
    { title: 'Movimento', dataIndex: 'movimento', key: 'movimento', render: (value) => value || '-' },
    { title: 'Locazione', dataIndex: 'locazione', key: 'locazione' },
    { title: 'Quantità', dataIndex: 'quantita', key: 'quantita' },
    {
      title: 'Inserito da',
      dataIndex: 'ip_address',
      key: 'ip_address',
      render: (ip, record) => (record.is_mine ? <Tag color="blue">{ip} (TU)</Tag> : ip || '-'),
    },
    {
      title: '',
      key: 'actions',
      width: 60,
      render: (_, record) => (
        <Popconfirm
          title="Eliminare questa riga di inventario?"
          okText="Elimina"
          cancelText="Annulla"
          okButtonProps={{ danger: true }}
          onConfirm={() => handleDelete(record.id)}
        >
          <Button type="text" danger icon={<DeleteOutlined />} />
        </Popconfirm>
      ),
    },
  ];

  const isOldInventario = inventari.length > 0 && inventarioId !== null && inventarioId < inventari[0].id;

  return (
    <div className="five-input-page">
      <Title level={2} className="title">Inventario</Title>

      <Space wrap style={{ marginBottom: 16 }}>
        <Select
          aria-label="Inventario"
          value={inventarioId}
          onChange={selectInventario}
          loading={inventarioId === null}
          placeholder="Seleziona inventario"
          style={{ width: 320 }}
          options={inventari.map((inv) => ({
            value: inv.id,
            label: `${nomeInventario(inv.id, inventari)} (${inv.righe} righe)`,
          }))}
        />
        <Button icon={<PlusOutlined />} onClick={() => { setConfirmation(''); setNewOpen(true); }}>
          Nuovo inventario
        </Button>
      </Space>
      {isOldInventario && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }}
          message={`Stai lavorando sull'inventario del ${nomeInventario(inventarioId, inventari)}, che non è l'ultimo`}
          description="Le righe aggiunte finiranno in questo inventario. I confronti usano le giacenze attuali, non quelle di allora." />
      )}

      <Card className="card">
        <Row gutter={16}>
          <Col xs={24} sm={12} md={6}>
            <div className="field-label">Locazione</div>
            <Space.Compact className="input-small">
              <Input
                ref={locazioneRef}
                value={locazione}
                onChange={(e) => setLocazione(e.target.value.toUpperCase())}
                onKeyDown={(e) => focusNext(e, articoloRef)}
                placeholder="A-C-01-1"
              />
              <Tooltip title="Seleziona dalla mappa">
                <Button icon={<EnvironmentOutlined />} onClick={() => setIsMapOpen(true)} />
              </Tooltip>
              <Tooltip title="Pulisci locazione">
                <Button icon={<CloseCircleOutlined />} onClick={clearLocazione} disabled={!locazione} />
              </Tooltip>
            </Space.Compact>
          </Col>
          <Col xs={24} sm={12} md={6}>
            <div className="field-label">Codice articolo</div>
            <Input
              ref={articoloRef}
              value={articolo}
              onChange={(e) => setArticolo(e.target.value)}
              onKeyDown={handleArticoloKeyDown}
              placeholder="Codice o etichetta"
              className="input-small"
            />
          </Col>
          <Col xs={24} sm={12} md={6}>
            <div className="field-label">Movimento</div>
            <Input
              ref={movimentoRef}
              value={movimento}
              onChange={(e) => setMovimento(e.target.value)}
              onKeyDown={(e) => focusNext(e, quantitaRef)}
              placeholder="83754 o 2026/CA/48"
              className="input-small"
            />
          </Col>
          <Col xs={24} sm={12} md={6}>
            <div className="field-label inventory-quantity-label">
              <span>Quantità</span>
              <Tooltip title="Giacenza WMS per articolo, movimento e locazione selezionati. Movimento vuoto: solo pacchi senza movimento.">
                <span role="status" className="inventory-stock">
                  WMS: {stockLoading ? '…' : stockError ? 'non disponibile' : stock == null ? '—' : stock}
                </span>
              </Tooltip>
            </div>
            <Input
              ref={quantitaRef}
              value={quantita}
              onChange={(e) => setQuantita(e.target.value.replace(/[^\d]/g, ''))}
              onKeyDown={handleQuantitaKeyDown}
              placeholder="Quantità"
              inputMode="numeric"
              className="input-small"
            />
          </Col>
        </Row>

        <div className="actions">
          <Button type="primary" onClick={handleSubmit} loading={saving}>
            Aggiungi Riga
          </Button>
        </div>
      </Card>

      <Card
        title={`Righe inserite (${total})`}
        className="recent-entries-card"
        extra={
          <Space wrap>
            <Input.Search
              placeholder="Cerca articolo, movimento, locazione, IP"
              allowClear
              onSearch={(value) => {
                setSearchText(value);
                setCurrentPage(1);
              }}
              style={{ width: 300 }}
            />
            <Tooltip title="Aggiorna">
              <Button icon={<ReloadOutlined />} onClick={() => fetchRows(true)} />
            </Tooltip>
            <Button icon={<DownloadOutlined />} onClick={exportExcel} disabled={inventarioId === null} loading={exporting}>
              Esporta Excel
            </Button>
          </Space>
        }
      >
        <Table
          columns={columns}
          dataSource={rows}
          rowKey="id"
          size="small"
          scroll={{ x: true }}
          loading={loading}
          rowClassName={(record) => (record.is_mine ? 'inventory-row-mine' : '')}
          pagination={{
            current: currentPage,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [20, 50, 100],
            onChange: (page, size) => {
              setCurrentPage(size !== pageSize ? 1 : page);
              setPageSize(size);
            },
            showTotal: (count) => `Totale ${count} righe`,
          }}
        />
      </Card>

      <Card title="Differenze inventario / WMS" style={{ marginTop: 16 }}
        extra={<Button onClick={compareInventory} disabled={inventarioId === null} loading={comparing}>Calcola differenze</Button>}>
        <p>Verifica finale su tutto il magazzino, per articolo, movimento e locazione.
          Le righe di inventario della stessa combinazione vengono sommate.
          Prima le righe inventariate, poi le altre locazioni degli articoli inventariati, infine gli articoli mai contati.
          Le giacenze totali sommano tutte le locazioni e i movimenti dell'articolo.
          Differenza = inventario − WMS.</p>
        {differencesTime && <p>Confronto del {new Date(differencesTime).toLocaleString('it-IT')}. Ricalcola dopo modifiche o nuove conte.</p>}
        {differences !== null && <>
          <Input.Search placeholder="Filtra differenze" allowClear
            onChange={(e) => setDifferenceSearch(e.target.value)} style={{ maxWidth: 400, marginBottom: 12 }} />
          <Table size="small" loading={comparing} scroll={{ x: true }}
            rowKey={(r) => JSON.stringify([r.codice_articolo, r.movimento, r.locazione])}
            dataSource={differences.filter((r) => [r.codice_articolo, r.movimento, r.locazione, r.tipo]
              .some((v) => String(v || '').toLowerCase().includes(differenceSearch.toLowerCase())))}
            pagination={{ pageSize: 20, showTotal: (count) => `${count} differenze` }}
            locale={{ emptyText: 'Nessuna differenza trovata' }}
            columns={[
              { title: 'Articolo', dataIndex: 'codice_articolo' },
              { title: 'Movimento', dataIndex: 'movimento', render: (v) => v || '-' },
              { title: 'Locazione', dataIndex: 'locazione' },
              { title: 'Inventario', dataIndex: 'quantita_inventario' },
              { title: 'WMS', dataIndex: 'quantita_wms' },
              { title: 'Differenza', dataIndex: 'differenza', render: (v) => <Tag color={v < 0 ? 'red' : 'orange'}>{v > 0 ? '+' : ''}{v}</Tag> },
              { title: 'Giacenza totale inventariata', dataIndex: 'totale_inventario' },
              { title: 'Giacenza totale WMS', dataIndex: 'totale_wms' },
              { title: 'Esito', dataIndex: 'tipo' },
            ]} />
        </>}
      </Card>

      <Card title="Differenze totali inventario / Skyline" style={{ marginTop: 16 }}
        extra={<Button onClick={() => compareSkyline()} disabled={inventarioId === null} loading={skylineLoading}>Confronta Skyline</Button>}>
        <p>Totali senza distinzione di locazione. Differenza = inventario − Skyline.
          {' '}Tutti i movimenti e lotti vengono sommati per articolo.
          {' '}Gli articoli presenti su un solo lato sono inclusi; le quantità uguali sono escluse.</p>
        {skylineComparison && <>
          <p>Magazzino Skyline: {skylineComparison.magazzino}. Confronto del {new Date(skylineComparison.timestamp).toLocaleString('it-IT')}.
            {' '}Ricalcola dopo modifiche o nuove conte.</p>
          <Input.Search placeholder="Filtra articolo Skyline" allowClear
            onChange={(e) => setSkylineSearch(e.target.value)} style={{ maxWidth: 400, marginBottom: 12 }} />
          <Table size="small" scroll={{ x: true }}
            rowKey="codice_articolo"
            dataSource={skylineComparison.rows.filter((r) => String(r.codice_articolo || '').toLowerCase().includes(skylineSearch.toLowerCase()))}
            pagination={{ pageSize: 20, showTotal: (count) => `${count} differenze` }}
            locale={{ emptyText: 'Nessuna differenza trovata' }}
            columns={[
              { title: 'Articolo', dataIndex: 'codice_articolo' },
              { title: 'Totale inventario', dataIndex: 'quantita_inventario' },
              { title: 'Totale Skyline', dataIndex: 'quantita_skyline' },
              { title: 'Differenza', dataIndex: 'differenza', render: (v) => <Tag color={v < 0 ? 'red' : 'orange'}>{v > 0 ? '+' : ''}{v}</Tag> },
            ]} />
        </>}
      </Card>

      <Modal title="Inizia un nuovo inventario" open={newOpen}
        onCancel={() => { if (!creating) setNewOpen(false); }}
        closable={!creating} maskClosable={!creating}
        onOk={createInventario} confirmLoading={creating} okText="Inizia nuovo inventario"
        cancelText="Annulla" cancelButtonProps={{ disabled: creating }}
        okButtonProps={{ disabled: confirmation !== 'confermo' }}>
        <p>Il nuovo inventario parte vuoto e diventa quello attivo per tutti gli operatori.
          Gli inventari precedenti restano consultabili dal menu a tendina.</p>
        <p>Scrivi <strong>confermo</strong> per procedere.</p>
        <Input aria-label="Conferma nuovo inventario" value={confirmation} disabled={creating}
          onChange={(e) => setConfirmation(e.target.value)} autoComplete="off" />
      </Modal>

      <Modal
        title="Seleziona locazione"
        open={isMapOpen}
        onCancel={() => setIsMapOpen(false)}
        footer={null}
        centered
        width="80%"
        destroyOnClose
      >
        <div className="grid-container">
          <WarehouseMap
            onCellClick={handleShelfSelected}
            highlightedShelves={locazione ? new Set([locazione.split('-').slice(1).join('-')]) : undefined}
          />
        </div>
      </Modal>
    </div>
  );
};

export default FiveInputPage;
