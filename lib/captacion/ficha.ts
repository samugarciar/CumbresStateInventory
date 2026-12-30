// Ficha de una captación («Subir inmueble»): los campos del formulario ya
// limpios y los dos textos que el equipo usa después.
//
// Hasta dic 2026 esto lo hacía un flujo de n8n (nodos «Formatear
// Características» y «Plantilla Texto»), que dejaba los textos en un Google Doc.
// Ahora se calculan aquí y se muestran en el historial de registros.
//
// Este archivo no importa nada a propósito: así lo corre `node --test` tal cual.

/** Comodidades de sí/no, con la etiqueta exacta del formulario. */
export const COMODIDADES = [
  'Sala',
  'Sala comedor',
  'Estudio',
  'Comedor',
  'Barra',
  'Instalación de gas',
  'Calentador',
  'Balcon',
  'Cuarto Util',
  'Unidad Cerrada',
  'Piscina',
  'Cancha',
  'Gimnasio',
] as const;

export type Comodidad = (typeof COMODIDADES)[number];

export interface CamposCaptacion {
  titulo: string;
  unidad: string;
  direccion: string;
  apartamento: string;
  barrio: string;
  barrioId: number | null;
  municipio: string;
  /** Tal como lo escribió la asesora (solo dígitos en la práctica). */
  precioTexto: string;
  precio: number;
  asesor: string;
  asesorId: number | null;
  tipoOperacion: string;
  estrato: number | null;
  habitaciones: string;
  banos: string;
  closets: string;
  area: string;
  cocina: string;
  parqueadero: string;
  comodidades: Record<Comodidad, boolean>;
  otraZonaComun: string;
  nombreProp: string;
  numProp: string;
  emailProp: string;
  comision: string;
  observaciones: string;
  fotos: string[];
}

const texto = (v: unknown): string => (v === undefined || v === null ? '' : String(v)).trim();

const entero = (v: unknown): number | null => {
  const n = parseInt(texto(v).replace(/[^0-9-]/g, ''), 10);
  return Number.isNaN(n) ? null : n;
};

/** Un checkbox del formulario llega como «on»; lo ya guardado puede decir «Si». */
const marcado = (v: unknown): boolean => {
  const s = texto(v).toLowerCase();
  return s === 'on' || s === 'si' || s === 'sí' || s === 'true' || s === '1';
};

/** Acepta un arreglo o su JSON y deja solo direcciones http(s). */
export function leerFotos(crudo: unknown): string[] {
  let lista: unknown = crudo;
  if (typeof crudo === 'string') {
    try {
      lista = JSON.parse(crudo);
    } catch {
      lista = [];
    }
  }
  if (!Array.isArray(lista)) return [];
  return lista.filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u.trim())).map((u) => u.trim());
}

/** Por debajo de esto un precio en pesos no es creíble: casi siempre le faltan ceros. */
export const PRECIO_MINIMO = 100_000;

/**
 * Precio en pesos a partir de lo que se escribió. Un punto o una coma seguidos
 * de tres cifras son separadores de miles («1850.000», «1.850.000» → 1850000):
 * así se escribe a mano y, leído como decimal, llegaba a Nuby como $ 1.850.
 */
export function interpretarPrecio(crudo: unknown): number {
  const limpio = String(crudo ?? '').replace(/[\s$]/g, '');
  if (!limpio) return NaN;
  if (/^\d+([.,]\d{3})+$/.test(limpio)) return Number(limpio.replace(/[.,]/g, ''));
  return Number(limpio.replace(',', '.'));
}

/**
 * Lee los campos con los nombres del formulario. `leer` es `formData.get` al
 * registrar, o el `payload` guardado en `webhook_logs` al reintentar.
 */
export function leerCamposCaptacion(leer: (llave: string) => unknown): CamposCaptacion {
  // Si llega un sí/no como nombre de unidad (pasó con un formulario viejo), no es un nombre.
  const unidadCruda = texto(leer('Unidad')) || 'n/a';
  const unidad = /^(si|sí|no)$/i.test(unidadCruda) ? 'n/a' : unidadCruda;

  const comodidades = {} as Record<Comodidad, boolean>;
  for (const c of COMODIDADES) comodidades[c] = marcado(leer(c));

  const precioTexto = texto(leer('Precio(COP)'));

  return {
    titulo: texto(leer('Titulo Captacion')),
    unidad,
    direccion: texto(leer('Direccion')),
    apartamento: texto(leer('Apartamento')) || 'n/a',
    barrio: texto(leer('Barrio')),
    barrioId: entero(leer('Barrio_id')),
    municipio: texto(leer('Municipio')),
    precioTexto,
    precio: interpretarPrecio(precioTexto),
    asesor: texto(leer('Asesor')),
    asesorId: entero(leer('Asesor_id')),
    tipoOperacion: texto(leer('Tipo Operacion')),
    estrato: entero(leer('Estrato')),
    habitaciones: texto(leer('num de habitaciones')) || '0',
    banos: texto(leer('num de baños')) || '0',
    closets: texto(leer('num de closet')) || '0',
    area: texto(leer('Area')) || '0',
    cocina: texto(leer('Cocina')) || 'No aplica',
    parqueadero: texto(leer('Parqueadero')) || 'No',
    comodidades,
    otraZonaComun: texto(leer('Otra Zona común')) || 'n/a',
    nombreProp: texto(leer('Nombre prop')) || 'Sin nombre',
    numProp: texto(leer('Num Prop')) || 'Sin número',
    emailProp: texto(leer('Email prop')),
    comision: texto(leer('Comision(portero)')) || 'n/a',
    observaciones: texto(leer('Observaciones')) || 'n/a',
    fotos: leerFotos(leer('Fotos_URLs')),
  };
}

const siNo = (v: boolean): string => (v ? 'Si' : 'No');

/** Valores que significan «no tiene» y por eso no se listan. */
const SIN_DATO = new Set(['', 'No', 'No aplica', 'false', '0', 'n/a']);

function caracteristicas(c: CamposCaptacion): { etiqueta: string; valor: string }[] {
  const filas: { etiqueta: string; valor: string }[] = [
    { etiqueta: 'Unidad', valor: c.unidad },
    { etiqueta: 'Habitaciones', valor: c.habitaciones },
    { etiqueta: 'Baños', valor: c.banos },
    { etiqueta: 'Closets', valor: c.closets },
    { etiqueta: 'Cocina', valor: c.cocina },
    { etiqueta: 'Área', valor: SIN_DATO.has(c.area) ? '' : `${c.area} m²` },
    { etiqueta: 'Balcón', valor: siNo(c.comodidades['Balcon']) },
    { etiqueta: 'Sala', valor: siNo(c.comodidades['Sala']) },
    { etiqueta: 'Sala comedor', valor: siNo(c.comodidades['Sala comedor']) },
    { etiqueta: 'Comedor', valor: siNo(c.comodidades['Comedor']) },
    { etiqueta: 'Barra', valor: siNo(c.comodidades['Barra']) },
    { etiqueta: 'Instalación de gas', valor: siNo(c.comodidades['Instalación de gas']) },
    { etiqueta: 'Calentador', valor: siNo(c.comodidades['Calentador']) },
    { etiqueta: 'Estudio', valor: siNo(c.comodidades['Estudio']) },
    { etiqueta: 'Parqueadero', valor: c.parqueadero },
    { etiqueta: 'Cuarto Útil', valor: siNo(c.comodidades['Cuarto Util']) },
    { etiqueta: 'Unidad Cerrada', valor: siNo(c.comodidades['Unidad Cerrada']) },
    { etiqueta: 'Piscina', valor: siNo(c.comodidades['Piscina']) },
    { etiqueta: 'Cancha', valor: siNo(c.comodidades['Cancha']) },
    { etiqueta: 'Gimnasio', valor: siNo(c.comodidades['Gimnasio']) },
    { etiqueta: 'Otra Zona común', valor: c.otraZonaComun },
    { etiqueta: 'Observaciones', valor: c.observaciones },
  ];
  return filas.filter((f) => !SIN_DATO.has(f.valor.trim()));
}

const pesos = (n: number): string => (Number.isFinite(n) && n > 0 ? `$ ${Math.round(n).toLocaleString('es-CO')}` : '');

/**
 * Texto para publicar el inmueble (marketplace, redes). No lleva la unidad
 * (por seguridad no se anuncia) ni datos del propietario. El código va solo
 * cuando Nuby ya lo asignó.
 */
export function textoPublicacion(c: CamposCaptacion, codigoNuby?: number | null): string {
  const lineas = caracteristicas(c)
    .filter((f) => f.etiqueta !== 'Unidad')
    .map((f) => {
      if (f.valor === 'Si') return `• ${f.etiqueta}`;
      // «Otra Zona común: Turco» se lee mejor como «Turco».
      if (f.etiqueta === 'Otra Zona común') return `• ${f.valor}`;
      return `• ${f.etiqueta}: ${f.valor}`;
    });

  const lugar = codigoNuby ? `${c.barrio} (Código: ${codigoNuby})` : c.barrio;

  return [
    `🏡 ${c.titulo}`,
    '',
    `📍 ${lugar}`,
    `💰 Precio: ${pesos(c.precio) || c.precioTexto}`,
    '',
    'Características:',
    ...lineas,
    '',
    '¡Tu nuevo hogar te espera!',
    'Escribe ya 📲',
  ].join('\n');
}

/**
 * Ficha interna: propietario, dirección completa y todas las características.
 * Es lo que antes quedaba en el Google Doc de la carpeta de la captación.
 */
export function textoFicha(c: CamposCaptacion): string {
  const vacio = (v: string) => v.trim() === '' || v.trim().toLowerCase() === 'n/a';
  const cabecera = [
    `PROP: ${c.nombreProp} - ${c.numProp}`,
    `DIRECCIÓN: ${c.direccion}`,
    vacio(c.barrio) ? '' : `BARRIO: ${c.barrio}`,
    vacio(c.unidad) ? '' : `UNIDAD: ${c.unidad}`,
    vacio(c.apartamento) ? '' : `APARTAMENTO: ${c.apartamento}`,
  ].filter(Boolean);

  return [
    ...cabecera,
    '',
    c.titulo,
    '',
    'Características principales:',
    ...caracteristicas(c).map((f) => `• ${f.etiqueta}: ${f.valor}`),
    '',
    `Precio: ${pesos(c.precio) || c.precioTexto} | Asesor: ${c.asesor} | Comisión: ${c.comision}`,
  ].join('\n');
}
