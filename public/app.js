/**
 * COMEX Track - Sistema de Control y Seguimiento Logístico de Exportaciones
 * Lógica de frontend, gestión de estado y conexión directa con Supabase
 */

// ----------------------------------------------------------------------------
// 1. CONFIGURACIÓN Y CLIENTE SUPABASE
// ----------------------------------------------------------------------------
// La URL y la llave anon (pública por diseño) se leen de /api/config.
// Todas las consultas se hacen como el usuario que inició sesión, así que aplican los permisos (RLS) de Supabase.
// En este código NO hay ninguna llave secreta.
let supabaseClient = null;

const $id = (x) => document.getElementById(x);
function showLogin(msg) {
    $id('loginMsg').textContent = msg || '';
    $id('loginMsg').classList.toggle('hidden', !msg);
    $id('loginOverlay').classList.remove('hidden');
    $id('userBox').classList.add('hidden'); $id('userBox').classList.remove('flex');
    setTimeout(() => $id('loginEmail') && $id('loginEmail').focus(), 0);
}
function hideLogin(email) {
    $id('loginOverlay').classList.add('hidden');
    $id('loginMsg').textContent = ''; $id('loginMsg').classList.add('hidden');
    if (email) { $id('userEmail').textContent = email; const bl = $id('btnLogout'); if (bl) { bl.title = `Sesión: ${email}`; bl.setAttribute('aria-label', `Cerrar sesión (${email})`); } $id('userBox').classList.remove('hidden'); $id('userBox').classList.add('flex'); }
}
// Usa el nombre del responsable a partir del correo (catalina.white@... -> Catalina).
// Con un correo que no corresponde a un responsable (p. ej. el usuario compartido) no cambia nada:
// queda lo que la persona eligió en este navegador (localStorage) o vacío.
function syncUserFromEmail(email) {
    const first = String(email || '').split('@')[0].split(/[._-]/)[0];
    if (!first) return;
    const name = first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
    const sel = $id('globalUserSelector');
    if (sel && [...sel.options].some(o => o.value === name)) {
        AppState.currentUser = name; sel.value = name; localStorage.setItem('comex_active_user', name);
    }
}
let appStarted = false;
async function startApp(session) {
    const email = session.user && session.user.email;
    hideLogin(email);
    syncUserFromEmail(email);
    if (appStarted) { await checkDatabaseAndLoad(); return; }
    appStarted = true;
    initUserSelector();
    syncUserFromEmail(email);
    initDateInputs();
    setupNavigation();
    await checkDatabaseAndLoad();
}
async function initAuth() {
    let cfg;
    try {
        const r = await fetch('/api/config', { cache: 'no-store' });
        cfg = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(cfg.message || `Error ${r.status}`);
    } catch (e) {
        return showLogin('No pude leer la configuración del servidor: ' + e.message);
    }
    supabaseClient = supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, storageKey: 'comex-export-auth' },
    });
    supabaseClient.auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT') showLogin($id('loginMsg').textContent);
    });
    $id('loginForm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const email = $id('loginEmail').value.trim(), password = $id('loginPwd').value;
        if (!email || !password) return;
        $id('loginBtn').disabled = true; $id('loginBtn').textContent = 'Entrando…';
        const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
        $id('loginBtn').disabled = false; $id('loginBtn').textContent = 'Entrar';
        if (error) {
            return showLogin(/invalid login/i.test(error.message) ? 'Correo o contraseña incorrectos.'
                : /not confirmed/i.test(error.message) ? 'El correo no está confirmado.' : 'No pude iniciar sesión: ' + error.message);
        }
        $id('loginPwd').value = '';
        startApp(data.session);
    });
    $id('btnLogout').addEventListener('click', async () => { await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {}); showLogin(''); });
    const { data } = await supabaseClient.auth.getSession();
    if (data && data.session) startApp(data.session); else showLogin('');
}

// ----------------------------------------------------------------------------
// 2. ESTADO GLOBAL DE LA APLICACIÓN
// ----------------------------------------------------------------------------
const AppState = {
    currentUser: localStorage.getItem('comex_active_user') || '',  // sin valor por defecto: con el usuario compartido cada persona lo elige
    activeTab: 'operations', // 'operations', 'new_operation', 'detail', 'dashboard'
    catalogs: {
        responsables: [],
        clientes: [],
        navieras: [],
        agentes_carga: [],
        etapas: []
    },
    operations: [],
    selectedOperationId: null,
    selectedOperation: null,
    filters: {
        search: '',
        etapa: '',
        responsable: '',
        modalidad: '',
        estado: 'activa',
        soloActivas: true
    },
    dashboard: {
        countryFilter: '',
        incotermFilter: '',
        charts: {}
    },
    databaseReady: true
};

// ----------------------------------------------------------------------------
// 3. COLORES Y SEMÁNTICA DE LAS 9 ETAPAS
// ----------------------------------------------------------------------------
function ordenActual(op) {
    const v = op ? op.etapa_actual_orden : null;
    if (v === null || v === undefined || v === '') return 1;
    const n = Number(v);
    return Number.isFinite(n) ? n : 1;
}
function esPorConfirmar(op) { return !!op && ordenActual(op) === 0; }
function esFantasma(op) { return !!op && op.estado === 'fantasma'; }

const ETAPA_COLORS = {
    0: { bg: 'bg-yellow-50', text: 'text-yellow-800', border: 'border-yellow-400 border-dashed', dot: 'bg-yellow-600' },
    1: { bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-200', dot: 'bg-blue-600' },
    2: { bg: 'bg-indigo-50', text: 'text-indigo-700', border: 'border-indigo-200', dot: 'bg-indigo-600' },
    3: { bg: 'bg-purple-50', text: 'text-purple-700', border: 'border-purple-200', dot: 'bg-purple-600' },
    4: { bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200', dot: 'bg-amber-600' },
    5: { bg: 'bg-orange-50', text: 'text-orange-700', border: 'border-orange-200', dot: 'bg-orange-600' },
    6: { bg: 'bg-cyan-50', text: 'text-cyan-700', border: 'border-cyan-200', dot: 'bg-cyan-600' },
    7: { bg: 'bg-teal-50', text: 'text-teal-700', border: 'border-teal-200', dot: 'bg-teal-600' },
    8: { bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200', dot: 'bg-emerald-600' }
};

// ----------------------------------------------------------------------------
// 3.1 UMBRALES DE ESTANCAMIENTO POR ETAPA (EDITABLE)
// ----------------------------------------------------------------------------
// Días calendario que una FP activa puede llevar en su etapa actual (desde la
// fecha de la última etapa registrada) antes de marcarse como ATRASADA.
// Base: historial real de etapas en Supabase (mediana / P90 por tramo, nov-2026),
// redondeado con margen. Para ajustar una alerta, cambia solo el número aquí.
const UMBRALES_ESTANCAMIENTO = {
    diasPorEtapa: {
        0: null, // Por confirmar: sin límite ni alertas.
        1: 7,   // Modulación final -> Pedido en SAP (OV). Histórico: casi siempre el mismo día.
        2: 30,  // Pedido en SAP -> Entregado a CEDI (producción). Mediana 19 d, P90 41 d.
        3: 14,  // Entregado a CEDI -> Despacho a puerto. Mediana 6 d, P90 14 d.
        4: 5,   // Despacho a puerto -> Ingreso a puerto (tránsito terrestre). Mediana 2 d, P90 3 d.
        5: 14,  // Ingreso a puerto -> Embarque (zarpe). Mediana 5 d, P90 14 d.
        6: 21,  // Embarque -> Llegada a puerto destino (tránsito marítimo). Mediana 7 d, P90 12 d; margen para Guyana/Surinam.
        7: 10,  // Llegada a puerto destino -> Bodega cliente. Mediana 8,5 d, máx. 9 d.
        8: null // Última etapa: no genera alerta.
    },
    // A partir de estos días sin registrar nada, lo más probable es que la FP ya avanzó
    // y el tracker no se actualizó: se muestra aparte, en gris, como "Sin actualizar".
    diasSinActualizar: 60,

    // Hitos en paralelo (no son etapas de la secuencia; corren junto a ellas).
    hitos: {
        // Estibas: el plazo inicia con el correo de Ventas Internas del pedido CONFIRMADO
        // y se cumple con el primer correo "PEDIDO DE ESTIBAS" a Focolsa (reglas KPI).
        estibas: { diasHabiles: 7 },
        // Booking: según el proceso va en D-28 a D-21 del zarpe y es requisito del cargue en CEDI.
        // Atrasado si la FP ya llegó a esta etapa sin booking, o si faltan menos de
        // diasAntesEtd días para el ETD programado.
        booking: { requeridoAntesDeEtapa: 3, diasAntesEtd: 21, noAplicaModalidades: ['terrestre', 'courier'] },
        // Factura: la decide el cierre de mes y es requisito de los documentos de aduana (D-4/5).
        // Atrasada si la FP ya llegó a esta etapa sin factura final vigente.
        factura: { requeridaAntesDeEtapa: 4 },
        // Después del zarpe (etapa 6) los hitos que falten no generan alerta: se muestran como
        // "sin registro" (son FP antiguas o cargadas antes de estos campos).
        sinAlertaDesdeEtapa: 6
    }
};

function diasSinMovimiento(op) {
    if (op && typeof op.dias_sin_movimiento === 'number') return Math.max(0, op.dias_sin_movimiento);
    const ref = (op && (op.fecha_ultima_etapa || op.created_at)) || null;
    if (!ref) return 0;
    return Math.max(0, Math.floor((new Date() - new Date(ref)) / 86400000));
}

// Devuelve { nivel: 'ok' | 'atrasada' | 'sin_actualizar', dias, umbral }
function evaluarEstancamiento(op) {
    const dias = diasSinMovimiento(op);
    if (op && (esFantasma(op) || esPorConfirmar(op))) {
        return { nivel: 'ok', dias, umbral: null, especial: esFantasma(op) ? 'fantasma' : 'por_confirmar' };
    }
    const umbral = UMBRALES_ESTANCAMIENTO.diasPorEtapa[op && op.etapa_actual_orden];
    if (!op || op.estado !== 'activa' || umbral == null || dias < umbral) return { nivel: 'ok', dias, umbral };
    if (dias >= UMBRALES_ESTANCAMIENTO.diasSinActualizar) return { nivel: 'sin_actualizar', dias, umbral };
    return { nivel: 'atrasada', dias, umbral };
}

function badgeEstancamiento(ev) {
    if (ev.especial === 'fantasma') {
        return '<span class="text-xs text-slate-500 whitespace-nowrap" title="Pedido fantasma: no genera alertas">Sin alertas</span>';
    }
    if (ev.especial === 'por_confirmar') {
        return '<span class="text-xs text-slate-600 whitespace-nowrap" title="Pedido por confirmar: no tiene límite de días">' + ev.dias + ' días · sin límite</span>';
    }
    if (ev.nivel === 'atrasada') {
        return `<span class="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded border whitespace-nowrap bg-amber-50 text-amber-800 border-amber-200" title="Atrasada: supera el límite de ${ev.umbral} días para esta etapa">
            <i data-lucide="clock" class="w-3 h-3"></i> ${ev.dias} d · límite ${ev.umbral}</span>`;
    }
    if (ev.nivel === 'sin_actualizar') {
        return `<span class="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap bg-slate-100 text-slate-600 border-slate-200" title="Sin registros hace ${ev.dias} días: probablemente ya avanzó. Actualiza la etapa o cierra la FP.">
            Sin actualizar · ${ev.dias} d</span>`;
    }
    return `<span class="text-xs text-slate-600 whitespace-nowrap">${ev.dias} días</span>`;
}

// ----------------------------------------------------------------------------
// 3.1.1 HITOS EN PARALELO: ESTIBAS, BOOKING, FACTURA / CARTERA
// ----------------------------------------------------------------------------
// Las columnas estibas_* y booking_* llegan con la migración 20261110_hitos_paralelos.sql.
// Mientras no existan, la app lo detecta y muestra estos hitos como "sin activar" (no rompe nada).
function hitosColumnasDisponibles() {
    return (AppState.operations || []).some(o => o && Object.prototype.hasOwnProperty.call(o, 'estibas_inicio_at'));
}

function sumarDiasHabiles(fecha, n) {
    // Aproximación sin festivos: el valor oficial es estibas_vence_at, que calcula la automatización con festivos CO.
    const d = new Date(fecha);
    let k = 0;
    while (k < n) { d.setDate(d.getDate() + 1); const w = d.getDay(); if (w !== 0 && w !== 6) k++; }
    return d;
}

// Formato único de fechas: dd/mm/aaaa (y dd/mm/aaaa hh:mm cuando importa la hora).
const _pad2 = n => String(n).padStart(2, '0');
const _aFecha = v => {
    if (v instanceof Date) return v;
    const s = String(v);
    // 'aaaa-mm-dd' sin hora: mediodía local para que no cambie de día por zona horaria
    return new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T12:00:00' : s);
};
function fmtFecha(v, vacio = '') {
    if (!v) return vacio;
    const d = _aFecha(v);
    return isNaN(d) ? String(v) : `${_pad2(d.getDate())}/${_pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}
function fmtFechaHora(v, vacio = '') {
    if (!v) return vacio;
    const d = _aFecha(v);
    return isNaN(d) ? String(v) : `${fmtFecha(d)} ${_pad2(d.getHours())}:${_pad2(d.getMinutes())}`;
}
const fmtFechaCorta = v => fmtFecha(v);
// Números con coma decimal (47,5).
const fmtNum = (v, dec = 1) => Number(v).toLocaleString('es-CO', { maximumFractionDigits: dec });
// Formato único de moneda: USD 64.935,33 (separador de miles con punto, decimales con coma).
function fmtUSD(v, decimales = 2) {
    const n = Number(v);
    if (v === null || v === undefined || v === '' || isNaN(n)) return '';
    return 'USD ' + n.toLocaleString('es-CO', { minimumFractionDigits: decimales, maximumFractionDigits: decimales });
}

// Cada hito devuelve { estado, texto, detalle }.
// estado: 'cumplido' | 'pendiente' | 'atrasado' | 'no_aplica' | 'sin_dato' | 'sin_activar'
function evaluarHitos(op) {
    const cfg = UMBRALES_ESTANCAMIENTO.hitos;
    const etapa = ordenActual(op);
    if (esFantasma(op) || etapa === 0) {
        const fantasma = esFantasma(op);
        const detalle = fantasma ? 'Pedido fantasma: no genera alertas.' : 'Se activa al pasar a 1. Modulación final.';
        const estado = fantasma ? 'no_aplica' : 'sin_activar';
        return {
            estibas: { estado, texto: 'Estibas', detalle },
            booking: { estado, texto: 'Booking', detalle },
            factura: { estado, texto: 'Factura', detalle }
        };
    }
    const hoy = new Date();
    const conColumnas = hitosColumnasDisponibles();
    // Tras el zarpe, o si la FP lleva 60+ días sin registros ("Sin actualizar"), lo que falte no alerta.
    const despuesZarpe = etapa >= cfg.sinAlertaDesdeEtapa || evaluarEstancamiento(op).nivel === 'sin_actualizar';
    const res = {};

    // --- Estibas
    if (!conColumnas) res.estibas = { estado: 'sin_activar', texto: 'Estibas', detalle: 'Se activa al aplicar la migración de hitos.' };
    else if (op.estibas_requeridas === false) res.estibas = { estado: 'no_aplica', texto: 'Estibas', detalle: 'No requiere estibas.' };
    else if (op.estibas_pedidas_at) {
        const vence = op.estibas_vence_at ? new Date(op.estibas_vence_at) : (op.estibas_inicio_at ? sumarDiasHabiles(op.estibas_inicio_at, cfg.estibas.diasHabiles) : null);
        const tarde = vence && new Date(op.estibas_pedidas_at) > vence;
        res.estibas = { estado: 'cumplido', texto: 'Estibas', detalle: `Pedidas a Focolsa el ${fmtFechaCorta(op.estibas_pedidas_at)}${tarde ? ' (tarde)' : ''}.`, tarde };
    } else if (op.estibas_inicio_at) {
        const vence = op.estibas_vence_at ? new Date(op.estibas_vence_at) : sumarDiasHabiles(op.estibas_inicio_at, cfg.estibas.diasHabiles);
        const atrasado = hoy > vence && !despuesZarpe;
        res.estibas = { estado: atrasado ? 'atrasado' : 'pendiente', texto: 'Estibas', detalle: `Plazo desde ${fmtFechaCorta(op.estibas_inicio_at)}; vence ${fmtFechaCorta(vence)} (${cfg.estibas.diasHabiles} días hábiles).` };
    } else res.estibas = { estado: 'sin_dato', texto: 'Estibas', detalle: etapa >= 2 ? 'Sin correo de Ventas Internas registrado.' : 'Inicia con el pedido confirmado.' };

    // --- Booking
    const modal = String(op.modalidad || '').toLowerCase();
    if (cfg.booking.noAplicaModalidades.includes(modal)) res.booking = { estado: 'no_aplica', texto: 'Booking', detalle: `No aplica para ${op.modalidad}.` };
    else if (!conColumnas) res.booking = { estado: 'sin_activar', texto: 'Booking', detalle: 'Se activa al aplicar la migración de hitos.' };
    else if (op.booking_numero || op.booking_confirmado_at) {
        res.booking = { estado: 'cumplido', texto: 'Booking', detalle: `${op.booking_numero ? 'N° ' + op.booking_numero : 'Confirmado'}${op.booking_confirmado_at ? ' · ' + fmtFechaCorta(op.booking_confirmado_at) : ''}${op.booking_etd ? ' · ETD ' + fmtFechaCorta(op.booking_etd) : ''}` };
    } else if (despuesZarpe || op.documento_transporte) {
        res.booking = { estado: 'sin_dato', texto: 'Booking', detalle: despuesZarpe ? 'Ya zarpó; no se registró el booking.' : 'Hay documento de transporte; falta registrar el booking.' };
    } else {
        const etd = op.booking_etd || op.fecha_programada_despacho;
        const porEtapa = etapa >= cfg.booking.requeridoAntesDeEtapa;
        const porEtd = etd && (new Date(etd + 'T12:00:00') - hoy) / 86400000 < cfg.booking.diasAntesEtd;
        res.booking = { estado: (porEtapa || porEtd) ? 'atrasado' : 'pendiente', texto: 'Booking',
            detalle: porEtapa ? 'La FP ya está en CEDI o después y no tiene booking.' : porEtd ? `Faltan menos de ${cfg.booking.diasAntesEtd} días para el ETD ${fmtFechaCorta(etd)}.` : 'Se pide en D-28 a D-21 del zarpe.' };
    }

    // --- Factura (usa facturas existentes) y cartera (saldo_usd de REVISION CARTERA EXTERIOR)
    const vigentes = facturasVigentes(op);
    const saldo = vigentes.reduce((a, f) => a + (parseFloat(f.saldo_usd) || 0), 0);
    const conSaldo = vigentes.some(f => f.saldo_usd != null);
    const cartera = conSaldo ? (saldo > 0.5 ? `Saldo por cobrar ${fmtUSD(saldo)}` : 'Sin saldo en cartera') : '';
    if (vigentes.length > 0) {
        const total = totalFacturadoUsd(op);
        res.factura = { estado: 'cumplido', texto: 'Factura', detalle: `${vigentes.length} factura${vigentes.length === 1 ? '' : 's'} final${vigentes.length === 1 ? '' : 'es'}${total > 0 ? ' · ' + fmtUSD(total) : ''}.${cartera ? ' ' + cartera + '.' : ''}`, saldo: conSaldo ? saldo : null };
    } else {
        const atrasado = etapa >= cfg.factura.requeridaAntesDeEtapa && !despuesZarpe;
        res.factura = { estado: atrasado ? 'atrasado' : (despuesZarpe ? 'sin_dato' : 'pendiente'), texto: 'Factura',
            detalle: `Sin factura final registrada${atrasado ? ': se necesita antes del despacho a puerto.' : '.'}${cartera ? ' ' + cartera + '.' : ''}` };
    }
    return res;
}

const HITO_ESTILOS = {
    cumplido:    { cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', icon: 'check' },
    pendiente:   { cls: 'bg-white text-slate-700 border-slate-300', icon: 'circle-dashed' },
    atrasado:    { cls: 'bg-amber-50 text-amber-800 border-amber-300', icon: 'clock' },
    no_aplica:   { cls: 'bg-slate-50 text-slate-500 border-slate-200', icon: 'minus' },
    sin_dato:    { cls: 'bg-slate-50 text-slate-500 border-slate-200', icon: 'help-circle' },
    sin_activar: { cls: 'bg-slate-50 text-slate-500 border-slate-200 border-dashed', icon: 'lock' }
};
const HITO_ESTADO_TXT = { cumplido: 'Cumplido', pendiente: 'Pendiente', atrasado: 'Atrasado', no_aplica: 'No aplica', sin_dato: 'Sin registro', sin_activar: 'Sin activar' };


// ----------------------------------------------------------------------------
// 3.1.2 RESERVA / BOOKING: estado de reserva (Fase 3)
// ----------------------------------------------------------------------------
const RESERVA_ESTADOS = {
    sin_solicitar:                   { label: 'Sin solicitar',                     cls: 'bg-white text-slate-700 border-slate-300' },
    itinerarios_solicitados:         { label: 'Itinerarios solicitados',           cls: 'bg-blue-50 text-blue-800 border-blue-200' },
    itinerarios_recibidos:           { label: 'Itinerarios recibidos',             cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
    pendiente_aprobacion_itinerario: { label: 'Pendiente de aprobación de itinerario', cls: 'bg-amber-50 text-amber-800 border-amber-300' },
    itinerario_aprobado:             { label: 'Itinerario aprobado',               cls: 'bg-purple-50 text-purple-700 border-purple-200' },
    reserva_solicitada:              { label: 'Reserva solicitada',                cls: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
    reserva_confirmada:              { label: 'Reserva confirmada',                cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
    reprogramada:                    { label: 'Reprogramada',                      cls: 'bg-orange-50 text-orange-700 border-orange-200' },
    cancelada:                       { label: 'Cancelada',                         cls: 'bg-rose-50 text-rose-800 border-rose-200' },
    no_aplica:                       { label: 'No aplica',                         cls: 'bg-slate-50 text-slate-500 border-slate-200' }
};
const RESERVA_CANALES = { naviera_directa: 'Naviera directa', agente_carga: 'Agente de carga' };
const SOLICITUD_ESTADOS = { pendiente: 'Pendiente', respondida: 'Respondida', aprobada: 'Aprobada', descartada: 'Descartada', cancelada: 'Cancelada' };

function reservaEstadoInfo(estado) {
    return RESERVA_ESTADOS[estado] || RESERVA_ESTADOS.sin_solicitar;
}
// Grupo de modalidad para adaptar la información logística mostrada.
function grupoModalidad(modalidad) {
    const m = String(modalidad || '').trim().toLowerCase();
    if (m === 'fcl') return 'fcl';
    if (m === 'lcl' || m === 'aéreo' || m === 'aereo') return 'lcl_aereo';
    if (m === 'terrestre' || m === 'courier') return 'no_aplica';
    return 'otro';
}
// [{tipo:"40'HC",cantidad:1},{tipo:"20'ST",cantidad:2}] -> "1× 40'HC, 2× 20'ST"
function fmtEquipos(equipos) {
    let arr = equipos;
    if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch (e) { return ''; } }
    if (!Array.isArray(arr)) return '';
    return arr.filter(e => e && (e.tipo || e.cantidad != null))
        .map(e => (`${e.cantidad != null && e.cantidad !== '' ? e.cantidad + '× ' : ''}${e.tipo || ''}`).trim())
        .join(', ');
}
// Solo se permite http:// o https:// (evita javascript: u otros esquemas).
function urlSegura(url) {
    const s = String(url || '').trim();
    return /^https?:\/\/[^\s]+$/i.test(s) ? s : null;
}
// Filas del editor [{tipo, cantidad}] -> arreglo JSON o null si está vacío. Devuelve { valor, error }.
function serializarEquipos(filas) {
    const out = [];
    for (const f of (filas || [])) {
        const tipo = String(f.tipo || '').trim();
        const cantRaw = String(f.cantidad ?? '').trim();
        if (!tipo && !cantRaw) continue;
        if (!tipo) return { valor: null, error: 'Indica el tipo de equipo en cada fila.' };
        const cantidad = Number(cantRaw);
        if (!cantRaw || !Number.isFinite(cantidad) || cantidad <= 0 || !Number.isInteger(cantidad)) return { valor: null, error: 'La cantidad de ' + tipo + ' debe ser un número entero mayor que 0.' };
        out.push({ tipo, cantidad });
    }
    return { valor: out.length ? out : null, error: null };
}
// Diferencias entre la operación actual y los cambios propuestos (para auditoría humana).
function diffCambiosReserva(op, cambios) {
    const norm = v => {
        if (v === undefined || v === null || v === '') return null;
        if (typeof v === 'object') return JSON.stringify(v);
        return String(v);
    };
    const res = [];
    Object.keys(cambios || {}).forEach(campo => {
        if (campo === 'reserva_ultima_gestion_at') return;
        let antes = op ? op[campo] : null;
        let nuevo = cambios[campo];
        if (campo === 'booking_confirmado_at' && antes) antes = String(antes).slice(0, 10);
        if (norm(antes) !== norm(nuevo)) res.push({ campo, valor_anterior: norm(antes), valor_nuevo: norm(nuevo) });
    });
    return res;
}
function reservaBadge(estado) {
    const e = reservaEstadoInfo(estado);
    return `<span class="inline-flex items-center px-2 py-0.5 rounded border text-xs font-semibold whitespace-nowrap ${e.cls}">${escapeHtml(e.label)}</span>`;
}

const HITO_CORTO = { Estibas: 'Est.', Booking: 'Book.', Factura: 'Fact.' };
function chipHito(h, corto) {
    const st = HITO_ESTILOS[h.estado] || HITO_ESTILOS.sin_dato;
    const label = corto ? (HITO_CORTO[h.texto] || h.texto) : h.texto;
    return `<span class="inline-flex items-center gap-0.5 px-1 py-0.5 rounded border text-xs font-semibold whitespace-nowrap ${st.cls}" title="${escapeHtml(h.texto + ': ' + HITO_ESTADO_TXT[h.estado] + (h.tarde ? ' (tarde)' : '') + '. ' + (h.detalle || ''))}">
        <i data-lucide="${st.icon}" class="w-3 h-3"></i>${escapeHtml(label)}${h.tarde ? '*' : ''}</span>`;
}

function chipsHitos(op) {
    const h = evaluarHitos(op);
    return `<div class="flex flex-nowrap gap-1">${chipHito(h.estibas, true)}${chipBookingReserva(op, h.booking)}${chipHito(h.factura, true)}</div>`;
}

// Carriles bajo la línea de tiempo: cada hito ocupa las columnas de las etapas con las que corre.
function renderHitosParalelos(op) {
    const cont = document.getElementById('hitosParalelosContainer');
    if (!cont) return;
    const h = evaluarHitos(op);
    const cfg = UMBRALES_ESTANCAMIENTO.hitos;
    const conColumnas = hitosColumnasDisponibles();
    const inactivo = esFantasma(op) || esPorConfirmar(op);
    const carriles = [
        { key: 'estibas', titulo: 'Estibas', ventana: 'Corre con etapas 2–3 (producción)', regla: `Pedirlas a Focolsa en ${cfg.estibas.diasHabiles} días hábiles desde el pedido confirmado.`, desde: 2, hasta: 3, accion: conColumnas && op.estibas_requeridas !== false && !op.estibas_pedidas_at ? 'estibas' : null },
        { key: 'booking', titulo: 'Booking', ventana: 'Corre con etapas 2–3, antes del cargue en CEDI', regla: `D-28 a D-21 del zarpe; obligatorio antes de la etapa ${cfg.booking.requeridoAntesDeEtapa}.`, desde: 2, hasta: 3, accion: conColumnas && h.booking.estado !== 'no_aplica' ? 'booking' : null },
        { key: 'factura', titulo: 'Factura y cartera', ventana: 'Antes del despacho a puerto', regla: `Factura final vigente antes de la etapa ${cfg.factura.requeridaAntesDeEtapa}. El saldo viene de REVISION CARTERA EXTERIOR.`, desde: 2, hasta: 4, accion: null }
    ];
    const etapas = AppState.catalogs.etapas || [];
    const posicion = orden => {
        const i = etapas.findIndex(e => Number(e.orden) === orden);
        return i >= 0 ? i + 1 : orden + 1;
    };
    cont.innerHTML = carriles.map(c => {
        const inicio = posicion(c.desde), fin = posicion(c.hasta) + 1;
        const x = h[c.key]; const st = HITO_ESTILOS[x.estado] || HITO_ESTILOS.sin_dato;
        return `
        <div class="fp-etapas-grid fp-hito-grid items-stretch" style="--fp-cols: ${etapas.length || 9}">
            <div class="fp-hito-card border rounded-xl px-3 py-2 flex items-center justify-between gap-3 ${st.cls}" style="--fp-inicio: ${inicio}; --fp-fin: ${fin}">
                <div class="min-w-0">
                    <div class="flex items-center gap-1.5 text-xs font-bold"><i data-lucide="${st.icon}" class="w-3.5 h-3.5"></i>${escapeHtml(c.titulo)} · ${HITO_ESTADO_TXT[x.estado]}${x.tarde ? ' (tarde)' : ''}</div>
                    <div class="text-xs mt-0.5">${escapeHtml(x.detalle || '')}</div>
                </div>
                ${c.accion && !inactivo ? `<button type="button" onclick="openHitoModal('${c.accion}')" class="shrink-0 px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold">Registrar</button>` : ''}
            </div>
            <div class="fp-hito-regla items-center text-xs text-slate-500" style="--fp-inicio: ${fin}">${escapeHtml(c.ventana)}. ${escapeHtml(c.regla)}</div>
        </div>`;
    }).join('') + (conColumnas ? '' : `<p class="text-xs text-slate-500">Estibas y booking se activan cuando se aplique la migración de hitos en Supabase. La factura ya usa los datos actuales.</p>`);
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

function openHitoModal(tipo) {
    const op = AppState.selectedOperation; if (!op) return;
    const m = document.getElementById('modalHito'); if (!m) return;
    document.getElementById('modalHitoTipo').value = tipo;
    document.getElementById('modalHitoTitulo').textContent = tipo === 'estibas' ? `Estibas pedidas · ${op.fp}` : `Booking · ${op.fp}`;
    document.getElementById('modalHitoEstibas').classList.toggle('hidden', tipo !== 'estibas');
    document.getElementById('modalHitoBooking').classList.toggle('hidden', tipo !== 'booking');
    const hoy = new Date().toISOString().slice(0, 10);
    document.getElementById('modalHitoEstibasFecha').value = hoy;
    document.getElementById('modalHitoBookingNumero').value = op.booking_numero || '';
    document.getElementById('modalHitoBookingFecha').value = (op.booking_confirmado_at || '').slice(0, 10) || hoy;
    document.getElementById('modalHitoBookingEtd').value = op.booking_etd || '';
    llenarModalReserva(op);
    const caja = document.getElementById('modalHitoCaja');
    if (caja) { caja.classList.toggle('max-w-2xl', tipo === 'booking'); caja.classList.toggle('max-w-md', tipo !== 'booking'); }
    m.classList.remove('hidden');
}
function closeHitoModal() { const m = document.getElementById('modalHito'); if (m) m.classList.add('hidden'); }

// Chip "Book." de la tabla principal: mismo tamaño y posición; solo cambian color y tooltip según reserva_estado.
// Si la columna aún no existe en la respuesta, conserva el chip anterior.
function chipBookingReserva(op, h) {
    if (op && (esFantasma(op) || esPorConfirmar(op))) return chipHito(h, true);
    if (!op || !Object.prototype.hasOwnProperty.call(op, 'reserva_estado')) return chipHito(h, true);
    const estado = op.reserva_estado || 'sin_solicitar';
    const e = reservaEstadoInfo(estado);
    const icon = estado === 'reserva_confirmada' ? 'check' : estado === 'no_aplica' ? 'minus' : estado === 'cancelada' ? 'x' : estado === 'pendiente_aprobacion_itinerario' || estado === 'reprogramada' ? 'clock' : 'circle-dashed';
    const extra = h && h.detalle ? ' ' + h.detalle : '';
    return `<span class="inline-flex items-center gap-0.5 px-1 py-0.5 rounded border text-xs font-semibold whitespace-nowrap ${e.cls}" title="${escapeHtml('Booking · Reserva: ' + e.label + '.' + extra)}">
        <i data-lucide="${icon}" class="w-3 h-3"></i>Book.</span>`;
}

// Etiquetas legibles para identificadores técnicos de reserva (no se muestran los valores crudos).
function etiquetaHiloReserva(v) {
    const vinculado = !(v === null || v === undefined || String(v).trim() === '');
    return vinculado
        ? '<span class="fp-badge fp-badge-ok"><i data-lucide="link" class="w-3 h-3"></i>Hilo vinculado</span>'
        : '<span class="fp-badge fp-badge-neutro">Sin vincular</span>';
}
function etiquetaFuenteBooking(v) {
    const s = (v === null || v === undefined) ? '' : String(v).trim();
    if (!s) return '<span class="text-slate-500">Sin dato</span>';
    const low = s.toLowerCase();
    let label = 'Registrado';
    if (low.startsWith('correo:')) label = 'Correo';
    else if (low.startsWith('manual:')) {
        const nombre = s.slice(s.indexOf(':') + 1).trim();
        label = (nombre && nombre.length <= 20) ? 'Manual (' + nombre + ')' : 'Manual';
    }
    return '<span class="fp-badge fp-badge-neutro">' + escapeHtml(label) + '</span>';
}

// Tarjeta plegable «Reserva / Booking» del Detalle de FP.
async function cargarSolicitudesReserva(operacionId) {
    try {
        const { data, error } = await supabaseClient
            .from('reservas_solicitudes')
            .select('id, canal, proveedor_nombre, tipo_solicitud, estado, hilo_correo, detalle, enviada_at, ultima_gestion_at')
            .eq('operacion_id', operacionId)
            .order('ultima_gestion_at', { ascending: false })
            .limit(10);
        if (error) return [];
        return data || [];
    } catch (e) {
        return [];
    }
}

function renderReservaCard(op, solicitudes) {
    const cont = document.getElementById('reservaBookingCardBody');
    const badge = document.getElementById('reservaBookingCardBadge');
    if (!cont) return;
    const estado = op.reserva_estado || 'sin_solicitar';
    if (badge) badge.innerHTML = reservaBadge(estado);
    const grupo = grupoModalidad(op.modalidad);
    const vacio = '<span class="text-slate-500">Sin dato</span>';
    const txt = v => (v === null || v === undefined || v === '') ? vacio : escapeHtml(v);
    const item = (label, html) => `<div><div class="text-xs text-slate-500">${escapeHtml(label)}</div><div class="text-sm text-slate-800 font-medium">${html}</div></div>`;
    const num = (v, suf) => (v === null || v === undefined || v === '') ? vacio : `<span>${escapeHtml(fmtNum(v, 3))}</span>${suf}`;
    const filas = [];

    if (grupo === 'no_aplica') {
        filas.push(item('Reserva', reservaBadge(op.reserva_estado || 'no_aplica')));
    } else {
        if (grupo === 'fcl') filas.push(item('Equipos (modulación)', fmtEquipos(op.equipos) ? escapeHtml(fmtEquipos(op.equipos)) : vacio));
        filas.push(item(grupo === 'lcl_aereo' && String(op.modalidad).toLowerCase().startsWith('a') ? 'Aeropuerto origen' : 'Puerto origen', txt(op.puerto_origen)));
        filas.push(item(grupo === 'lcl_aereo' && String(op.modalidad).toLowerCase().startsWith('a') ? 'Aeropuerto destino' : 'Puerto destino', txt(op.puerto_destino)));
        filas.push(item('Peso bruto (kg)', num(op.peso_bruto_kg, '')));
        if (grupo === 'lcl_aereo') {
            filas.push(item('Volumen (m³)', num(op.volumen_m3, '')));
            filas.push(item('Bultos', txt(op.bultos)));
        }
    }
    filas.push(item('Motonave / Viaje', (op.motonave_viaje === null || op.motonave_viaje === undefined || op.motonave_viaje === '') ? '<span class="text-slate-500">Sin asignar</span>' : escapeHtml(op.motonave_viaje)));
    filas.push(item('Fecha disponibilidad carga', op.fecha_disponibilidad_carga ? escapeHtml(fmtFecha(op.fecha_disponibilidad_carga)) : vacio));
    filas.push(item('Fecha programada despacho', op.fecha_programada_despacho ? escapeHtml(fmtFecha(op.fecha_programada_despacho)) : vacio));

    if (grupo !== 'no_aplica') {
        filas.push(item('Estado de reserva', reservaBadge(estado)));
        filas.push(item('Canal', op.reserva_canal ? escapeHtml(RESERVA_CANALES[op.reserva_canal] || op.reserva_canal) : vacio));
        filas.push(item('Última gestión', op.reserva_ultima_gestion_at ? escapeHtml(fmtFechaHora(op.reserva_ultima_gestion_at)) : vacio));
        filas.push(item('N° booking', txt(op.booking_numero)));
        filas.push(item('ETD booking', op.booking_etd ? escapeHtml(fmtFecha(op.booking_etd)) : vacio));
        filas.push(item('ETA booking', op.booking_eta ? escapeHtml(fmtFecha(op.booking_eta)) : vacio));
        filas.push(item('Cut-off', op.booking_cutoff_at ? escapeHtml(fmtFechaHora(op.booking_cutoff_at)) : vacio));
        filas.push(item('Fuente booking', etiquetaFuenteBooking(op.booking_fuente)));
    }

    let solHtml = '';
    if (grupo !== 'no_aplica') {
        const sols = solicitudes || [];
        solHtml = `<div class="pt-3 border-t border-slate-100"><div class="text-xs font-bold text-slate-700 mb-2">Solicitudes registradas</div>` +
            (sols.length === 0 ? '<p class="text-xs text-slate-500">Sin solicitudes registradas.</p>' :
            `<ul class="space-y-1">` + sols.map(s => {
                const pend = s.estado === 'pendiente';
                return `<li class="text-xs px-2 py-1 rounded border ${pend ? 'bg-amber-50 border-amber-300 text-amber-900 font-semibold' : 'bg-slate-50 border-slate-200 text-slate-700'}">
                    ${escapeHtml(s.tipo_solicitud === 'itinerario' ? 'Itinerario' : 'Reserva')} · ${escapeHtml(s.proveedor_nombre || '')} · ${escapeHtml(RESERVA_CANALES[s.canal] || s.canal || '')} · ${escapeHtml(SOLICITUD_ESTADOS[s.estado] || s.estado || '')}
                    <span class="font-normal">· última gestión ${escapeHtml(fmtFechaHora(s.ultima_gestion_at, '-'))}</span></li>`;
            }).join('') + '</ul>') + '</div>';
    }

    cont.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">${filas.join('')}</div>` + solHtml +
        `<div class="pt-2 flex justify-end"><button type="button" onclick="openHitoModal('booking')" class="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold">Editar Reserva / Booking</button></div>`;
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

// ---- Editor de equipos (solo FCL) dentro del modal Booking ----
function agregarFilaEquipo(tipo = '', cantidad = '') {
    const cont = document.getElementById('modalReservaEquiposFilas');
    if (!cont) return;
    const div = document.createElement('div');
    div.className = 'grid grid-cols-3 gap-2 items-center';
    div.setAttribute('data-equipo-fila', '1');
    div.innerHTML = `<input type="text" data-equipo-tipo placeholder="Ej: 40'HC" aria-label="Tipo de equipo" class="px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none">
        <input type="number" data-equipo-cantidad min="1" step="1" placeholder="Cantidad" aria-label="Cantidad" class="px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none">
        <button type="button" onclick="this.parentElement.remove()" class="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold">Quitar</button>`;
    div.querySelector('[data-equipo-tipo]').value = tipo || '';
    div.querySelector('[data-equipo-cantidad]').value = cantidad ?? '';
    cont.appendChild(div);
}
function leerFilasEquipos() {
    return Array.from(document.querySelectorAll('#modalReservaEquiposFilas [data-equipo-fila]')).map(d => ({
        tipo: d.querySelector('[data-equipo-tipo]').value,
        cantidad: d.querySelector('[data-equipo-cantidad]').value
    }));
}
function llenarModalReserva(op) {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };
    const grupo = grupoModalidad(op.modalidad);
    set('modalReservaEstado', op.reserva_estado || 'sin_solicitar');
    set('modalReservaCanal', op.reserva_canal || '');
    set('modalReservaBookingEta', op.booking_eta || '');
    set('modalReservaFechaDisp', op.fecha_disponibilidad_carga || '');
    const prog = document.getElementById('modalReservaFechaProg');
    if (prog) prog.textContent = op.fecha_programada_despacho ? fmtFecha(op.fecha_programada_despacho) : 'Sin dato';
    set('modalReservaPeso', op.peso_bruto_kg ?? '');
    set('modalReservaVolumen', op.volumen_m3 ?? '');
    set('modalReservaBultos', op.bultos || '');
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
    const eq = document.getElementById('modalReservaEquipos');
    if (eq) eq.classList.toggle('hidden', grupo !== 'fcl');
    const lcl = grupo === 'lcl_aereo';
    ['modalReservaVolumenWrap', 'modalReservaBultosWrap'].forEach(id => { const el = document.getElementById(id); if (el) el.classList.toggle('hidden', !lcl); });
    const filas = document.getElementById('modalReservaEquiposFilas');
    if (filas) {
        filas.innerHTML = '';
        let arr = op.equipos;
        if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch (e) { arr = null; } }
        if (Array.isArray(arr)) arr.forEach(e => agregarFilaEquipo(e?.tipo || '', e?.cantidad ?? ''));
    }
    const aviso = document.getElementById('modalReservaAviso');
    if (aviso) { aviso.textContent = ''; aviso.classList.add('hidden'); }
}
function mostrarAvisoReserva(msg) {
    const aviso = document.getElementById('modalReservaAviso');
    if (aviso) { aviso.textContent = msg; aviso.classList.remove('hidden'); }
    showToast(msg, 'warning');
}
// Lee y valida los campos de reserva del modal. Devuelve { cambios } o { error }.
function leerModalReserva(op) {
    const val = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
    const grupo = grupoModalidad(op.modalidad);
    const cambios = {};
    const estado = val('modalReservaEstado');
    if (estado && !RESERVA_ESTADOS[estado]) return { error: 'Estado de reserva no válido.' };
    cambios.reserva_estado = estado || null;
    cambios.reserva_canal = val('modalReservaCanal') || null;
    cambios.booking_eta = val('modalReservaBookingEta') || null;
    cambios.fecha_disponibilidad_carga = val('modalReservaFechaDisp') || null;
    const peso = val('modalReservaPeso'), vol = val('modalReservaVolumen');
    if (peso !== '' && !(Number(peso) >= 0)) return { error: 'El peso bruto debe ser un número mayor o igual a 0.' };
    if (vol !== '' && !(Number(vol) >= 0)) return { error: 'El volumen debe ser un número mayor o igual a 0.' };
    cambios.peso_bruto_kg = peso === '' ? null : Number(peso);
    if (grupo === 'lcl_aereo') {
        cambios.volumen_m3 = vol === '' ? null : Number(vol);
        cambios.bultos = val('modalReservaBultos') || null;
    }
    // descripcion_mercancia, carpeta_sharepoint_url, reserva_hilo_correo e instrucciones_reserva no se muestran
    // ni se envían desde el modal: los valores guardados en la base de datos quedan intactos.
    if (grupo === 'fcl') {
        const s = serializarEquipos(leerFilasEquipos());
        if (s.error) return { error: s.error };
        cambios.equipos = s.valor;
    }
    const bookingNum = (document.getElementById('modalHitoBookingNumero')?.value || '').trim();
    if (estado === 'reserva_confirmada' && !bookingNum) return { error: 'Para marcar la reserva como confirmada debes indicar el número de booking.' };
    return { cambios };
}
async function registrarAuditoriaReserva(op, diffs) {
    if (!diffs.length) return;
    try {
        const actor = AppState.currentUser || 'usuario_tracker';
        const filas = diffs.map(d => ({ operacion_id: op.id, campo: d.campo, valor_anterior: d.valor_anterior, valor_nuevo: d.valor_nuevo, accion: 'update', actor, fuente: 'tracker_ui' }));
        const { error } = await supabaseClient.from('reservas_auditoria').insert(filas);
        if (error) console.warn('No se pudo registrar la auditoría de reserva:', error.message || error);
    } catch (e) {
        console.warn('No se pudo registrar la auditoría de reserva:', e);
    }
}


async function handleConfirmHito(ev) {
    ev.preventDefault();
    const op = AppState.selectedOperation; if (!op) return;
    const tipo = document.getElementById('modalHitoTipo').value;
    const cambios = tipo === 'estibas'
        ? { estibas_pedidas_at: document.getElementById('modalHitoEstibasFecha').value || null, estibas_fuente: `manual:${AppState.currentUser || 'COMEX'}` }
        : { booking_numero: document.getElementById('modalHitoBookingNumero').value.trim() || null,
            booking_confirmado_at: document.getElementById('modalHitoBookingFecha').value || null,
            booking_etd: document.getElementById('modalHitoBookingEtd').value || null,
            booking_fuente: `manual:${AppState.currentUser || 'COMEX'}` };
    let diffsReserva = [];
    if (tipo !== 'estibas' && Object.prototype.hasOwnProperty.call(op, 'reserva_estado')) {
        const r = leerModalReserva(op);
        if (r.error) { mostrarAvisoReserva(r.error); return; }
        Object.assign(cambios, r.cambios);
        diffsReserva = diffCambiosReserva(op, cambios);
        cambios.reserva_ultima_gestion_at = new Date().toISOString();
    }
    const { error } = await supabaseClient.from('operaciones').update(cambios).eq('id', op.id);
    if (error) { showToast('No se pudo guardar: ' + (error.message || 'error'), 'error'); return; }
    if (diffsReserva.length) await registrarAuditoriaReserva(op, diffsReserva);
    closeHitoModal();
    showToast('Hito guardado.', 'success');
    await loadOperations();
    await loadOperationDetail(op.id);
}

// ----------------------------------------------------------------------------
// 3.2 ORDEN DE FP (MÁS NUEVA PRIMERO) Y ESCAPADO DE HTML
// ----------------------------------------------------------------------------
// "FP 2466-2467" -> numero 2466, sufijo 2467; "FP 2489-2" -> numero 2489, sufijo 2.
function parseFp(fp) {
    const m = String(fp || '').match(/(\d{3,})(?:\s*[-_/.]\s*(\d+))?/);
    if (!m) return { numero: null, sufijo: 0 };
    return { numero: parseInt(m[1], 10), sufijo: m[2] ? parseInt(m[2], 10) : 0 };
}

// Orden: primero las operaciones SIN FP (cotizaciones esperando consecutivo, más nuevas arriba),
// luego las FP de la más nueva a la más antigua (número, después sufijo),
// y al final cualquier registro con FP sin número reconocible.
function compararOperaciones(a, b) {
    const grupo = o => (!o.tiene_fp ? 0 : (parseFp(o.fp).numero == null ? 2 : 1));
    const ga = grupo(a), gb = grupo(b);
    if (ga !== gb) return ga - gb;
    if (ga === 1) {
        const pa = parseFp(a.fp), pb = parseFp(b.fp);
        if (pa.numero !== pb.numero) return pb.numero - pa.numero;
        if (pa.sufijo !== pb.sufijo) return pb.sufijo - pa.sufijo;
    }
    return new Date(b.created_at || 0) - new Date(a.created_at || 0);
}

function escapeHtml(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"'`]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
}
// Para valores que van dentro de onclick="fn('...')"
function escapeJsAttr(v) {
    return escapeHtml(String(v === null || v === undefined ? '' : v).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
}

// ----------------------------------------------------------------------------
// 4. INICIALIZACIÓN
// ----------------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
    initAuth();
});

function initUserSelector() {
    const selector = document.getElementById('globalUserSelector');
    if (selector) {
        if (![...selector.options].some(o => o.value === '')) {
            const opt = document.createElement('option'); opt.value = ''; opt.textContent = '— Elige —';
            selector.insertBefore(opt, selector.firstChild);
        }
        selector.value = AppState.currentUser;
        if (selector.value !== AppState.currentUser) { AppState.currentUser = ''; selector.value = ''; }
        selector.addEventListener('change', (e) => {
            AppState.currentUser = e.target.value;
            if (AppState.currentUser) localStorage.setItem('comex_active_user', AppState.currentUser);
            else localStorage.removeItem('comex_active_user');
            if (AppState.currentUser) showToast(`Usuario activo: ${AppState.currentUser}`);
            // Actualizar selectores en formularios si están abiertos
            const formResp = document.getElementById('newOpResponsable');
            if (formResp) formResp.value = getResponsibleIdByName(AppState.currentUser) || formResp.value;
        });
    }
}

function initDateInputs() {
    const today = new Date().toISOString().split('T')[0];
    const dateInputs = document.querySelectorAll('input[type="date"]');
    dateInputs.forEach(input => {
        if (!input.value) input.value = today;
    });
}

function setupNavigation() {
    const navButtons = document.querySelectorAll('[data-tab-target]');
    navButtons.forEach(btn => {
        btn.addEventListener('click', (e) => {
            const target = btn.getAttribute('data-tab-target');
            switchTab(target);
        });
    });
}

function switchTab(tabName) {
    AppState.activeTab = tabName;
    
    // Ocultar todos los paneles
    document.querySelectorAll('.tab-panel').forEach(panel => {
        panel.classList.add('hidden');
    });
    
    // Mostrar panel activo
    const activePanel = document.getElementById(`tab-${tabName}`);
    if (activePanel) {
        activePanel.classList.remove('hidden');
    }
    
    // Actualizar estilos botones
    document.querySelectorAll('[data-tab-target]').forEach(btn => {
        const target = btn.getAttribute('data-tab-target');
        if (target === tabName) {
            btn.className = "flex items-center gap-2 px-4 py-2 font-medium text-sm rounded-lg bg-blue-600 text-white shadow-sm transition";
        } else {
            btn.className = "flex items-center gap-2 px-4 py-2 font-medium text-sm rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition";
        }
    });

    if (tabName === 'detail') {
        mostrarDetalleVacio(!AppState.selectedOperationId);
    }

    if (tabName === 'operations') {
        renderOperationsTable();
    } else if (tabName === 'dashboard') {
        loadDashboardMetrics();
    } else if (tabName === 'new_operation') {
        resetNewOperationForm();
    }
    
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

// ----------------------------------------------------------------------------
// 5. VERIFICACIÓN Y CARGA DE CATÁLOGOS
// ----------------------------------------------------------------------------
async function checkDatabaseAndLoad() {
    showLoading(true);
    try {
        // Intentar consultar etapas_catalogo
        const { data: etapas, error: etapasErr } = await supabaseClient
            .from('etapas_catalogo')
            .select('*')
            .order('orden');

        if (etapasErr) {
            console.warn("Base de datos no inicializada:", etapasErr);
            showSchemaMissingBanner(true);
            AppState.databaseReady = false;
            showLoading(false);
            return;
        }

        showSchemaMissingBanner(false);
        AppState.databaseReady = true;
        AppState.catalogs.etapas = etapas || [];

        // Cargar el resto de catálogos
        await loadAllCatalogs();
        await loadOperations();
        updateGlobalCounters();

    } catch (err) {
        console.error("Error al conectar con Supabase:", err);
        showSchemaMissingBanner(true);
    } finally {
        showLoading(false);
    }
}

async function loadAllCatalogs() {
    try {
        const [respRes, clientRes, navRes, agRes] = await Promise.all([
            supabaseClient.from('responsables').select('*').order('nombre'),
            supabaseClient.from('clientes').select('*').order('nombre'),
            supabaseClient.from('navieras').select('*').order('nombre'),
            supabaseClient.from('agentes_carga').select('*').order('nombre')
        ]);

        AppState.catalogs.responsables = respRes.data || [];
        AppState.catalogs.clientes = clientRes.data || [];
        AppState.catalogs.navieras = navRes.data || [];
        AppState.catalogs.agentes_carga = agRes.data || [];

        populateDropdowns();
    } catch (e) {
        console.error("Error cargando catálogos:", e);
    }
}

function populateDropdowns() {
    actualizarEtapaInicial();
    // Dropdowns en formulario Nueva Operación
    populateSelect('newOpCliente', AppState.catalogs.clientes, 'id', 'nombre', '-- Seleccionar Cliente --');
    populateSelect('newOpResponsable', AppState.catalogs.responsables, 'id', 'nombre', '-- Seleccionar responsable --');
    populateSelect('newOpNaviera', AppState.catalogs.navieras, 'id', 'nombre', '-- Ninguna / No Aplica --');
    populateSelect('newOpAgente', AppState.catalogs.agentes_carga, 'id', 'nombre', '-- Ninguno / No Aplica --');

    // Dropdowns en filtros
    populateSelect('filterEtapa', AppState.catalogs.etapas, 'orden', (e) => `${e.orden}. ${e.nombre}`, 'Todas las Etapas');
    populateSelect('filterResponsable', AppState.catalogs.responsables, 'id', 'nombre', 'Todos los Responsables');

    // Dropdowns en modal Editar FP
    populateSelect('editOpCliente', AppState.catalogs.clientes, 'id', 'nombre', '-- Seleccionar Cliente --');
    populateSelect('editOpResponsable', AppState.catalogs.responsables, 'id', 'nombre');
    populateSelect('editOpNaviera', AppState.catalogs.navieras, 'id', 'nombre', '-- Ninguna / No Aplica --');
    populateSelect('editOpAgente', AppState.catalogs.agentes_carga, 'id', 'nombre', '-- Ninguno / No Aplica --');

    // Seleccionar por defecto el usuario activo
    const defaultRespId = getResponsibleIdByName(AppState.currentUser);
    if (defaultRespId) {
        const respSelect = document.getElementById('newOpResponsable');
        if (respSelect) respSelect.value = defaultRespId;
    }

    // Al cambiar cliente en formulario, sugerir país predeterminado
    const clientSelect = document.getElementById('newOpCliente');
    if (clientSelect) {
        clientSelect.addEventListener('change', (e) => {
            const selectedClient = AppState.catalogs.clientes.find(c => c.id === e.target.value);
            if (selectedClient && selectedClient.pais_predeterminado) {
                const countryInput = document.getElementById('newOpPaisDestino');
                if (countryInput && !countryInput.value) {
                    countryInput.value = selectedClient.pais_predeterminado;
                }
            }
        });
    }
}

function populateSelect(elementId, items, valueKey, labelKeyOrFn, defaultOptionText = null) {
    const el = document.getElementById(elementId);
    if (!el) return;
    
    el.innerHTML = '';
    if (defaultOptionText) {
        const defOpt = document.createElement('option');
        defOpt.value = '';
        defOpt.textContent = defaultOptionText;
        el.appendChild(defOpt);
    }

    items.forEach(item => {
        const opt = document.createElement('option');
        opt.value = item[valueKey];
        opt.textContent = typeof labelKeyOrFn === 'function' ? labelKeyOrFn(item) : item[labelKeyOrFn];
        el.appendChild(opt);
    });
}

function getResponsibleIdByName(name) {
    const found = AppState.catalogs.responsables.find(r => r.nombre.toLowerCase() === name.toLowerCase());
    return found ? found.id : null;
}

// ----------------------------------------------------------------------------
// 6. GESTIÓN Y LISTADO DE OPERACIONES
// ----------------------------------------------------------------------------
async function loadOperations() {
    showLoading(true);
    try {
        const { data, error } = await supabaseClient
            .from('operaciones')
            .select(`
                *,
                cliente:clientes(id, nombre, pais_predeterminado),
                responsable:responsables!responsable_id(id, nombre),
                naviera:navieras(id, nombre),
                agente:agentes_carga(id, nombre),
                facturas(id, numero_factura, valor_usd, saldo_usd, fecha_factura, estado, operacion_id)
            `)
            .order('created_at', { ascending: false });

        if (error) throw error;
        AppState.operations = (data || []).sort(compararOperaciones);
        estadoCargaFp = 'cargadas';
        if (AppState.activeTab === 'new_operation') sincronizarSugerenciaFp();
        renderOperationsTable();
        updateGlobalCounters();
    } catch (e) {
        console.error("Error al cargar operaciones:", e);
        estadoCargaFp = 'error';
        if (AppState.activeTab === 'new_operation') sincronizarSugerenciaFp();
        showToast("Error al cargar operaciones", "error");
    } finally {
        showLoading(false);
    }
}

// ----------------------------------------------------------------------------
// REGLAS FIRPLAK: FACTURACIÓN Y CONVERSIÓN DE PORCENTAJES
// ----------------------------------------------------------------------------
// Una factura anulada por nota crédito no existe para el proceso logístico.
function esFacturaVigente(f) {
    return !!f && f.estado !== 'anulada_nc';
}

// Facturas finales de la FP, leídas directo por facturas.operacion_id.
// Compatibilidad: si una respuesta antigua trae las facturas dentro de las OV, también se leen.
function facturasDeOperacion(op) {
    if (!op) return [];
    if (Array.isArray(op.facturas)) return op.facturas;
    return (op.pedidos || []).flatMap(p => (p && p.facturas) || []);
}

function facturasVigentes(op) {
    // Acepta la operación (nuevo) o una OV antigua con sus facturas.
    const lista = op && Array.isArray(op.facturas) ? op.facturas
        : (op && Array.isArray(op.pedidos)) ? facturasDeOperacion(op)
        : [];
    return lista.filter(esFacturaVigente);
}

function totalFacturadoUsd(op) {
    return facturasVigentes(op).reduce((acc, f) => acc + (parseFloat(f.valor_usd) || 0), 0);
}

function calcularEstadoFacturacion(op) {
    return facturasVigentes(op).length > 0 ? 'FACTURADA' : 'PENDIENTE';
}

// Fecha de modulación = fecha vigente de la Etapa 1 (Modulación final) en el historial.
// Devuelve null si la FP está en etapa 0 o no tiene Etapa 1 vigente.
function fechaModulacionEtapa1(op) {
    if (!op || ordenActual(op) === 0) return null;
    const regs = (op.historial || []).filter(h => h.vigente !== false && h.etapa && Number(h.etapa.orden) === 1);
    if (regs.length === 0) return null;
    regs.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return regs[0].fecha || null;
}

function getFacturacionBadge(estado) {
    switch (estado) {
        case 'FACTURADA':
            return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-600"></span> FACTURADA
            </span>`;
        case 'PARCIAL':
            return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
                <span class="w-1.5 h-1.5 rounded-full bg-amber-600"></span> PARCIAL
            </span>`;
        case 'PENDIENTE':
        default:
            return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                <span class="w-1.5 h-1.5 rounded-full bg-slate-400"></span> PENDIENTE
            </span>`;
    }
}

function parsePercentageForDb(val) {
    if (val === null || val === undefined || val === '') return null;
    const num = parseFloat(val);
    if (isNaN(num)) return null;
    // Si el usuario ingresa 90 (para 90%) se almacena 0.90; si ingresa 100 se almacena 1.00
    if (num > 1.5) {
        return parseFloat((num / 100).toFixed(4));
    }
    return num;
}

function renderOperationsTable() {
    const tbody = document.getElementById('operationsTableBody');
    if (!tbody) return;

    const filtered = filterOperations(AppState.operations);
    tbody.innerHTML = '';

    if (filtered.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="9" class="text-center py-12 text-slate-500">
                    <div class="flex flex-col items-center justify-center gap-2">
                        <i data-lucide="inbox" class="w-10 h-10 text-slate-300"></i>
                        <p class="text-base font-medium text-slate-600">No se encontraron operaciones</p>
                        <p class="text-sm">Ajusta los filtros o crea una nueva operación.</p>
                    </div>
                </td>
            </tr>
        `;
        if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
        return;
    }

    const today = new Date();

    filtered.forEach(op => {
        const tr = document.createElement('tr');
        tr.className = "hover:bg-slate-50 transition border-b border-slate-100 cursor-pointer";
        
        // Días sin movimiento vs. límite de la etapa (UMBRALES_ESTANCAMIENTO)
        const estanc = evaluarEstancamiento(op);

        // Estilo de Etapa
        const etapaCfg = ETAPA_COLORS[op.etapa_actual_orden] || ETAPA_COLORS[1];

        // Facturas finales de la FP
        const cantFact = facturasVigentes(op).length;
        const totalFact = totalFacturadoUsd(op);

        tr.innerHTML = `
            <td class="px-4 py-3.5 font-semibold text-slate-900">
                <div class="flex items-center gap-1.5">
                    ${!op.tiene_fp ? '<span class="px-1.5 py-0.5 text-xs bg-amber-100 text-amber-800 rounded font-medium">Sin FP</span>' : ''}
                    <span class="whitespace-nowrap">${escapeHtml(op.fp)}</span>
                </div>
                <div class="mt-1.5"><select class="fp-cambio-rapido fp-cambio-estado fp-estado-${escapeHtml(op.estado)}" data-cambio-estado="${escapeHtml(op.id)}" aria-label="Cambiar estado de ${escapeHtml(op.fp)}" title="Cambiar estado">
                    ${ESTADOS_FP.map(e => '<option value="' + e.value + '"' + (e.value === op.estado ? ' selected' : '') + '>' + e.label + '</option>').join('')}
                </select></div>
            </td>
            <td class="px-4 py-3.5">
                <div class="font-medium text-slate-800">${escapeHtml(op.cliente?.nombre || 'N/A')}</div>
                <div class="text-xs text-slate-500">${escapeHtml(op.pais_destino)}</div>
            </td>
            <td class="px-4 py-3.5">
                <span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-800">
                    ${escapeHtml(op.modalidad)}
                </span>
                <span class="text-xs text-slate-500 ml-1">(${escapeHtml(op.incoterm)})</span>
            </td>
            <td class="px-4 py-3.5 text-sm text-slate-600 font-mono text-xs">
                ${op.contenedor ? escapeHtml(op.contenedor) : '<span class="text-slate-500">Sin asignar</span>'}
            </td>
            <td class="px-4 py-3.5">
                <div class="fp-etapa-control ${etapaCfg.bg} ${etapaCfg.text} border ${etapaCfg.border}">
                    <span>${escapeHtml(etiquetaEtapa(ordenActual(op)))}</span>
                    <select class="fp-etapa-overlay" data-cambio-etapa="${escapeHtml(op.id)}" aria-label="Cambiar etapa de ${escapeHtml(op.fp)}" title="${escapeHtml(etiquetaEtapa(ordenActual(op)))}">
                    ${opcionesEtapasHtml(ordenActual(op))}
                </select>
                </div>
            </td>
            <td class="px-2 py-3.5">
                ${chipsHitos(op)}
            </td>
            <td class="px-4 py-3.5 text-sm">
                <div class="flex items-center gap-1.5">
                    ${badgeEstancamiento(estanc)}
                </div>
            </td>
            <td class="px-3 py-3.5 text-sm text-slate-700">
                <div class="text-xs font-medium whitespace-nowrap">${cantFact > 0 ? `${cantFact} fact.` : '<span class="text-slate-500">0</span>'}</div>
                ${totalFact > 0 ? `<div class="text-xs text-slate-500 whitespace-nowrap">${fmtUSD(totalFact)}</div>` : ''}
            </td>
            <td class="px-3 py-3.5 text-right">
                <button onclick="viewOperationDetail('${escapeJsAttr(op.id)}')" class="px-3 py-1.5 text-xs font-medium text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-lg transition inline-flex items-center gap-1 whitespace-nowrap">
                    Ver detalle <i data-lucide="chevron-right" class="w-3.5 h-3.5"></i>
                </button>
            </td>
        `;

        enlazarCambiosRapidos(tr, op);
        tr.addEventListener('click', (e) => {
            if (e.target.tagName !== 'BUTTON' && !e.target.closest('button, select, option, input, textarea, label, [data-cambio-etapa], [data-cambio-estado]')) {
                viewOperationDetail(op.id);
            }
        });

        tbody.appendChild(tr);
    });

    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

function filterOperations(ops) {
    const f = AppState.filters;
    const searchLow = f.search.trim().toLowerCase();

    return ops.filter(op => {
        // Regla: filtro "Solo activas" activado por defecto
        if (f.soloActivas) {
            if (op.estado !== 'activa') return false;
        } else if (f.estado && op.estado !== f.estado) {
            return false;
        }

        // Filtro por Etapa
        if (f.etapa && String(op.etapa_actual_orden) !== String(f.etapa)) return false;

        // Filtro por Responsable
        if (f.responsable && op.responsable_id !== f.responsable) return false;

        // Filtro por Modalidad
        if (f.modalidad && op.modalidad !== f.modalidad) return false;

        // Búsqueda por texto (FP, Cliente, Contenedor, Pedidos SAP, BL, MN/VY)
        if (searchLow) {
            const fpMatch = (op.fp || '').toLowerCase().includes(searchLow);
            const clientMatch = (op.cliente?.nombre || '').toLowerCase().includes(searchLow);
            const containerMatch = (op.contenedor || '').toLowerCase().includes(searchLow);
            const blMatch = (op.documento_transporte || '').toLowerCase().includes(searchLow);
            const mnMatch = (op.motonave_viaje || '').toLowerCase().includes(searchLow);
            const facturaMatch = facturasDeOperacion(op).some(f => String(f.numero_factura || '').toLowerCase().includes(searchLow));
            if (!fpMatch && !clientMatch && !containerMatch && !blMatch && !mnMatch && !facturaMatch) return false;
        }

        return true;
    });
}

function handleSoloActivasChange(checked) {
    AppState.filters.soloActivas = checked;
    const estadoSelect = document.getElementById('filterEstado');
    if (estadoSelect) {
        if (checked) {
            estadoSelect.value = 'activa';
            AppState.filters.estado = 'activa';
        }
    }
    renderOperationsTable();
}

function handleFilterChange(ev) {
    AppState.filters.search = document.getElementById('filterSearch')?.value || '';
    AppState.filters.etapa = document.getElementById('filterEtapa')?.value || '';
    AppState.filters.responsable = document.getElementById('filterResponsable')?.value || '';
    AppState.filters.modalidad = document.getElementById('filterModalidad')?.value || '';
    AppState.filters.estado = document.getElementById('filterEstado')?.value || '';

    const soloActivasCheckbox = document.getElementById('filterSoloActivas');
    if (soloActivasCheckbox) {
        if (!AppState.filters.estado && ev && ev.target && ev.target.id === 'filterEstado') {
            soloActivasCheckbox.checked = false;
            AppState.filters.soloActivas = false;
        } else if (AppState.filters.estado && AppState.filters.estado !== 'activa') {
            soloActivasCheckbox.checked = false;
            AppState.filters.soloActivas = false;
        } else if (AppState.filters.estado === 'activa') {
            soloActivasCheckbox.checked = true;
            AppState.filters.soloActivas = true;
        }
    }

    renderOperationsTable();
}

function updateGlobalCounters() {
    const ops = AppState.operations.filter(o => !esFantasma(o));
    const total = ops.length;
    const activas = ops.filter(o => o.estado === 'activa').length;
    const cerradas = ops.filter(o => o.estado === 'cerrada').length;
    
    const evals = ops.map(evaluarEstancamiento);
    const estancadas = evals.filter(e => e.nivel === 'atrasada').length;
    const sinActualizar = evals.filter(e => e.nivel === 'sin_actualizar').length;

    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTxt('statTotalOps', total);
    setTxt('statActivas', activas);
    setTxt('statCerradas', cerradas);
    setTxt('statEstancadas', estancadas);
    setTxt('statSinActualizar', sinActualizar);
    const boxSinAct = document.getElementById('statSinActualizarBadge');
    if (boxSinAct) boxSinAct.classList.toggle('hidden', sinActualizar === 0);

    const badgeEstancadas = document.getElementById('statEstancadasBadge');
    if (badgeEstancadas) {
        if (estancadas > 0) {
            badgeEstancadas.className = "flex items-center gap-1.5 px-3 py-1 bg-amber-50 text-amber-800 border border-amber-200 rounded-lg text-xs font-semibold";
        } else {
            badgeEstancadas.className = "flex items-center gap-1.5 px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-semibold";
        }
    }
}

// ----------------------------------------------------------------------------
// 7. PANTALLA: NUEVA OPERACIÓN
// ----------------------------------------------------------------------------
// Consecutivo sugerido para Nueva operación. Usa todas las operaciones cargadas,
// sin aplicar filtros de estado.
let estadoCargaFp = 'pendiente'; // pendiente, cargadas, error
const nuevoFp = { editado: false, automatico: '', cotizacion: '' };

// "FP 2489-2" y "2489-2" -> 2489. Ignora las cotizaciones sin FP oficial.
function numeroBaseFp(op) {
    if (!op || op.tiene_fp === false) return null;
    const valor = String(op.fp ?? '').trim();
    const m = valor.match(/^(?:FP\s*[-.]?\s*)?(\d{4,})(?=$|\D)/i);
    if (!m) return null;
    let numero = parseInt(m[1], 10);
    // Registro combinado, como "FP 2466-2467": ambos números ya se usaron.
    const combinados = valor.slice(m[0].length).match(/^(?:\s*-\s*\d{4}(?!\d))+/);
    if (combinados) {
        for (const n of combinados[0].match(/\d{4}/g) || []) numero = Math.max(numero, parseInt(n, 10));
    }
    return numero;
}

function sugerirSiguienteFp(operaciones) {
    let ultimo = null;
    for (const op of (Array.isArray(operaciones) ? operaciones : [])) {
        const n = numeroBaseFp(op);
        if (n !== null && (ultimo === null || n > ultimo)) ultimo = n;
    }
    if (ultimo === null) return null;
    return { siguiente: 'FP ' + (ultimo + 1), ultimo: 'FP ' + ultimo };
}

// 'FP2551', 'fp 2551' y '2551' son la misma FP. Los sufijos distinguen variantes.
function normalizarFpNuevo(fp) {
    const valor = String(fp ?? '').trim().toUpperCase().replace(/\s+/g, '');
    return valor.replace(/^FP[-.]?(?=\d)/, '');
}

function buscarFpExistente(fp, operaciones, idExcluido = null) {
    const clave = normalizarFpNuevo(fp);
    if (!clave) return null;
    return (Array.isArray(operaciones) ? operaciones : []).find(o =>
        o && (idExcluido === null || String(o.id) !== String(idExcluido)) &&
        normalizarFpNuevo(o.fp) === clave) || null;
}

// Consulta de solo lectura justo antes de guardar, para detectar FP creadas por otras personas.
async function verificarFpDisponible(fp, idExcluido = null) {
    const actuales = [];
    const tamano = 500;
    try {
        for (let desde = 0; ;) {
            const { data, error, count } = await supabaseClient
                .from('operaciones')
                .select('id, fp, estado', { count: 'exact' })
                .order('id', { ascending: true })
                .range(desde, desde + tamano - 1);
            if (error) throw error;
            if (!Array.isArray(data) || typeof count !== 'number') throw new Error('Respuesta inválida');
            actuales.push(...data);
            desde += data.length;
            if (desde >= count) break;
            if (data.length === 0) throw new Error('Lectura incompleta');
        }
    } catch (err) {
        console.error('Error al verificar el consecutivo FP:', err);
        throw new Error('No se pudo verificar si el FP ya existe. No se guardó la operación. Intenta de nuevo.');
    }
    const existente = buscarFpExistente(fp, actuales, idExcluido);
    if (existente) {
        const err = new Error('No se guardó la operación: el consecutivo ' + fp + ' ya existe como ' + existente.fp + '. Escribe un consecutivo diferente.');
        err.fpExistente = existente;
        throw err;
    }
}

// La edición actual del tracker no permite cambiar el FP.
// Si se cambia, se excluye la propia operación al buscar duplicados.
async function validarCambioFpEdicion(id, fpOriginal, fpNuevo) {
    if (fpNuevo === fpOriginal) return;
    if (typeof fpNuevo !== 'string' || !fpNuevo.trim()) {
        throw new Error('No se guardó la operación: el consecutivo FP no puede quedar vacío.');
    }
    await verificarFpDisponible(fpNuevo.trim(), id);
}

function marcarEdicionNuevoFp() {
    nuevoFp.editado = true;
    nuevoFp.automatico = '';
    nuevoFp.cotizacion = '';
    actualizarAvisoNuevoFp();
}

function actualizarAvisoNuevoFp() {
    const input = document.getElementById('newOpFp');
    if (!input) return;
    const ayuda = document.getElementById('newOpFpAyuda');
    const aviso = document.getElementById('newOpFpDuplicado');
    const check = document.getElementById('newOpTieneFp');
    const tieneFp = !check || check.checked;
    const ops = AppState.operations || [];
    const sugerencia = estadoCargaFp === 'cargadas' ? sugerirSiguienteFp(ops) : null;

    if (ayuda) {
        let texto = '';
        if (tieneFp) {
            if (sugerencia) {
                texto = 'Siguiente sugerido: ' + sugerencia.siguiente + ' · Última registrada: ' + sugerencia.ultimo;
            } else if (estadoCargaFp === 'error') {
                texto = 'No se pudieron cargar las operaciones. Recarga la página o escribe el consecutivo.';
            } else if (estadoCargaFp === 'pendiente') {
                texto = 'Las operaciones aún no han cargado. Espera un momento o escribe el consecutivo.';
            } else {
                texto = 'No hay operaciones con un consecutivo FP registrado. Escribe el consecutivo.';
            }
        }
        ayuda.textContent = texto;
        ayuda.hidden = !texto;
    }
    if (aviso) {
        const existente = estadoCargaFp === 'cargadas' ? buscarFpExistente(input.value, ops) : null;
        const estados = { activa: 'activa', cerrada: 'cerrada', bloqueada: 'bloqueada', fantasma: 'fantasma' };
        aviso.textContent = existente
            ? 'Este consecutivo ya existe: ' + existente.fp + (Object.prototype.hasOwnProperty.call(estados, existente.estado) ? ' (' + estados[existente.estado] + ').' : '.')
            : '';
        aviso.hidden = !existente;
        if (typeof input.setAttribute === 'function') input.setAttribute('aria-invalid', existente ? 'true' : 'false');
    }
}

function sincronizarSugerenciaFp() {
    const input = document.getElementById('newOpFp');
    if (!input) return;
    const check = document.getElementById('newOpTieneFp');
    const tieneFp = !check || check.checked;
    if (tieneFp && !nuevoFp.editado) {
        const sugerencia = estadoCargaFp === 'cargadas' ? sugerirSiguienteFp(AppState.operations) : null;
        input.value = sugerencia ? sugerencia.siguiente : '';
        nuevoFp.automatico = input.value;
    }
    actualizarAvisoNuevoFp();
}

function iniciarSugerenciaFp() {
    nuevoFp.editado = false;
    nuevoFp.automatico = '';
    nuevoFp.cotizacion = '';
    sincronizarSugerenciaFp();
}

function toggleTieneFp(checkbox) {
    const tieneFp = checkbox.checked;
    const blockCotizacion = document.getElementById('blockCotizacionSinFp');
    const fpInput = document.getElementById('newOpFp');
    const labelTieneFp = document.getElementById('labelTieneFp');

    if (tieneFp) {
        if (blockCotizacion) blockCotizacion.classList.add('hidden');
        if (labelTieneFp) labelTieneFp.textContent = "Sí, cuenta con consecutivo FP oficial";
        if (fpInput && (fpInput.placeholder.startsWith('COT-') ||
            (nuevoFp.cotizacion && fpInput.value === nuevoFp.cotizacion) || !fpInput.value)) {
            fpInput.value = '';
            nuevoFp.editado = false;
            nuevoFp.cotizacion = '';
            sincronizarSugerenciaFp();
        }
    } else {
        if (blockCotizacion) blockCotizacion.classList.remove('hidden');
        if (labelTieneFp) labelTieneFp.textContent = "No tiene FP (Requiere registro de cotización MAC)";
        if (fpInput && nuevoFp.automatico && fpInput.value === nuevoFp.automatico) {
            fpInput.value = '';
            nuevoFp.automatico = '';
        }
        // Sugerir código provisional de cotización si está vacío
        if (fpInput && !fpInput.value) {
            const year = new Date().getFullYear();
            const rand = Math.floor(1000 + Math.random() * 9000);
            fpInput.value = `COT-${year}-${rand}`;
            nuevoFp.cotizacion = fpInput.value;
        }
    }
    actualizarAvisoNuevoFp();
}

function etapaInicialSeleccionada() {
    const sel = document.querySelector('input[name="newOpEtapaInicial"]:checked');
    return sel && sel.value === '0' ? 0 : 1;
}

function actualizarEtapaInicial() {
    const disponible = (AppState.catalogs.etapas || []).some(e => Number(e.orden) === 0);
    const cero = document.getElementById('newOpEtapa0');
    const uno = document.getElementById('newOpEtapa1');
    if (cero) {
        cero.disabled = !disponible;
        if (!disponible && cero.checked && uno) uno.checked = true;
    }
    const etapa = etapaInicialSeleccionada();
    const aviso = document.getElementById('newOpEtapaAviso');
    if (aviso) aviso.classList.toggle('hidden', disponible);
    const header = document.getElementById('newOpEtapaHeader');
    if (header) header.textContent = etapa === 0 ? 'La etapa 0 queda registrada hoy al crear la FP' : 'La etapa 1 queda registrada hoy al crear la FP';
}

function resetNewOperationForm() {
    const form = document.getElementById('formNewOperation');
    if (form) form.reset();
    const uno = document.getElementById('newOpEtapa1');
    if (uno) uno.checked = true;
    actualizarEtapaInicial();
    initDateInputs();
    
    const tieneFpCheck = document.getElementById('newOpTieneFp');
    if (tieneFpCheck) {
        tieneFpCheck.checked = true;
        toggleTieneFp(tieneFpCheck);
    }

    const defaultRespId = getResponsibleIdByName(AppState.currentUser);
    if (defaultRespId) {
        const respSelect = document.getElementById('newOpResponsable');
        if (respSelect) respSelect.value = defaultRespId;
    }

    ['newOpFechaProgDespacho', 'newOpDocumentoTransporte', 'newOpFechaBl'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    // El bloque de datos logísticos opcionales vuelve a quedar cerrado.
    const opcionales = document.getElementById('newOpLogisticaOpcional');
    if (opcionales) opcionales.open = false;
    iniciarSugerenciaFp();
}

let creandoOperacion = false;
async function handleCreateOperation(e) {
    e.preventDefault();
    if (creandoOperacion) return;
    creandoOperacion = true;
    showLoading(true);

    try {
        const fp = document.getElementById('newOpFp').value.trim();
        const cliente_id = document.getElementById('newOpCliente').value;
        const pais_destino = document.getElementById('newOpPaisDestino').value.trim();
        const incoterm = document.getElementById('newOpIncoterm').value;
        const modalidad = document.querySelector('input[name="modalidad"]:checked')?.value || 'FCL';
        const contenedor = document.getElementById('newOpContenedor').value.trim() || null;
        const responsable_id = document.getElementById('newOpResponsable').value;
        const naviera_id = document.getElementById('newOpNaviera').value || null;
        const agente_carga_id = document.getElementById('newOpAgente').value || null;
        const tiene_fp = document.getElementById('newOpTieneFp').checked;

        // Datos logísticos opcionales. Simplificación 24/12/2026: tipo_fp, decision_mes,
        // ocupacion_contenedor, porcentaje_entrega, estado_planta y motonave_viaje ya no se
        // diligencian en la interfaz y NO se envían, para no sobrescribir datos históricos.
        const fecha_programada_despacho = document.getElementById('newOpFechaProgDespacho')?.value || null;
        const documento_transporte = document.getElementById('newOpDocumentoTransporte')?.value.trim() || null;
        const fecha_bl = document.getElementById('newOpFechaBl')?.value || null;

        if (!fp || !cliente_id || !pais_destino || !incoterm || !responsable_id) {
            showToast("Por favor completa los campos obligatorios.", "warning");
            showLoading(false);
            return;
        }

        const etapaInicial = etapaInicialSeleccionada();
        if (etapaInicial === 0 && !(AppState.catalogs.etapas || []).some(e => Number(e.orden) === 0)) {
            throw new Error('La etapa 0. Por confirmar aún no está disponible.');
        }

        // Datos de la operación
        const opPayload = {
            fp,
            cliente_id,
            pais_destino,
            incoterm,
            modalidad,
            contenedor,
            responsable_id,
            naviera_id,
            agente_carga_id,
            tiene_fp,
            estado: 'activa',
            fecha_programada_despacho,
            documento_transporte,
            fecha_bl
        };
        // No se envía fecha_modulacion: la fecha vive en la etapa y la base registra la
        // etapa inicial (0 o 1) con la fecha de hoy.
        // El disparador de la base registra el historial inicial según este valor.
        if (etapaInicial === 0) {
            opPayload.etapa_actual_orden = 0;
            opPayload.etapa_actual_nombre = 'Por confirmar';
        }

        try {
            await verificarFpDisponible(fp);
        } catch (err) {
            if (err.fpExistente) {
                const aviso = document.getElementById('newOpFpDuplicado');
                const input = document.getElementById('newOpFp');
                if (aviso) {
                    aviso.textContent = 'Este consecutivo ya existe: ' + err.fpExistente.fp + '.';
                    aviso.hidden = false;
                }
                if (input && typeof input.setAttribute === 'function') input.setAttribute('aria-invalid', 'true');
            }
            throw err;
        }

        const { data: opData, error: opError } = await supabaseClient
            .from('operaciones')
            .insert(opPayload)
            .select()
            .single();

        if (opError) {
            if (opError.message.includes('unique') || opError.message.includes('fp')) {
                throw new Error(`El consecutivo FP '${fp}' ya se encuentra registrado.`);
            }
            throw opError;
        }

        // Si no tiene FP, registrar la cotización en cotizaciones_sin_fp
        if (!tiene_fp) {
            const archivo_o_link = document.getElementById('cotLink').value.trim();
            const fecha_envio_mac = document.getElementById('cotFechaMac').value;
            const motivo = document.getElementById('cotMotivo').value;
            const observaciones = document.getElementById('cotObservaciones').value.trim();

            if (!archivo_o_link) {
                showToast("Operación creada, pero falta el enlace de la cotización.", "warning");
            } else {
                const { error: cotErr } = await supabaseClient
                    .from('cotizaciones_sin_fp')
                    .insert({
                        operacion_id: opData.id,
                        archivo_o_link,
                        fecha_envio_mac,
                        motivo,
                        observaciones: observaciones || null
                    });
                if (cotErr) console.error("Error al registrar cotización:", cotErr);
            }
        }

        showToast(`¡Operación ${fp} creada con éxito! ${etapaInicial === 0 ? 'Etapa 0. Por confirmar inicializada.' : 'Etapa 1 inicializada.'}`, "success");
        await loadOperations();
        viewOperationDetail(opData.id);

    } catch (err) {
        console.error("Error al crear operación:", err);
        showToast(err.message || "Error al crear operación.", "error");
    } finally {
        creandoOperacion = false;
        showLoading(false);
    }
}

// ----------------------------------------------------------------------------
// 8. PANTALLA: DETALLE DE OPERACIÓN & STEPPER DE 8 ETAPAS
// ----------------------------------------------------------------------------
// Estado vacío del Detalle: sin FP seleccionada no se muestra la ficha (evita "FP-XXXX / Cargando...").
function mostrarDetalleVacio(vacio) {
    const empty = document.getElementById('detailEmptyState');
    const content = document.getElementById('detailContent');
    if (empty) empty.classList.toggle('hidden', !vacio);
    if (content) content.classList.toggle('hidden', !!vacio);
    if (vacio) {
        const list = document.getElementById('detailFpOptions');
        if (list) {
            list.innerHTML = AppState.operations
                .map(o => `<option value="${escapeHtml(o.fp)}">${escapeHtml(o.cliente?.nombre || '')}</option>`).join('');
        }
        const inp = document.getElementById('detailFpSearch');
        if (inp) { inp.value = ''; setTimeout(() => inp.focus(), 0); }
        const msg = document.getElementById('detailFpSearchMsg');
        if (msg) msg.classList.add('hidden');
    }
}

function abrirFpDesdeDetalleVacio(ev) {
    if (ev) ev.preventDefault();
    const inp = document.getElementById('detailFpSearch');
    const q = String(inp?.value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!q) return;
    const norm = v => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const op = AppState.operations.find(o => norm(o.fp) === q)
        || AppState.operations.find(o => norm(o.fp).replace(/^fp\s*/, '') === q.replace(/^fp\s*/, ''));
    if (op) { viewOperationDetail(op.id); return; }
    const msg = document.getElementById('detailFpSearchMsg');
    if (msg) { msg.textContent = `No encontré la FP "${inp.value.trim()}". Revisa el número o búscala en Operaciones.`; msg.classList.remove('hidden'); }
}

async function viewOperationDetail(operationId) {
    AppState.selectedOperationId = operationId;
    switchTab('detail');
    await loadOperationDetail(operationId);
}

async function loadOperationDetail(operationId) {
    showLoading(true);
    try {
        const { data: op, error: opErr } = await supabaseClient
            .from('operaciones')
            .select(`
                *,
                cliente:clientes(*),
                responsable:responsables!responsable_id(*),
                naviera:navieras(*),
                agente:agentes_carga(*),
                facturas(*),
                historial:historial_etapas(*, etapa:etapas_catalogo(*), responsable:responsables(*)),
                cotizacion:cotizaciones_sin_fp(*)
            `)
            .eq('id', operationId)
            .single();

        if (opErr) throw opErr;
        AppState.selectedOperation = op;
        renderOperationDetailView(op);
        const solicitudesReserva = await cargarSolicitudesReserva(op.id);
        if (AppState.selectedOperation === op) renderReservaCard(op, solicitudesReserva);
    } catch (err) {
        console.error("Error al cargar detalle de operación:", err);
        showToast("Error al cargar el detalle de la operación.", "error");
    } finally {
        showLoading(false);
    }
}

function renderOperationDetailView(op) {
    // Encabezado
    document.getElementById('detFp').textContent = op.fp;
    document.getElementById('detCliente').textContent = op.cliente?.nombre || 'N/A';
    document.getElementById('detPais').textContent = op.pais_destino;
    document.getElementById('detModalidad').textContent = `${op.modalidad} (${op.incoterm})`;
    document.getElementById('detContenedor').textContent = op.contenedor || 'Sin asignar';
    document.getElementById('detResponsable').textContent = op.responsable?.nombre || 'N/A';
    document.getElementById('detNaviera').textContent = op.naviera?.nombre || 'N/A';
    document.getElementById('detAgente').textContent = op.agente?.nombre || 'N/A';
    document.getElementById('detFechaModulacion').textContent = fmtFecha(fechaModulacionEtapa1(op), 'Sin confirmar');

    // Fila 2 Firplak: Estado Facturación y datos de despacho
    const estadoFact = calcularEstadoFacturacion(op);
    const factEl = document.getElementById('detEstadoFacturacion');
    if (factEl) factEl.innerHTML = getFacturacionBadge(estadoFact);

    const setDet = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    // N° BL y Fecha BL (el N° BL ya existe en documento_transporte)
    const blNum = op.documento_transporte || 'Sin N° BL';
    const blFecha = op.fecha_bl ? ` (${fmtFecha(op.fecha_bl)})` : '';
    setDet('detBlInfo', `${blNum}${blFecha}`);

    // Motonave / Viaje se muestra únicamente dentro de la tarjeta «Reserva / Booking».

    // Estado Badge y Selector
    const statusBadge = document.getElementById('detEstadoBadge');
    if (statusBadge) {
        const statusColors = {
            activa: 'bg-blue-100 text-blue-800 border-blue-200',
            cerrada: 'bg-emerald-100 text-emerald-800 border-emerald-200',
            bloqueada: 'bg-rose-100 text-rose-800 border-rose-200',
            fantasma: 'fp-badge-fantasma'
        };
        statusBadge.className = `px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border ${statusColors[op.estado] || statusColors.activa}`;
        statusBadge.textContent = esFantasma(op) ? 'Fantasma' : op.estado;
    }

    const avisoEspecial = document.getElementById('detAvisoEspecial');
    if (avisoEspecial) {
        if (esFantasma(op)) {
            avisoEspecial.className = 'fp-aviso fp-aviso-fantasma';
            avisoEspecial.textContent = 'Pedido fantasma: no cuenta en las FP activas ni genera alertas. Puede cambiar su etapa con el selector de Etapa o volver a Activa si fue un error.';
        } else if (esPorConfirmar(op)) {
            avisoEspecial.className = 'fp-aviso fp-aviso-confirmar';
            avisoEspecial.textContent = 'Pedido por confirmar: no genera alertas de atraso. Los hitos de estibas, booking y factura se activan al pasar a 1. Modulación final.';
        } else {
            avisoEspecial.className = 'hidden';
            avisoEspecial.textContent = '';
        }
    }

    const etapaSelect = document.getElementById('detChangeStageSelect');
    if (etapaSelect) {
        etapaSelect.innerHTML = opcionesEtapasHtml(ordenActual(op));
        etapaSelect.value = String(ordenActual(op));
        etapaSelect.dataset.cambioEtapa = op.id;
    }

    const statusSelect = document.getElementById('detChangeStatusSelect');
    if (statusSelect) statusSelect.value = op.estado;

    // Renderizar Timeline de las 8 Etapas
    renderTimelineStepper(op);
    renderHitosParalelos(op);

    // Renderizar Auditoría de Historial
    renderHistoryTable(op.historial || []);

    // Renderizar Facturas finales
    renderFacturasSection(op);

    // Renderizar Tarjeta Cotización MAC (si aplica)
    renderCotizacionCard(op);

    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

function renderTimelineStepper(op) {
    const container = document.getElementById('timelineStepperContainer');
    if (!container) return;
    container.innerHTML = '';

    const etapas = AppState.catalogs.etapas;
    const historial = (op.historial || []).filter(h => h.vigente !== false && h.etapa && Number(h.etapa.orden) <= ordenActual(op));

    // Mapear qué etapas están registradas.
    // Regla: mostrar siempre la fila más recientemente INSERTADA (created_at más alto),
    // que corresponde a la última corrección o registro confirmado.
    const stageMap = {};
    historial.forEach(h => {
        const ord = h.etapa?.orden;
        if (ord !== null && ord !== undefined) {
            if (!stageMap[ord] || new Date(h.created_at) >= new Date(stageMap[ord].created_at)) {
                stageMap[ord] = h;
            }
        }
    });

    const maxOrdenRegistrado = ordenActual(op);
    const siguienteOrdenPendiente = maxOrdenRegistrado < 8 ? maxOrdenRegistrado + 1 : null;

    // Contenedor principal de pasos
    const wrapper = document.createElement('div');
    wrapper.className = "fp-etapas-grid relative";
    wrapper.style.setProperty('--fp-cols', String(etapas.length || 9));

    etapas.forEach(etapa => {
        const ord = etapa.orden;
        // Las FP creadas directamente en etapa 1 no pasaron por la etapa 0.
        const omitida = ord === 0 && maxOrdenRegistrado > 0 && !stageMap[0];
        const saltada = ord > 0 && ord < maxOrdenRegistrado && !stageMap[ord] &&
            (op.historial || []).some(h => h.vigente === false || (h.registrado_por && h.etapa && Number(h.etapa.orden) > ord));
        const isCompleted = !omitida && !saltada && (ord < maxOrdenRegistrado || (ord === 8 && maxOrdenRegistrado === 8));
        const isCurrent = ord === maxOrdenRegistrado && !(ord === 8 && op.estado === 'cerrada');
        const isNext = ord === siguienteOrdenPendiente && !esFantasma(op);
        const regInfo = stageMap[ord];

        const card = document.createElement('div');
        card.dataset.etapa = String(ord);
        card.className = `fp-etapa-card p-3 rounded-xl border flex flex-col justify-between transition relative ${
            isCurrent ? 'bg-blue-50/70 border-blue-400 ring-2 ring-blue-300 ring-offset-1 stage-active-pulse' :
            isCompleted ? 'bg-emerald-50/50 border-emerald-300' :
            isNext ? 'bg-white border-dashed border-blue-300 shadow-sm' :
            'bg-slate-50/60 border-slate-200 opacity-60'
        }`;

        card.innerHTML = `
            <div>
                <div class="fp-etapa-head flex items-center justify-between mb-2">
                    <span class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                        isCompleted ? 'bg-emerald-600 text-white' :
                        isCurrent ? 'bg-blue-600 text-white' :
                        isNext ? 'bg-blue-100 text-blue-700' :
                        'bg-slate-200 text-slate-500'
                    }">
                        ${isCompleted ? '✓' : ord}
                    </span>
                    <span class="text-xs font-semibold uppercase tracking-wider ${
                        isCompleted ? 'text-emerald-700' :
                        isCurrent ? 'text-blue-700 font-bold' :
                        isNext ? 'text-blue-600' : 'text-slate-500'
                    }">
                        ${omitida ? 'No requerida' : saltada ? 'Sin registro' : isCompleted ? 'Completada' : isCurrent ? (esFantasma(op) ? 'Detenida' : 'Actual') : isNext ? 'Siguiente' : 'Pendiente'}
                    </span>
                </div>
                <h4 class="text-xs font-bold text-slate-800 leading-snug line-clamp-2">${escapeHtml(etapa.nombre)}</h4>
            </div>

            <div class="mt-3 pt-2 border-t border-slate-200/60 text-xs">
                ${regInfo ? `
                    <div class="text-slate-700 font-medium">${escapeHtml(fmtFecha(regInfo.fecha))}</div>
                    <div class="text-xs text-slate-500 truncate">Por: ${escapeHtml(regInfo.responsable?.nombre || regInfo.registrado_por || 'COMEX')}</div>
                    <button onclick="openCorrectStageModal(${ord}, '${etapa.nombre}', '${regInfo.fecha}', '${regInfo.id}')" class="mt-2 text-xs font-semibold text-amber-700 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-md transition flex items-center gap-1 w-full justify-center">
                        <i data-lucide="edit-3" class="w-3 h-3"></i> Corregir fecha
                    </button>
                ` : isNext && op.estado === 'activa' ? `
                    <button onclick="openRegisterStageModal(${ord}, '${etapa.nombre}')" class="w-full mt-1 px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs font-semibold shadow-sm transition">
                        Registrar
                    </button>
                ` : `
                    <span class="text-slate-500 italic">${omitida ? 'Inicio en etapa 1' : saltada ? 'Etapa omitida' : esFantasma(op) ? 'Detenida' : 'En espera'}</span>
                `}
            </div>
        `;

        wrapper.appendChild(card);
    });

    container.appendChild(wrapper);

    // Botón principal de Registrar Siguiente Etapa en la cabecera del stepper
    const mainActionBtn = document.getElementById('btnRegistrarSiguienteEtapa');
    if (mainActionBtn) {
        if (siguienteOrdenPendiente !== null && op.estado === 'activa') {
            const proxEtapa = etapas.find(e => e.orden === siguienteOrdenPendiente);
            mainActionBtn.classList.remove('hidden');
            mainActionBtn.className = "px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs sm:text-sm shadow-md shadow-blue-500/20 transition flex items-center gap-2";
            mainActionBtn.innerHTML = `
                <i data-lucide="play-circle" class="w-4 h-4"></i>
                Registrar Etapa ${siguienteOrdenPendiente}: ${proxEtapa?.nombre || ''}
            `;
            mainActionBtn.onclick = () => openRegisterStageModal(siguienteOrdenPendiente, proxEtapa?.nombre || '');
        } else {
            mainActionBtn.classList.add('hidden');
        }
    }
}

function renderHistoryTable(historial) {
    const tbody = document.getElementById('historyTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (historial.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center py-6 text-slate-500">Sin historial registrado.</td></tr>`;
        return;
    }

    // Ordenar de más reciente a más antiguo
    const sorted = [...historial].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    sorted.forEach((h, idx) => {
        const tr = document.createElement('tr');
        const revertida = h.vigente === false;
        tr.className = "border-b border-slate-100 hover:bg-slate-50 text-xs" + (revertida ? " fp-historial-revertido" : "");
        const cfg = revertida ? { bg: 'bg-slate-100', text: 'text-slate-500' } : (ETAPA_COLORS[h.etapa?.orden] || ETAPA_COLORS[1]);

        tr.innerHTML = `
            <td class="px-4 py-2.5 font-medium text-slate-600">
                ${escapeHtml(fmtFechaHora(h.created_at))}
            </td>
            <td class="px-4 py-2.5">
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold ${cfg.bg} ${cfg.text}">
                    ${escapeHtml(h.etapa?.orden)}. ${escapeHtml(h.etapa?.nombre)}
                </span>
                ${revertida ? '<span class="fp-revertida" title="' + escapeHtml('Revertida' + (h.revertido_at ? ' el ' + fmtFechaHora(h.revertido_at) : '') + (h.revertido_por ? ' por ' + h.revertido_por : '')) + '">Revertida</span>' : ''}
            </td>
            <td class="px-4 py-2.5 font-semibold text-slate-800">
                ${escapeHtml(fmtFecha(h.fecha))}
            </td>
            <td class="px-4 py-2.5 text-slate-700">
                ${escapeHtml(h.responsable?.nombre || h.registrado_por || 'N/A')}
            </td>
            <td class="px-4 py-2.5 text-slate-600 max-w-xs truncate" title="${escapeHtml(h.observaciones || '')}">
                ${h.observaciones ? escapeHtml(h.observaciones) : '<span class="text-slate-500 italic">Sin observaciones</span>'}
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function renderFacturasSection(op) {
    const container = document.getElementById('facturasListContainer');
    if (!container) return;
    container.innerHTML = '';
    const totalBox = document.getElementById('facturasTotalBox');
    const totalEl = document.getElementById('facturasTotalUsd');

    const facturas = [...facturasDeOperacion(op)].sort((a, b) =>
        String(a.fecha_factura || '').localeCompare(String(b.fecha_factura || '')) ||
        String(a.numero_factura || '').localeCompare(String(b.numero_factura || ''), 'es', { numeric: true }));
    const vigentes = facturas.filter(esFacturaVigente);
    const nAnuladas = facturas.length - vigentes.length;

    if (totalBox) totalBox.classList.toggle('hidden', vigentes.length === 0);
    if (totalEl) {
        const sinValor = vigentes.filter(f => f.valor_usd === null || f.valor_usd === undefined).length;
        totalEl.textContent = fmtUSD(totalFacturadoUsd(op)) + (sinValor > 0 ? ` (${sinValor} sin valor)` : '');
    }

    if (facturas.length === 0) {
        container.innerHTML = `
            <div class="text-center py-8 text-slate-500 border border-dashed border-slate-200 rounded-xl space-y-2">
                <i data-lucide="file-text" class="w-7 h-7 mx-auto text-slate-300"></i>
                <p class="text-xs">Aún no hay facturas finales registradas para esta FP.</p>
                <button onclick="openAddFacturaModal()" class="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold shadow-sm transition">+ Agregar factura</button>
            </div>
        `;
        if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
        return;
    }

    const resumen = document.createElement('p');
    resumen.className = 'text-xs text-slate-500 font-semibold';
    resumen.textContent = `${vigentes.length} factura${vigentes.length === 1 ? '' : 's'} vigente${vigentes.length === 1 ? '' : 's'}${nAnuladas > 0 ? ` · ${nAnuladas} anulada${nAnuladas > 1 ? 's' : ''} (NC)` : ''}`;
    container.appendChild(resumen);

    facturas.forEach(f => {
        const anulada = !esFacturaVigente(f);
        const tachado = anulada ? ' style="text-decoration: line-through;"' : '';
        const fila = document.createElement('div');
        fila.className = `fp-factura-fila flex items-center justify-between gap-3 px-3 py-2 ${anulada ? 'bg-slate-100 opacity-70' : 'bg-white'} border border-slate-200 rounded-xl text-xs shadow-xs`;
        if (anulada) fila.title = 'Anulada por nota crédito: no cuenta para el proceso logístico ni suma al total';
        fila.innerHTML = `
            <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                    <span class="font-mono font-bold ${anulada ? 'text-slate-500' : 'text-slate-900'}"${tachado}>${escapeHtml(f.numero_factura)}</span>
                    ${anulada ? '<span class="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold">Anulada (NC)</span>' : ''}
                </div>
                <div class="text-slate-500 font-medium"${tachado}>${escapeHtml(fmtFecha(f.fecha_factura, '-'))}</div>
            </div>
            <div class="flex items-center gap-2">
                <span class="font-bold whitespace-nowrap ${anulada ? 'text-slate-500' : 'text-emerald-700'}"${tachado}>${f.valor_usd != null ? escapeHtml(fmtUSD(f.valor_usd)) : '<span class="text-slate-400 font-medium">Sin valor</span>'}</span>
                <button type="button" onclick="openEditFacturaModal('${escapeJsAttr(f.id)}')" class="p-1.5 rounded-lg text-slate-500 hover:text-amber-700 hover:bg-amber-50 transition" title="Editar factura" aria-label="Editar factura ${escapeHtml(f.numero_factura)}">
                    <i data-lucide="edit-3" class="w-3.5 h-3.5"></i>
                </button>
                <button type="button" onclick="eliminarFactura('${escapeJsAttr(f.id)}')" class="p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition" title="Eliminar factura" aria-label="Eliminar factura ${escapeHtml(f.numero_factura)}">
                    <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                </button>
            </div>
        `;
        container.appendChild(fila);
    });

    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

function renderCotizacionCard(op) {
    const card = document.getElementById('detCotizacionCard');
    if (!card) return;

    const cot = op.cotizacion && op.cotizacion.length > 0 ? op.cotizacion[0] : null;

    if (!op.tiene_fp && cot) {
        card.classList.remove('hidden');
        document.getElementById('detCotMotivo').textContent = cot.motivo.toUpperCase();
        document.getElementById('detCotFechaMac').textContent = fmtFecha(cot.fecha_envio_mac, '-');
        document.getElementById('detCotObservaciones').textContent = cot.observaciones || 'Sin observaciones adicionales';
        const linkEl = document.getElementById('detCotLink');
        if (linkEl) {
            linkEl.href = cot.archivo_o_link;
            linkEl.textContent = cot.archivo_o_link;
        }
    } else {
        card.classList.add('hidden');
    }
}

// ----------------------------------------------------------------------------
// 9. MODALES: REGISTRAR ETAPA & AGREGAR PEDIDO SAP
// ----------------------------------------------------------------------------
let currentModalTargetStage = null;

function openRegisterStageModal(etapaOrden, etapaNombre) {
    currentModalTargetStage = etapaOrden;
    const etapaObj = AppState.catalogs.etapas.find(e => e.orden === etapaOrden);
    
    document.getElementById('modalStageTitle').textContent = `Registrar Etapa ${etapaOrden}: ${etapaNombre}`;
    document.getElementById('modalStageOrden').value = etapaOrden;
    document.getElementById('modalStageId').value = etapaObj ? etapaObj.id : '';
    document.getElementById('modalStageDate').value = new Date().toISOString().split('T')[0];
    document.getElementById('modalStageNotes').value = '';

    // Etapas 2 (Pedido ingresado en SAP) y 3 (Pedido entregado a CEDI) no requieren responsable
    const etapassinResponsable = [2, 3];
    const responsableRow = document.getElementById('modalStageResponsableRow');
    if (etapassinResponsable.includes(etapaOrden)) {
        if (responsableRow) responsableRow.classList.add('hidden');
    } else {
        if (responsableRow) responsableRow.classList.remove('hidden');
        // Asignar responsable default solo cuando el campo está visible
        populateSelect('modalStageResponsible', AppState.catalogs.responsables, 'id', 'nombre', '-- Seleccionar responsable --');
        const defaultRespId = getResponsibleIdByName(AppState.currentUser);
        if (defaultRespId) document.getElementById('modalStageResponsible').value = defaultRespId;
    }

    document.getElementById('modalRegisterStage').classList.remove('hidden');
}

function closeRegisterStageModal() {
    document.getElementById('modalRegisterStage').classList.add('hidden');
}

async function handleConfirmRegisterStage(e) {
    e.preventDefault();
    if (!AppState.selectedOperationId || !currentModalTargetStage) return;

    showLoading(true);
    try {
        const etapaId = document.getElementById('modalStageId').value;
        const fecha = document.getElementById('modalStageDate').value;
        const observaciones = document.getElementById('modalStageNotes').value.trim();

        // Etapas 2 y 3 no requieren responsable_id
        const etapasSinResponsable = [2, 3];
        const requiereResponsable = !etapasSinResponsable.includes(currentModalTargetStage);
        const responsableId = requiereResponsable
            ? document.getElementById('modalStageResponsible').value
            : null;

        if (requiereResponsable && !responsableId) {
            showToast("Elige el responsable de esta etapa.", "warning");
            showLoading(false);
            return;
        }
        if (!etapaId || !fecha) {
            showToast("Por favor completa los campos requeridos.", "warning");
            showLoading(false);
            return;
        }

        if (requiereResponsable && !responsableId) {
            showToast("Por favor selecciona el responsable del registro.", "warning");
            showLoading(false);
            return;
        }

        // Construir payload: omitir responsable_id si es null (etapas 2 y 3)
        const payload = {
            operacion_id: AppState.selectedOperationId,
            etapa_id: etapaId,
            fecha: fecha,
            observaciones: observaciones || null
        };
        if (responsableId) payload.responsable_id = responsableId;

        // Insertar en historial_etapas (Append-Only)
        const { error } = await supabaseClient
            .from('historial_etapas')
            .insert(payload);

        if (error) throw error;

        showToast("¡Etapa registrada exitosamente!", "success");
        closeRegisterStageModal();

        // Recargar operación y lista
        await loadOperationDetail(AppState.selectedOperationId);
        await loadOperations();

    } catch (err) {
        console.error("Error al registrar etapa:", err);
        showToast(err.message || "Error al registrar etapa", "error");
    } finally {
        showLoading(false);
    }
}

// ============================================================================
// 9.1 FACTURAS FINALES DE LA FP
// ============================================================================
function mostrarErrorFactura(msg) {
    const el = document.getElementById('modalFacturaError');
    if (!el) { if (msg) showToast(msg, 'warning'); return; }
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
}

function abrirModalFactura(factura) {
    if (!AppState.selectedOperationId || !AppState.selectedOperation) {
        showToast('Abre primero la ficha de una FP.', 'warning');
        return;
    }
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    set('modalFacturaId', factura ? factura.id : '');
    set('modalFacturaNumero', factura ? (factura.numero_factura || '') : '');
    set('modalFacturaFecha', factura ? String(factura.fecha_factura || '').slice(0, 10) : fechaHoyBogota());
    set('modalFacturaValorUsd', factura && factura.valor_usd != null ? String(factura.valor_usd) : '');
    const badge = document.getElementById('modalFacturaFpBadge');
    if (badge) badge.textContent = AppState.selectedOperation.fp || '-';
    const titulo = document.getElementById('modalFacturaTituloTexto');
    if (titulo) titulo.textContent = factura ? 'Editar factura' : 'Agregar factura';
    mostrarErrorFactura('');
    const modal = document.getElementById('modalAddFactura');
    if (modal) modal.classList.remove('hidden');
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
    const num = document.getElementById('modalFacturaNumero');
    if (num) setTimeout(() => num.focus(), 50);
}

function openAddFacturaModal() {
    abrirModalFactura(null);
}

function openEditFacturaModal(facturaId) {
    const f = facturasDeOperacion(AppState.selectedOperation).find(x => x.id === facturaId);
    if (!f) { showToast('No se encontró la factura.', 'warning'); return; }
    abrirModalFactura(f);
}

function closeAddFacturaModal() {
    const modal = document.getElementById('modalAddFactura');
    if (modal) modal.classList.add('hidden');
}

async function handleConfirmAddFactura(e) {
    e.preventDefault();
    if (!AppState.selectedOperationId) return;
    const facturaId = document.getElementById('modalFacturaId')?.value || '';
    const numeroFactura = document.getElementById('modalFacturaNumero')?.value.trim();
    const fechaFactura = document.getElementById('modalFacturaFecha')?.value;
    const valorUsdRaw = document.getElementById('modalFacturaValorUsd')?.value;

    if (!numeroFactura || !fechaFactura || valorUsdRaw === '' || valorUsdRaw == null) {
        mostrarErrorFactura('Número de factura, fecha y valor (USD) son obligatorios.');
        return;
    }
    const valor_usd = Number(valorUsdRaw);
    if (!isFinite(valor_usd) || valor_usd < 0) {
        mostrarErrorFactura('El valor (USD) debe ser un número mayor o igual a 0.');
        return;
    }
    const repetida = facturasDeOperacion(AppState.selectedOperation).find(f =>
        f.id !== facturaId && String(f.numero_factura || '').trim().toLowerCase() === numeroFactura.toLowerCase());
    if (repetida) {
        mostrarErrorFactura(`La factura ${numeroFactura} ya está registrada en esta FP.`);
        return;
    }
    mostrarErrorFactura('');

    showLoading(true);
    try {
        if (facturaId) {
            const { data, error } = await supabaseClient
                .from('facturas')
                .update({ numero_factura: numeroFactura, fecha_factura: fechaFactura, valor_usd })
                .eq('id', facturaId)
                .select('id');
            if (error) throw error;
            if (!data || data.length === 0) throw new Error('No se pudo actualizar la factura (sin permisos o ya no existe).');
            showToast('Factura actualizada.', 'success');
        } else {
            // Se guarda directo contra la FP, sin OV. estado usa el valor por defecto de la base ('vigente').
            const { error } = await supabaseClient
                .from('facturas')
                .insert({
                    operacion_id: AppState.selectedOperationId,
                    numero_factura: numeroFactura,
                    fecha_factura: fechaFactura,
                    valor_usd
                });
            if (error) throw error;
            showToast('Factura agregada a la FP.', 'success');
        }
        closeAddFacturaModal();

        await loadOperationDetail(AppState.selectedOperationId);
        await loadOperations();
    } catch (err) {
        console.error('Error al guardar factura:', err);
        mostrarErrorFactura(err.message || 'Error al guardar la factura');
        showToast(err.message || 'Error al guardar la factura', 'error');
    } finally {
        showLoading(false);
    }
}

async function eliminarFactura(facturaId) {
    const f = facturasDeOperacion(AppState.selectedOperation).find(x => x.id === facturaId);
    if (!f) { showToast('No se encontró la factura.', 'warning'); return; }
    const ok = window.confirm(`¿Eliminar la factura ${f.numero_factura} de ${AppState.selectedOperation?.fp || 'esta FP'}?\n\nÚsalo solo si se cargó por error. Esta acción no se puede deshacer.`);
    if (!ok) return;
    showLoading(true);
    try {
        const { data, error } = await supabaseClient
            .from('facturas')
            .delete()
            .eq('id', facturaId)
            .select('id');
        if (error) throw error;
        if (!data || data.length === 0) throw new Error('No se pudo eliminar la factura (sin permisos o ya no existe).');
        showToast(`Factura ${f.numero_factura} eliminada.`, 'success');
        await loadOperationDetail(AppState.selectedOperationId);
        await loadOperations();
    } catch (err) {
        console.error('Error al eliminar factura:', err);
        showToast(err.message || 'Error al eliminar la factura', 'error');
    } finally {
        showLoading(false);
    }
}


// ----------------------------------------------------------------------------
// CAMBIO DIRECTO DE ETAPA Y ESTADO (ficha y tabla)
// ----------------------------------------------------------------------------
const ESTADOS_FP = [
    { value: 'activa', label: 'Activa' },
    { value: 'cerrada', label: 'Cerrada' },
    { value: 'bloqueada', label: 'Bloqueada' },
    { value: 'fantasma', label: 'Fantasma' }
];
let cambioEtapaPendiente = null;
let cambioEtapaGuardando = false;

function fechaHoyBogota() {
    const partes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const p = Object.fromEntries(partes.map(x => [x.type, x.value]));
    return p.year + '-' + p.month + '-' + p.day;
}

function opcionesEtapasHtml(actual) {
    return (AppState.catalogs.etapas || []).map(e =>
        '<option value="' + escapeHtml(e.orden) + '"' + (Number(e.orden) === Number(actual) ? ' selected' : '') + '>' +
        escapeHtml(e.orden) + '. ' + escapeHtml(e.nombre) + '</option>'
    ).join('');
}

function etiquetaEtapa(orden) {
    const e = (AppState.catalogs.etapas || []).find(x => Number(x.orden) === Number(orden));
    return String(orden) + '. ' + (e ? e.nombre : '');
}

function buscarOperacionCambio(id) {
    if (AppState.selectedOperation && AppState.selectedOperation.id === id && AppState.activeTab === 'detail') return AppState.selectedOperation;
    return (AppState.operations || []).find(o => o.id === id) ||
        (AppState.selectedOperation && AppState.selectedOperation.id === id ? AppState.selectedOperation : null);
}

function restaurarSelectoresEtapa(id) {
    const op = buscarOperacionCambio(id);
    if (!op) return;
    document.querySelectorAll('[data-cambio-etapa]').forEach(sel => {
        if (sel.dataset.cambioEtapa === String(id)) sel.value = String(ordenActual(op));
    });
}

function solicitarCambioEtapa(id, valor) {
    const op = buscarOperacionCambio(id);
    if (!op) return;
    const actual = ordenActual(op);
    const destino = Number(valor);
    if (valor === '' || !Number.isInteger(destino) || destino === actual) {
        restaurarSelectoresEtapa(id);
        return;
    }
    const retrocede = destino < actual;
    cambioEtapaPendiente = { id, actual, destino };
    document.getElementById('cambiarEtapaFp').textContent = op.fp + (op.cliente?.nombre ? ' · ' + op.cliente.nombre : '');
    document.getElementById('cambiarEtapaDesde').textContent = etiquetaEtapa(actual);
    document.getElementById('cambiarEtapaHasta').textContent = etiquetaEtapa(destino);

    const dir = document.getElementById('cambiarEtapaDireccion');
    dir.className = 'fp-cambio-direccion ' + (retrocede ? 'fp-cambio-retrocede' : 'fp-cambio-avanza');
    dir.textContent = retrocede ? 'Retrocede' : 'Avanza';

    const avisos = [];
    if (retrocede) avisos.push('Las etapas posteriores a ' + etiquetaEtapa(destino) + ' quedarán marcadas como revertidas en el historial. No se borrará ningún registro.');
    else if (destino > actual + 1) avisos.push('La FP pasará directamente a la etapa elegida, sin registrar las etapas intermedias.');
    if (destino === 8) {
        if (op.estado === 'fantasma' || op.estado === 'bloqueada') avisos.push('La FP conservará su estado ' + (op.estado === 'fantasma' ? 'Fantasma' : 'Bloqueada') + '.');
        else avisos.push('Al llegar a la etapa final, la FP quedará Cerrada.');
    } else if (actual === 8 && op.estado === 'cerrada') {
        avisos.push('La FP volverá al estado Activa.');
    }
    const aviso = document.getElementById('cambiarEtapaAviso');
    aviso.textContent = avisos.join(' ');
    aviso.classList.toggle('hidden', avisos.length === 0);

    document.getElementById('cambiarEtapaFecha').value = fechaHoyBogota();
    document.getElementById('cambiarEtapaNota').value = '';
    const err = document.getElementById('cambiarEtapaError');
    err.textContent = '';
    err.classList.add('hidden');
    document.getElementById('modalCambiarEtapa').classList.remove('hidden');
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

function closeCambiarEtapaModal() {
    if (cambioEtapaGuardando) return;
    const pendiente = cambioEtapaPendiente;
    cambioEtapaPendiente = null;
    document.getElementById('modalCambiarEtapa').classList.add('hidden');
    if (pendiente) restaurarSelectoresEtapa(pendiente.id);
}

async function refrescarOperacionCambiada(id) {
    await loadOperations();
    if (AppState.activeTab === 'detail' && AppState.selectedOperationId === id) {
        await loadOperationDetail(id);
    } else if (AppState.selectedOperation && AppState.selectedOperation.id === id) {
        // Evitar mostrar datos anteriores si luego se vuelve a la ficha.
        AppState.selectedOperation = null;
        AppState.selectedOperationId = null;
    }
}

async function handleConfirmCambiarEtapa(ev) {
    ev.preventDefault();
    if (!cambioEtapaPendiente || cambioEtapaGuardando) return;
    const p = cambioEtapaPendiente;
    const fecha = document.getElementById('cambiarEtapaFecha').value;
    const nota = document.getElementById('cambiarEtapaNota').value.trim();
    const err = document.getElementById('cambiarEtapaError');
    if (!fecha) {
        err.textContent = 'Seleccione la fecha del cambio.';
        err.classList.remove('hidden');
        return;
    }
    const btn = document.getElementById('cambiarEtapaConfirmar');
    cambioEtapaGuardando = true;
    btn.disabled = true;
    btn.textContent = 'Guardando…';
    try {
        const responsable = AppState.currentUser ? getResponsibleIdByName(AppState.currentUser) : null;
        const { error } = await supabaseClient.rpc('cambiar_etapa_operacion', {
            p_operacion_id: p.id,
            p_etapa_orden: p.destino,
            p_fecha: fecha,
            p_nota: nota || null,
            p_responsable_id: responsable || null,
            p_etapa_esperada: p.actual
        });
        if (error) throw error;
        cambioEtapaGuardando = false;
        cambioEtapaPendiente = null;
        document.getElementById('modalCambiarEtapa').classList.add('hidden');
        await refrescarOperacionCambiada(p.id);
        showToast('Etapa actualizada a ' + etiquetaEtapa(p.destino) + '.', 'success');
    } catch (e) {
        console.error('Error al cambiar etapa:', e);
        err.textContent = e.message || 'No fue posible cambiar la etapa.';
        err.classList.remove('hidden');
    } finally {
        cambioEtapaGuardando = false;
        btn.disabled = false;
        btn.textContent = 'Confirmar cambio';
    }
}

async function cambiarEstadoRapido(id, nuevo, select) {
    const op = (AppState.operations || []).find(o => o.id === id);
    if (!op || !ESTADOS_FP.some(e => e.value === nuevo)) return;
    if (op.estado === nuevo) return;
    select.disabled = true;
    try {
        const { data, error } = await supabaseClient
            .from('operaciones')
            .update({ estado: nuevo, updated_at: new Date().toISOString() })
            .eq('id', id)
            .select('id');
        if (error) throw error;
        if (!data || data.length === 0) throw new Error('No se actualizó la FP.');
        await refrescarOperacionCambiada(id);
        const label = ESTADOS_FP.find(e => e.value === nuevo).label;
        const visible = filterOperations(AppState.operations).some(o => o.id === id);
        showToast(op.fp + ': estado cambiado a ' + label + '.' + (visible ? '' : ' Puede encontrarla con el filtro de estado.'), 'success');
    } catch (e) {
        console.error('Error al cambiar estado:', e);
        select.disabled = false;
        select.value = op.estado;
        showToast('Error al cambiar estado.', 'error');
    }
}

function enlazarCambiosRapidos(tr, op) {
    tr.querySelectorAll('[data-cambio-etapa], [data-cambio-estado]').forEach(sel => {
        ['click', 'mousedown', 'pointerdown', 'keydown', 'dblclick'].forEach(tipo => {
            sel.addEventListener(tipo, e => e.stopPropagation());
        });
        sel.addEventListener('change', e => {
            e.stopPropagation();
            if (sel.hasAttribute('data-cambio-etapa')) solicitarCambioEtapa(op.id, sel.value);
            else cambiarEstadoRapido(op.id, sel.value, sel);
        });
    });
}

async function handleStatusChange(newStatus) {
    if (!AppState.selectedOperationId) return;
    if (!['activa', 'cerrada', 'bloqueada', 'fantasma'].includes(newStatus)) return;
    showLoading(true);
    try {
        const { error } = await supabaseClient
            .from('operaciones')
            .update({ estado: newStatus, updated_at: new Date().toISOString() })
            .eq('id', AppState.selectedOperationId);

        if (error) throw error;
        showToast(`Estado cambiado a ${newStatus.toUpperCase()}`, "success");
        await loadOperationDetail(AppState.selectedOperationId);
        await loadOperations();
    } catch (e) {
        console.error("Error al actualizar estado:", e);
        if (AppState.selectedOperation) {
            const sel = document.getElementById('detChangeStatusSelect');
            if (sel) sel.value = AppState.selectedOperation.estado;
        }
        showToast("Error al cambiar estado.", "error");
    } finally {
        showLoading(false);
    }
}

// ============================================================================
// 9.3 CORRECCIÓN DE FECHA DE ETAPA — actualiza la fila existente directamente
// ============================================================================
let currentCorrectTargetStage = null;
let currentCorrectHistorialId = null; // ID de la fila del historial a actualizar

function openCorrectStageModal(etapaOrden, etapaNombre, fechaActual, historialId) {
    currentCorrectTargetStage = etapaOrden;
    currentCorrectHistorialId = historialId || null;
    const etapaObj = AppState.catalogs.etapas.find(e => e.orden === etapaOrden);

    const titleEl = document.getElementById('modalCorrectTitle');
    if (titleEl) titleEl.textContent = `Corregir Fecha - Etapa ${etapaOrden}: ${etapaNombre}`;

    document.getElementById('modalCorrectStageId').value = etapaObj ? etapaObj.id : '';
    document.getElementById('modalCorrectStageOrden').value = etapaOrden;
    document.getElementById('modalCorrectDate').value = fechaActual || new Date().toISOString().split('T')[0];
    document.getElementById('modalCorrectReason').value = '';

    // Manejar responsable: etapas 2 y 3 no requieren responsable
    const etapasSinResp = [2, 3];
    const respRow = document.getElementById('modalCorrectResponsableRow');
    if (etapasSinResp.includes(etapaOrden)) {
        if (respRow) respRow.classList.add('hidden');
    } else {
        if (respRow) respRow.classList.remove('hidden');
        populateSelect('modalCorrectResponsible', AppState.catalogs.responsables, 'id', 'nombre', '-- Seleccionar responsable --');
        const defaultRespId = getResponsibleIdByName(AppState.currentUser);
        if (defaultRespId) document.getElementById('modalCorrectResponsible').value = defaultRespId;
    }

    const modal = document.getElementById('modalCorrectStage');
    if (modal) modal.classList.remove('hidden');
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

function closeCorrectStageModal() {
    const modal = document.getElementById('modalCorrectStage');
    if (modal) modal.classList.add('hidden');
}

async function handleConfirmCorrectStage(e) {
    e.preventDefault();
    if (!AppState.selectedOperationId || currentCorrectTargetStage === null || currentCorrectTargetStage === undefined) return;

    showLoading(true);
    try {
        const nuevaFecha = document.getElementById('modalCorrectDate').value;
        const motivo = document.getElementById('modalCorrectReason').value.trim();

        const etapasSinResp = [2, 3];
        const requiereResp = !etapasSinResp.includes(currentCorrectTargetStage);
        const responsableId = requiereResp ? document.getElementById('modalCorrectResponsible')?.value : null;

        if (!nuevaFecha || !motivo) {
            showToast("Por favor completa la nueva fecha y el motivo de corrección.", "warning");
            showLoading(false);
            return;
        }

        if (currentCorrectHistorialId) {
            // ACTUALIZAR la fila existente directamente (queda 1 sola fecha por etapa)
            // El motivo queda registrado en las observaciones para trazabilidad
            const updatePayload = {
                fecha: nuevaFecha,
                observaciones: `[CORRECCIÓN ${fmtFecha(new Date())}]: ${motivo}`
            };
            if (responsableId) updatePayload.responsable_id = responsableId;

            const { error } = await supabaseClient
                .from('historial_etapas')
                .update(updatePayload)
                .eq('id', currentCorrectHistorialId);

            if (error) throw error;
        } else {
            // Fallback: si no se tiene el id de la fila, insertar nueva fila
            const etapaId = document.getElementById('modalCorrectStageId').value;
            const payload = {
                operacion_id: AppState.selectedOperationId,
                etapa_id: etapaId,
                fecha: nuevaFecha,
                observaciones: `[CORRECCIÓN ${fmtFecha(new Date())}]: ${motivo}`
            };
            if (responsableId) payload.responsable_id = responsableId;

            const { error } = await supabaseClient
                .from('historial_etapas')
                .insert(payload);

            if (error) throw error;
        }

        showToast("¡Fecha corregida con exito!", "success");
        closeCorrectStageModal();

        // Recargar detalle y lista
        await loadOperationDetail(AppState.selectedOperationId);
        await loadOperations();

    } catch (err) {
        console.error("Error al corregir etapa:", err);
        showToast(err.message || "Error al corregir etapa", "error");
    } finally {
        showLoading(false);
    }
}

// ============================================================================
// 9.4 ELIMINAR OPERACIÓN DEFINITIVAMENTE (CAMBIO 7)
// ============================================================================
function openDeleteOperationModal() {
    if (!AppState.selectedOperation) return;
    const badge = document.getElementById('deleteModalFpBadge');
    if (badge) badge.textContent = AppState.selectedOperation.fp || 'Sin FP';
    const modal = document.getElementById('modalDeleteOperation');
    if (modal) modal.classList.remove('hidden');
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

function closeDeleteOperationModal() {
    const modal = document.getElementById('modalDeleteOperation');
    if (modal) modal.classList.add('hidden');
}

async function handleConfirmDeleteOperation() {
    // Borrar está deshabilitado: los permisos de la base (RLS) no permiten DELETE a los usuarios.
    // Si se intentara, Supabase no borraría nada y no daría error. Para anular una FP, cámbiale el estado.
    closeDeleteOperationModal();
    showToast('Eliminar operaciones está deshabilitado. Para anular una FP, cámbiale el estado.', 'error');
    return;
    // eslint-disable-next-line no-unreachable
    if (!AppState.selectedOperationId) return;
    const opId = AppState.selectedOperationId;
    const fpName = AppState.selectedOperation?.fp || 'desconocida';

    showLoading(true);
    try {
        // Orden estricto solicitado:
        // 1. Facturas (vía las OV de esa operación)
        const { data: ovs, error: ovsErr } = await supabaseClient
            .from('pedidos_sap')
            .select('id')
            .eq('operacion_id', opId);

        if (ovsErr) throw ovsErr;

        if (ovs && ovs.length > 0) {
            const ovIds = ovs.map(o => o.id);
            const { error: fErr } = await supabaseClient
                .from('facturas')
                .delete()
                .in('pedido_sap_id', ovIds);
            if (fErr) throw fErr;
        }

        // 2. pedidos_sap
        const { error: pErr } = await supabaseClient
            .from('pedidos_sap')
            .delete()
            .eq('operacion_id', opId);
        if (pErr) throw pErr;

        // 3. historial_etapas
        const { error: hErr } = await supabaseClient
            .from('historial_etapas')
            .delete()
            .eq('operacion_id', opId);
        if (hErr) throw hErr;

        // 4. cotizaciones_sin_fp (si aplica)
        const { error: cErr } = await supabaseClient
            .from('cotizaciones_sin_fp')
            .delete()
            .eq('operacion_id', opId);
        if (cErr) throw cErr;

        // 5. fila en operaciones
        const { error: opErr } = await supabaseClient
            .from('operaciones')
            .delete()
            .eq('id', opId);
        if (opErr) throw opErr;

        closeDeleteOperationModal();
        showToast(`Operación FP ${fpName} eliminada exitosamente.`, "success");

        // Redirigir a la lista de operaciones
        AppState.selectedOperationId = null;
        AppState.selectedOperation = null;
        showTab('operaciones');
        await loadOperations();

    } catch (err) {
        console.error("Error al eliminar operación:", err);
        showToast(err.message || "Error al eliminar operación", "error");
    } finally {
        showLoading(false);
    }
}

// ============================================================================
// 9.5 EDITAR OPERACIÓN / FP (FIRPLAK)
// ============================================================================
function openEditOperationModal() {
    const op = AppState.selectedOperation;
    if (!op) return;

    // Badges y datos base
    const badge = document.getElementById('editOpFpBadge');
    if (badge) badge.textContent = `(${op.fp})`;

    // Asegurar que los dropdowns estén poblados
    populateSelect('editOpCliente', AppState.catalogs.clientes, 'id', 'nombre', '-- Seleccionar Cliente --');
    populateSelect('editOpResponsable', AppState.catalogs.responsables, 'id', 'nombre');
    populateSelect('editOpNaviera', AppState.catalogs.navieras, 'id', 'nombre', '-- Ninguna / No Aplica --');
    populateSelect('editOpAgente', AppState.catalogs.agentes_carga, 'id', 'nombre', '-- Ninguno / No Aplica --');

    // Llenar formulario con valores actuales
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = (val !== null && val !== undefined) ? val : ''; };

    setVal('editOpCliente', op.cliente_id);
    setVal('editOpPaisDestino', op.pais_destino);
    setVal('editOpIncoterm', op.incoterm);
    setVal('editOpModalidad', op.modalidad);
    setVal('editOpContenedor', op.contenedor);
    setVal('editOpResponsable', op.responsable_id);
    setVal('editOpNaviera', op.naviera_id);
    setVal('editOpAgente', op.agente_carga_id);

    // Logística y embarque
    setVal('editOpFechaProgDespacho', op.fecha_programada_despacho);
    setVal('editOpDocumentoTransporte', op.documento_transporte);
    setVal('editOpFechaBl', op.fecha_bl);

    const modal = document.getElementById('modalEditOperation');
    if (modal) modal.classList.remove('hidden');
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

function closeEditOperationModal() {
    const modal = document.getElementById('modalEditOperation');
    if (modal) modal.classList.add('hidden');
}

async function handleConfirmEditOperation(e) {
    e.preventDefault();
    if (!AppState.selectedOperationId) return;

    showLoading(true);
    try {
        const cliente_id = document.getElementById('editOpCliente')?.value;
        const pais_destino = document.getElementById('editOpPaisDestino')?.value.trim();
        const incoterm = document.getElementById('editOpIncoterm')?.value;
        const modalidad = document.getElementById('editOpModalidad')?.value;
        const contenedor = document.getElementById('editOpContenedor')?.value.trim() || null;
        const responsable_id = document.getElementById('editOpResponsable')?.value;
        const naviera_id = document.getElementById('editOpNaviera')?.value || null;
        const agente_carga_id = document.getElementById('editOpAgente')?.value || null;

        if (!cliente_id || !pais_destino || !incoterm || !modalidad || !responsable_id) {
            showToast("Por favor completa los campos obligatorios.", "warning");
            showLoading(false);
            return;
        }

        // Logística y embarque. Simplificación 24/12/2026: tipo_fp, decision_mes,
        // ocupacion_contenedor, porcentaje_entrega, estado_planta y motonave_viaje NO se envían
        // en el UPDATE, para no sobrescribir ni borrar datos históricos.
        const fecha_programada_despacho = document.getElementById('editOpFechaProgDespacho')?.value || null;
        const documento_transporte = document.getElementById('editOpDocumentoTransporte')?.value.trim() || null;
        const fecha_bl = document.getElementById('editOpFechaBl')?.value || null;

        const updatePayload = {
            cliente_id,
            pais_destino,
            incoterm,
            modalidad,
            contenedor,
            responsable_id,
            naviera_id,
            agente_carga_id,
            fecha_programada_despacho,
            documento_transporte,
            fecha_bl,
            updated_at: new Date().toISOString()
        };

        const { error } = await supabaseClient
            .from('operaciones')
            .update(updatePayload)
            .eq('id', AppState.selectedOperationId);

        if (error) throw error;

        showToast("¡Datos de la operación actualizados con éxito!", "success");
        closeEditOperationModal();

        // Recargar detalle y lista
        await loadOperationDetail(AppState.selectedOperationId);
        await loadOperations();

    } catch (err) {
        console.error("Error al actualizar operación:", err);
        showToast(err.message || "Error al actualizar la operación", "error");
    } finally {
        showLoading(false);
    }
}

// ----------------------------------------------------------------------------
// 10. PANTALLA: DASHBOARD ANALÍTICO COMEX
// ----------------------------------------------------------------------------
async function loadDashboardMetrics() {
    showLoading(true);
    try {
        // Consultar métricas desde las vistas analíticas o calcularlas directamente
        let metricasOps = [];
        const { data: vMetricas, error: metErr } = await supabaseClient
            .from('v_operaciones_metricas')
            .select('*');

        if (!metErr && vMetricas) {
            metricasOps = vMetricas;
        } else {
            console.warn("Vista v_operaciones_metricas no disponible aún, calculando localmente...");
            metricasOps = computeMetricsLocally(AppState.operations);
        }

        // Consultar vista de carga responsables
        let cargaResp = [];
        const { data: vCarga, error: cargaErr } = await supabaseClient
            .from('v_carga_responsables')
            .select('*');

        if (!cargaErr && vCarga) {
            cargaResp = vCarga;
        }

        // Consultar vista de pedidos facturados sin despachar (Cambio 6)
        let facturadosSinDespachar = [];
        const { data: vFact, error: factErr } = await supabaseClient
            .from('v_pedidos_facturados_sin_despachar')
            .select('*')
            .order('dias_facturado_sin_despachar', { ascending: false });

        if (!factErr && vFact) {
            facturadosSinDespachar = vFact;
        }

        // Las FP fantasma se consultan en la tabla, pero no entran en los indicadores.
        metricasOps = metricasOps.filter(m => !esFantasma(m));
        const fpsFantasma = new Set((AppState.operations || []).filter(esFantasma).map(o => o.fp));
        facturadosSinDespachar = facturadosSinDespachar.filter(r => {
            const op = (AppState.operations || []).find(o => o.fp === r.fp);
            return !fpsFantasma.has(r.fp) && !(op && esPorConfirmar(op));
        });

        renderDashboardLeadTimes(metricasOps);
        renderNavierasAndAgentesMetrics(metricasOps);
        renderWorkloadSection(cargaResp, metricasOps);
        renderStagnantOperationsSection(metricasOps);
        renderHitosAtrasadosSection();
        renderInvoicedUnshippedSection(facturadosSinDespachar);

    } catch (e) {
        console.error("Error al cargar métricas del dashboard:", e);
    } finally {
        showLoading(false);
    }
}

function computeMetricsLocally(operations) {
    // Cálculo seguro de respaldo en caso de que las vistas SQL no se hayan corrido
    return operations.map(op => {
        return {
            operacion_id: op.id,
            fp: op.fp,
            pais_destino: op.pais_destino,
            incoterm: op.incoterm,
            modalidad: op.modalidad,
            estado: op.estado,
            naviera_nombre: op.naviera?.nombre,
            agente_carga_nombre: op.agente?.nombre,
            responsable_nombre: op.responsable?.nombre,
            etapa_actual_orden: op.etapa_actual_orden,
            fecha_ultima_etapa: op.fecha_ultima_etapa,
            dias_sin_movimiento: Math.max(0, Math.floor((new Date() - new Date(op.fecha_ultima_etapa || op.created_at)) / (86400000)))
        };
    });
}

function renderDashboardLeadTimes(metricas) {
    // Filtros de país e incoterm del dashboard
    const country = document.getElementById('dashFilterCountry')?.value || '';
    const incoterm = document.getElementById('dashFilterIncoterm')?.value || '';

    // Poblar opciones de filtros si están vacías
    populateDashboardFilterOptions(metricas);

    const filtered = metricas.filter(m => {
        if (country && m.pais_destino !== country) return false;
        if (incoterm && m.incoterm !== incoterm) return false;
        return true;
    });

    // 4 Tramos solicitados
    const tramos = [
        { key: 'lt_modulacion_a_bodega', idAvg: 'ltModAvg', idMed: 'ltModMed', idP90: 'ltModP90', idCount: 'ltModCount' },
        { key: 'lt_despacho_a_bodega', idAvg: 'ltDespAvg', idMed: 'ltDespMed', idP90: 'ltDespP90', idCount: 'ltDespCount' },
        { key: 'lt_embarque_a_llegada_puerto', idAvg: 'ltEmbAvg', idMed: 'ltEmbMed', idP90: 'ltEmbP90', idCount: 'ltEmbCount' },
        { key: 'lt_llegada_puerto_a_bodega', idAvg: 'ltPtoAvg', idMed: 'ltPtoMed', idP90: 'ltPtoP90', idCount: 'ltPtoCount' }
    ];

    tramos.forEach(t => {
        const values = filtered
            .map(m => m[t.key])
            .filter(v => v !== null && v !== undefined && !isNaN(v) && v >= 0)
            .sort((a, b) => a - b);

        const stats = calculateStats(values);
        setElementText(t.idAvg, stats.avg !== null ? `${fmtNum(stats.avg)} d` : '-');
        setElementText(t.idMed, stats.median !== null ? `${fmtNum(stats.median)} d` : '-');
        setElementText(t.idP90, stats.p90 !== null ? `${fmtNum(stats.p90)} d` : '-');
        setElementText(t.idCount, `${values.length} FP`);
    });
}

function calculateStats(arr) {
    if (!arr || arr.length === 0) return { avg: null, median: null, p90: null };
    
    // Promedio
    const sum = arr.reduce((acc, v) => acc + v, 0);
    const avg = Math.round((sum / arr.length) * 10) / 10;

    // Mediana (Percentil 50)
    const mid = Math.floor(arr.length / 2);
    const median = arr.length % 2 !== 0 ? arr[mid] : Math.round(((arr[mid - 1] + arr[mid]) / 2) * 10) / 10;

    // P90 (Percentil 90)
    const p90Idx = Math.floor(arr.length * 0.9);
    const p90 = arr[Math.min(p90Idx, arr.length - 1)];

    return { avg, median, p90 };
}

function populateDashboardFilterOptions(metricas) {
    const countryEl = document.getElementById('dashFilterCountry');
    const incotermEl = document.getElementById('dashFilterIncoterm');

    if (countryEl && countryEl.options.length <= 1) {
        const countries = [...new Set(metricas.map(m => m.pais_destino).filter(Boolean))].sort();
        countries.forEach(c => {
            const opt = document.createElement('option');
            opt.value = c;
            opt.textContent = c;
            countryEl.appendChild(opt);
        });
    }

    if (incotermEl && incotermEl.options.length <= 1) {
        const incos = [...new Set(metricas.map(m => m.incoterm).filter(Boolean))].sort();
        incos.forEach(i => {
            const opt = document.createElement('option');
            opt.value = i;
            opt.textContent = i;
            incotermEl.appendChild(opt);
        });
    }
}

function renderNavierasAndAgentesMetrics(metricas) {
    // 1. Tiempos de tránsito por naviera (lt_embarque_a_llegada_puerto)
    const navieraMap = {};
    metricas.forEach(m => {
        if (m.naviera_nombre && m.lt_embarque_a_llegada_puerto != null) {
            if (!navieraMap[m.naviera_nombre]) navieraMap[m.naviera_nombre] = [];
            navieraMap[m.naviera_nombre].push(m.lt_embarque_a_llegada_puerto);
        }
    });

    const navLabels = Object.keys(navieraMap);
    const navAvgData = navLabels.map(l => calculateStats(navieraMap[l]).avg || 0);

    if (navLabels.length === 0) mostrarGraficoVacio('chartNavieras', 'Sin tránsitos registrados para este filtro.');
    else { const o = ordenarDesc(navLabels, navAvgData);
    renderChart('chartNavieras', 'bar', {
        labels: o.labels,
        datasets: [{
            label: 'Días promedio de tránsito',
            data: o.data,
            backgroundColor: 'rgba(59, 130, 246, 0.7)',
            borderColor: 'rgb(59, 130, 246)',
            borderWidth: 1,
            borderRadius: 6
        }]
    }, { indexAxis: 'y' }); }

    // 2. Gestión portuaria por agente de carga (lt_gestion_portuaria)
    const agenteMap = {};
    metricas.forEach(m => {
        if (m.agente_carga_nombre && m.lt_gestion_portuaria != null) {
            if (!agenteMap[m.agente_carga_nombre]) agenteMap[m.agente_carga_nombre] = [];
            agenteMap[m.agente_carga_nombre].push(m.lt_gestion_portuaria);
        }
    });

    const agLabels = Object.keys(agenteMap);
    const agAvgData = agLabels.map(l => calculateStats(agenteMap[l]).avg || 0);

    if (agLabels.length === 0) mostrarGraficoVacio('chartAgentes', 'Sin tiempos en puerto registrados para este filtro.');
    else { const o = ordenarDesc(agLabels, agAvgData);
    renderChart('chartAgentes', 'bar', {
        labels: o.labels,
        datasets: [{
            label: 'Días promedio en puerto',
            data: o.data,
            backgroundColor: 'rgba(16, 185, 129, 0.7)',
            borderColor: 'rgb(16, 185, 129)',
            borderWidth: 1,
            borderRadius: 6
        }]
    }, { indexAxis: 'y' }); }
}

function renderWorkloadSection(cargaResp, metricas) {
    const container = document.getElementById('responsiblesCardsContainer');
    if (!container) return;
    container.innerHTML = '';

    // Si la vista v_carga_responsables arrojó datos
    if (cargaResp && cargaResp.length > 0) {
        cargaResp.forEach(r => {
            const card = document.createElement('div');
            card.className = "p-4 bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col justify-between";
            card.innerHTML = `
                <div>
                    <div class="flex items-center justify-between mb-2">
                        <h4 class="font-bold text-slate-800 text-base">${escapeHtml(r.responsable_nombre)}</h4>
                        <span class="px-2 py-0.5 rounded-full text-xs font-semibold ${r.operaciones_activas > 0 ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600'}">
                            ${r.operaciones_activas} activas
                        </span>
                    </div>
                    <div class="grid grid-cols-2 gap-2 text-xs text-slate-600 mt-3 pt-3 border-t border-slate-100">
                        <div>
                            <span class="text-slate-500 block">Total histórico:</span>
                            <span class="font-semibold text-slate-700">${r.operaciones_totales} FP</span>
                        </div>
                        <div>
                            <span class="text-slate-500 block">Cerradas:</span>
                            <span class="font-semibold text-emerald-700">${r.operaciones_cerradas} FP</span>
                        </div>
                    </div>
                </div>
                <div class="mt-4 pt-3 border-t border-slate-100">
                    <span class="text-xs text-slate-500 block">Promedio entre etapas:</span>
                    <span class="text-lg font-extrabold text-blue-600">${fmtNum(r.promedio_dias_entre_etapas)} días</span>
                </div>
            `;
            container.appendChild(card);
        });
    }

    // Gráfico de operaciones por etapa y responsable
    // Si el catálogo de responsables no cargó, se usan los responsables presentes en las métricas.
    const responsables = (AppState.catalogs.responsables && AppState.catalogs.responsables.length)
        ? AppState.catalogs.responsables
        : [...new Set(metricas.map(m => m.responsable_nombre).filter(Boolean))].map(nombre => ({ nombre }));
    const etapas = AppState.catalogs.etapas;

    const datasets = responsables.map((resp, idx) => {
        const colors = [
            'rgba(59, 130, 246, 0.85)',
            'rgba(16, 185, 129, 0.85)',
            'rgba(245, 158, 11, 0.85)',
            'rgba(139, 92, 246, 0.85)'
        ];
        const dataPerStage = etapas.map(et => {
            return metricas.filter(m => m.responsable_nombre === resp.nombre && m.etapa_actual_orden === et.orden && m.estado === 'activa').length;
        });

        return {
            label: resp.nombre,
            data: dataPerStage,
            backgroundColor: colors[idx % colors.length]
        };
    });

    if (!datasets.some(d => d.data.some(v => v > 0))) { mostrarGraficoVacio('chartStagesByResp', 'No hay FP activas para este filtro.'); return; }
    renderChart('chartStagesByResp', 'bar', {
        labels: etapas.map(e => `${e.orden}. ${({1:'Modulación',2:'Pedido SAP',3:'CEDI',4:'Despacho',5:'Ingreso puerto',6:'Embarque',7:'Llegada puerto',8:'Bodega cliente'})[e.orden] || e.nombre}`),
        datasets: datasets
    }, {
        scales: {
            x: { stacked: true },
            y: { stacked: true, beginAtZero: true, ticks: { stepSize: 1 } }
        }
    });
}

function renderStagnantOperationsSection(metricas) {
    const tbody = document.getElementById('stagnantOpsTableBody');
    if (!tbody) return;

    // Leyenda con los límites vigentes por etapa
    const leyenda = document.getElementById('dashStagnantLegend');
    if (leyenda) {
        const nombres = {};
        (AppState.catalogs.etapas || []).forEach(e => { nombres[e.orden] = e.nombre; });
        leyenda.innerHTML = Object.entries(UMBRALES_ESTANCAMIENTO.diasPorEtapa)
            .filter(([, d]) => d != null)
            .map(([o, d]) => `<span class="inline-flex items-center px-2 py-0.5 rounded border bg-slate-50 text-slate-600 border-slate-200">${escapeHtml(o)}. ${escapeHtml(nombres[o] || 'Etapa ' + o)}: <strong class="ml-1 text-slate-800">${d} d</strong></span>`)
            .join('');
    }

    const conEval = (metricas || []).map(m => ({ m, ev: evaluarEstancamiento(m) }));
    const porExceso = (a, b) => (b.ev.dias - b.ev.umbral) - (a.ev.dias - a.ev.umbral);
    const atrasadas = conEval.filter(x => x.ev.nivel === 'atrasada').sort(porExceso);
    const sinActualizar = conEval.filter(x => x.ev.nivel === 'sin_actualizar').sort(porExceso);

    const alertCount = document.getElementById('dashStagnantCount');
    if (alertCount) alertCount.textContent = atrasadas.length;
    const sinActCount = document.getElementById('dashSinActualizarCount');
    if (sinActCount) sinActCount.textContent = sinActualizar.length;

    const fila = ({ m, ev }) => {
        const tr = document.createElement('tr');
        tr.className = "border-b border-slate-100 hover:bg-slate-50 text-xs";
        tr.innerHTML = `
            <td class="px-4 py-3 font-bold text-slate-800">${escapeHtml(m.fp)}</td>
            <td class="px-4 py-3 text-slate-700">${escapeHtml(m.pais_destino)}</td>
            <td class="px-4 py-3">
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-slate-50 text-slate-700 border border-slate-200">
                    ${escapeHtml(m.etapa_actual_orden)}. ${escapeHtml(m.etapa_actual_nombre)}
                </span>
            </td>
            <td class="px-4 py-3 font-semibold text-slate-800">${escapeHtml(m.responsable_nombre || 'N/A')}</td>
            <td class="px-4 py-3">${badgeEstancamiento(ev)}</td>
            <td class="px-4 py-3 text-right">
                <button onclick="viewOperationDetail('${escapeJsAttr(m.operacion_id)}')" class="px-2.5 py-1 text-xs font-semibold text-blue-600 hover:bg-blue-50 rounded transition">
                    Gestionar
                </button>
            </td>
        `;
        return tr;
    };

    tbody.innerHTML = '';
    if (atrasadas.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center py-6 text-emerald-700 font-medium">✓ Ninguna FP activa supera el límite de su etapa.</td></tr>`;
    } else {
        atrasadas.forEach(x => tbody.appendChild(fila(x)));
    }

    const tbodySin = document.getElementById('sinActualizarOpsTableBody');
    if (tbodySin) {
        tbodySin.innerHTML = '';
        if (sinActualizar.length === 0) {
            tbodySin.innerHTML = `<tr><td colspan="6" class="text-center py-4 text-slate-500">No hay FP sin actualizar.</td></tr>`;
        } else {
            sinActualizar.forEach(x => tbodySin.appendChild(fila(x)));
        }
    }
    const boxSin = document.getElementById('dashSinActualizarBox');
    if (boxSin) boxSin.classList.toggle('hidden', sinActualizar.length === 0);
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

function renderHitosAtrasadosSection() {
    const tbody = document.getElementById('hitosAtrasadosTableBody');
    if (!tbody) return;
    const filas = [];
    (AppState.operations || []).forEach(op => {
        if (op.estado !== 'activa') return;
        const h = evaluarHitos(op);
        ['estibas', 'booking', 'factura'].forEach(k => { if (h[k].estado === 'atrasado') filas.push({ op, k, h: h[k] }); });
    });
    const cnt = document.getElementById('hitosAtrasadosCount'); if (cnt) cnt.textContent = filas.length;
    const aviso = document.getElementById('hitosAtrasadosAviso');
    if (aviso) aviso.classList.toggle('hidden', hitosColumnasDisponibles());
    tbody.innerHTML = filas.length === 0
        ? `<tr><td colspan="5" class="text-center py-6 text-emerald-700 font-medium">✓ Ningún hito en paralelo atrasado.</td></tr>`
        : filas.map(({ op, h }) => `
            <tr class="border-b border-slate-100 hover:bg-slate-50 text-xs">
                <td class="px-4 py-3 font-bold text-slate-800 whitespace-nowrap">${escapeHtml(op.fp)}</td>
                <td class="px-4 py-3 text-slate-700">${escapeHtml(op.cliente?.nombre || '')}</td>
                <td class="px-4 py-3">${chipHito(h)}</td>
                <td class="px-4 py-3 text-slate-600">${escapeHtml(h.detalle)}</td>
                <td class="px-4 py-3 text-right"><button onclick="viewOperationDetail('${escapeJsAttr(op.id)}')" class="px-2.5 py-1 text-xs font-semibold text-blue-600 hover:bg-blue-50 rounded">Gestionar</button></td>
            </tr>`).join('');
    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

// ============================================================================
// 10.1 REPORTE DE PEDIDOS FACTURADOS SIN DESPACHAR (CAMBIO 6)
// ============================================================================
function renderInvoicedUnshippedSection(reporte) {
    const tbody = document.getElementById('invoicedUnshippedTableBody');
    const badge = document.getElementById('badgeInvoicedUnshippedCount');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (badge) {
        badge.textContent = `${reporte.length} pendientes`;
        badge.className = reporte.length > 0 
            ? "text-xs font-bold px-3 py-1 bg-amber-100 text-amber-800 border border-amber-300 rounded-full"
            : "text-xs font-semibold px-3 py-1 bg-slate-100 text-slate-500 rounded-full";
    }

    if (!reporte || reporte.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="7" class="text-center py-6 text-slate-500">
                    <i data-lucide="check-circle" class="w-5 h-5 mx-auto text-emerald-500 mb-1"></i>
                    No hay pedidos facturados pendientes de despacho a puerto.
                </td>
            </tr>
        `;
        if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
        return;
    }

    reporte.forEach(r => {
        const tr = document.createElement('tr');
        tr.className = "border-b border-slate-100 hover:bg-slate-50 text-xs transition cursor-pointer";

        const dias = parseInt(r.dias_facturado_sin_despachar) || 0;
        let badgeColor = "bg-blue-50 text-blue-700 border-blue-200";
        if (dias > 15) {
            badgeColor = "bg-rose-100 text-rose-800 border-rose-300 font-bold";
        } else if (dias > 7) {
            badgeColor = "bg-amber-100 text-amber-800 border-amber-300 font-bold";
        }

        tr.innerHTML = `
            <td class="px-4 py-2.5 font-mono font-bold text-blue-600 hover:underline whitespace-nowrap">${escapeHtml(r.fp)}</td>
            <td class="px-4 py-2.5 font-medium text-slate-800">${escapeHtml(r.cliente)}</td>
            <td class="px-4 py-2.5 font-mono font-semibold text-slate-700">${escapeHtml(r.numeros_factura || r.numero_ov || '-')}</td>
            <td class="px-4 py-2.5 text-right text-slate-700 whitespace-nowrap">${r.valor_facturado_usd != null ? escapeHtml(fmtUSD(r.valor_facturado_usd)) : '-'}</td>
            <td class="px-4 py-2.5 text-slate-700 font-medium">${escapeHtml(fmtFecha(r.fecha_primera_factura, '-'))}</td>
            <td class="px-4 py-2.5 text-center">
                <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    ${r.cantidad_facturas} fact.
                </span>
            </td>
            <td class="px-4 py-2.5 text-right">
                <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs border ${badgeColor}">
                    ${dias} días
                </span>
            </td>
        `;

        tr.onclick = () => {
            const op = AppState.operations.find(o => o.fp === r.fp);
            if (op) {
                viewOperationDetail(op.id);
            }
        };

        tbody.appendChild(tr);
    });

    if (window.lucide) lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

// Texto alternativo y estado vacío de los gráficos (UI UX Pro Max: alt text de gráficos, empty states).
function resumenGrafico(data, unidad = 'días') {
    const ds = data.datasets || [];
    if (ds.length !== 1) return '';
    return data.labels.map((l, i) => `${l}: ${fmtNum(ds[0].data[i])} ${unidad}`).join('; ');
}
function mostrarGraficoVacio(canvasId, mensaje) {
    const ctx = document.getElementById(canvasId);
    if (!ctx) return;
    if (AppState.dashboard.charts[canvasId]) { AppState.dashboard.charts[canvasId].destroy(); delete AppState.dashboard.charts[canvasId]; }
    ctx.classList.add('hidden');
    let v = document.getElementById(canvasId + 'Vacio');
    if (!v) { v = document.createElement('p'); v.id = canvasId + 'Vacio'; v.className = 'h-full flex items-center justify-center text-sm text-slate-500 text-center px-4'; ctx.parentElement.appendChild(v); }
    v.textContent = mensaje; v.classList.remove('hidden');
}
// Ordena una serie única de mayor a menor (ranking legible).
function ordenarDesc(labels, data) {
    const pares = labels.map((l, i) => [l, data[i]]).sort((a, b) => b[1] - a[1]);
    return { labels: pares.map(p => p[0]), data: pares.map(p => p[1]) };
}

function renderChart(canvasId, type, data, extraOptions = {}) {
    const ctx = document.getElementById(canvasId);
    if (!ctx) return;
    ctx.classList.remove('hidden');
    const vacio = document.getElementById(canvasId + 'Vacio'); if (vacio) vacio.classList.add('hidden');
    const titulo = ctx.closest('.rounded-2xl')?.querySelector('h3')?.textContent?.trim() || 'Gráfico';
    const resumen = resumenGrafico(data);
    ctx.setAttribute('role', 'img');
    ctx.setAttribute('aria-label', resumen ? `${titulo}. ${resumen}` : titulo);

    if (AppState.dashboard.charts[canvasId]) {
        AppState.dashboard.charts[canvasId].destroy();
    }

    AppState.dashboard.charts[canvasId] = new Chart(ctx, {
        type: type,
        data: data,
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    display: (data.datasets || []).length > 1,
                    position: 'top',
                    labels: { boxWidth: 12, color: '#475569', font: { family: 'Plus Jakarta Sans', size: 12 } }
                },
                tooltip: { callbacks: { title: items => items[0]?.label, label: c => { const v = fmtNum(c.parsed[c.chart.options.indexAxis === 'y' ? 'x' : 'y']); return c.chart.data.datasets.length > 1 ? `${c.dataset.label}: ${v} FP` : `${c.dataset.label}: ${v} d`; } } }
            },
            ...extraOptions,
            scales: mezclarEscalas(extraOptions.scales)
        }
    });
}

// Mantiene la tipografía de 12 px de los ejes aunque un gráfico defina sus propias escalas.
function mezclarEscalas(extra = {}) {
    const fuente = { color: '#475569', font: { family: 'Plus Jakarta Sans', size: 12 } };
    const largo = { callback: function (v) { const l = this.getLabelForValue(v); return typeof l === 'string' && l.length > 26 ? l.slice(0, 25) + '…' : l; } };
    const base = { x: { ticks: { ...fuente } }, y: { ticks: { ...fuente, ...largo } } };
    Object.entries(extra || {}).forEach(([k, v]) => { base[k] = { ...(base[k] || {}), ...v, ticks: { ...((base[k] || {}).ticks || {}), ...(v.ticks || {}) } }; });
    return base;
}

// ----------------------------------------------------------------------------
// 11. UTILIDADES Y NOTIFICACIONES
// ----------------------------------------------------------------------------
function showToast(message, type = 'info') {
    const toast = document.getElementById('globalToast');
    if (!toast) return;

    const colors = {
        success: 'bg-emerald-700 text-white',
        error: 'bg-rose-600 text-white',
        warning: 'bg-amber-700 text-white',
        info: 'bg-slate-900 text-white'
    };

    toast.className = `fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-xl font-medium text-sm transition-all transform duration-300 flex items-center gap-2 ${colors[type] || colors.info}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.textContent = message;
    toast.classList.remove('opacity-0', 'translate-y-4', 'pointer-events-none');

    setTimeout(() => {
        toast.classList.add('opacity-0', 'translate-y-4', 'pointer-events-none');
    }, 4000);
}

function showLoading(show) {
    const loader = document.getElementById('globalLoader');
    if (loader) {
        if (show) loader.classList.remove('hidden');
        else loader.classList.add('hidden');
    }
}

function showSchemaMissingBanner(show) {
    const banner = document.getElementById('schemaMissingBanner');
    if (banner) {
        if (show) banner.classList.remove('hidden');
        else banner.classList.add('hidden');
    }
}

function setElementText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
}

window.showTab = function(tab) {
    if (tab === 'operaciones') tab = 'operations';
    switchTab(tab);
};


// ----------------------------------------------------------------------------
// Accesibilidad de modales (UI UX Pro Max: focus states / keyboard en modales)
// Esc cierra el modal abierto; al abrir, el foco va al primer campo; al cerrar, vuelve al botón de origen.
// ----------------------------------------------------------------------------
(function () {
    const modales = () => [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')];
    const abierto = () => modales().find(m => !m.classList.contains('hidden'));
    let origen = null;
    const enfocables = 'input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])';
    const obs = new MutationObserver(muts => {
        muts.forEach(m => {
            const el = m.target; const visible = !el.classList.contains('hidden');
            const antes = (m.oldValue || '').split(/\s+/).includes('hidden');
            if (visible && antes) {
                origen = document.activeElement;
                const titulo = el.querySelector('h3');
                if (titulo) { if (!titulo.id) titulo.id = el.id + 'Titulo'; el.setAttribute('aria-labelledby', titulo.id); }
                setTimeout(() => { const f = el.querySelector('form ' + enfocables.split(', ').join(', form ')) || el.querySelector(enfocables); if (f) f.focus(); }, 30);
            } else if (!visible && !antes && origen && document.contains(origen)) {
                origen.focus(); origen = null;
            }
        });
    });
    const iniciar = () => modales().forEach(m => obs.observe(m, { attributes: true, attributeFilter: ['class'], attributeOldValue: true }));
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        const m = abierto(); if (!m) return;
        const cerrar = m.querySelector('button[aria-label="Cerrar"]') || [...m.querySelectorAll('button[onclick^="close"]')][0];
        if (cerrar) { e.preventDefault(); cerrar.click(); }
    });
})();
