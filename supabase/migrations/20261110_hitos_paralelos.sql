-- 20261110_hitos_paralelos.sql — Aprobada por Catalina el 10/11/2026 (15:10 Bogotá).
-- Hitos en paralelo de COMEX Track Exportaciones: estibas y booking.
-- La factura y la cartera NO necesitan columnas nuevas: ya viven en public.facturas
-- (numero_factura, valor_usd, saldo_usd, fuente = 'cartera_sap', fecha_actualizacion_fuente).
-- El zarpe sigue siendo la etapa 6 (Embarque) de historial_etapas; naviera_id, motonave_viaje,
-- contenedor y documento_transporte (BL) ya existen en operaciones y se reutilizan.
--
-- Solo agrega columnas opcionales (nullable). No cambia ni borra datos, no toca etapas_catalogo,
-- ni las vistas, ni los triggers de etapa. Las políticas RLS actuales de operaciones
-- (authenticated puede leer y actualizar) cubren las columnas nuevas.
-- Aplicar solo con aprobación de Catalina (SQL Editor de Supabase), con respaldo previo.
begin;

alter table public.operaciones
  -- ESTIBAS (corre en paralelo con producción, etapas 2–3)
  add column if not exists estibas_requeridas  boolean not null default true,  -- false: solo bañeras, muestras, etc.
  add column if not exists estibas_inicio_at   timestamptz,  -- correo de Ventas Internas del pedido CONFIRMADO (no fantasma, no adición)
  add column if not exists estibas_vence_at    timestamptz,  -- inicio + 7 días hábiles Colombia (con festivos), lo calcula quien escribe
  add column if not exists estibas_pedidas_at  timestamptz,  -- primer correo "PEDIDO DE ESTIBAS" a Focolsa que incluye la FP
  add column if not exists estibas_fuente      text,         -- 'correo:<internetMessageId>' | 'rutina_kpi' | 'manual:<persona>'
  -- BOOKING (D-28 a D-21 del zarpe). Debe estar confirmado ANTES de la etapa 3 (cargue en CEDI).
  add column if not exists booking_numero         text,
  add column if not exists booking_confirmado_at  timestamptz,  -- correo de confirmación de la naviera / agente
  add column if not exists booking_etd            date,         -- zarpe planeado según el booking
  add column if not exists booking_cutoff_at      timestamptz,  -- cierre documental / cut-off (opcional)
  add column if not exists booking_fuente         text;

comment on column public.operaciones.estibas_inicio_at  is 'Inicio del plazo de estibas: correo de Ventas Internas del pedido confirmado.';
comment on column public.operaciones.estibas_vence_at   is 'Vencimiento del plazo de estibas: inicio + 7 días hábiles CO.';
comment on column public.operaciones.estibas_pedidas_at is 'Cumplimiento: primer correo PEDIDO DE ESTIBAS a Focolsa con la FP.';
comment on column public.operaciones.booking_numero     is 'Número de booking confirmado por la naviera o el agente de carga.';
comment on column public.operaciones.booking_etd        is 'ETD (zarpe planeado) del booking. El zarpe real es la etapa 6.';

-- FACTURA PAGADA (REVISION CARTERA EXTERIOR, hoja SQL, estado Abierto).
-- Si una factura que ya estaba en public.facturas (fuente cartera_sap) deja de aparecer
-- en la lista abierta, se marca pagada: fecha_pago + saldo_usd = 0.
-- El estado permanece 'vigente' para que siga contando en el proceso logístico y en
-- v_pedidos_facturados_sin_despachar. No se agrega el valor 'pagada' al check de estado.
alter table public.facturas
  add column if not exists fecha_pago date;
comment on column public.facturas.fecha_pago is 'Fecha en que la factura salió de la lista abierta de REVISION CARTERA EXTERIOR (pagada). El estado sigue vigente.';

-- Coherencia mínima
alter table public.operaciones drop constraint if exists operaciones_estibas_fechas_chk;
alter table public.operaciones add constraint operaciones_estibas_fechas_chk
  check (estibas_vence_at is null or estibas_inicio_at is null or estibas_vence_at >= estibas_inicio_at);

-- Para las alertas del tablero
create index if not exists operaciones_estibas_pendientes_idx
  on public.operaciones (estibas_vence_at) where estibas_pedidas_at is null and estibas_requeridas;

commit;

-- Carga inicial opcional (también solo con aprobación): las 11 FP de estibas que hoy lleva la rutina KPI
-- (estado.json, hitos EST:FP ...) se pueden volcar con un UPDATE por FP, p. ej.:
--   update public.operaciones set estibas_inicio_at='2026-11-10 12:59-05', estibas_vence_at='2026-11-20 12:59-05',
--          estibas_fuente='rutina_kpi' where fp='FP 2536';
--   update public.operaciones set estibas_requeridas=false where fp='FP 2525';  -- solo bañeras
--
-- Reversión:
--   alter table public.operaciones drop constraint if exists operaciones_estibas_fechas_chk;
--   drop index if exists public.operaciones_estibas_pendientes_idx;
--   alter table public.operaciones
--     drop column if exists estibas_requeridas, drop column if exists estibas_inicio_at,
--     drop column if exists estibas_vence_at,  drop column if exists estibas_pedidas_at,
--     drop column if exists estibas_fuente,    drop column if exists booking_numero,
--     drop column if exists booking_confirmado_at, drop column if exists booking_etd,
--     drop column if exists booking_cutoff_at, drop column if exists booking_fuente;
--   alter table public.facturas drop column if exists fecha_pago;
