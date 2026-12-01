-- =====================================================================
-- MIGRACIÓN: los asesores también captan
-- Fecha: 2026-12-01
--
-- Captaciones era un módulo solo de administración. Desde hoy los asesores
-- entran a /captaciones (y llegan desde la vista móvil del CRM): toman un
-- prospecto de la bolsa por aprobar, le escriben y le hacen seguimiento.
--
-- Lo que ya existía: "Asesores ven sus prospectos asignados" (asesor_id =
-- auth.uid()). Con eso un asesor ve lo que YA tomó, pero no la bolsa de la
-- que tiene que tomar: los prospectos 'por_aprobar' todavía no son de nadie
-- (asesor_id se llena al aprobar el contacto). Esta política abre esa
-- bolsa, y nada más: lo que otro asesor ya contactó sigue sin verse.
--
-- Solo lectura. Las escrituras van por las server actions (service role),
-- que aplican la misma regla: bolsa por aprobar + los propios. La cola de
-- revisión y captacion_uso siguen siendo solo de administración.
-- Idempotente.
-- =====================================================================

DROP POLICY IF EXISTS "Asesores ven los prospectos por aprobar" ON public.captacion_prospectos;

CREATE POLICY "Asesores ven los prospectos por aprobar"
    ON public.captacion_prospectos
    FOR SELECT
    USING (
        inmobiliaria_id = (SELECT public.get_my_inmobiliaria())
        AND (SELECT public.get_my_role()) = 'asesor'
        AND estado = 'por_aprobar'
    );
