// Ejecutar: node --test execution/test_etapa0_fantasma.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const context = {
  console, Date, Map, Set, Intl,
  localStorage: { getItem: () => null, setItem() {} },
  document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
  window: {},
  MutationObserver: class { observe() {} disconnect() {} }
};
vm.createContext(context);
vm.runInContext(source + '\nthis.api={AppState,ordenActual,evaluarEstancamiento,evaluarHitos,filterOperations,bloqueoOv,chipsHitos,solicitarCambioEtapa,closeCambiarEtapaModal,handleConfirmCambiarEtapa,cambiarEstadoRapido,enlazarCambiosRapidos,opcionesEtapasHtml,setClient: c => { supabaseClient = c; }};', context);
const api = context.api;

function op(extra = {}) {
  return Object.assign({
    fp: 'FP 9000', estado: 'activa', etapa_actual_orden: 1, modalidad: 'FCL',
    dias_sin_movimiento: 10, estibas_requeridas: true,
    estibas_inicio_at: '2020-01-01T12:00:00Z', estibas_vence_at: '2020-01-10T12:00:00Z',
    estibas_pedidas_at: null, booking_etd: '2020-02-01', pedidos: []
  }, extra);
}
api.AppState.operations = [op()];

test('La etapa 0 se conserva y los valores vacíos mantienen la etapa 1', () => {
  assert.equal(api.ordenActual(op({ etapa_actual_orden: 0 })), 0);
  assert.equal(api.ordenActual(op({ etapa_actual_orden: null })), 1);
});

test('Etapa 0 no genera atrasos ni activa hitos', () => {
  for (const dias of [10, 90]) {
    const o = op({ etapa_actual_orden: 0, dias_sin_movimiento: dias, pedidos: [{ facturas: [] }] });
    const e = api.evaluarEstancamiento(o);
    assert.equal(e.nivel, 'ok');
    assert.equal(e.umbral, null);
    const h = api.evaluarHitos(o);
    for (const k of ['estibas', 'booking', 'factura']) assert.equal(h[k].estado, 'sin_activar');
    assert.match(api.chipsHitos(o), /Sin activar/);
  }
});

test('Fantasma no genera alertas en ninguna etapa', () => {
  for (let etapa = 0; etapa <= 8; etapa++) {
    const o = op({ estado: 'fantasma', etapa_actual_orden: etapa, pedidos: [{ facturas: [] }] });
    assert.equal(api.evaluarEstancamiento(o).nivel, 'ok');
    const h = api.evaluarHitos(o);
    for (const k of ['estibas', 'booking', 'factura']) assert.equal(h[k].estado, 'no_aplica');
    assert.equal(api.bloqueoOv(o), '');
  }
});

test('Las FP activas confirmadas conservan sus alertas', () => {
  const o = op({ etapa_actual_orden: 4, pedidos: [{ facturas: [] }] });
  assert.equal(api.evaluarEstancamiento(o).nivel, 'atrasada');
  const h = api.evaluarHitos(o);
  for (const k of ['estibas', 'booking', 'factura']) assert.equal(h[k].estado, 'atrasado');
});

test('Filtros de etapa 0, Fantasma y todos los estados', () => {
  const ops = [op({ fp: 'A', etapa_actual_orden: 0 }), op({ fp: 'B', estado: 'fantasma' }), op({ fp: 'C' })];
  const f = api.AppState.filters;
  const ids = () => Array.from(api.filterOperations(ops), o => o.fp);
  Object.assign(f, { search: '', etapa: '0', responsable: '', modalidad: '', estado: 'activa', soloActivas: true });
  assert.deepEqual(ids(), ['A']);
  Object.assign(f, { etapa: '', estado: 'fantasma', soloActivas: false });
  assert.deepEqual(ids(), ['B']);
  Object.assign(f, { estado: '', soloActivas: false });
  assert.deepEqual(ids(), ['A', 'B', 'C']);
});

function prepararCambio() {
  const elementos = new Map();
  const elemento = id => {
    if (!elementos.has(id)) {
      const clases = new Set();
      elementos.set(id, {
        value: '', textContent: '', className: '', disabled: false,
        classList: { add: c => clases.add(c), remove: c => clases.delete(c), contains: c => clases.has(c),
          toggle: (c, v) => v ? clases.add(c) : clases.delete(c) }
      });
    }
    return elementos.get(id);
  };
  const o = op({ id: 'op2545', fp: 'FP 2545', cliente: { nombre: 'PRAKASH AUTO & HARDWARE' } });
  api.AppState.operations = [o];
  api.AppState.selectedOperation = null;
  api.AppState.activeTab = 'operations';
  api.AppState.currentUser = null;
  api.AppState.catalogs = { etapas: Array.from({ length: 9 }, (_, i) => ({
    orden: i, nombre: i === 0 ? 'Por confirmar' : i === 1 ? 'Modulación final' : 'Etapa ' + i
  })) };
  const llamadas = [];
  const selector = { value: '1', dataset: { cambioEtapa: 'op2545' } };
  context.document.getElementById = elemento;
  context.document.querySelectorAll = q => q === '[data-cambio-etapa]' ? [selector] : [];
  context.loadOperations = async () => {};
  context.showToast = () => {};
  api.setClient({
    rpc: async (name, args) => {
      llamadas.push({ name, args });
      if (context.fallo) return { error: { message: 'Error de prueba' } };
      o.etapa_actual_orden = args.p_etapa_orden;
      return { error: null };
    },
    from: table => ({
      update: cambios => ({
        eq: (campo, id) => ({
          select: async () => {
            llamadas.push({ table, cambios, id });
            Object.assign(o, cambios);
            return { data: [{ id }], error: null };
          }
        })
      })
    })
  });
  context.fallo = false;
  return { o, elemento, llamadas, selector };
}

test('Selector ofrece las etapas 0 a 8 y conserva seleccionada la etapa 0', () => {
  prepararCambio();
  const html = api.opcionesEtapasHtml(0);
  assert.equal((html.match(/<option /g) || []).length, 9);
  assert.match(html, /value="0" selected>0\. Por confirmar/);
});

test('Cancelar cambio de etapa restaura el selector sin guardar', () => {
  const t = prepararCambio();
  t.selector.value = '0';
  api.solicitarCambioEtapa('op2545', '0');
  assert.equal(t.elemento('cambiarEtapaDireccion').textContent, 'Retrocede');
  assert.match(t.elemento('cambiarEtapaFecha').value, /^\d{4}-\d{2}-\d{2}$/);
  api.closeCambiarEtapaModal();
  assert.equal(t.selector.value, '1');
  assert.equal(t.llamadas.length, 0);
});

test('Fantasma y etapa se pueden cambiar en cualquier orden', async () => {
  for (const primeroEstado of [true, false]) {
    const t = prepararCambio();
    const estado = () => api.cambiarEstadoRapido('op2545', 'fantasma', { disabled: false, value: 'fantasma' });
    const etapa = async () => {
      api.solicitarCambioEtapa('op2545', '0');
      t.elemento('cambiarEtapaFecha').value = '2026-12-28';
      t.elemento('cambiarEtapaNota').value = '  Pendiente de confirmación  ';
      await api.handleConfirmCambiarEtapa({ preventDefault() {} });
    };
    if (primeroEstado) { await estado(); await etapa(); }
    else { await etapa(); await estado(); }
    assert.equal(t.o.estado, 'fantasma');
    assert.equal(t.o.etapa_actual_orden, 0);
    const rpc = t.llamadas.find(l => l.name === 'cambiar_etapa_operacion');
    assert.equal(rpc.args.p_etapa_orden, 0);
    assert.equal(rpc.args.p_etapa_esperada, 1);
    assert.equal(rpc.args.p_fecha, '2026-12-28');
    assert.equal(rpc.args.p_nota, 'Pendiente de confirmación');
    api.solicitarCambioEtapa('op2545', '2');
    assert.equal(t.elemento('cambiarEtapaDireccion').textContent, 'Avanza');
    await api.handleConfirmCambiarEtapa({ preventDefault() {} });
    assert.equal(t.o.etapa_actual_orden, 2);
    assert.equal(t.o.estado, 'fantasma');
  }
});

test('Un error al guardar mantiene abierto el modal y muestra el error', async () => {
  const t = prepararCambio();
  context.fallo = true;
  const original = console.error;
  console.error = () => {};
  try {
    api.solicitarCambioEtapa('op2545', '0');
    await api.handleConfirmCambiarEtapa({ preventDefault() {} });
    assert.equal(t.elemento('cambiarEtapaError').textContent, 'Error de prueba');
    assert.equal(t.elemento('modalCambiarEtapa').classList.contains('hidden'), false);
    assert.equal(t.o.etapa_actual_orden, 1);
  } finally {
    console.error = original;
    context.fallo = false;
    api.closeCambiarEtapaModal();
  }
});

test('Los controles de la fila detienen la propagación del clic', () => {
  prepararCambio();
  const eventos = {};
  const sel = {
    value: '0',
    addEventListener: (tipo, fn) => { eventos[tipo] = fn; },
    hasAttribute: a => a === 'data-cambio-etapa'
  };
  api.enlazarCambiosRapidos({ querySelectorAll: () => [sel] }, { id: 'op2545' });
  for (const tipo of ['click', 'mousedown', 'pointerdown', 'keydown', 'dblclick', 'change']) {
    let detenido = false;
    eventos[tipo]({ stopPropagation() { detenido = true; } });
    assert.equal(detenido, true, tipo);
  }
  api.closeCambiarEtapaModal();
});
