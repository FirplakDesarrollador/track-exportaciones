// Ejecutar: node --test execution/test_consecutivo_fp.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const elementos = new Map();
function elemento(id) {
  if (!elementos.has(id)) {
    const clases = new Set(['hidden']);
    elementos.set(id, {
      value: '', textContent: '', innerHTML: '', className: '', checked: id === 'newOpTieneFp',
      disabled: false, readOnly: false, hidden: false, placeholder: '',
      reset() {}, setAttribute() {},
      classList: { add: c => clases.add(c), remove: c => clases.delete(c), contains: c => clases.has(c),
        toggle: (c, v) => { if (v === undefined) v = !clases.has(c); v ? clases.add(c) : clases.delete(c); } }
    });
  }
  return elementos.get(id);
}
const context = {
  console: { ...console, error() {} }, Date, Map, Set, Intl,
  localStorage: { getItem: () => null, setItem() {} },
  document: { addEventListener() {}, getElementById: elemento, querySelector: () => null, querySelectorAll: () => [] },
  window: { confirm() { return true; } },
  MutationObserver: class { observe() {} disconnect() {} }
};
vm.createContext(context);
vm.runInContext(source + '\nthis.api={AppState,loadOperations,switchTab,toggleTieneFp,marcarEdicionNuevoFp,sugerirSiguienteFp,buscarFpExistente,handleCreateOperation,handleConfirmEditOperation,validarCambioFpEdicion,verificarFpDisponible,setClient:c=>{supabaseClient=c;}};', context);
const api = context.api;
let db, fallo, falloVerificacion = false, lecturas = [], limitePagina = 500, escrituras, toasts;
for (const n of ['showLoading', 'initDateInputs', 'renderOperationsTable', 'updateGlobalCounters', 'viewOperationDetail', 'closeEditOperationModal']) context[n] = () => {};
context.loadOperationDetail = async () => {};
context.showToast = (msg, tipo) => { toasts.push({ msg, tipo }); };
api.setClient({
  from(table) {
    let modo = 'select', payload, id, columnas = null, rango = null;
    const q = {
      select(c) { columnas = c || null; return q; }, order() { return q; }, single() { return q; },
      range(a, b) { rango = [a, b]; return q; },
      insert(p) { modo = 'insert'; payload = p; return q; },
      update(p) { modo = 'update'; payload = p; return q; },
      eq(k, v) { id = v; return q; },
      then(resolve, reject) {
        let res;
        if (modo === 'select' && rango) {
          lecturas.push({ table, columnas });
          res = falloVerificacion ? { data: null, error: { message: 'fallo' } }
            : { data: db.slice(rango[0], Math.min(rango[1] + 1, rango[0] + limitePagina)).map(o => ({ id: o.id, fp: o.fp, estado: o.estado })), count: db.length, error: null };
        } else if (modo === 'select') res = fallo ? { data: null, error: { message: 'fallo' } } : { data: table === 'operaciones' ? db.slice() : [], error: null };
        else {
          escrituras.push({ table, modo, payload: { ...payload } });
          if (modo === 'insert' && table === 'operaciones') {
            if (db.some(o => o.fp === payload.fp)) res = { data: null, error: { message: 'duplicate key value violates unique constraint "operaciones_fp_key"' } };
            else { const o = { id: 'nueva-' + db.length, ...payload }; db.push(o); res = { data: o, error: null }; }
          } else if (modo === 'update') {
            Object.assign(db.find(o => o.id === id), payload);
            res = { data: null, error: null };
          } else res = { data: null, error: null };
        }
        return Promise.resolve(res).then(resolve, reject);
      }
    };
    return q;
  }
});

const datos = () => [
  { id: '1', fp: 'FP 2546', estado: 'activa', tiene_fp: true },
  { id: '2', fp: '2545', estado: 'fantasma', tiene_fp: true },
  { id: '3', fp: 'FP 2489-2', estado: 'cerrada', tiene_fp: true },
  { id: '4', fp: 'FP 2550', estado: 'activa', tiene_fp: true }
];
async function preparar(ops = datos()) {
  db = ops; fallo = false; falloVerificacion = false; lecturas = []; limitePagina = 500; escrituras = []; toasts = [];
  api.AppState.catalogs = { responsables: [], clientes: [], etapas: [{ orden: 0 }, { orden: 1 }] };
  api.AppState.activeTab = 'operations';
  await api.loadOperations();
  api.switchTab('new_operation');
}
const fp = () => elemento('newOpFp');
const ayuda = () => elemento('newOpFpAyuda').textContent;
const aviso = () => elemento('newOpFpDuplicado');
function escribir(v) { fp().value = v; api.marcarEdicionNuevoFp(); }
function completar() {
  elemento('newOpCliente').value = 'c1';
  elemento('newOpPaisDestino').value = 'Canadá';
  elemento('newOpIncoterm').value = 'FOB';
  elemento('newOpResponsable').value = 'r1';
}

test('Abre Nuevo consecutivo vacío mientras no han cargado las operaciones', () => {
  api.switchTab('new_operation');
  assert.equal(fp().value, '');
  assert.match(ayuda(), /aún no han cargado/);
});

test('Sugiere FP 2551 y muestra la última registrada, en un campo editable', async () => {
  await preparar();
  assert.equal(fp().value, 'FP 2551');
  assert.equal(ayuda(), 'Siguiente sugerido: FP 2551 · Última registrada: FP 2550');
  assert.equal(fp().readOnly, false);
  assert.equal(fp().disabled, false);
  const input = html.match(/<input[^>]*id="newOpFp"[^>]*>/)[0];
  assert.doesNotMatch(input, /\breadonly\b|\bdisabled\b/);
  assert.match(input, /oninput="marcarEdicionNuevoFp\(\)"/);
  assert.equal(aviso().hidden, true);
});

test('Cuenta todas las operaciones, incluso cerradas, bloqueadas y fantasma, sin depender del filtro', async () => {
  for (const estado of ['cerrada', 'bloqueada', 'fantasma', 'activa']) {
    await preparar([...datos(), { id: 'x', fp: '2600', estado, tiene_fp: true }]);
    assert.equal(fp().value, 'FP 2601', estado);
  }
  api.AppState.filters.estado = 'fantasma';
  api.switchTab('new_operation');
  assert.equal(fp().value, 'FP 2601');
});

test('Ignora sufijos de variantes y cotizaciones, y considera registros combinados', () => {
  const sig = ops => api.sugerirSiguienteFp(ops)?.siguiente;
  assert.equal(sig([{ fp: 'FP 2489-2' }, { fp: '2489-1' }]), 'FP 2490');
  assert.equal(sig([{ fp: 'FP 2466-2467' }]), 'FP 2468');
  assert.equal(sig([{ fp: 'FP2550' }, { fp: 'COT-2026-9999', tiene_fp: false }, { fp: '9999', tiene_fp: false }, { fp: null }]), 'FP 2551');
  assert.equal(sig([]), undefined);
});

test('Avisa en vivo los duplicados normalizados y distingue variantes', async () => {
  await preparar();
  for (const v of ['FP2546', 'FP 2546', '2546', ' fp 2546 ', 'FP-2546']) {
    escribir(v);
    assert.equal(aviso().hidden, false, v);
    assert.match(aviso().textContent, /FP 2546/);
  }
  escribir('FP 2545');
  assert.match(aviso().textContent, /2545.*fantasma/);
  escribir('2489-2');
  assert.match(aviso().textContent, /2489-2/);
  for (const v of ['FP 2489-3', 'FP 2551', '', 'FP']) {
    escribir(v);
    assert.equal(aviso().hidden, true, v);
    assert.equal(aviso().textContent, '');
  }
});

test('Lista vacía o error de carga no inventa un consecutivo', async () => {
  await preparar([]);
  assert.equal(fp().value, '');
  assert.match(ayuda(), /No hay operaciones/);
  await preparar([{ id: 'c', fp: 'COT-2026-9999', tiene_fp: false }]);
  assert.equal(fp().value, '');
  await preparar();
  fallo = true;
  await api.loadOperations();
  assert.equal(fp().value, '');
  assert.match(ayuda(), /No se pudieron cargar/);
  api.switchTab('new_operation');
  assert.equal(fp().value, '');
});

test('Una carga posterior completa el formulario sin borrar lo escrito por el usuario', async () => {
  await preparar();
  db = [...db, { id: '5', fp: 'FP 2551', estado: 'activa', tiene_fp: true }];
  await api.loadOperations();
  assert.equal(fp().value, 'FP 2552');
  escribir('FP 2539');
  await api.loadOperations();
  assert.equal(fp().value, 'FP 2539');
  escribir('2546');
  await api.loadOperations();
  assert.match(aviso().textContent, /FP 2546/);
  escribir('');
  await api.loadOperations();
  assert.equal(fp().value, '');
  api.switchTab('new_operation');
  assert.equal(fp().value, 'FP 2552');
});

test('Cotización sin FP conserva su código provisional y al volver recupera la sugerencia', async () => {
  await preparar();
  const c = elemento('newOpTieneFp');
  c.checked = false; api.toggleTieneFp(c);
  assert.match(fp().value, /^COT-\d{4}-\d{4}$/);
  await api.loadOperations();
  assert.match(fp().value, /^COT-/);
  c.checked = true; api.toggleTieneFp(c);
  assert.equal(fp().value, 'FP 2551');
  escribir('REFERENCIA MANUAL');
  c.checked = false; api.toggleTieneFp(c);
  assert.equal(fp().value, 'REFERENCIA MANUAL');
  c.checked = true; api.toggleTieneFp(c);
  assert.equal(fp().value, 'REFERENCIA MANUAL');
  api.switchTab('new_operation');
});

test('Crea la operación sugerida y la siguiente apertura usa el consecutivo actualizado', async () => {
  await preparar();
  completar();
  await api.handleCreateOperation({ preventDefault() {} });
  assert.equal(escrituras.length, 1);
  assert.equal(escrituras[0].payload.fp, 'FP 2551');
  assert.equal(escrituras[0].payload.tiene_fp, true);
  api.switchTab('new_operation');
  assert.equal(fp().value, 'FP 2552');
});

test('Permite crear con un número manual y mantiene la validación de duplicado al guardar', async () => {
  await preparar();
  completar();
  escribir('FP 2539');
  await api.handleCreateOperation({ preventDefault() {} });
  assert.equal(escrituras[0].payload.fp, 'FP 2539');

  api.switchTab('new_operation');
  // Otra persona registra la misma FP después de abrir el formulario.
  db.push({ id: 'otro', fp: 'FP 2551', estado: 'activa', tiene_fp: true });
  completar();
  await api.handleCreateOperation({ preventDefault() {} });
  assert.equal(db.filter(o => o.fp === 'FP 2551').length, 1);
  assert.match(toasts.at(-1).msg, /FP 2551.*ya existe como FP 2551/);
});

test('Editar una operación conserva su FP', async () => {
  await preparar();
  api.AppState.selectedOperationId = '2';
  for (const [id, v] of Object.entries({ editOpCliente: 'c1', editOpPaisDestino: 'Panamá', editOpIncoterm: 'FOB', editOpResponsable: 'r1', editOpModalidad: 'FCL' })) elemento(id).value = v;
  await api.handleConfirmEditOperation({ preventDefault() {} });
  assert.equal(escrituras.length, 1, JSON.stringify(toasts));
  assert.equal(escrituras[0].modo, 'update');
  assert.equal(db.find(o => o.id === '2').fp, '2545');
  assert.equal(db.find(o => o.id === '2').pais_destino, 'Panamá');
});

test('Bloquea al guardar duplicados normalizados sin escribir en la base', async () => {
  for (const v of ['FP2546', 'FP 2546', '2546', 'fp  2546', 'FP 2545']) {
    await preparar();
    completar();
    escribir(v);
    await api.handleCreateOperation({ preventDefault() {} });
    assert.equal(escrituras.length, 0, v);
    assert.equal(db.length, 4);
    assert.equal(toasts.at(-1).tipo, 'error');
    assert.match(toasts.at(-1).msg, /No se guardó la operación.*ya existe/);
    assert.deepEqual(lecturas, [{ table: 'operaciones', columnas: 'id, fp, estado' }]);
  }
});

test('Detecta una FP recién creada por otra persona aunque no esté en la lista cargada', async () => {
  await preparar();
  completar();
  db.push({ id: 'reciente', fp: '2551', estado: 'activa', tiene_fp: true });
  await api.handleCreateOperation({ preventDefault() {} });
  assert.equal(escrituras.length, 0);
  assert.match(aviso().textContent, /2551/);
  escribir('FP 2552');
  await api.handleCreateOperation({ preventDefault() {} });
  assert.equal(escrituras.length, 1);
  assert.equal(escrituras[0].payload.fp, 'FP 2552');
});

test('Permite una variante distinta y conserva el bloqueo de la base ante un duplicado simultáneo', async () => {
  await preparar();
  completar();
  escribir('FP 2489-3');
  await api.handleCreateOperation({ preventDefault() {} });
  assert.equal(escrituras[0].payload.fp, 'FP 2489-3');

  const original = context;
  const client = vm.runInContext('supabaseClient', original);
  api.setClient({
    from(table) {
      const q = client.from(table);
      const insert = q.insert;
      q.insert = payload => {
        if (table === 'operaciones') db.push({ id: 'simultanea', fp: payload.fp, tiene_fp: true });
        return insert(payload);
      };
      return q;
    }
  });
  try {
    api.switchTab('new_operation');
    completar();
    escribir('FP 2560');
    await api.handleCreateOperation({ preventDefault() {} });
    assert.equal(toasts.at(-1).msg, "El consecutivo FP 'FP 2560' ya se encuentra registrado.");
  } finally {
    api.setClient(client);
  }
});

test('Si falla la relectura no guarda y permite volver a intentar', async () => {
  await preparar();
  completar();
  falloVerificacion = true;
  await api.handleCreateOperation({ preventDefault() {} });
  assert.equal(escrituras.length, 0);
  assert.match(toasts.at(-1).msg, /No se pudo verificar.*No se guardó/);
  falloVerificacion = false;
  await api.handleCreateOperation({ preventDefault() {} });
  assert.equal(escrituras.length, 1);
});

test('Revisa todas las páginas y evita envíos dobles', async () => {
  await preparar();
  limitePagina = 2;
  await assert.rejects(api.verificarFpDisponible('2550'), /ya existe como FP 2550/);
  assert.equal(lecturas.length, 2);
  completar();
  await Promise.all([
    api.handleCreateOperation({ preventDefault() {} }),
    api.handleCreateOperation({ preventDefault() {} })
  ]);
  assert.equal(escrituras.length, 1);
  assert.equal(db.filter(o => o.fp === 'FP 2551').length, 1);
});

test('Al editar, excluye la propia operación y bloquea el FP de otra', async () => {
  await preparar([...datos(), { id: 'dup', fp: 'FP 2545', estado: 'cerrada', tiene_fp: true }]);
  falloVerificacion = true;
  await api.validarCambioFpEdicion('2', '2545', '2545');
  assert.equal(lecturas.length, 0);
  falloVerificacion = false;
  await api.validarCambioFpEdicion('1', 'FP 2546', 'FP2546');
  await api.validarCambioFpEdicion('3', 'FP 2489-2', 'FP 2489-4');
  await assert.rejects(api.validarCambioFpEdicion('2', '2545', 'fp  2546'), /ya existe como FP 2546/);
  await assert.rejects(api.validarCambioFpEdicion('2', '2545', ''), /no puede quedar vacío/);

  api.AppState.selectedOperationId = '2';
  for (const [id, v] of Object.entries({ editOpCliente: 'c1', editOpPaisDestino: 'Perú', editOpIncoterm: 'FOB', editOpResponsable: 'r1', editOpModalidad: 'FCL' })) elemento(id).value = v;
  falloVerificacion = true;
  lecturas = [];
  await api.handleConfirmEditOperation({ preventDefault() {} });
  assert.equal(escrituras.length, 1);
  assert.equal(lecturas.length, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(escrituras[0].payload, 'fp'), false);
  assert.equal(db.find(o => o.id === '2').fp, '2545');
});
