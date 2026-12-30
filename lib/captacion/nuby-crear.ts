// Crea en Nuby (el ERP) el inmueble que una asesora acaba de registrar.
//
// Hasta dic 2026 lo hacía un flujo de n8n. El 9 dic Nuby cambió de dominio, el
// flujo siguió apuntando al viejo y las captaciones dejaron de llegar al ERP sin
// que nadie se enterara: la app decía «enviada con éxito» apenas n8n recibía el
// formulario. Aquí la app habla con Nuby directamente y guarda lo que Nuby
// respondió.
//
// Documentación: https://docs.nuby.ai/books/api-nuby-v2/page/crear-propiedad
//
// Sin dependencias de Next ni de Supabase, para poder probarlo con `node --test`.

import type { CamposCaptacion } from './ficha.ts';

// Constantes de nuestra instancia de Nuby (salieron de sus maestras).
const CLASE_APARTAMENTO = 1247;
const MUNICIPIOS: Record<string, number> = { medellin: 1, bello: 19, sabaneta: 88, envigado: 47 };
/** estrato_id = 1254 + nivel (1 a 6). */
const ESTRATO_BASE = 1254;
/** Tipo de documento «SIN DOCUMENTO»: al captar no se le pide la cédula al propietario. */
const TIPO_DOC_SIN_DOCUMENTO = 7;
// Clasificación tributaria del propietario como persona natural. Afecta la
// facturación en el ERP; el equipo la corrige en Nuby cuando formaliza el contrato.
const TIPO_PERSONA_NATURAL = 1239;
const REGIMEN_NO_RESPONSABLE_IVA = 9;
const RESP_FISCAL_R99_PN = 5;
/** Nuby descarga cada foto por su dirección pública; más de 25 alarga demasiado la creación. */
export const MAX_FOTOS_NUBY = 25;

// Ids de las características en nuestra instancia.
const CARACTERISTICA = {
  habitaciones: 1,
  banos: 2,
  closets: 31,
  gas: 10,
  calentador: 18,
  sala: 36,
  salaComedor: 37,
  comedor: 38,
  balcon: 22,
  estudio: 20,
} as const;

export interface PayloadNuby {
  Propiedad: Record<string, string | number>;
  Propietarios: Record<string, string | number>[];
  Caracteristicas?: Record<string, string>;
  Fotos?: { url: string; nombre: string }[];
}

const sinTildes = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const numero = (s: string): number | null => {
  const n = parseFloat(s.replace(/[^0-9.-]/g, ''));
  return Number.isNaN(n) ? null : n;
};
const entero = (s: string): number | null => {
  const n = parseInt(s.replace(/[^0-9-]/g, ''), 10);
  return Number.isNaN(n) ? null : n;
};
const esVacio = (v: string): boolean => {
  const s = sinTildes(v.trim().toLowerCase());
  return s === '' || ['na', 'n/a', 'no', 'ninguno', 'ninguna', '-', '.'].includes(s);
};

function nombreDeFoto(url: string, i: number): string {
  let n = '';
  try {
    n = decodeURIComponent(url.split('?')[0].split('/').pop() || '');
  } catch {
    n = '';
  }
  return n || `foto_${i + 1}.jpg`;
}

/**
 * Dirección como se digita a mano en Nuby: «<dirección> <UNIDAD> APTO <apto>»,
 * en mayúsculas. Nuby rechaza una dirección repetida en el mismo municipio, así
 * que este formato es lo que evita crear dos veces el mismo apartamento.
 */
export function direccionParaNuby(c: CamposCaptacion): string {
  const partes = [c.direccion];
  if (!esVacio(c.unidad)) partes.push(c.unidad);
  if (!esVacio(c.apartamento)) partes.push(`APTO ${c.apartamento}`);
  return partes.join(' ').replace(/\s+/g, ' ').trim().toUpperCase();
}

export function construirPayloadNuby(c: CamposCaptacion): PayloadNuby {
  const op = sinTildes(c.tipoOperacion.toLowerCase());
  let propiedadTipo = 'arriendo';
  if (op.includes('venta') && op.includes('arriendo')) propiedadTipo = 'venta y arriendo';
  else if (op.includes('venta')) propiedadTipo = 'venta';

  const municipioId = MUNICIPIOS[sinTildes(c.municipio.toLowerCase())] || MUNICIPIOS.medellin;
  const estrato = c.estrato && c.estrato >= 1 && c.estrato <= 6 ? ESTRATO_BASE + c.estrato : ESTRATO_BASE + 2;
  const precio = Number.isFinite(c.precio) && c.precio > 0 ? c.precio : 0;
  const direccion = direccionParaNuby(c);

  const Propiedad: PayloadNuby['Propiedad'] = {
    txtTitulo: c.titulo || 'Captacion',
    tipo_id: CLASE_APARTAMENTO,
    propiedad_tipo: propiedadTipo,
    municipio_id: municipioId,
    direccion,
    estrato,
    urbanizacion: c.unidad,
    propiedad_area: numero(c.area) || 0,
    observaciones: c.observaciones,
  };
  if (c.barrioId) Propiedad.barrio_id = c.barrioId;
  if (c.asesorId) Propiedad.asesor_id = c.asesorId;
  if (propiedadTipo === 'venta') Propiedad.valor_venta = precio;
  else if (propiedadTipo === 'arriendo') Propiedad.valor_arriendo = precio;
  else {
    Propiedad.valor_arriendo = precio;
    Propiedad.valor_venta = precio;
  }

  const partesNombre = c.nombreProp.split(/\s+/).filter(Boolean);
  const telefonoDigitos = c.numProp.replace(/[^0-9]/g, '');
  const Propietarios: PayloadNuby['Propietarios'] = [
    {
      persona: 1,
      tipo_doc_id: TIPO_DOC_SIN_DOCUMENTO,
      // Sin cédula, el documento se arma con el teléfono del propietario.
      documento: `SD${telefonoDigitos || '0000000000'}`,
      nombre1: partesNombre[0] || 'Propietario',
      apellido1: partesNombre.length > 1 ? partesNombre.slice(1).join(' ') : '.',
      direccion1: direccion || '.',
      municipio_id: municipioId,
      email: c.emailProp,
      telefono1: c.numProp,
      tipo_persona_id: TIPO_PERSONA_NATURAL,
      regimen_id: REGIMEN_NO_RESPONSABLE_IVA,
      resp_fiscal_id: RESP_FISCAL_R99_PN,
    },
  ];

  const Caracteristicas: Record<string, string> = {};
  const conNumero = (id: number, v: string) => {
    const n = entero(v);
    if (n !== null && v.trim() !== '') Caracteristicas[String(id)] = String(n);
  };
  const conMarca = (id: number, v: boolean) => {
    if (v) Caracteristicas[String(id)] = '1';
  };
  conNumero(CARACTERISTICA.habitaciones, c.habitaciones);
  conNumero(CARACTERISTICA.banos, c.banos);
  conNumero(CARACTERISTICA.closets, c.closets);
  conMarca(CARACTERISTICA.gas, c.comodidades['Instalación de gas']);
  conMarca(CARACTERISTICA.calentador, c.comodidades['Calentador']);
  conMarca(CARACTERISTICA.sala, c.comodidades['Sala']);
  conMarca(CARACTERISTICA.salaComedor, c.comodidades['Sala comedor']);
  conMarca(CARACTERISTICA.comedor, c.comodidades['Comedor']);
  conMarca(CARACTERISTICA.balcon, c.comodidades['Balcon']);
  conMarca(CARACTERISTICA.estudio, c.comodidades['Estudio']);

  const payload: PayloadNuby = { Propiedad, Propietarios };
  if (Object.keys(Caracteristicas).length) payload.Caracteristicas = Caracteristicas;

  const Fotos = c.fotos.slice(0, MAX_FOTOS_NUBY).map((url, i) => ({ url, nombre: nombreDeFoto(url, i) }));
  if (Fotos.length) payload.Fotos = Fotos;

  return payload;
}

export type ResultadoNuby =
  | { ok: true; codigo: number; advertencias: string[] }
  | { ok: false; error: string; /** Nuby ya tiene un inmueble con esa dirección. */ duplicada: boolean };

interface OpcionesCrear {
  /** Host de la instancia, sin https:// (p. ej. invosadia.nuby.one). */
  instancia: string;
  /** JWT del login de Nuby. */
  token: string;
  /** Para las pruebas. */
  fetchFn?: typeof fetch;
  /** Nuby descarga y procesa las fotos antes de responder; puede tardar. */
  timeoutMs?: number;
  /** Pausa base entre reintentos. Las pruebas la ponen en 0. */
  pausaMs?: number;
}

// El WAF de la instancia a veces rechaza la petición antes de que llegue a
// Nuby (415) o Nuby está saturado (429/503). En esos casos no se creó nada y se
// puede insistir. Un 500 o un corte de red NO se reintentan: no se sabe si la
// propiedad alcanzó a crearse.
const REINTENTABLES = new Set([415, 429, 503]);
const MAX_INTENTOS = 3;

export async function crearPropiedadEnNuby(payload: PayloadNuby, opciones: OpcionesCrear): Promise<ResultadoNuby> {
  const { instancia, token } = opciones;
  const fetchFn = opciones.fetchFn ?? fetch;
  const timeoutMs = opciones.timeoutMs ?? 150_000;
  const pausaMs = opciones.pausaMs ?? 600;

  if (!token) {
    return { ok: false, duplicada: false, error: 'Faltan las credenciales de Nuby en el servidor (NUBY_CLIENT_ID / NUBY_CLIENT_SECRET).' };
  }

  // Encabezados «de navegador»: desde un centro de datos el WAF rechaza lo que no lo parezca.
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'es-CO,es;q=0.9,en;q=0.8',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    Origin: `https://${instancia}`,
    Referer: `https://${instancia}/`,
    Authorization: `Bearer ${token}`,
  };

  let ultimoError = 'Nuby no respondió.';

  for (let intento = 1; intento <= MAX_INTENTOS; intento++) {
    let res: Response;
    try {
      res = await fetchFn(`https://${instancia}/service/v2/public/properties`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      const agotado = err.name === 'TimeoutError' || err.name === 'AbortError';
      return {
        ok: false,
        duplicada: false,
        error: agotado
          ? `Nuby tardó más de ${Math.round(timeoutMs / 1000)} segundos en responder. Puede que el inmueble sí haya quedado creado: revísalo en Nuby antes de reintentar.`
          : `No se pudo conectar con Nuby: ${err.message}`,
      };
    }

    const cuerpo = await res.text();
    let datos: { propiedad_id?: unknown; msg?: unknown; warnings?: unknown } = {};
    try {
      datos = JSON.parse(cuerpo);
    } catch {
      // Una página de error del WAF no es JSON; se informa con el estado HTTP.
    }

    const codigo = Number(datos.propiedad_id);
    if (res.ok && Number.isInteger(codigo) && codigo > 0) {
      const advertencias = Array.isArray(datos.warnings) ? datos.warnings.map((w) => String(w)) : [];
      return { ok: true, codigo, advertencias };
    }

    const msg = typeof datos.msg === 'string' && datos.msg.trim() ? datos.msg.trim() : cuerpo.slice(0, 300).trim();
    ultimoError = `Nuby respondió ${res.status}${msg ? `: ${msg}` : ''}`;

    if (!REINTENTABLES.has(res.status)) {
      const m = sinTildes(msg.toLowerCase());
      const duplicada = res.status === 422 && m.includes('direccion') && (m.includes('existe') || m.includes('duplicad'));
      return { ok: false, duplicada, error: ultimoError };
    }
    if (intento < MAX_INTENTOS) await new Promise((r) => setTimeout(r, pausaMs * intento));
  }

  return { ok: false, duplicada: false, error: ultimoError };
}
