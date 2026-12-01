-- =====================================================================
-- MIGRACIÓN: enlace de la publicación en la página web de la inmobiliaria
-- Fecha: 2026-12-01
--
-- Cuando un cliente pide fotos, el agente comercial manda la publicación
-- del inmueble en la página web de la inmobiliaria en vez de la galería
-- propia (/f/<código>). La galería queda para lo que no está publicado:
-- ofertados a mano, empalmes y canon de oferta distinto al del ERP
-- (la regla vive en lib/enlace-inmueble.ts).
--
-- inmobiliarias.web_inmueble_url es la plantilla del enlace, con los
-- comodines {tipo}, {servicio} y {codigo} (el código del ERP). NULL = la
-- inmobiliaria no tiene página con publicaciones: todo sale por la galería,
-- que es como funcionaba hasta hoy. El código tolera que la columna no
-- exista, así que el orden entre esta migración y el despliegue no rompe
-- nada; el cambio se enciende al llenar la columna y se apaga con NULL.
--
-- Ejecutar en el SQL Editor de Supabase. Es idempotente.
-- =====================================================================

ALTER TABLE public.inmobiliarias ADD COLUMN IF NOT EXISTS web_inmueble_url TEXT;

COMMENT ON COLUMN public.inmobiliarias.web_inmueble_url IS
  'Plantilla del enlace a la publicación de un inmueble en la página web. Comodines: {tipo}, {servicio}, {codigo}. NULL = sin página; el agente manda la galería /f/<código>.';

ALTER TABLE public.inmobiliarias DROP CONSTRAINT IF EXISTS inmobiliarias_web_inmueble_url_check;
ALTER TABLE public.inmobiliarias ADD CONSTRAINT inmobiliarias_web_inmueble_url_check
  CHECK (web_inmueble_url IS NULL OR (web_inmueble_url ~ '^https://\S+$' AND position('{codigo}' in web_inmueble_url) > 0));

-- Inmobiliaria Cumbres: el sitio de WordPress arma cada publicación con el
-- código del ERP al final (verificado el 1 dic 2026).
UPDATE public.inmobiliarias
   SET web_inmueble_url = 'https://inmobiliaria-cumbres.com/detalle-propiedad/?{tipo}-en-{servicio}-{codigo}'
 WHERE id = 'bbafa1ef-b9e3-48bf-92ca-4da8894fd3d2'
   AND web_inmueble_url IS NULL;
