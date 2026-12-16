import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { Input, Table, Button, Card, Modal, Tabs, message, Tooltip, Space, Popconfirm, Tag, Select, Alert, Progress } from 'antd';
import { CheckCircleFilled, CloseCircleOutlined, EditOutlined, DeleteOutlined, DownloadOutlined, EnvironmentOutlined, PlusOutlined, ReloadOutlined, UserOutlined } from '@ant-design/icons';
import axios from 'axios';
import * as XLSX from 'xlsx';
import './FiveInputPage.css';
import WarehouseMap from './map/WarehouseMap';
import { isEtichetta, normalizzaLocazione, normalizzaMovimento, parseEtichetta } from './barcode';

const API = `${process.env.REACT_APP_API_URL}/api/inventario`;
const API_INVENTARI = `${process.env.REACT_APP_API_URL}/api/inventari`;
const REFRESH_MS = 5000;
const PROGRESS_REFRESH_MS = 15000;
const OPERATORE_KEY = 'wms_operatore'; // name remembered on this device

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
const ora = (timestamp) => new Date(timestamp).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const somma = (conte) => conte.reduce((tot, conta) => tot + conta.quantita, 0);
const chiave = (articolo, movimento) => JSON.stringify([String(articolo || '').toUpperCase(), normalizzaMovimento(movimento)]);
const chi = (record) => record.operatore || record.ip_address || '?';
const elencoConte = (conte) => conte.map((c) => `${c.quantita}, da ${chi(c)} il ${ora(c.timestamp)}`).join('; ');

// Resolves once the modal is fully closed, because
// closing gives the focus back to the last field. Cancel has the focus: the Enter of a stray scan must not force.
const chiediConferma = (config) => new Promise((resolve) => {
  let confermato = false;
  Modal.confirm({
    ...config,
    okButtonProps: { danger: true },
    cancelText: 'Annulla',
    autoFocusButton: 'cancel',
    onOk: () => { confermato = true; },
    afterClose: () => resolve(confermato),
  });
});

const chiediForzatura = ({ codice, error, conte = [] }, quantita) => {
  const giaContato = codice === 'gia_contato';
  return chiediConferma({
    title: giaContato ? 'Articolo già contato' : 'Articolo non in anagrafica',
    content: giaContato ? (
      <>
        <p>{error}:</p>
        <ul>{conte.map((c) => <li key={c.id}>{elencoConte([c])}</li>)}</ul>
        <p>Se forzi, le quantità si sommano: il totale diventa <strong>{somma(conte) + Number(quantita)}</strong>.
          Per correggere un conteggio, annulla e modifica la riga nell'elenco.</p>
      </>
    ) : <p>{error}. Controlla il codice: vuoi inserirlo comunque?</p>,
    okText: 'Forza inserimento',
  });
};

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
  const [tab, setTab] = useState('conta');
  const [selectOpen, setSelectOpen] = useState(false);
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
  const [locazioni, setLocazioni] = useState([]);
  const [shelf, setShelf] = useState(null);
  const [dataVersion, setDataVersion] = useState(0); // bumped when a count changes: refreshes shelf and progress
  const [editing, setEditing] = useState(null); // { id, quantita } of the row being corrected
  const [updating, setUpdating] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [operatore, setOperatore] = useState(() => localStorage.getItem(OPERATORE_KEY) || '');
  const [operatoreOpen, setOperatoreOpen] = useState(!operatore);
  const [nome, setNome] = useState('');

  const nomeRef = useRef(null);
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
    if (!operatoreOpen) locazioneRef.current?.focus();
    // Only on opening: closing the name modal moves the focus by itself
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const salvaOperatore = () => {
    const pulito = nome.trim().replace(/\s+/g, ' ');
    if (!pulito) return;
    localStorage.setItem(OPERATORE_KEY, pulito);
    setOperatore(pulito);
    setOperatoreOpen(false);
  };

  // Rows saved before names existed are recognised by IP
  const isMine = (record) => (record.operatore
    ? record.operatore.toLowerCase() === operatore.toLowerCase() : record.is_mine);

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
    setLocazioni([]);
    setShelf(null);
    setEditing(null);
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

  // Progress of every location, also used by the map and to recognise a scanned shelf
  useEffect(() => {
    if (inventarioId === null) return undefined;
    let active = true;
    const fetchLocazioni = async () => {
      try {
        const response = await axios.get(`${API}/locazioni`, { params: { inventario: inventarioId } });
        if (active) setLocazioni(response.data.locazioni || []);
      } catch (error) {
        console.error('Error fetching inventory progress:', error);
      }
    };
    fetchLocazioni();
    const timer = setInterval(fetchLocazioni, PROGRESS_REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [inventarioId, dataVersion]);

  // Contents of the selected shelf: what WMS expects and what was already counted
  const locazioneValida = normalizzaLocazione(locazione);
  useEffect(() => {
    if (inventarioId === null || !locazioneValida) return undefined;
    let active = true;
    const fetchShelf = async () => {
      try {
        const response = await axios.get(`${API}/locazione`, {
          params: { inventario: inventarioId, locazione: locazioneValida },
        });
        if (active) setShelf({ locazione: locazioneValida, attesi: response.data.attesi || [], conte: response.data.conte || [], completata: response.data.completata });
      } catch (error) {
        console.error('Error fetching shelf contents:', error);
      }
    };
    const timer = setTimeout(fetchShelf, 300);
    const refresh = setInterval(fetchShelf, REFRESH_MS);
    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(refresh);
    };
  }, [inventarioId, locazioneValida, dataVersion]);

  // Ignore the contents of the previous shelf while the new ones are loading
  const currentShelf = shelf && shelf.locazione === locazioneValida ? shelf : null;

  // One row per article and movement: still to count first, then counted (also items WMS doesn't have here)
  const shelfRows = useMemo(() => {
    if (!currentShelf) return [];
    const items = new Map(currentShelf.attesi.map((item) => [
      chiave(item.codice_articolo, item.movimento), { ...item, conte: [] },
    ]));
    currentShelf.conte.forEach((conta) => {
      const key = chiave(conta.codice_articolo, conta.movimento);
      if (!items.has(key)) {
        items.set(key, { codice_articolo: conta.codice_articolo, movimento: conta.movimento, quantita_wms: 0, conte: [] });
      }
      items.get(key).conte.push(conta);
    });
    return [...items.entries()]
      .map(([key, item]) => ({ ...item, key }))
      .sort((a, b) => Number(a.conte.length > 0) - Number(b.conte.length > 0));
  }, [currentShelf]);

  const giaContati = stockArticle
    ? shelfRows.find((item) => item.key === chiave(stockArticle, stockMovement))?.conte || []
    : [];

  const statoLocazioni = useMemo(() => new Map(locazioni.map((loc) => [loc.locazione, loc])), [locazioni]);
  // Progress = shelves the operators declared finished, out of every shelf: WMS stock may be wrong
  const completate = locazioni.filter((loc) => loc.completata).length;
  const iniziate = locazioni.filter((loc) => !loc.completata && loc.righe > 0).length;

  const mapStatus = useCallback((shelfId) => {
    const loc = statoLocazioni.get(`A-${shelfId}`);
    if (!loc) return 'inv-empty';
    if (loc.completata) return 'inv-counted';
    return loc.righe ? 'inv-partial' : 'inv-todo';
  }, [statoLocazioni]);

  const mapTooltip = useCallback((shelfId) => {
    const loc = statoLocazioni.get(`A-${shelfId}`);
    return loc ? `${loc.locazione}: ${loc.completata ? 'completata, ' : ''}${loc.righe} articoli contati (WMS ne prevede ${loc.attesi})` : `A-${shelfId}`;
  }, [statoLocazioni]);

  // Same Set while the location doesn't change: a new one would bring the map back to its page
  const highlightedShelves = useMemo(
    () => (locazioneValida ? new Set([locazioneValida.split('-').slice(1).join('-')]) : undefined),
    [locazioneValida],
  );

  const setCompletata = async (completata) => {
    if (completing) return;
    const mancanti = shelfRows.filter((item) => !item.conte.length);
    if (completata && mancanti.length > 0) {
      const confermato = await chiediConferma({
        title: `Completare ${locazioneValida}?`,
        content: (
          <>
            <p>Il WMS prevede qui altri {mancanti.length} articoli non contati. Se non ci sono davvero, conferma:
              risulteranno mancanti nelle differenze.</p>
            <ul>{mancanti.slice(0, 10).map((item) => (
              <li key={item.key}>{item.codice_articolo} {item.movimento || ''} (WMS: {item.quantita_wms})</li>
            ))}</ul>
            {mancanti.length > 10 && <p>… e altri {mancanti.length - 10}</p>}
          </>
        ),
        okText: 'Non ci sono, completa',
      });
      if (!confermato) return;
    }
    setCompleting(true);
    try {
      await axios.post(`${API}/locazione/completata`, { inventario: inventarioId, locazione: locazioneValida, completata, operatore });
      setDataVersion((version) => version + 1);
      if (completata) {
        message.success(`Scaffale ${locazioneValida} completato`);
        clearLocazione();
      }
    } catch (error) {
      console.error('Error completing shelf:', error);
      message.error(error.response?.data?.error || 'Errore durante il salvataggio dello scaffale');
    } finally {
      setCompleting(false);
    }
  };

  const selectShelfItem = (item) => {
    setArticolo(item.codice_articolo);
    setMovimento(item.movimento || '');
    quantitaRef.current?.focus();
  };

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
    // A shelf barcode scanned here changes the location: ready for the next article
    const scaffale = normalizzaLocazione(articolo);
    if (scaffale) {
      setArticolo('');
      if (locazioni.length && !statoLocazioni.has(scaffale)) {
        message.error(`Locazione ${scaffale} non presente in magazzino`);
        return;
      }
      setLocazione(scaffale);
      setMovimento('');
      message.info(`Locazione ${scaffale}`);
      return;
    }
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
      const riga = {
        inventario: inventarioId,
        codice_articolo: scannedLabel?.articolo || articolo,
        movimento: scannedLabel?.movimento || movimento,
        locazione,
        quantita,
        operatore,
      };
      const forza = [];
      let response = null;
      while (!response) {
        try {
          response = await axios.post(API, forza.length ? { ...riga, forza: [...forza] } : riga);
        } catch (error) {
          const richiesta = error.response?.status === 409 ? error.response.data : null;
          if (!richiesta?.codice || forza.includes(richiesta.codice)) throw error;
          if (!(await chiediForzatura(richiesta, quantita))) {
            (richiesta.codice === 'gia_contato' ? quantitaRef : articoloRef).current?.focus({ cursor: 'all' });
            return;
          }
          forza.push(richiesta.codice);
        }
      }
      setDataVersion((version) => version + 1);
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
    setTab('conta');
    setTimeout(() => (articolo.trim() ? quantitaRef : articoloRef).current?.focus(), 0);
  };

  const handleDelete = async (id) => {
    try {
      await axios.delete(`${API}/${id}`, { params: { operatore } });
      message.success('Riga eliminata');
      setDataVersion((version) => version + 1);
      fetchRows(false);
    } catch (error) {
      console.error('Error deleting inventory row:', error);
      message.error(error.response?.data?.error || 'Errore durante l\'eliminazione della riga');
    }
  };

  const handleUpdate = async () => {
    if (!editing || updating) return;
    if (!Number(editing.quantita)) {
      message.error('Quantità non valida');
      return;
    }
    setUpdating(true);
    try {
      await axios.put(`${API}/${editing.id}`, { quantita: editing.quantita, operatore });
      message.success('Quantità modificata');
      setEditing(null);
      setDataVersion((version) => version + 1);
      fetchRows(false);
    } catch (error) {
      console.error('Error updating inventory row:', error);
      message.error(error.response?.data?.error || 'Errore durante la modifica della riga');
    } finally {
      setUpdating(false);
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
      const { id } = (await axios.post(API_INVENTARI, { confirmation, operatore })).data;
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
        OPERATORE: row.operatore || '',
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
      responsive: ['md'],
      render: (value) => (value ? new Date(value.replace(' ', 'T')).toLocaleString('it-IT') : '-'),
    },
    {
      title: 'Articolo',
      dataIndex: 'codice_articolo',
      key: 'codice_articolo',
      render: (value, record) => (
        <>
          <strong>{value}</strong>
          <div className="inventario-solo-mobile inventario-nota">{record.locazione}{record.movimento && ` · ${record.movimento}`}</div>
        </>
      ),
    },
    { title: 'Descrizione', dataIndex: 'descrizione', key: 'descrizione', ellipsis: true, responsive: ['lg'] },
    { title: 'Movimento', dataIndex: 'movimento', key: 'movimento', responsive: ['md'], render: (value) => value || '-' },
    { title: 'Locazione', dataIndex: 'locazione', key: 'locazione', responsive: ['md'] },
    {
      title: 'Quantità',
      dataIndex: 'quantita',
      key: 'quantita',
      render: (value, record) => (editing?.id === record.id ? (
        <Space.Compact>
          <Input
            size="small"
            autoFocus
            aria-label="Nuova quantità"
            inputMode="numeric"
            style={{ width: 80 }}
            value={editing.quantita}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setEditing({ id: record.id, quantita: e.target.value.replace(/[^\d]/g, '') })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleUpdate();
              if (e.key === 'Escape') setEditing(null);
            }}
          />
          <Button size="small" type="primary" loading={updating} onClick={handleUpdate}>Salva</Button>
          <Button size="small" disabled={updating} onClick={() => setEditing(null)}>Annulla</Button>
        </Space.Compact>
      ) : (
        <>
          {value}
          <Button type="text" size="small" icon={<EditOutlined />} aria-label="Modifica quantità"
            onClick={() => setEditing({ id: record.id, quantita: String(value) })} />
        </>
      )),
    },
    {
      title: 'Inserito da',
      dataIndex: 'ip_address',
      key: 'ip_address',
      render: (ip, record) => (
        <Tooltip title={ip}>
          {isMine(record) ? <Tag color="blue">{chi(record)} (TU)</Tag> : <span>{chi(record)}</span>}
        </Tooltip>
      ),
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

  const articoliContati = shelfRows.filter((item) => item.conte.length).length;

  const contaTab = (
    <div className="inventario-conta">
      <div className="inventario-form">
        <label className="inventario-campo">
          <span>Locazione</span>
          <Space.Compact block>
            <Input
              ref={locazioneRef}
              size="large"
              value={locazione}
              onChange={(e) => setLocazione(e.target.value.toUpperCase())}
              onKeyDown={(e) => focusNext(e, articoloRef)}
              placeholder="A-C-01-1"
            />
            <Button size="large" icon={<EnvironmentOutlined />} aria-label="Seleziona dalla mappa" title="Seleziona dalla mappa"
              onClick={() => setIsMapOpen(true)} />
            <Button size="large" icon={<CloseCircleOutlined />} aria-label="Pulisci locazione" title="Pulisci locazione"
              onClick={clearLocazione} disabled={!locazione} />
          </Space.Compact>
        </label>
        <label className="inventario-campo">
          <span>Codice articolo</span>
          <Input
            ref={articoloRef}
            size="large"
            value={articolo}
            onChange={(e) => setArticolo(e.target.value)}
            onKeyDown={handleArticoloKeyDown}
            placeholder="Codice o etichetta"
          />
        </label>
        <div className="inventario-campi-riga">
          <label className="inventario-campo">
            <span>Movimento</span>
            <Input
              ref={movimentoRef}
              size="large"
              value={movimento}
              onChange={(e) => setMovimento(e.target.value)}
              onKeyDown={(e) => focusNext(e, quantitaRef)}
              placeholder="83754 o 2026/CA/48"
            />
          </label>
          <label className="inventario-campo">
            <span>Quantità</span>
            <Input
              ref={quantitaRef}
              size="large"
              value={quantita}
              onChange={(e) => setQuantita(e.target.value.replace(/[^\d]/g, ''))}
              onKeyDown={handleQuantitaKeyDown}
              placeholder="Quantità"
              inputMode="numeric"
            />
          </label>
        </div>
        <div className="inventario-giacenza">
          <Tooltip title="Giacenza WMS per articolo, movimento e locazione selezionati. Movimento vuoto: solo pacchi senza movimento.">
            <span role="status">
              WMS: {stockLoading ? '…' : stockError ? 'non disponibile' : stock == null ? '—' : stock}
            </span>
          </Tooltip>
        </div>
        {giaContati.length > 0 && (
          <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={`Già contato: ${elencoConte(giaContati)}`} />
        )}
        <Button type="primary" size="large" block onClick={handleSubmit} loading={saving}>Aggiungi riga</Button>
      </div>

      <div className="inventario-scaffale">
        {currentShelf ? (
          <>
            <div className="inventario-scaffale-testa">
              <div>
                <div className="inventario-scaffale-nome">Scaffale {locazioneValida}</div>
                <div className="inventario-nota">
                  {currentShelf.completata
                    ? `Completato da ${chi(currentShelf.completata)} il ${ora(currentShelf.completata.timestamp)}`
                    : `${articoliContati} ${articoliContati === 1 ? 'articolo contato' : 'articoli contati'}`}
                </div>
              </div>
              {currentShelf.completata
                ? <Button onClick={() => setCompletata(false)} loading={completing}>Riapri scaffale</Button>
                : (
                  <Button className="inventario-completa" icon={<CheckCircleFilled />} loading={completing}
                    onClick={() => setCompletata(true)}>Scaffale completato</Button>
                )}
            </div>
            <div className="inventario-scaffale-info">
              Elenco dal WMS, può essere sbagliato: conta tutto quello che trovi. Tocca un articolo per compilarlo.
            </div>
            <div className="inventario-articoli">
              {shelfRows.length === 0 && (
                <div className="inventario-vuoto">Il WMS non prevede articoli qui. Se è vuoto, segnalo come completato.</div>
              )}
              {shelfRows.map((item) => {
                const contato = item.conte.length > 0;
                return (
                  <button type="button" key={item.key} onClick={() => selectShelfItem(item)}
                    className={`inventario-articolo ${contato ? 'contato' : ''}`}>
                    <span className="inventario-articolo-stato">{contato && <CheckCircleFilled aria-label="Contato" />}</span>
                    <span className="inventario-articolo-testo">
                      <span className="inventario-articolo-codice">
                        <strong>{item.codice_articolo}</strong>
                        {item.movimento && <span className="inventario-nota">{item.movimento}</span>}
                      </span>
                      <span className="inventario-articolo-descrizione">{item.descrizione}</span>
                    </span>
                    <span className="inventario-articolo-qta">
                      {contato && (
                        <strong className={somma(item.conte) === item.quantita_wms ? 'uguale' : 'diversa'}>{somma(item.conte)}</strong>
                      )}
                      <span className="inventario-nota">{`WMS ${item.quantita_wms}`}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <div className="inventario-vuoto">
            {locazioneValida ? 'Caricamento scaffale…' : 'Scansiona o scrivi una locazione per vedere cosa dovrebbe esserci.'}
          </div>
        )}
      </div>
    </div>
  );

  const righeTab = (
    <>
      <div className="inventario-barra">
        <Input.Search
          placeholder="Cerca articolo, movimento, locazione, operatore"
          allowClear
          onSearch={(value) => {
            setSearchText(value);
            setCurrentPage(1);
          }}
        />
        <Button icon={<ReloadOutlined />} aria-label="Aggiorna" title="Aggiorna" onClick={() => fetchRows(true)} />
        <Button icon={<DownloadOutlined />} onClick={exportExcel} disabled={inventarioId === null} loading={exporting}>
          Esporta Excel
        </Button>
      </div>
      <Table
        columns={columns}
        dataSource={rows}
        rowKey="id"
        size="small"
        scroll={{ x: true }}
        loading={loading}
        rowClassName={(record) => (isMine(record) ? 'inventory-row-mine' : '')}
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
    </>
  );

  const differenzeTab = (
    <>
      <Card title="Differenze inventario / WMS" size="small"
        extra={<Button onClick={compareInventory} disabled={inventarioId === null} loading={comparing}>Calcola differenze</Button>}>
        <p className="inventario-nota">Per articolo, movimento e locazione: prima quello che è stato contato, poi le altre
          locazioni degli stessi articoli, infine gli articoli mai contati. Differenza = inventario − WMS.</p>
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

      <Card title="Differenze totali inventario / Skyline" size="small" style={{ marginTop: 16 }}
        extra={<Button onClick={() => compareSkyline()} disabled={inventarioId === null} loading={skylineLoading}>Confronta Skyline</Button>}>
        <p className="inventario-nota">Totale per articolo, senza locazioni né movimenti. Differenza = inventario − Skyline.</p>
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
    </>
  );

  const cambiaTab = (key) => {
    setTab(key);
    // The pane has to be visible before it can take the focus
    if (key === 'conta') setTimeout(() => (locazione.trim() ? articoloRef : locazioneRef).current?.focus(), 0);
  };

  return (
    <div className="five-input-page">
      <header className="inventario-testa">
        <h1>Inventario</h1>
        <Select
          aria-label="Inventario"
          className="inventario-scelta"
          value={inventarioId}
          onChange={selectInventario}
          loading={inventarioId === null}
          placeholder="Seleziona inventario"
          open={selectOpen}
          onDropdownVisibleChange={setSelectOpen}
          options={inventari.map((inv) => ({
            value: inv.id,
            label: `${nomeInventario(inv.id, inventari)} (${inv.righe} righe)`,
          }))}
          dropdownRender={(menu) => (
            <>
              {menu}
              <Button type="text" block icon={<PlusOutlined />}
                onClick={() => { setSelectOpen(false); setConfirmation(''); setNewOpen(true); }}>
                Nuovo inventario
              </Button>
            </>
          )}
        />
        {locazioni.length > 0 && (
          <button type="button" className="inventario-avanzamento" title="Apri la mappa avanzamento" onClick={() => setIsMapOpen(true)}>
            <span><strong>{completate} di {locazioni.length}</strong> scaffali{iniziate > 0 && `, ${iniziate} in corso`}</span>
            <Progress percent={(completate / locazioni.length) * 100} showInfo={false} size="small" strokeColor="#52c41a" />
            <EnvironmentOutlined />
          </button>
        )}
        {operatore && (
          <Button type="text" icon={<UserOutlined />} title="Cambia operatore"
            onClick={() => { setNome(''); setOperatoreOpen(true); }}>{operatore}</Button>
        )}
      </header>

      {isOldInventario && (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }}
          message={`Stai lavorando sull'inventario del ${nomeInventario(inventarioId, inventari)}, che non è l'ultimo. I confronti usano le giacenze attuali.`} />
      )}

      <Tabs
        activeKey={tab}
        onChange={cambiaTab}
        items={[
          { key: 'conta', label: 'Conta', children: contaTab, forceRender: true },
          { key: 'righe', label: `Righe inserite (${total})`, children: righeTab },
          { key: 'differenze', label: 'Differenze', children: differenzeTab },
        ]}
      />

      {/* Mandatory the first time on a device, then only from "Cambia" */}
      <Modal title="Chi sei?" open={operatoreOpen} onOk={salvaOperatore} onCancel={() => setOperatoreOpen(false)}
        okText="Conferma" cancelText="Annulla" okButtonProps={{ disabled: !nome.trim() }}
        cancelButtonProps={operatore ? undefined : { style: { display: 'none' } }}
        closable={Boolean(operatore)} maskClosable={false} keyboard={Boolean(operatore)}
        afterOpenChange={(open) => (open ? nomeRef : locazioneRef).current?.focus()}>
        <p>Il nome appare accanto alle tue righe e viene ricordato su questo dispositivo.</p>
        <Input ref={nomeRef} aria-label="Nome operatore" placeholder="Nome e cognome" maxLength={30} value={nome}
          onChange={(e) => setNome(e.target.value)} onPressEnter={salvaOperatore} autoComplete="off" />
      </Modal>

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
        width="min(1200px, 96vw)"
        destroyOnClose
      >
        <Space wrap className="inventario-legenda" style={{ marginBottom: 8 }}>
          <Tag color="#ffa39e">Da contare</Tag>
          <Tag color="#ffd666">In corso</Tag>
          <Tag color="#95de64">Completato</Tag>
          <Tag>Non presente in magazzino</Tag>
          <Tag className="selezionato">Selezionato</Tag>
        </Space>
        <div className="grid-container inventory-map">
          <WarehouseMap
            onCellClick={handleShelfSelected}
            getShelfStatus={mapStatus}
            tooltipContent={mapTooltip}
            highlightedShelves={highlightedShelves}
          />
        </div>
      </Modal>
    </div>
  );
};

export default FiveInputPage;
