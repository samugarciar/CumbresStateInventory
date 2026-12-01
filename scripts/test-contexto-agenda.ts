// node --import ./scripts/comparar-modelos/registrar.mjs --test scripts/test-contexto-agenda.ts
//
// Los dos tropiezos al registrar una visita que midió el diagnóstico del
// 1 dic 2026 (lib/agente-comercial/contexto-agenda.ts): el texto ambiguo y el
// cliente sin número. Los casos salen de conversaciones reales de noviembre.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HumanMessage, AIMessage, type BaseMessage } from '@langchain/core/messages';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  pistaDeConsulta,
  elegirReintento,
  celularDichoEnElChat,
  type UsoDeHerramienta,
} from '../lib/agente-comercial/contexto-agenda.ts';
import { crearToolsAgenteComercial, type ContextoDeConversacion } from '../lib/agente-comercial/tools.ts';
import { AUTORIA_ASESOR } from '../lib/agente-comercial/historial.ts';

const APTO_1713 = '11111111-1111-4111-8111-111111111713';
const APTO_1708 = '11111111-1111-4111-8111-111111111708';
const APTO_VIDANTA = '22222222-2222-4222-8222-222222222222';
const BSUID = 'CO.1349000000000001';

// Un martes dentro de dos semanas: ni domingo ni «demasiado pronto».
const FECHA = (() => {
  const d = new Date(Date.now() + 14 * 86_400_000);
  d.setUTCDate(d.getUTCDate() + ((2 - d.getUTCDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
})();

const consulta = (texto: string, filas: Record<string, unknown>[], tipo = 'arriendo'): UsoDeHerramienta => ({
  nombre: 'verificar_horarios_disponibles',
  entrada: { texto, tipo_transaccion: tipo },
  salida: filas,
});
const filaApto = (id: string, modo = 'disponibilidad') => ({
  modo,
  inmueble_id: id,
  unidad: 'Avellaneda',
  fecha: modo === 'disponibilidad' ? FECHA : null,
  hora_inicio: modo === 'disponibilidad' ? '10:00:00' : null,
});
const filaUnidad = (ids: string[]) => ({
  modo: 'disponibilidad_unidad',
  inmueble_id: null,
  unidad: 'Avellaneda',
  aptos_count: ids.length,
  aptos: ids.map((inmueble_id) => ({ inmueble_id })),
  fecha: FECHA,
  hora_inicio: '10:00:00',
});
const AVELLANEDA = [
  { id: APTO_1713, unidad: 'Avellaneda', tipo_transaccion: 'arriendo' },
  { id: APTO_1708, unidad: 'Avellaneda', tipo_transaccion: 'arriendo' },
];

// ---------------------------------------------------------------- lo puro

test('la consulta de un apto deja como pista ese apto', () => {
  assert.deepEqual(pistaDeConsulta(consulta('Avellaneda 1713', [filaApto(APTO_1713)])), {
    texto: 'Avellaneda 1713',
    tipo_transaccion: 'arriendo',
    alcance: 'inmueble',
    inmueble_ids: [APTO_1713],
    unidad: 'Avellaneda',
  });
});

test('la pista se lee igual si la salida viene como { horarios } o como texto JSON', () => {
  const filas = [filaUnidad([APTO_1713, APTO_1708])];
  for (const salida of [{ horarios: filas, nota: 'x' }, JSON.stringify(filas)]) {
    const p = pistaDeConsulta({ ...consulta('Avellaneda', []), salida });
    assert.equal(p?.alcance, 'unidad');
    assert.deepEqual(p?.inmueble_ids, [APTO_1713, APTO_1708]);
  }
});

test('una consulta que no resolvió nada no deja pista', () => {
  assert.equal(pistaDeConsulta(consulta('Avellaneda', [{ modo: 'sin_resultados' }])), null);
  assert.equal(pistaDeConsulta(consulta('Avellaneda', [{ modo: 'candidatos', inmueble_id: APTO_1713 }])), null);
  assert.equal(pistaDeConsulta({ nombre: 'buscar_inmuebles', entrada: { texto: 'x' }, salida: [] }), null);
});

test('«Avellaneda 1713» en horarios y «Avellaneda» al agendar: se agenda el 1713', () => {
  const r = elegirReintento({ texto: 'Avellaneda', tipo_transaccion: 'arriendo' }, AVELLANEDA, [
    consulta('Avellaneda 1713', [filaApto(APTO_1713)]),
  ]);
  assert.deepEqual(r, {
    alcance: 'inmueble',
    texto: 'Avellaneda 1713',
    tipo_transaccion: 'arriendo',
    inmueble_id: APTO_1713,
    motivo: 'consulta_de_horarios',
  });
});

test('gana la consulta más nueva que sea de ESTOS inmuebles, no una de otro', () => {
  const usos = [
    consulta('Vidanta 2818', [filaApto(APTO_VIDANTA)]), // la más nueva, pero de otra unidad
    consulta('Avellaneda 1708', [filaApto(APTO_1708)]),
    consulta('Avellaneda 1713', [filaApto(APTO_1713)]),
  ];
  assert.equal(elegirReintento({ texto: 'Avellaneda' }, AVELLANEDA, usos)?.inmueble_id, APTO_1708);
});

test('una consulta a la unidad se reintenta a la unidad, con su texto y su tipo', () => {
  // Caso real: la solicitud llegó sin tipo y el resolver sumó el apto en venta.
  const conVenta = [...AVELLANEDA, { id: 'venta', unidad: 'Avellaneda', tipo_transaccion: 'venta' }];
  const r = elegirReintento({ texto: 'Avellaneda Villas del Sol' }, conVenta, [
    consulta('Avellaneda', [filaUnidad([APTO_1713, APTO_1708])]),
  ]);
  assert.deepEqual(r, { alcance: 'unidad', texto: 'Avellaneda', tipo_transaccion: 'arriendo', motivo: 'consulta_de_horarios' });
});

test('sin consulta previa: si todo es de una unidad y un tipo, la visita es a la unidad', () => {
  assert.deepEqual(elegirReintento({ texto: 'Avellaneda', tipo_transaccion: 'arriendo' }, AVELLANEDA, []), {
    alcance: 'unidad',
    texto: 'Avellaneda',
    tipo_transaccion: 'arriendo',
    motivo: 'misma_unidad',
  });
});

test('sin consulta previa y con dos unidades, o con arriendo y venta, no se adivina', () => {
  const dosUnidades = [...AVELLANEDA, { id: APTO_VIDANTA, unidad: 'Vidanta', tipo_transaccion: 'arriendo' }];
  assert.equal(elegirReintento({ texto: 'Villas del Sol' }, dosUnidades, []), null);
  const mixto = [...AVELLANEDA, { id: 'venta', unidad: 'Avellaneda', tipo_transaccion: 'venta' }];
  assert.equal(elegirReintento({ texto: 'Avellaneda' }, mixto, []), null);
  const sinUnidad = [
    { id: 'a', unidad: null, tipo_transaccion: 'arriendo' },
    { id: 'b', unidad: null, tipo_transaccion: 'arriendo' },
  ];
  assert.equal(elegirReintento({ texto: 'Calasanz' }, sinUnidad, []), null);
});

test('el celular dicho en el chat: el último del cliente, nunca el de un asesor', () => {
  const historial: BaseMessage[] = [
    new HumanMessage('[2026-11-27] mi número es 300 111 2233'),
    new AIMessage('Gracias.'),
    new HumanMessage(`[2026-11-27] ${AUTORIA_ASESOR} Asesor de prueba 3000000009`),
    new HumanMessage('mejor al 300 000 0004'),
  ];
  assert.equal(celularDichoEnElChat(historial), '3000000004');
  assert.equal(celularDichoEnElChat([new HumanMessage('Hola, me interesa el código 2026198')]), null);
  assert.equal(celularDichoEnElChat(undefined), null);
});

// ------------------------------------------------- las herramientas, con una base de mentira

interface Base {
  rpc: Record<string, (args: Record<string, unknown>) => unknown>;
  tablas?: Record<string, unknown>;
}

function baseFalsa(base: Base) {
  const llamadas: { rpc: string; args: Record<string, unknown> }[] = [];
  const consultaTabla = (tabla: string) => {
    const resultado = { data: base.tablas?.[tabla] ?? null, error: null };
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'not', 'or', 'order', 'limit', 'neq']) q[m] = () => q;
    q.maybeSingle = () => Promise.resolve({ data: null, error: null });
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve(resultado).then(ok);
    return q;
  };
  const supabase = {
    rpc: (nombre: string, args: Record<string, unknown>) => {
      llamadas.push({ rpc: nombre, args });
      const f = base.rpc[nombre];
      if (!f) throw new Error(`RPC inesperada: ${nombre}`);
      return Promise.resolve({ data: f(args), error: null });
    },
    from: consultaTabla,
  } as unknown as SupabaseClient;
  return { supabase, llamadas };
}

const AMBIGUO = { success: false, error: 'Encontré varios inmuebles que coinciden con "Avellaneda". Sé más específico…' };
const CITA = { success: true, cita_id: null, fecha: FECHA, hora_inicio: '10:00:00', hora_fin: '10:30:00' };
const FICHAS = [
  { id: APTO_1713, arrendasoft_id: 2026198 },
  { id: APTO_1708, arrendasoft_id: 2026255 },
];
const RESUELVE = () =>
  AVELLANEDA.map((c, i) => ({ ...c, titulo: `Apto ${i}`, precio: 1_400_000 + i * 150_000, habitaciones: 2, banos: 2 - i }));

async function usar(
  nombre: string,
  args: Record<string, unknown>,
  base: Base,
  contexto: ContextoDeConversacion = {},
  bitacora: UsoDeHerramienta[] = []
) {
  const { supabase, llamadas } = baseFalsa(base);
  const tools = crearToolsAgenteComercial(supabase, 'inmo', bitacora, contexto);
  const tool = tools.find((t) => t.name === nombre);
  assert.ok(tool, `no existe la herramienta ${nombre}`);
  const salida = JSON.parse(String(await (tool as unknown as { invoke: (a: unknown) => Promise<unknown> }).invoke(args)));
  return { salida, llamadas, bitacora };
}

const pedirCita = (extra: Record<string, unknown> = {}) => ({
  texto: 'Avellaneda',
  fecha: FECHA,
  hora_inicio: '10:00',
  hora_fin: '10:30',
  cliente_nombre: 'Cliente De Prueba',
  cliente_telefono: '3000000002',
  alcance: 'inmueble',
  tipo_transaccion: 'arriendo',
  ...extra,
});

test('agendar_cita: el horario se consultó en un turno ANTERIOR y el texto llega ambiguo (caso del 24 nov)', async () => {
  const { salida, llamadas } = await usar(
    'agendar_cita',
    pedirCita(),
    {
      rpc: {
        agendar_cita_por_texto: (a) => (a.p_texto === '2026198' ? CITA : AMBIGUO),
        resolver_inmuebles_por_texto: RESUELVE,
      },
      tablas: {
        inmuebles: FICHAS,
        // Como sale de la base: del mensaje más nuevo al más viejo.
        agente_comercial_mensajes: [
          { herramientas_usadas: [] },
          { herramientas_usadas: [consulta('Avellaneda 1713', [filaApto(APTO_1713)])] },
        ],
      },
    },
    { telefono: '+573000000002', conversacionId: 'conv-1' }
  );
  assert.equal(salida.success, true);
  assert.equal(salida.inmueble_resuelto_por, 'consulta_de_horarios');
  assert.equal(salida.confirmacion, 'pendiente_de_asesor');
  const intentos = llamadas.filter((l) => l.rpc === 'agendar_cita_por_texto').map((l) => l.args);
  assert.equal(intentos.length, 2);
  assert.deepEqual([intentos[1].p_texto, intentos[1].p_alcance, intentos[1].p_tipo_transaccion], ['2026198', 'inmueble', undefined]);
  assert.equal(intentos[1].p_cliente_telefono, '3000000002');
});

test('agendar_cita: consulta a la unidad y agenda con alcance «inmueble»: va a la unidad', async () => {
  const { salida, llamadas } = await usar(
    'agendar_cita',
    pedirCita({ texto: 'Villas del Sol' }),
    {
      rpc: {
        agendar_cita_por_texto: (a) => (a.p_alcance === 'unidad' ? CITA : AMBIGUO),
        resolver_inmuebles_por_texto: RESUELVE,
      },
      tablas: { inmuebles: FICHAS },
    },
    {},
    [consulta('Avellaneda', [filaUnidad([APTO_1713, APTO_1708])])] // en este mismo turno
  );
  assert.equal(salida.success, true);
  const segundo = llamadas.filter((l) => l.rpc === 'agendar_cita_por_texto')[1].args;
  assert.deepEqual([segundo.p_texto, segundo.p_alcance, segundo.p_tipo_transaccion], ['Avellaneda', 'unidad', 'arriendo']);
});

test('solicitar_apertura_de_agenda: sin tipo ni alcance, tras un «sin disponibilidad» (28 nov)', async () => {
  const { salida, llamadas } = await usar(
    'solicitar_apertura_de_agenda',
    pedirCita({ texto: 'Avellaneda Villas del Sol', alcance: undefined, tipo_transaccion: undefined }),
    {
      rpc: {
        solicitar_apertura_agenda: (a) => (a.p_texto === '2026198' ? { success: true, solicitud_id: 's1' } : AMBIGUO),
        resolver_inmuebles_por_texto: RESUELVE,
      },
      tablas: { inmuebles: FICHAS },
    },
    {},
    [consulta('Avellaneda Villas del Sol', [filaApto(APTO_1713, 'sin_disponibilidad')])]
  );
  assert.equal(salida.success, true);
  assert.equal(llamadas.filter((l) => l.rpc === 'solicitar_apertura_agenda').length, 2);
});

test('agendar_cita: si no hay cómo saber cuál, el error trae las opciones y no se registra nada', async () => {
  const { salida, llamadas } = await usar('agendar_cita', pedirCita({ texto: 'Villas del Sol' }), {
    rpc: {
      agendar_cita_por_texto: () => AMBIGUO,
      resolver_inmuebles_por_texto: () => [
        ...RESUELVE(),
        { id: APTO_VIDANTA, unidad: 'Vidanta', tipo_transaccion: 'arriendo', titulo: 'Vidanta', precio: 1_700_000 },
      ],
    },
    tablas: { inmuebles: [...FICHAS, { id: APTO_VIDANTA, arrendasoft_id: 2026075 }] },
  });
  assert.equal(salida.success, false);
  assert.equal(llamadas.filter((l) => l.rpc === 'agendar_cita_por_texto').length, 1);
  assert.deepEqual(
    salida.opciones.map((o: { codigo: number }) => o.codigo),
    [2026198, 2026255, 2026075]
  );
  assert.match(salida.mensaje, /opciones/);
  assert.match(salida.mensaje, /NO escales/);
});

test('agendar_cita: un error que no es de ambigüedad pasa tal cual, sin segunda llamada', async () => {
  const sinFranja = { success: false, error: 'No hay una franja del asesor que cubra ese horario para este inmueble.' };
  const { salida, llamadas } = await usar('agendar_cita', pedirCita(), { rpc: { agendar_cita_por_texto: () => sinFranja } });
  assert.equal(salida.error, sinFranja.error);
  assert.equal(llamadas.length, 1);
});

test('agendar_cita: el reintento falla por otra razón (sin franja): se informa ESA, que es la verdadera', async () => {
  const sinFranja = { success: false, error: 'No hay una franja del asesor que cubra ese horario para este inmueble.' };
  const { salida } = await usar(
    'agendar_cita',
    pedirCita(),
    {
      rpc: {
        agendar_cita_por_texto: (a) => (a.p_texto === '2026198' ? sinFranja : AMBIGUO),
        resolver_inmuebles_por_texto: RESUELVE,
      },
      tablas: { inmuebles: FICHAS },
    },
    {},
    [consulta('Avellaneda 1713', [filaApto(APTO_1713)])]
  );
  assert.equal(salida.error, sinFranja.error);
});

test('agendar_cita sin teléfono, cliente con «@» que YA lo escribió: se usa ese (27 nov)', async () => {
  const { salida, llamadas, bitacora } = await usar(
    'agendar_cita',
    pedirCita({ cliente_telefono: '' }),
    { rpc: { agendar_cita_por_texto: () => CITA } },
    { telefono: BSUID, historial: [new HumanMessage('Natalia, 300 000 0004'), new AIMessage('Gracias.'), new HumanMessage('el martes')] }
  );
  assert.equal(salida.success, true);
  assert.equal(llamadas[0].args.p_cliente_telefono, '3000000004');
  assert.equal((bitacora[0].entrada as { cliente_telefono: string }).cliente_telefono, '3000000004');
});

test('agendar_cita con «NO lo tenemos» y una conversación con número real: se usa el de la conversación', async () => {
  const { llamadas } = await usar(
    'agendar_cita',
    pedirCita({ cliente_telefono: 'NO lo tenemos' }),
    { rpc: { agendar_cita_por_texto: () => CITA } },
    { telefono: '+573001112233' }
  );
  assert.equal(llamadas[0].args.p_cliente_telefono, '+573001112233');
});

test('agendar_cita sin teléfono y sin que el cliente lo haya dado: se niega y no llama a la base', async () => {
  for (const contexto of [{ telefono: BSUID, historial: [new HumanMessage('Sí, el martes')] }, {}]) {
    const { salida, llamadas } = await usar('agendar_cita', pedirCita({ cliente_telefono: '' }), { rpc: {} }, contexto);
    assert.equal(salida.telefono_invalido, true);
    assert.equal(llamadas.length, 0);
  }
});

const HORARIOS = { rpc: { consultar_disponibilidad_por_texto: () => [filaApto(APTO_1713)] } };

test('horarios para un cliente con «@» que no ha dado su número: se le pide en ese mismo mensaje', async () => {
  const { salida } = await usar('verificar_horarios_disponibles', { texto: 'Avellaneda 1713' }, HORARIOS, {
    telefono: BSUID,
    historial: [new HumanMessage('Hola, me interesa el código 2026198')],
  });
  assert.equal(salida.horarios.length, 1);
  assert.match(salida.telefono_del_cliente, /pídele su número de celular/);
  // La pista se sigue leyendo con esta forma de salida.
  assert.equal(pistaDeConsulta({ nombre: 'verificar_horarios_disponibles', entrada: { texto: 'Avellaneda 1713' }, salida })?.alcance, 'inmueble');
});

test('horarios: con número real, o si ya lo escribió, la salida no cambia', async () => {
  for (const contexto of [
    { telefono: '+573001112233' },
    { telefono: BSUID, historial: [new HumanMessage('mi cel es 3001112233')] },
    {},
  ]) {
    const { salida } = await usar('verificar_horarios_disponibles', { texto: 'Avellaneda 1713' }, HORARIOS, contexto);
    assert.ok(Array.isArray(salida));
  }
});

test('sin horarios que ofrecer no se pide el teléfono ahí (el modelo aún pregunta día y hora)', async () => {
  const { salida } = await usar(
    'verificar_horarios_disponibles',
    { texto: 'Andalucía 301' },
    { rpc: { consultar_disponibilidad_por_texto: () => [filaApto(APTO_1713, 'sin_disponibilidad')] } },
    { telefono: BSUID }
  );
  assert.ok(Array.isArray(salida));
});
