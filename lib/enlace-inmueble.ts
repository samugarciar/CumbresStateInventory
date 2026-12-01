/**
 * El enlace que se le manda al cliente cuando pide fotos de un inmueble.
 *
 * Pedido de Samuel (1 dic 2026): mandar la publicación del inmueble en la
 * página web de la inmobiliaria, que ya trae las fotos, y dejar la galería
 * propia (/f/<código>) solo para lo que no está publicado.
 *
 * «Publicado» no se le puede preguntar a la página: bloquea las consultas
 * automáticas y responde 200 hasta para un código que no existe (muestra la
 * plantilla sin rellenar). Sale de nuestros datos. La web lee del ERP, así
 * que muestra lo que el ERP tiene; coincide con lo que el bot ofrece cuando:
 *
 * - el ERP lo tiene activo (`estado_erp = 'disponible'`). Un ofertado a mano
 *   o un empalme sigue «arrendado» en el ERP: su página abre, pero no sale
 *   en el buscador del sitio y trae el canon del contrato viejo;
 * - no tiene un canon de oferta distinto al del ERP. El bot cotiza
 *   `precio_oferta`; la web mostraría el otro (caso real: Vidanta 2025207,
 *   $1.600.000 en la web contra $1.550.000 que dice el bot).
 *
 * Forma del enlace, verificada contra el sitio con 19 direcciones: lo que
 * resuelve el inmueble es el código del ERP al final. El tipo y el servicio
 * del texto son decorativos (con «Casa-en-Venta» abre igual un apartamento
 * en arriendo), pero la forma tiene que ser «Algo-en-Algo-código» o el
 * código solo: «Inmueble-2026248» responde «No se encontró la propiedad».
 */

export interface InmuebleParaEnlace {
  arrendasoft_id?: number | string | null;
  estado_erp?: string | null;
  precio?: number | null;
  precio_oferta?: number | null;
  tipo_inmueble?: string | null;
  tipo_transaccion?: string | null;
}

/** ¿Lo que muestra la página web coincide con lo que el bot está ofreciendo? */
export function publicadoEnLaWeb(inm: InmuebleParaEnlace): boolean {
  if (!codigoErp(inm.arrendasoft_id)) return false;
  if (inm.estado_erp !== 'disponible') return false;
  if (inm.precio_oferta != null && inm.precio_oferta !== inm.precio) return false;
  return true;
}

/**
 * Enlace de la publicación en la página web, o null si no hay con qué
 * armarlo. `plantilla` es `inmobiliarias.web_inmueble_url`, con los
 * comodines {tipo}, {servicio} y {codigo}; solo {codigo} es obligatorio.
 */
export function enlaceWebDeInmueble(plantilla: string | null | undefined, inm: InmuebleParaEnlace): string | null {
  const base = plantilla?.trim();
  const codigo = codigoErp(inm.arrendasoft_id);
  if (!base || !codigo) return null;
  if (!/^https:\/\/\S+$/.test(base) || !base.includes('{codigo}')) return null;
  return base
    .replaceAll('{tipo}', palabra(inm.tipo_inmueble, 'Inmueble'))
    .replaceAll('{servicio}', palabra(inm.tipo_transaccion, 'Arriendo'))
    .replaceAll('{codigo}', codigo);
}

function codigoErp(valor: number | string | null | undefined): string | null {
  const digitos = String(valor ?? '').trim();
  return /^\d{1,18}$/.test(digitos) ? digitos : null;
}

// Una sola palabra, sin tildes ni signos, con mayúscula inicial: el texto va
// en la dirección y un guion de más cambiaría la forma «Algo-en-Algo-código».
function palabra(valor: string | null | undefined, porDefecto: string): string {
  const limpia = (valor ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z]/g, '');
  if (!limpia) return porDefecto;
  return limpia[0].toUpperCase() + limpia.slice(1).toLowerCase();
}
