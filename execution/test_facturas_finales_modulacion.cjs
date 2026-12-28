// Ejecutar: node --test execution/test_facturas_finales_modulacion.cjs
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
      value: '', textContent: '', innerHTML: '', className: '', disabled: false, title: '', children: [],
      appendChild(c) { this.children.push(c); },
      classList: { add: c => clases.add(c), remove: c => clases.delete(c), contains: c => clases.has(c),
        toggle: (c, v) => { if (v === undefined) v = !clases.has(c); v ? clases.add(c) : clases.delete(c); } }
    });
  }
  return elementos.get(id);
}
const context = {
  console, Date, Map, Set, Intl,
  localStorage: { getItem: () => null, setItem() {} },
  document: {
    addEventListener() {}, getElementById: elemento, querySelector: () => null, querySelectorAll: () => [],
    createElement: () => ({ className: '', innerHTML: '', textContent: '', title: '' })
  },
  window: { confirm: () => true },
  MutationObserver: class { observe() {} disconnect() {} },
  setTimeout: (fn) => 0
};
vm.createContext(context);
vm.runInContext(source + '\nthis.api={AppState,facturasDeOperacion,facturasVigentes,totalFacturadoUsd,calcularEstadoFacturacion,fechaModulacionEtapa1,evaluarHitos,filterOperations,renderFacturasSection,openAddFacturaModal,openEditFacturaModal,handleConfirmAddFactura,eliminarFactura,handleCreateOperation,setClient: c => { supabaseClient = c; }};', context);
const api = context.api;
context.showToast = () => {};
context.showLoading = () => {};
context.loadOperations = async () => {};
context.loadOperationDetail = async () => {};

const etapa = (orden, nombre) => ({ orden, nombre });
function op(extra = {}) {
  return Object.assign({
    id: 'op1', fp: 'FP 9001', estado: 'activa', etapa_actual_orden: 3, modalidad: 'FCL',
    dias_sin_movimiento: 2, estibas_requeridas: false, facturas: [], historial: []
  }, extra);
}

test('La fecha de modulación sale de la Etapa 1 vigente aunque operaciones.fecha_modulacion esté vacía', () => {
  const o = op({ fecha_modulacion: null, historial: [
    { vigente: true, fecha: '2026-11-03', created_at: '2026-11-03T10:00:00Z', etapa: etapa(1, 'Modulación final') },
    { vigente: true, fecha: '2026-11-05', created_at: '2026-11-05T10:00:00Z', etapa: etapa(2, 'Pedido ingresado en SAP') }
  ] });
  assert.equal(api.fechaModulacionEtapa1(o), '2026-11-03');
});

test('Si la Etapa 1 se corrigió, se usa el registro vigente más reciente', () => {
  const o = op({ historial: [
    { vigente: false, fecha: '2026-11-01', created_at: '2026-11-01T10:00:00Z', etapa: etapa(1, 'Modulación final') },
    { vigente: true, fecha: '2026-11-04', created_at: '2026-11-06T10:00:00Z', etapa: etapa(1, 'Modulación final') }
  ] });
  assert.equal(api.fechaModulacionEtapa1(o), '2026-11-04');
});

test('Etapa 0 o sin Etapa 1 vigente: sin fecha de modulación (la ficha muestra Sin confirmar)', () => {
  assert.equal(api.fechaModulacionEtapa1(op({ etapa_actual_orden: 0, historial: [
    { vigente: true, fecha: '2026-12-20', created_at: '2026-12-20T10:00:00Z', etapa: etapa(0, 'Por confirmar') }
  ] })), null);
  assert.equal(api.fechaModulacionEtapa1(op({ etapa_actual_orden: 0, historial: [
    { vigente: true, fecha: '2026-12-01', created_at: '2026-12-01T10:00:00Z', etapa: etapa(1, 'Modulación final') }
  ] })), null);
  assert.equal(api.fechaModulacionEtapa1(op({ historial: [
    { vigente: false, fecha: '2026-12-01', created_at: '2026-12-01T10:00:00Z', etapa: etapa(1, 'Modulación final') }
  ] })), null);
  assert.match(source, /fmtFecha\(fechaModulacionEtapa1\(op\), 'Sin confirmar'\)/);
});

test('Las facturas se leen directo por operacion_id, incluidas las que no tienen OV', () => {
  const o = op({ facturas: [
    { id: 'f1', numero_factura: '14035', fecha_factura: '2026-10-30', valor_usd: 6317.26, estado: 'vigente', pedido_sap_id: 'ov1' },
    { id: 'f2', numero_factura: '14099', fecha_factura: '2026-12-20', valor_usd: 1000, estado: 'vigente', pedido_sap_id: null },
    { id: 'f3', numero_factura: '14000', fecha_factura: '2026-10-01', valor_usd: 500, estado: 'anulada_nc', pedido_sap_id: 'ov1' }
  ] });
  assert.equal(api.facturasDeOperacion(o).length, 3);
  assert.equal(api.facturasVigentes(o).length, 2);
  assert.equal(Math.round(api.totalFacturadoUsd(o) * 100) / 100, 7317.26);
  assert.equal(api.calcularEstadoFacturacion(o), 'FACTURADA');
  assert.equal(api.calcularEstadoFacturacion(op({ facturas: [] })), 'PENDIENTE');
  assert.equal(api.calcularEstadoFacturacion(op({ facturas: [{ estado: 'anulada_nc', valor_usd: 10 }] })), 'PENDIENTE');
});

test('El hito Factura usa las facturas finales de la FP', () => {
  const con = api.evaluarHitos(op({ etapa_actual_orden: 4, facturas: [{ numero_factura: '1', valor_usd: 200, estado: 'vigente' }] }));
  assert.equal(con.factura.estado, 'cumplido');
  const sin = api.evaluarHitos(op({ etapa_actual_orden: 4, facturas: [] }));
  assert.equal(sin.factura.estado, 'atrasado');
  assert.match(sin.factura.detalle, /Sin factura final/);
});

test('El buscador encuentra una FP por número de factura', () => {
  const ops = [op({ fp: 'FP 1', cliente: { nombre: 'A' }, facturas: [{ numero_factura: '14035' }] }), op({ fp: 'FP 2', cliente: { nombre: 'B' }, facturas: [] })];
  Object.assign(api.AppState.filters, { search: '14035', etapa: '', responsable: '', modalidad: '', estado: '', soloActivas: false });
  assert.deepEqual(Array.from(api.filterOperations(ops), o => o.fp), ['FP 1']);
  api.AppState.filters.search = '';
});

function clienteMock(llamadas, respuesta = {}) {
  return {
    from: table => ({
      insert: async payload => { llamadas.push({ table, op: 'insert', payload }); return { error: respuesta.error || null }; },
      update: payload => ({ eq: (campo, id) => ({ select: async () => { llamadas.push({ table, op: 'update', payload, id }); return { data: respuesta.vacio ? [] : [{ id }], error: null }; } }) }),
      delete: () => ({ eq: (campo, id) => ({ select: async () => { llamadas.push({ table, op: 'delete', id }); return { data: respuesta.vacio ? [] : [{ id }], error: null }; } }) })
    })
  };
}

test('Agregar factura guarda operacion_id, sin pedido_sap_id ni estado', async () => {
  const llamadas = [];
  api.setClient(clienteMock(llamadas));
  const o = op({ facturas: [] });
  api.AppState.selectedOperation = o;
  api.AppState.selectedOperationId = o.id;
  api.openAddFacturaModal();
  assert.equal(elemento('modalFacturaId').value, '');
  assert.match(elemento('modalFacturaFecha').value, /^\d{4}-\d{2}-\d{2}$/);
  elemento('modalFacturaNumero').value = ' 14100 ';
  elemento('modalFacturaFecha').value = '2026-12-28';
  elemento('modalFacturaValorUsd').value = '2500.50';
  await api.handleConfirmAddFactura({ preventDefault() {} });
  assert.equal(llamadas.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(llamadas[0])), { table: 'facturas', op: 'insert', payload: {
    operacion_id: 'op1', numero_factura: '14100', fecha_factura: '2026-12-28', valor_usd: 2500.5 } });
});

test('No permite factura repetida en la misma FP ni guardar sin valor', async () => {
  const llamadas = [];
  api.setClient(clienteMock(llamadas));
  const o = op({ facturas: [{ id: 'f1', numero_factura: '14035', estado: 'vigente' }] });
  api.AppState.selectedOperation = o;
  api.AppState.selectedOperationId = o.id;
  api.openAddFacturaModal();
  elemento('modalFacturaNumero').value = '14035';
  elemento('modalFacturaFecha').value = '2026-12-28';
  elemento('modalFacturaValorUsd').value = '10';
  await api.handleConfirmAddFactura({ preventDefault() {} });
  assert.match(elemento('modalFacturaError').textContent, /ya está registrada/);
  elemento('modalFacturaNumero').value = '14036';
  elemento('modalFacturaValorUsd').value = '';
  await api.handleConfirmAddFactura({ preventDefault() {} });
  assert.match(elemento('modalFacturaError').textContent, /obligatorios/);
  assert.equal(llamadas.length, 0);
});

test('Editar y eliminar factura usan el id de la factura', async () => {
  const llamadas = [];
  api.setClient(clienteMock(llamadas));
  const o = op({ facturas: [{ id: 'f1', numero_factura: '14035', fecha_factura: '2026-10-30', valor_usd: 100, estado: 'vigente' }] });
  api.AppState.selectedOperation = o;
  api.AppState.selectedOperationId = o.id;
  api.openEditFacturaModal('f1');
  assert.equal(elemento('modalFacturaId').value, 'f1');
  assert.equal(elemento('modalFacturaNumero').value, '14035');
  assert.equal(elemento('modalFacturaValorUsd').value, '100');
  elemento('modalFacturaValorUsd').value = '150';
  await api.handleConfirmAddFactura({ preventDefault() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(llamadas[0])), { table: 'facturas', op: 'update', payload: { numero_factura: '14035', fecha_factura: '2026-10-30', valor_usd: 150 }, id: 'f1' });
  await api.eliminarFactura('f1');
  assert.deepEqual(llamadas[1], { table: 'facturas', op: 'delete', id: 'f1' });
  context.window.confirm = () => false;
  await api.eliminarFactura('f1');
  assert.equal(llamadas.length, 2);
  context.window.confirm = () => true;
});

test('Crear FP ya no envía fecha_modulacion', () => {
  assert.doesNotMatch(source, /newOpFechaModulacion/);
  assert.doesNotMatch(html, /newOpFechaModulacion/);
  assert.doesNotMatch(source, /fecha_modulacion,/);
});

test('La interfaz ya no usa Órdenes de Venta y conserva los 4 campos ocultos de Reserva', () => {
  for (const txt of ['openAddOvModal', 'renderOvSection', 'Órdenes de Venta']) {
    assert.equal(source.includes(txt), false, txt + ' en app.js');
  }
  for (const txt of ['modalAddOv', 'ovListContainer', 'Órdenes de Venta', 'Orden de Venta']) {
    assert.equal(html.includes(txt), false, txt + ' en index.html');
  }
  assert.match(html, /Facturas finales/);
  assert.match(html, /Facturas finales embarcadas con esta FP/);
  assert.match(html, /Agregar factura/);
  for (const id of ['modalReservaDescripcion', 'modalReservaSharepoint', 'modalReservaHiloInfo', 'modalReservaInstrucciones']) {
    assert.equal(html.includes(id), false, id);
  }
  assert.match(source, /descripcion_mercancia, carpeta_sharepoint_url, reserva_hilo_correo e instrucciones_reserva no se muestran/);
});
