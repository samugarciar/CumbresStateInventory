// Lo que la conversación ya sabe cuando el bot va a registrar una visita.
//
// Diagnóstico del 1 dic 2026 (citas del bot: de 11,9 a 7,3 por día). Dos
// tropiezos al registrar se llevaban a clientes que ya habían elegido horario:
//
//   1. «Encontré varios inmuebles que coinciden». El historial solo guarda
//      texto, y desde el 9 nov al cliente se le nombra la unidad, nunca el
//      apto. Un turno después, el modelo ya no tiene el «Avellaneda 1713» con
//      el que consultó los horarios: agenda con «Avellaneda», que son dos
//      apartamentos, y la RPC se niega. 37 llamadas del 17 al 30 nov; en 24 la
//      consulta de horarios estaba en un turno anterior. gpt-6-luna no
//      reintenta: escala con «un asesor te contactará» (5 de 26 conversaciones
//      con error terminaron en cita; con gpt-4.1, 16 de 25).
//      Pero la respuesta ya estaba en la conversación: la consulta de horarios
//      resolvió ese texto a UN inmueble o a UNA unidad. Se reusa eso.
//
//   2. Clientes sin número visible (escriben con «@», ~27 % de los chats). El
//      modelo llamaba agendar_cita con el teléfono vacío y recién ahí lo
//      pedía: un turno más, justo después del «sí». Conversión de ese grupo:
//      de 2,67 % a 0,87 %.
//
// Todo aquí es puro: decide con lo que le pasan y no toca la base. Quién lee
// la base y llama a las RPC es tools.ts.

import type { BaseMessage } from '@langchain/core/messages';
import { telefonosDelCliente } from './afirmaciones';

export interface UsoDeHerramienta {
  nombre: string;
  entrada: unknown;
  salida: unknown;
}

/** Un inmueble disponible que coincide con el texto ambiguo (resolver_inmuebles_por_texto). */
export interface Candidato {
  id: string;
  unidad: string | null;
  tipo_transaccion: string | null;
}

/** A qué resolvió una consulta de horarios de esta conversación. */
export interface PistaDeAgenda {
  texto: string;
  tipo_transaccion?: string;
  alcance: 'inmueble' | 'unidad';
  /** El apto consultado, o los aptos de la unidad. */
  inmueble_ids: string[];
  unidad: string | null;
}

export interface Reintento {
  alcance: 'inmueble' | 'unidad';
  /** Texto para la RPC. Con alcance «inmueble» tools.ts prefiere el código del ERP. */
  texto: string;
  tipo_transaccion?: string;
  /** Solo con alcance «inmueble»: el apto que resolvió la consulta de horarios. */
  inmueble_id?: string;
  motivo: 'consulta_de_horarios' | 'misma_unidad';
}

const MODOS_RESUELTOS = new Set(['disponibilidad', 'disponibilidad_unidad', 'sin_disponibilidad']);

function comoObjeto(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

// La salida de verificar_horarios_disponibles llega como arreglo de filas, o
// como { horarios: [...] } cuando lleva una nota; y como texto JSON o ya
// convertida, según venga de la bitácora del turno o de la base.
function filasDeHorarios(salida: unknown): Record<string, unknown>[] {
  let s = salida;
  if (typeof s === 'string') {
    try {
      s = JSON.parse(s);
    } catch {
      return [];
    }
  }
  const lista = Array.isArray(s) ? s : comoObjeto(s)?.horarios;
  return Array.isArray(lista) ? lista.map(comoObjeto).filter((f) => f !== null) : [];
}

/** La pista que deja UNA consulta de horarios, o null si no resolvió nada. */
export function pistaDeConsulta(uso: UsoDeHerramienta): PistaDeAgenda | null {
  if (uso.nombre !== 'verificar_horarios_disponibles') return null;
  const entrada = comoObjeto(uso.entrada);
  const texto = typeof entrada?.texto === 'string' ? entrada.texto.trim() : '';
  if (!texto) return null;
  const fila = filasDeHorarios(uso.salida).find((f) => MODOS_RESUELTOS.has(String(f.modo)));
  if (!fila) return null;

  const tipo = typeof entrada?.tipo_transaccion === 'string' ? entrada.tipo_transaccion : undefined;
  const unidad = typeof fila.unidad === 'string' && fila.unidad.trim() ? fila.unidad : null;

  if (typeof fila.inmueble_id === 'string' && fila.inmueble_id) {
    return { texto, tipo_transaccion: tipo, alcance: 'inmueble', inmueble_ids: [fila.inmueble_id], unidad };
  }
  const aptos = Array.isArray(fila.aptos) ? fila.aptos : [];
  const ids = aptos
    .map((a) => comoObjeto(a)?.inmueble_id)
    .filter((id): id is string => typeof id === 'string' && id !== '');
  if (unidad && ids.length > 0) {
    return { texto, tipo_transaccion: tipo, alcance: 'unidad', inmueble_ids: ids, unidad };
  }
  return null;
}

/**
 * Cómo reintentar un registro que salió ambiguo.
 *
 * @param usos del MÁS NUEVO al más viejo: los de este turno y, detrás, los de
 *   turnos anteriores.
 * @param candidatos los inmuebles disponibles que coinciden con el texto
 *   ambiguo. Una consulta de horarios solo sirve de pista si resolvió a alguno
 *   de ELLOS: el cliente pudo preguntar antes por otro inmueble, y agendarle
 *   ese sería peor que no agendar.
 */
export function elegirReintento(
  args: { texto: string; tipo_transaccion?: string | null },
  candidatos: Candidato[],
  usos: UsoDeHerramienta[]
): Reintento | null {
  if (candidatos.length === 0) return null;
  const ids = new Set(candidatos.map((c) => c.id));

  for (const uso of usos) {
    const pista = pistaDeConsulta(uso);
    if (!pista) continue;
    const propios = pista.inmueble_ids.filter((id) => ids.has(id));
    if (propios.length === 0) continue;
    const tipo = pista.tipo_transaccion ?? args.tipo_transaccion ?? undefined;
    return pista.alcance === 'inmueble'
      ? { alcance: 'inmueble', texto: pista.texto, tipo_transaccion: tipo, inmueble_id: propios[0], motivo: 'consulta_de_horarios' }
      : { alcance: 'unidad', texto: pista.texto, tipo_transaccion: tipo, motivo: 'consulta_de_horarios' };
  }

  // Sin consulta de horarios que sirva. Si todo lo que coincide es de UNA
  // unidad y un solo tipo, la visita es a la unidad: sus aptos comparten la
  // agenda y los disponibles los muestra el asesor (decisión del 9 nov 2026).
  const unidades = new Set(candidatos.map((c) => c.unidad?.trim() || null));
  const tipos = new Set(candidatos.map((c) => c.tipo_transaccion));
  const [unidad] = unidades;
  const [tipo] = tipos;
  if (unidades.size === 1 && unidad && tipos.size === 1 && tipo) {
    return { alcance: 'unidad', texto: args.texto, tipo_transaccion: tipo, motivo: 'misma_unidad' };
  }
  return null;
}

/** ¿La RPC se negó porque el texto coincide con varios inmuebles o unidades? */
export function esErrorDeAmbiguedad(salida: Record<string, unknown> | null | undefined): boolean {
  return salida?.success === false && /varios inmuebles|una sola unidad/i.test(String(salida.error ?? ''));
}

/**
 * El celular que el cliente ya escribió en el chat, cuando el modelo llama a
 * registrar sin teléfono. El último que dio: es el que quiere que usemos.
 * No mira el número de la conversación; eso lo decide quien llama.
 */
export function celularDichoEnElChat(historial: BaseMessage[] | undefined): string | null {
  if (!historial?.length) return null;
  return telefonosDelCliente('', historial, []).at(-1) ?? null;
}
