-- =====================================================================
-- MIGRACIÓN: el asesor marca «No fue» y puede deshacer una marca
-- Fecha: 2026-12-01
--
-- Desde el 15 ago el asesor puede marcar una cita como realizada
-- (marcar_cita_realizada). Faltaban las otras dos mitades:
--
--   · «No fue»: la cita pasó y la persona no llegó. Hasta hoy esa cita se
--     quedaba 'agendada' para siempre, y el CRM la contaba como visita
--     realizada «presunta» (confirmada + fecha pasada + no cancelada).
--   · Deshacer: desde el celular un toque equivocado es cosa de todos los
--     días. Quien marcó puede devolver la cita a 'agendada'.
--
-- Mismo patrón que marcar_cita_realizada: los asesores siguen con SOLO
-- SELECT en citas; escriben por un RPC SECURITY DEFINER que valida que
-- quien llama sea el asesor dueño de la franja. Idempotente.
--
-- La consume la vista móvil del CRM (repo CumbresCRM, /m/visitas). APLICAR
-- ANTES de publicar ese código.
-- =====================================================================

-- 1. El estado nuevo. 'no_asistio' libera el cupo igual que 'completada':
--    todo lo que mira ocupación filtra estado = 'agendada'.
ALTER TABLE public.citas DROP CONSTRAINT IF EXISTS citas_estado_check;
ALTER TABLE public.citas ADD CONSTRAINT citas_estado_check
  CHECK (estado IN ('agendada', 'cancelada', 'completada', 'no_asistio'));

ALTER TABLE public.citas
    ADD COLUMN IF NOT EXISTS no_asistio_at  TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS no_asistio_por UUID REFERENCES public.usuarios(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.citas.no_asistio_at IS 'Cuándo el asesor marcó que la persona no llegó; NULL = no marcada';
COMMENT ON COLUMN public.citas.no_asistio_por IS 'Asesor que marcó que la persona no llegó';

-- 2. «No fue». Solo el asesor dueño de la franja, solo si sigue 'agendada',
--    y solo de hoy hacia atrás (día de Bogotá): a una visita de mañana
--    todavía no se puede faltar.
CREATE OR REPLACE FUNCTION public.marcar_cita_no_asistio(p_cita_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_asesor uuid;
  v_estado text;
  v_fecha  date;
BEGIN
  SELECT f.asesor_id, c.estado, c.fecha
    INTO v_asesor, v_estado, v_fecha
    FROM public.citas c
    JOIN public.franjas_horarias f ON f.id = c.franja_id
   WHERE c.id = p_cita_id;

  IF v_asesor IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cita no encontrada.');
  END IF;
  IF v_asesor <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Solo el asesor de la cita puede marcarla.');
  END IF;
  IF v_estado <> 'agendada' THEN
    RETURN jsonb_build_object('success', false, 'error', 'La cita ya no está agendada (fue cancelada o ya se marcó).');
  END IF;
  IF v_fecha > (now() AT TIME ZONE 'America/Bogota')::date THEN
    RETURN jsonb_build_object('success', false, 'error', 'La visita todavía no ha pasado.');
  END IF;

  UPDATE public.citas
     SET estado = 'no_asistio', no_asistio_at = now(), no_asistio_por = auth.uid()
   WHERE id = p_cita_id;

  RETURN jsonb_build_object('success', true);
END;
$$;

-- 3. Deshacer. Devuelve a 'agendada' una cita que el MISMO asesor marcó
--    como realizada o como «no fue». No toca las que marcó otra persona ni
--    las 488 que se completaron en bloque el 14 sep (completada_por NULL).
CREATE OR REPLACE FUNCTION public.desmarcar_cita(p_cita_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_asesor uuid;
  v_estado text;
  v_marco  uuid;
BEGIN
  SELECT f.asesor_id, c.estado,
         CASE c.estado WHEN 'completada' THEN c.completada_por
                       WHEN 'no_asistio' THEN c.no_asistio_por END
    INTO v_asesor, v_estado, v_marco
    FROM public.citas c
    JOIN public.franjas_horarias f ON f.id = c.franja_id
   WHERE c.id = p_cita_id;

  IF v_asesor IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cita no encontrada.');
  END IF;
  IF v_asesor <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Solo el asesor de la cita puede deshacer la marca.');
  END IF;
  IF v_estado NOT IN ('completada', 'no_asistio') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Esa cita no está marcada.');
  END IF;
  IF v_marco IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Esa marca no la hiciste tú.');
  END IF;

  UPDATE public.citas
     SET estado = 'agendada',
         completada_at = NULL, completada_por = NULL,
         no_asistio_at = NULL, no_asistio_por = NULL
   WHERE id = p_cita_id;

  RETURN jsonb_build_object('success', true);
END;
$$;

-- Postgres da EXECUTE a PUBLIC por defecto: solo usuarios autenticados.
REVOKE EXECUTE ON FUNCTION public.marcar_cita_no_asistio(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.marcar_cita_no_asistio(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.desmarcar_cita(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.desmarcar_cita(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
