import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import FiveInputPage from './FiveInputPage';

jest.mock('axios', () => ({ get: jest.fn(), post: jest.fn(), put: jest.fn() }));
jest.mock('./map/WarehouseMap', () => () => null);

beforeEach(() => {
  window.matchMedia = jest.fn().mockImplementation(() => ({
    matches: false, addListener: jest.fn(), removeListener: jest.fn(),
    addEventListener: jest.fn(), removeEventListener: jest.fn(),
  }));
});

const INVENTARI = [
  { id: 2, timestamp: '2026-12-16T10:00:00', righe: 0 },
  { id: 1, timestamp: '2025-12-16T10:00:00', righe: 5 },
];

// Answers the inventory list, everything else comes from the test
const mockGet = (handler) => axios.get.mockImplementation((url) => Promise.resolve({
  data: url.endsWith('/inventari') ? { inventari: INVENTARI } : handler(url),
}));

const rowRequests = () => axios.get.mock.calls
  .filter(([url]) => url.endsWith('/inventario')).map(([, config]) => config.params.inventario);

// Renders and waits for the latest inventory to be selected
const renderPage = async () => {
  render(<FiveInputPage />);
  await waitFor(() => expect(rowRequests()).toContain(2));
};

beforeEach(() => {
  localStorage.setItem('wms_operatore', 'Marco');
  mockGet(() => ({ rows: [], total: 0 }));
  axios.post.mockResolvedValue({ data: {} });
});

afterEach(() => jest.clearAllMocks());

test('requires exact typed confirmation before starting a new inventory, then selects it', async () => {
  axios.post.mockResolvedValue({ data: { id: 3 } });
  await renderPage();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Inventario' }));
  fireEvent.click(await screen.findByText('Nuovo inventario'));
  const createButton = screen.getByRole('button', { name: 'Inizia nuovo inventario' });
  expect(createButton).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Conferma nuovo inventario'), { target: { value: 'Confermo' } });
  expect(createButton).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Conferma nuovo inventario'), { target: { value: 'confermo' } });
  expect(createButton).toBeEnabled();
  fireEvent.click(createButton);
  await waitFor(() => expect(axios.post).toHaveBeenCalledWith(expect.stringMatching(/\/inventari$/), {
    confirmation: 'confermo', operatore: 'Marco',
  }));
  await waitFor(() => expect(rowRequests()).toContain(3));
});

test('opens on the latest inventory and warns when an older one is chosen', async () => {
  await renderPage();
  expect(rowRequests()).toEqual([2]);
  expect(screen.queryByText(/che non è l'ultimo/)).not.toBeInTheDocument();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Inventario' }));
  fireEvent.click(await screen.findByTitle('16/12/2025 (5 righe)'));
  await waitFor(() => expect(rowRequests()).toContain(1));
  expect(screen.getByText(/che non è l'ultimo/)).toBeInTheDocument();
});

test('adds the time only to inventories sharing the same date', async () => {
  axios.get.mockImplementation((url) => Promise.resolve({
    data: url.endsWith('/inventari') ? { inventari: [
      { id: 3, timestamp: '2026-12-16T15:30:00', righe: 0 }, ...INVENTARI,
    ] } : { rows: [], total: 0 },
  }));
  render(<FiveInputPage />);
  expect(await screen.findByTitle('16/12/2026 15:30 (0 righe)')).toBeInTheDocument();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Inventario' }));
  expect(await screen.findByTitle('16/12/2026 10:00 (0 righe)')).toBeInTheDocument();
  expect(screen.getByTitle('16/12/2025 (5 righe)')).toBeInTheDocument();
});

test('loads the final differences summary on demand', async () => {
  mockGet((url) => (
    url.endsWith('/differenze') ? {
      timestamp: '2026-10-22T12:00:00', rows: [{
        codice_articolo: 'abc', movimento: '880', locazione: 'A-A-01-1',
        quantita_inventario: 3, quantita_wms: 8, differenza: -5, tipo: 'Quantità diversa',
        totale_inventario: 14, totale_wms: 21,
      }],
    } : { rows: [], total: 0 }
  ));
  await renderPage();
  expect(axios.get).not.toHaveBeenCalledWith(expect.stringContaining('/differenze'), expect.anything());
  fireEvent.click(screen.getByText('Differenze'));
  fireEvent.click(screen.getByRole('button', { name: 'Calcola differenze' }));
  await waitFor(() => expect(screen.getByText('Quantità diversa')).toBeInTheDocument());
  expect(screen.getByText('A-A-01-1')).toBeInTheDocument();
  expect(screen.getByRole('cell', { name: '14' })).toBeInTheDocument();
  expect(screen.getByRole('cell', { name: '21' })).toBeInTheDocument();
  expect(screen.getByText('-5')).toBeInTheDocument();
});

test('compares Skyline article totals without locations or lots', async () => {
  mockGet((url) => (
    url.endsWith('/differenze-skyline') ? {
      timestamp: '2026-10-22T12:00:00', magazzino: 'BAS01',
      rows: [{ codice_articolo: 'abc', movimento: '880', quantita_inventario: 3,
        quantita_skyline: 8, differenza: -5 }],
    } : { rows: [], total: 0 }
  ));
  await renderPage();
  fireEvent.click(screen.getByText('Differenze'));
  fireEvent.click(screen.getByRole('button', { name: 'Confronta Skyline' }));
  await waitFor(() => expect(screen.getByText('Totale Skyline')).toBeInTheDocument());
  expect(screen.queryByText('Movimento / Lotto')).not.toBeInTheDocument();
  expect(axios.get).toHaveBeenCalledWith(expect.stringContaining('/differenze-skyline'), { params: { inventario: 2 } });
});

test('shows stock for the scanned article, movement and location', async () => {
  mockGet((url) => (
    url.endsWith('/stock') ? { quantita: 17 } : { rows: [], total: 0 }
  ));
  await renderPage();
  fireEvent.change(screen.getByPlaceholderText('Codice o etichetta'), {
    target: { value: '0AC618MC,2026,CA,063' },
  });
  fireEvent.change(screen.getByPlaceholderText('A-C-01-1'), {
    target: { value: 'A-C-01-1' },
  });
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('WMS: 17'), { timeout: 10000 });
  expect(axios.get).toHaveBeenCalledWith(expect.stringContaining('/inventario/stock'), {
    params: { codice_articolo: '0AC618MC', movimento: '2026/CA/63', locazione: 'A-C-01-1' },
  });
  fireEvent.change(screen.getByPlaceholderText('A-C-01-1'), { target: { value: '' } });
  expect(screen.getByRole('status')).toHaveTextContent('WMS: —');
});

test.each([
  ['1000228ASXPOSAR10,40,880', '1000228ASXPOSAR10', '880'],
  ['0AC618MC,2026,CA,063', '0AC618MC', '2026/CA/63'],
])('scans %s from the article field and submits on quantity Enter', async (label, article, movement) => {
  await renderPage();
  const locationInput = screen.getByPlaceholderText('A-C-01-1');
  expect(locationInput).toHaveFocus();
  fireEvent.change(locationInput, { target: { value: 'A-C-01-1' } });
  fireEvent.keyDown(locationInput, { key: 'Enter' });
  const articleInput = screen.getByPlaceholderText('Codice o etichetta');
  expect(articleInput).toHaveFocus();
  fireEvent.change(articleInput, { target: { value: label } });
  fireEvent.keyDown(articleInput, { key: 'Enter' });
  expect(articleInput).toHaveValue(article);
  expect(screen.getByPlaceholderText('83754 o 2026/CA/48')).toHaveValue(movement);
  const quantityInput = screen.getByPlaceholderText('Quantità');
  expect(quantityInput).toHaveFocus();
  fireEvent.change(quantityInput, { target: { value: '5' } });
  fireEvent.keyDown(quantityInput, { key: 'Enter' });
  await waitFor(() => expect(axios.post).toHaveBeenCalledWith(expect.any(String), {
    inventario: 2, codice_articolo: article, movimento: movement, locazione: 'A-C-01-1', quantita: '5', operatore: 'Marco',
  }));
  await waitFor(() => expect(articleInput).toHaveValue(''));
  expect(articleInput).toHaveFocus();
  expect(locationInput).toHaveValue('A-C-01-1');
  expect(quantityInput).toHaveValue('');
  expect(screen.getByPlaceholderText('83754 o 2026/CA/48')).toHaveValue('');
});

test.each([
  ['1000228ASXPOSAR10,40,880', '1000228ASXPOSAR10', '880'],
  ['0AC618MC,2026,CA,063', '0AC618MC', '2026/CA/63'],
])('preserves movement when submitting %s without scanner Enter', async (label, article, movement) => {
  await renderPage();
  fireEvent.change(screen.getByPlaceholderText('Codice o etichetta'), { target: { value: label } });
  fireEvent.change(screen.getByPlaceholderText('A-C-01-1'), { target: { value: 'A-C-01-1' } });
  fireEvent.change(screen.getByPlaceholderText('Quantità'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aggiungi riga' }));
  await waitFor(() => expect(axios.post).toHaveBeenCalledWith(expect.any(String), {
    inventario: 2, codice_articolo: article, movimento: movement, locazione: 'A-C-01-1', quantita: '5', operatore: 'Marco',
  }));
});

const LOCAZIONI = [
  { locazione: 'A-C-01-1', attesi: 2, attesi_contati: 1, righe: 1, completata: false },
  { locazione: 'A-C-02-1', attesi: 1, attesi_contati: 0, righe: 0 },
  { locazione: 'A-C-03-1', attesi: 0, attesi_contati: 0, righe: 0, completata: true },
];
const CONTA = { id: 9, codice_articolo: 'DONE', movimento: '880', quantita: 10, ip_address: '172.16.16.72', timestamp: '2026-12-16T14:20:00' };
const mockShelves = () => mockGet((url) => {
  if (url.endsWith('/locazioni')) return { locazioni: LOCAZIONI };
  if (url.endsWith('/locazione')) {
    return { conte: [CONTA], attesi: [
      { codice_articolo: 'DONE', movimento: '880', quantita_wms: 10, descrizione: 'x' },
      { codice_articolo: 'TODO', movimento: null, quantita_wms: 4, descrizione: 'y' },
    ] };
  }
  return { rows: [{ id: 9, codice_articolo: 'RIGA', locazione: 'A-C-01-1', quantita: 10, timestamp: '2026-12-16 14:20:00' }], total: 1 };
});
const fill = (placeholder, value) => {
  const input = screen.getByPlaceholderText(placeholder);
  fireEvent.change(input, { target: { value } });
  return input;
};
const conflict = (data) => Object.assign(new Error('409'), { response: { status: 409, data } });

test('lists the shelf, fills the form from it and warns about what was already counted', async () => {
  mockShelves();
  await renderPage();
  expect(await screen.findByText('1 di 3')).toBeInTheDocument();
  fill('A-C-01-1', 'A-C-01-1');
  fireEvent.click(await screen.findByText('TODO', {}, { timeout: 10000 }));
  expect(screen.getByText('1 articolo contato')).toBeInTheDocument();
  expect(screen.getByPlaceholderText('Codice o etichetta')).toHaveValue('TODO');
  expect(screen.getByPlaceholderText('Quantità')).toHaveFocus();
  expect(screen.queryByText(/^Già contato/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('DONE'));
  expect(screen.getByText(/^Già contato: 10, da 172.16.16.72/)).toBeInTheDocument();
});

test('completes a shelf only after confirming the WMS items that were not found', async () => {
  mockShelves();
  axios.post.mockResolvedValue({ data: { success: true } });
  await renderPage();
  const location = fill('A-C-01-1', 'A-C-01-1');
  fireEvent.click(await screen.findByText('Scaffale completato', {}, { timeout: 10000 }));
  const confirm = await screen.findByText('Non ci sono, completa', {}, { timeout: 10000 });
  expect(screen.getByText('TODO (WMS: 4)', { normalizer: (t) => t.replace(/\s+/g, ' ').trim() })).toBeInTheDocument();
  expect(axios.post).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await waitFor(() => expect(axios.post).toHaveBeenCalledWith(expect.stringMatching(/\/locazione\/completata$/), {
    inventario: 2, locazione: 'A-C-01-1', completata: true, operatore: 'Marco',
  }), { timeout: 10000 });
  await waitFor(() => expect(location).toHaveValue(''));
  expect(location).toHaveFocus();
});

test('a shelf scanned in the article field changes the location', async () => {
  mockShelves();
  await renderPage();
  await screen.findByText('1 di 3');
  const article = fill('Codice o etichetta', 'c-02-1');
  article.focus();
  fireEvent.keyDown(article, { key: 'Enter' });
  expect(screen.getByPlaceholderText('A-C-01-1')).toHaveValue('A-C-02-1');
  expect(article).toHaveValue('');
  expect(article).toHaveFocus();
  fill('Codice o etichetta', 'A-Z-09-1');
  fireEvent.keyDown(article, { key: 'Enter' });
  expect(screen.getByPlaceholderText('A-C-01-1')).toHaveValue('A-C-02-1');
});

test('asks before forcing an unknown article and a second count', async () => {
  axios.post
    .mockRejectedValueOnce(conflict({ codice: 'articolo_sconosciuto', error: 'Articolo NUOVO non presente in anagrafica' }))
    .mockRejectedValueOnce(conflict({ codice: 'gia_contato', error: 'Già contato', conte: [CONTA] }))
    .mockResolvedValueOnce({ data: {} });
  await renderPage();
  fill('A-C-01-1', 'A-C-01-1');
  const article = fill('Codice o etichetta', 'NUOVO');
  fireEvent.keyDown(fill('Quantità', '5'), { key: 'Enter' });
  await screen.findByText('Articolo non in anagrafica');
  expect(axios.post).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Forza inserimento' }));
  await screen.findByText('Articolo già contato', {}, { timeout: 10000 });
  expect(screen.getByText('15')).toBeInTheDocument();
  const buttons = screen.getAllByRole('button', { name: 'Forza inserimento' });
  fireEvent.click(buttons[buttons.length - 1]);
  await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(3), { timeout: 10000 });
  expect(axios.post.mock.calls[2][1].forza).toEqual(['articolo_sconosciuto', 'gia_contato']);
  await waitFor(() => expect(article).toHaveValue(''));
  expect(article).toHaveFocus();
});

test('cancelling the confirmation saves nothing and keeps the form', async () => {
  axios.post.mockRejectedValueOnce(conflict({ codice: 'gia_contato', error: 'Già contato', conte: [CONTA] }));
  await renderPage();
  fill('A-C-01-1', 'A-C-01-1');
  const article = fill('Codice o etichetta', 'DONE');
  const quantity = fill('Quantità', '5');
  fireEvent.keyDown(quantity, { key: 'Enter' });
  await screen.findByText('Articolo già contato');
  fireEvent.click(screen.getByRole('button', { name: 'Annulla' }));
  await waitFor(() => expect(quantity).toHaveFocus(), { timeout: 10000 });
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(article).toHaveValue('DONE');
});

test('asks the name once per device and remembers it', async () => {
  localStorage.removeItem('wms_operatore');
  const { unmount } = render(<FiveInputPage />);
  const input = await screen.findByLabelText('Nome operatore');
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
  fireEvent.keyUp(input, { key: 'Enter', keyCode: 13 });
  expect(localStorage.getItem('wms_operatore')).toBeNull();
  fireEvent.change(input, { target: { value: ' Anna  Bianchi ' } });
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
  expect(await screen.findByText('Anna Bianchi')).toBeInTheDocument();
  expect(localStorage.getItem('wms_operatore')).toBe('Anna Bianchi');
  unmount();
  await renderPage();
  expect(screen.queryByLabelText('Nome operatore')).not.toBeInTheDocument();
  expect(screen.getByText('Anna Bianchi')).toBeInTheDocument();
});

test('corrects the quantity of a saved row', async () => {
  mockShelves();
  axios.put.mockResolvedValue({ data: { success: true } });
  await renderPage();
  fireEvent.click(await screen.findByText('Righe inserite (1)'));
  fireEvent.click(await screen.findByRole('button', { name: 'Modifica quantità' }, { timeout: 10000 }));
  const input = screen.getByLabelText('Nuova quantità');
  fireEvent.change(input, { target: { value: '12' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(axios.put).toHaveBeenCalledWith(expect.stringMatching(/\/inventario\/9$/), { quantita: '12', operatore: 'Marco' }));
  await waitFor(() => expect(screen.queryByLabelText('Nuova quantità')).not.toBeInTheDocument());
});

test('Enter moves from a typed article to movement and then quantity', async () => {
  await renderPage();
  const articleInput = screen.getByPlaceholderText('Codice o etichetta');
  fireEvent.change(articleInput, { target: { value: '0AC618MC' } });
  fireEvent.keyDown(articleInput, { key: 'Enter' });
  const movementInput = screen.getByPlaceholderText('83754 o 2026/CA/48');
  expect(movementInput).toHaveFocus();
  fireEvent.keyDown(movementInput, { key: 'Enter' });
  expect(screen.getByPlaceholderText('Quantità')).toHaveFocus();
});
