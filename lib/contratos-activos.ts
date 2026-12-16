import { fetchContratosNuby, getNubyConfig, obtenerTokenJWT } from '@/lib/nuby';

/**
 * Los contratos ACTIVOS de Nuby, para el inventario de recibo.
 *
 * Se piden en vivo al ERP (no a la base) porque el enlace contrato ↔
 * inmueble que guarda la sincronización está vacío en producción: el 9 dic
 * 2026, 0 de 378 arrendados lo tenían, aunque Nuby devuelve los 386
 * contratos activos y casan por código (propiedad_id = arrendasoft_id).
 *
 * Login + listado tardan ~1,3 s, así que se guardan 10 minutos en memoria
 * de la instancia: el asesor que abre «Recibir inmueble» y después guarda
 * el inventario no paga dos veces la consulta.
 */
export interface ContratoActivo {
  contratoId: string;
  /** El número de contrato que ve el equipo en Nuby (p. ej. 491); no es el contratoId interno. */
  numero: string | null;
  /** El código del inmueble en Nuby: casa con inmuebles.arrendasoft_id. */
  codigo: number;
  inquilino: string | null;
  propietario: string | null;
  fechaInicio: string | null;
  fechaFin: string | null;
  /** La dirección del inmueble como la escribe Nuby en el contrato, sin el código delante. */
  direccion: string | null;
}

const VIGENCIA_MS = 10 * 60 * 1000;
let enMemoria: { hasta: number; contratos: ContratoActivo[] } | null = null;

/**
 * Nuby da las personas como «[1] 1087000000 - NOMBRE APELLIDO», a veces
 * varias seguidas («[1] … [2] …»). Al asesor le sirve el nombre, no la
 * cédula: queda «Nombre Apellido», y varias personas separadas por coma.
 */
export function nombresDePersonas(v: unknown): string | null {
  const crudo = typeof v === 'string' ? v : v == null ? '' : String(v);
  const nombres = crudo
    .split(/\[\d+\]/)
    .map((parte) => parte.replace(/^[\s,;]*[\d.\-]+\s*-\s*/, '').replace(/[\s,;]+$/, '').trim())
    .filter(Boolean)
    .map((n) => n.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, letra: string) => sep + letra.toUpperCase()));
  return nombres.length ? nombres.join(', ') : null;
}

function texto(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
  return s ? s : null;
}

export async function contratosActivos(): Promise<ContratoActivo[]> {
  if (enMemoria && enMemoria.hasta > Date.now()) return enMemoria.contratos;

  const config = getNubyConfig();
  const token = await obtenerTokenJWT(config);
  const todos = await fetchContratosNuby(config, token);

  const contratos: ContratoActivo[] = [];
  for (const c of todos) {
    if (String(c.estado ?? '').toLowerCase() !== 'activo') continue;
    const codigo = Number(c.propiedad_id);
    if (!Number.isFinite(codigo)) continue;
    contratos.push({
      contratoId: String(c.contrato_id ?? c.id ?? c.consecutivo ?? ''),
      numero: texto(c.consecutivo),
      codigo,
      inquilino: nombresDePersonas(c.inquilino),
      propietario: nombresDePersonas(c.propietario),
      fechaInicio: texto(c.fecha_inicio),
      fechaFin: texto(c.fecha_fin),
      direccion: texto(String(c.propiedad ?? '').replace(/^\s*\d+\s*-\s*/, '')),
    });
  }

  enMemoria = { hasta: Date.now() + VIGENCIA_MS, contratos };
  return contratos;
}

/**
 * ¿El contrato empezó hace poco (o empieza pronto)? Son los que todavía
 * pueden estar esperando el inventario de ENTREGA: en Nuby el contrato se
 * firma antes de entregar, y desde ese momento el inmueble queda arrendado y
 * ya no está entre los disponibles (16 dic 2026).
 */
export const DIAS_ENTREGA_RECIENTE = 30;

export function empezoHacePoco(fechaInicio: string | null, hoy = new Date()): boolean {
  const m = (fechaInicio || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return false;
  const inicio = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const dias = (Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate()) - inicio) / 86_400_000;
  return dias >= -DIAS_ENTREGA_RECIENTE && dias <= DIAS_ENTREGA_RECIENTE;
}
