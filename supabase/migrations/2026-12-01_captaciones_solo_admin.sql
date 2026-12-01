-- =====================================================================
-- MIGRACIÓN: Captaciones vuelve a ser solo de administración
-- Fecha: 2026-12-01
--
-- Deshace 2026-12-01_captaciones_para_asesores.sql, aplicada ese mismo
-- día por un malentendido: lo que se pedía para las asesoras no era el
-- módulo de Captaciones (contactar a quienes anuncian) sino registrar un
-- inmueble (ficha y fotos), que vive en /inmuebles?action=captar y que ya
-- podían usar.
--
-- Se retira la política que les dejaba leer la bolsa 'por_aprobar'. Queda
-- lo de antes: "Asesores ven sus prospectos asignados" (asesor_id =
-- auth.uid()) y todo lo de administración. Idempotente.
-- =====================================================================

DROP POLICY IF EXISTS "Asesores ven los prospectos por aprobar" ON public.captacion_prospectos;
