-- =====================================================================
-- MIGRACIÓN: el asesor ve el inmueble de los inventarios que hizo
-- Fecha: 2026-12-09
--
-- EL CONTEXTO
-- Desde hoy un inventario puede ser de ENTREGA (un inmueble disponible que
-- se arrienda) o de RECIBO (el inquilino entrega el inmueble al terminar el
-- contrato). Para recibir, el asesor elige entre los contratos ACTIVOS de
-- Nuby, y esos inmuebles casi nunca son suyos: en producción, el 9 dic, 68
-- de 378 arrendados tenían asesor asignado.
--
-- Un asesor solo ve sus inmuebles asignados y los de su agenda. Sin esto,
-- después de crear el inventario de recibo no vería el inmueble, y por la
-- política de inventarios (que consulta inmuebles) tampoco vería el
-- inventario: no podría firmarlo ni imprimirlo.
--
-- LO QUE AÑADE
-- · public.inmuebles_de_mis_inventarios(): los ids de los inmuebles de los
--   inventarios que creó quien llama. SECURITY DEFINER para no depender de
--   la política de inventarios, que a su vez consulta inmuebles (sin esto
--   habría recursión). Cerrada a anon.
-- · La política SELECT «Asesores ven los inmuebles de sus inventarios»:
--   solo rol asesor, solo su inmobiliaria, solo esos inmuebles. Permisiva:
--   SUMA a las que ya había; no toca UPDATE ni INSERT.
--
-- El inventario de recibo lo inserta el servidor (service role) después de
-- comprobar que el inmueble es de la inmobiliaria de quien llama y que su
-- contrato sigue activo en Nuby (app/actions/inventarios.ts).
--
-- Idempotente.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.inmuebles_de_mis_inventarios()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT i.inmueble_id
    FROM public.inventarios i
   WHERE i.creado_por = auth.uid();
$$;

COMMENT ON FUNCTION public.inmuebles_de_mis_inventarios() IS
  'Inmuebles de los inventarios que creó quien llama. '
  'La usa la política «Asesores ven los inmuebles de sus inventarios» de public.inmuebles.';

REVOKE ALL ON FUNCTION public.inmuebles_de_mis_inventarios() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inmuebles_de_mis_inventarios() TO authenticated, service_role;

DROP POLICY IF EXISTS "Asesores ven los inmuebles de sus inventarios" ON public.inmuebles;
CREATE POLICY "Asesores ven los inmuebles de sus inventarios"
  ON public.inmuebles
  FOR SELECT
  TO authenticated
  USING (
    inmobiliaria_id = (SELECT public.get_my_inmobiliaria())
    AND (SELECT public.get_my_role()) = 'asesor'
    AND id IN (SELECT public.inmuebles_de_mis_inventarios())
  );

NOTIFY pgrst, 'reload schema';
