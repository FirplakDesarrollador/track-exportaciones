# Propuesta B · Hitos en paralelo: estibas, booking y factura/cartera

Estado: **APROBADA** por Catalina el 10/11/2026 (15:10 hora Bogotá). Booking confirmado antes de la etapa 3 (cargue en CEDI). Factura pagada cuando sale de la lista abierta de cartera. Carga inicial de las 12 FP de estibas de la rutina KPI.

## 1. Dónde encaja cada uno

Las 8 etapas actuales siguen igual (la secuencia estricta, el historial y las vistas no cambian).
Los tres faltantes **no son etapas**: corren en paralelo a la secuencia y tienen su propio plazo.

| Hito | Corre junto a | Empieza | Se cumple | Debe estar antes de |
|---|---|---|---|---|
| Estibas | Etapas 2–3 (producción) | Correo de Ventas Internas del pedido **confirmado** (no fantasma, no adición) | Primer correo "PEDIDO DE ESTIBAS" a Focolsa con la FP | 7 días hábiles CO desde el inicio |
| Booking | Etapas 2–3 | D-28 a D-21 del zarpe (proceso Comex) | Confirmación de la naviera/agente (número de booking) | Etapa 3, cargue en CEDI |
| Factura y cartera | Después de la OV (etapa 2) | OV en SAP | Factura vigente por cada OV (REVISION CARTERA EXTERIOR) | Etapa 4, despacho a puerto (documentos de aduana D-4/5) |

El **zarpe** ya es la etapa 6 (Embarque) y el script sin tokens ya lo registra desde los correos de zarpe/BL final.

## 2. Modelo de datos (mínimo)

- **Factura/cartera:** se reutilizan las columnas existentes. Se agrega `fecha_pago` (date). Cuando una factura con fuente `cartera_sap` deja de aparecer en la lista abierta de REVISION CARTERA EXTERIOR, se pone `fecha_pago` y `saldo_usd = 0`, y el `estado` sigue en `vigente` (sigue contando para el proceso logístico).
- **Booking:** se reutilizan `naviera_id`, `motonave_viaje`, `contenedor`, `documento_transporte` (BL) y `fecha_programada_despacho`. Se agregan `booking_numero`, `booking_confirmado_at`, `booking_etd`, `booking_cutoff_at` (opcional) y `booking_fuente`.
- **Estibas:** hoy solo viven en `estado.json` de la rutina KPI. Se agregan `estibas_requeridas`, `estibas_inicio_at`, `estibas_vence_at`, `estibas_pedidas_at` y `estibas_fuente`.
- Archivo: `supabase/migrations/20261110_hitos_paralelos.sql` (solo `add column if not exists`, nullable, con reversión).

## 3. Cómo se llenan solos

| Hito | Rutina actual (KPI / Alimentar tracker) | Script sin tokens (rama `automatizacion-sin-tokens`) |
|---|---|---|
| Estibas inicio/vence | Ya calcula el plazo en `estado.json` (hitos `EST:FP ...`, horas hábiles con festivos CO). Agregar: escribir `estibas_inicio_at` y `estibas_vence_at` en `operaciones`. | `procesar_ventas_internas` ya detecta "Ok recibido OV ..." y asigna la FP: agregar la escritura de `estibas_inicio_at`/`vence_at` (librería `holidays`) cuando es el pedido confirmado (no fantasma, no adición, según `reglas.json`). |
| Estibas cumplidas | Ya detecta el correo a Focolsa. Agregar: escribir `estibas_pedidas_at`. | Nuevo `procesar_estibas`: correo enviado por el equipo Comex con asunto "PEDIDO DE ESTIBAS" a Focolsa que menciona la FP → `estibas_pedidas_at` (si no hay FP clara → `revision_pendiente`). |
| Booking | Leer confirmaciones de booking en los 3 buzones. | Nuevo `procesar_booking`: hoy `es_aviso_zarpe` descarta "booking confirm/ack"; esos mismos correos se usan para `booking_numero` (`documentos_en_texto`), `booking_confirmado_at` y ETD (`fecha_zarpe_en_texto`). FP resuelta con `resolver_fp_correo`; si es ambigua → `revision_pendiente`. |
| Factura / saldo | — | Ya existe (`cartera.py`). Sin cambios. |

Mientras la migración no exista, la app muestra estibas y booking como "Sin activar" y no falla. La factura funciona desde hoy con los datos actuales.

Siempre queda el registro manual: botón **Registrar** en el carril de estibas y de booking (solo cuando existan las columnas).

## 4. Interfaz

- **Lista de Operaciones:** la columna "Facturación" pasa a ser "Hitos" con tres fichas compactas (Est. / Book. / Fact.): verde cumplido, blanco pendiente, ámbar atrasado, gris no aplica / sin registro, punteada sin activar. `*` = cumplido tarde. Detalle en el tooltip.
- **Detalle:** debajo de la línea de tiempo, "Hitos en paralelo" con un carril por hito alineado con las etapas con las que corre, su regla y el botón Registrar.
- **Tablero:** sección "Hitos en paralelo atrasados (N)" encima de "FP atrasadas".
- **Umbrales** en `UMBRALES_ESTANCAMIENTO.hitos` (mismo objeto editable de la parte A): estibas 7 días hábiles; booking antes de la etapa 3 o a menos de 21 días del ETD; factura antes de la etapa 4. Después del zarpe, o si la FP está "Sin actualizar" (60+ días), lo que falte no alerta.
- Booking no aplica para modalidad terrestre o courier.

## 5. Con datos reales (vista previa con las 12 FP de estibas de la rutina KPI)

105 FP activas. Estibas: 10 cumplidas (6 tarde), 1 pendiente (FP 2536, vence 20/11), 1 no aplica (FP 2525). Booking: 1 atrasado (FP 2522, en CEDI sin booking), 20 pendientes, 13 no aplica. Factura: 30 cumplidas, 3 pendientes, 0 atrasadas.
