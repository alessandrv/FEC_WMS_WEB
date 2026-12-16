"""Exercise comparison SQL and new inventory confirmation without connecting to the live database."""
import ast
import sqlite3
import unittest
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock


class InventoryComparisonTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        for table in ('wms_items', 'wms_inventario'):
            self.db.execute(f'CREATE TABLE {table} (id_art TEXT, id_mov TEXT, area TEXT, scaffale TEXT, colonna TEXT, piano TEXT, qta INTEGER, id_inventario INTEGER)')
        self.db.execute('CREATE TABLE wms_inventari (id INTEGER, ins_ts TEXT)')
        self.db.execute('INSERT INTO wms_inventari VALUES (1, NULL)')
        self.db.execute('CREATE TABLE mag_giacenza (cod_articolo TEXT, rif_lotto TEXT, cod_magazzino TEXT, giacenza_gest NUMERIC)')
        source = ast.parse(Path(__file__).with_name('backend.py').read_text(encoding='utf-8'))
        functions = [n for n in source.body if isinstance(n, ast.FunctionDef)
                     and n.name in ('get_inventario_differenze', 'create_inventario', 'get_inventari', 'trova_inventario', 'add_inventario', 'update_inventario', 'conta_json', 'pulisci_operatore',
                                    'get_inventario_locazioni', 'set_inventario_locazione_completata', 'get_inventario_locazione', 'parse_locazione', 'articolo_da_barcode', 'get_inventario_differenze_skyline', 'normalizza_movimento', '_normalize_value')]
        for node in functions:
            node.decorator_list = []
        self.env = {
            'jsonify': lambda data: data, 'datetime': datetime,
            'connect_to_db': self.connect, 'pyodbc': SimpleNamespace(Error=sqlite3.Error),
            'Decimal': Decimal, 'MAGAZZINO_PRINCIPALE': 'BAS01', 'MAP_AREA': 'A',
            'request': SimpleNamespace(args={}),
            '_DOCUMENTO_RE': __import__('re').compile(r'(?:^|[,\s])(\d{4})\s*[,/-]\s*([A-Z]{1,3})\s*[,/-]\s*(\d+)\s*$'),
        }
        exec(compile(ast.Module(body=functions, type_ignores=[]), 'inventory_routes', 'exec'), self.env)

    def connect(self):
        # Keep the fixture available for assertions after route cleanup.
        return SimpleNamespace(cursor=self.db.cursor, close=lambda: None)

    def add(self, table, article, movement, quantity, inventory=1):
        self.db.execute(f'INSERT INTO {table} VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                        (article, movement, 'A', 'A', '01', '1', quantity, inventory))

    def tearDown(self):
        self.db.close()

    def test_missing_extra_mismatch_and_matching_counts(self):
        self.add('wms_items', 'missing', '880', 5)
        self.add('wms_inventario', 'extra', '2026/CA/63', 2)
        self.add('wms_items', 'mismatch', None, 8)
        self.add('wms_inventario', 'mismatch', None, 3)
        self.add('wms_inventario', 'mismatch', None, 2)
        self.add('wms_items', 'matching', '880', 4)
        self.add('wms_items', 'matching', '880', 6)
        self.add('wms_inventario', 'matching', '880', 10)
        rows = {r['codice_articolo']: r for r in self.env['get_inventario_differenze']()['rows']}
        self.assertEqual(set(rows), {'missing', 'extra', 'mismatch'})
        self.assertEqual(rows['missing']['tipo'], 'Mancante in inventario')
        self.assertEqual(rows['missing']['differenza'], -5)
        self.assertEqual(rows['extra']['tipo'], 'Assente nel WMS')
        self.assertEqual(rows['mismatch']['quantita_inventario'], 5)
        self.assertEqual(rows['mismatch']['differenza'], -3)
        self.assertEqual(rows['missing']['locazione'], 'A-A-01-1')

    def test_different_movements_are_not_merged(self):
        self.add('wms_items', 'abc', '880', 5)
        self.add('wms_inventario', 'abc', '2026/CA/63', 5)
        rows = self.env['get_inventario_differenze']()['rows']
        self.assertEqual(len(rows), 2)

    def test_counted_rows_come_first_with_article_totals(self):
        self.add('wms_items', 'aaa-uncounted', '1', 9)
        self.add('wms_items', 'zzz', '1', 5)
        self.add('wms_items', 'zzz', '2', 4)
        self.add('wms_items', 'zzz', '3', 6)
        self.add('wms_inventario', 'zzz', '1', 3)
        self.add('wms_inventario', 'zzz', '3', 6)  # matches: not listed, but part of the totals
        rows = self.env['get_inventario_differenze']()['rows']
        self.assertEqual([(r['codice_articolo'], r['movimento'], r['totale_inventario'], r['totale_wms']) for r in rows],
                         [('zzz', '1', 9, 15), ('zzz', '2', 9, 15), ('aaa-uncounted', '1', 0, 9)])

    def prepare_rows_schema(self):
        self.db.execute('DROP TABLE wms_inventario')
        self.db.execute("""CREATE TABLE wms_inventario (id INTEGER PRIMARY KEY, ins_ts TEXT, id_art TEXT, id_mov TEXT,
            area TEXT, scaffale TEXT, colonna TEXT, piano TEXT, qta INTEGER, ip_address TEXT, id_inventario INTEGER, operatore TEXT)""")
        self.db.execute('''CREATE TABLE wms_inventario_locazioni (id_inventario INTEGER, area TEXT, scaffale TEXT,
            colonna TEXT, piano TEXT, ins_ts TEXT, ip_address TEXT, operatore TEXT)''')
        self.db.execute('CREATE TABLE wms_scaffali (area TEXT, scaffale TEXT, colonna TEXT, piano TEXT)')
        self.db.executemany('INSERT INTO wms_scaffali VALUES (?, ?, ?, ?)', [('A', 'A', '01', '1'), ('A', 'B', '01', '1')])
        self.db.execute('CREATE TABLE wms_v_mganag (amg_code TEXT, amg_desc TEXT, amg_des2 TEXT)')
        self.db.execute("INSERT INTO wms_v_mganag VALUES ('ABC', 'Desc', '')")
        self.db.execute('CREATE TABLE wms_v_movimenti (mov_code TEXT, gim_arti TEXT)')
        self.env['log_operation'] = Mock()
        # Same queries, without the Oracle-only row limit and with dates SQLite can return
        real = self.db

        class Cursor:
            def __init__(self):
                self.c = real.cursor()

            def execute(self, sql, params=()):
                params = [p.isoformat() if isinstance(p, datetime) else p for p in params]
                self.c.execute(sql.replace('FETCH FIRST 1 ROWS ONLY', 'LIMIT 1'), params)

            @staticmethod
            def convert(row):
                return row and [datetime.fromisoformat(v) if isinstance(v, str) and v[4:5] == '-' and 'T' in v else v
                                for v in row]

            def fetchone(self):
                return self.convert(self.c.fetchone())

            def fetchall(self):
                return [self.convert(r) for r in self.c.fetchall()]

            def close(self):
                self.c.close()
        self.env['connect_to_db'] = lambda: SimpleNamespace(cursor=Cursor, commit=real.commit, close=lambda: None)

    def post(self, **data):
        body = {'codice_articolo': 'ABC', 'movimento': '', 'locazione': 'A-A-01-1', 'quantita': '5', **data}
        self.env['request'] = SimpleNamespace(json=body, remote_addr='10.0.0.1')
        return self.env['add_inventario']()

    def quantities(self):
        return [r[0] for r in self.db.execute('SELECT qta FROM wms_inventario ORDER BY id')]

    def test_already_counted_needs_force_and_matches_movement_and_location(self):
        self.prepare_rows_schema()
        self.assertEqual(self.post(operatore='  Marco   Rossi ')[1], 200)
        body, status = self.post(quantita='7')
        self.assertEqual(body['conte'][0]['operatore'], 'Marco Rossi')
        self.assertEqual((status, body['codice']), (409, 'gia_contato'))
        self.assertEqual((body['conte'][0]['quantita'], body['conte'][0]['ip_address']), (5, '10.0.0.1'))
        self.assertEqual(self.quantities(), [5])
        self.assertEqual(self.post(quantita='7', forza=['gia_contato'])[1], 200)
        self.assertEqual(self.post(quantita='8', movimento='880')[1], 200)
        self.assertEqual(self.post(quantita='9', locazione='A-B-01-1')[1], 200)
        self.assertEqual(self.quantities(), [5, 7, 8, 9])

    def test_unknown_article_needs_force_and_location_cannot_be_forced(self):
        self.prepare_rows_schema()
        body, status = self.post(codice_articolo='NUOVO')
        self.assertEqual((status, body['codice']), (409, 'articolo_sconosciuto'))
        self.assertEqual(self.quantities(), [])
        self.assertEqual(self.post(codice_articolo='NUOVO', forza=['articolo_sconosciuto'])[1], 200)
        # Forcing one check doesn't skip the other
        self.assertEqual(self.post(codice_articolo='NUOVO', forza=['articolo_sconosciuto'])[0]['codice'], 'gia_contato')
        self.assertEqual(self.post(locazione='A-Z-01-1', forza=['articolo_sconosciuto', 'gia_contato'])[1], 400)

    def test_update_changes_only_the_quantity_of_that_row(self):
        self.prepare_rows_schema()
        self.post()
        self.post(movimento='880')
        for value, expected in (('12', 200), ('0', 400), ('x', 400), (None, 400)):
            self.env['request'] = SimpleNamespace(get_json=lambda **k: {'quantita': value}, remote_addr='10.0.0.1')
            self.assertEqual(self.env['update_inventario'](1)[1], expected)
        self.env['request'] = SimpleNamespace(get_json=lambda **k: {'quantita': 3}, remote_addr='10.0.0.1')
        self.assertEqual(self.env['update_inventario'](99)[1], 404)
        self.assertEqual(self.quantities(), [12, 5])

    def test_locations_progress_and_shelf_contents(self):
        self.prepare_rows_schema()
        self.add('wms_items', 'ABC', None, 5)
        self.add('wms_items', 'ABC', '880', 6)
        self.add('wms_items', 'GONE', '1', 0)
        self.post()
        self.post(quantita='1', forza=['gia_contato'])
        self.post(locazione='A-B-01-1')
        self.env['request'] = SimpleNamespace(args={})
        rows = self.env['get_inventario_locazioni']()['locazioni']
        self.assertEqual([tuple(r.values()) for r in rows], [('A-A-01-1', 2, 1, 1, False), ('A-B-01-1', 0, 0, 1, False)])
        self.env['request'] = SimpleNamespace(args={'locazione': 'A-01-1'})
        shelf = self.env['get_inventario_locazione']()
        self.assertEqual([(r['movimento'], r['quantita_wms']) for r in shelf['attesi']], [(None, 5), ('880', 6)])
        self.assertEqual([r['quantita'] for r in shelf['conte']], [5, 1])

    def test_completion_is_declared_by_operators_per_inventory(self):
        self.prepare_rows_schema()
        self.db.execute('INSERT INTO wms_inventari VALUES (2, NULL)')

        def mark(**data):
            self.env['request'] = SimpleNamespace(get_json=lambda **k: data, remote_addr='10.0.0.1')
            return self.env['set_inventario_locazione_completata']()[1]

        def completed(inventory):
            self.env['request'] = SimpleNamespace(args={'inventario': inventory})
            return [r['locazione'] for r in self.env['get_inventario_locazioni']()['locazioni'] if r['completata']]
        # A shelf without stock or counts can be completed, twice without duplicates
        self.assertEqual([mark(inventario=2, locazione='A-B-01-1') for _ in range(2)], [200, 200])
        self.assertEqual((completed(1), completed(2)), ([], ['A-B-01-1']))
        self.env['request'] = SimpleNamespace(args={'inventario': 2, 'locazione': 'A-B-01-1'})
        self.assertEqual(self.env['get_inventario_locazione']()['completata']['ip_address'], '10.0.0.1')
        self.assertEqual(mark(inventario=2, locazione='A-Z-01-1'), 400)
        self.assertEqual(mark(inventario=2, locazione='A-B-01-1', completata=False), 200)
        self.assertEqual(completed(2), [])

    def test_create_rejects_missing_or_inexact_confirmation_before_db_access(self):
        def forbidden():
            self.fail('Create must not access database before exact confirmation')
        self.env['connect_to_db'] = forbidden
        for confirmation in (None, '', 'Confermo', 'confermo ', 'yes'):
            self.env['request'] = SimpleNamespace(get_json=lambda **kwargs: {'confirmation': confirmation})
            self.assertEqual(self.env['create_inventario']()[1], 400)

    def test_confirmed_create_uses_next_id_keeps_rows_and_commits(self):
        cursor = Mock()
        cursor.fetchone.return_value = (3,)
        connection = Mock()
        connection.cursor.return_value = cursor
        self.env['connect_to_db'] = lambda: connection
        self.env['request'] = SimpleNamespace(get_json=lambda **kwargs: {'confirmation': 'confermo'}, remote_addr='127.0.0.1')
        self.env['log_operation'] = Mock()
        self.assertEqual(self.env['create_inventario'](), {'success': True, 'id': 3})
        statements = [c.args[0] for c in cursor.execute.call_args_list]
        self.assertFalse([s for s in statements if 'DELETE' in s])
        self.assertEqual(cursor.execute.call_args.args[1][0], 3)
        connection.commit.assert_called_once()
        self.env['log_operation'].assert_called_once()

    def test_comparisons_use_only_the_requested_inventory_or_the_latest(self):
        self.db.execute('INSERT INTO wms_inventari VALUES (2, NULL)')
        self.add('wms_inventario', 'abc', '880', 3, inventory=1)
        self.add('wms_inventario', 'abc', '880', 7, inventory=2)
        for route in ('get_inventario_differenze', 'get_inventario_differenze_skyline'):
            for args, expected in (({}, 7), ({'inventario': '1'}, 3), ({'inventario': '2'}, 7)):
                self.env['request'] = SimpleNamespace(args=args)
                rows = self.env[route]()['rows']
                self.assertEqual([r['quantita_inventario'] for r in rows], [expected])
            for unknown in ('99', 'x'):
                self.env['request'] = SimpleNamespace(args={'inventario': unknown})
                self.assertEqual(self.env[route]()[1], 404)

    def test_list_is_newest_first_with_row_counts(self):
        self.db.execute('INSERT INTO wms_inventari VALUES (2, NULL)')
        self.add('wms_inventario', 'abc', '880', 3, inventory=1)
        rows = self.env['get_inventari']()['inventari']
        self.assertEqual([(r['id'], r['righe']) for r in rows], [(2, 0), (1, 1)])

    def test_skyline_totals_ignore_location_lot_and_other_warehouses(self):
        self.add('wms_inventario', 'abc', '880', 3)
        self.add('wms_inventario', 'abc', '2026/CA/63', 2)
        self.db.executemany('INSERT INTO mag_giacenza VALUES (?, ?, ?, ?)', [
            ('abc ', '880', 'BAS01 ', 4), ('abc', '2026/CA/63', 'BAS01', 1),
            ('abc', None, 'OTHER', 99), ('sky-only', None, 'BAS01', 1.5),
        ])
        self.add('wms_inventario', 'inv-only', None, 7)
        rows = self.env['get_inventario_differenze_skyline']()['rows']
        self.assertEqual({r['codice_articolo'] for r in rows}, {'sky-only', 'inv-only'})
        self.assertEqual(next(r for r in rows if r['codice_articolo'] == 'sky-only')['differenza'], -1.5)

    def test_skyline_totals_include_all_lots(self):
        self.add('wms_inventario', 'abc', '2026/CA/63', 5)
        self.db.execute("INSERT INTO mag_giacenza VALUES ('abc', '2026/CA/063 ', 'BAS01', 5)")
        self.db.execute("INSERT INTO mag_giacenza VALUES ('abc', NULL, 'BAS01', 2)")
        rows = self.env['get_inventario_differenze_skyline']()['rows']
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['quantita_skyline'], 7)
        self.assertEqual(rows[0]['differenza'], -2)


if __name__ == '__main__':
    unittest.main()
