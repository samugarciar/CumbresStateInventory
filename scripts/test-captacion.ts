// node --test scripts/test-captacion.ts
// «Subir inmueble» sin n8n: la ficha, los textos y la creación en Nuby.
// Todos los datos son inventados.

import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretarPrecio, leerCamposCaptacion, PRECIO_MINIMO, textoFicha, textoPublicacion } from '../lib/captacion/ficha.ts';
import { construirPayloadNuby, crearPropiedadEnNuby, direccionParaNuby } from '../lib/captacion/nuby-crear.ts';

const FOTO = (n: number) => `https://ejemplo.supabase.co/storage/v1/object/public/captaciones/foto-${n}.jpg`;

/** El formulario tal como llega al servidor (los checkboxes marcados valen «on»). */
const FORMULARIO: Record<string, string> = {
  'Titulo Captacion': 'Apartamento con balcón en Niquía',
  Direccion: 'Calle 99 #12-34',
  'Tipo Operacion': 'arriendo',
  Municipio: 'Bello',
  Barrio_id: '62',
  Barrio: 'Niquia',
  Estrato: '3',
  Unidad: 'Torres del Ejemplo',
  'Unidad Cerrada': 'Si',
  Apartamento: '502 T1',
  'Precio(COP)': '1650000',
  Asesor_id: '15',
  Asesor: 'Sebastian',
  'num de habitaciones': '3',
  'num de baños': '2',
  'num de closet': '3',
  Area: '62',
  Cocina: 'Integral',
  Parqueadero: 'No',
  Sala: 'on',
  Balcon: 'on',
  'Instalación de gas': 'on',
  Piscina: 'on',
  'Otra Zona común': 'Turco',
  'Nombre prop': 'Ana María Pérez Gómez',
  'Num Prop': '300 000 0000',
  'Email prop': 'propietaria@ejemplo.com',
  'Comision(portero)': 'n/a',
  Observaciones: '',
  Fotos_URLs: JSON.stringify([FOTO(1), FOTO(2)]),
  Fotos_size_bytes: '123456',
};

const campos = (cambios: Record<string, string> = {}) => {
  const f = { ...FORMULARIO, ...cambios };
  return leerCamposCaptacion((llave) => f[llave]);
};

test('la ficha se lee igual del formulario que del registro guardado', () => {
  const c = campos();
  assert.equal(c.titulo, 'Apartamento con balcón en Niquía');
  assert.equal(c.barrioId, 62);
  assert.equal(c.asesorId, 15);
  assert.equal(c.estrato, 3);
  assert.equal(c.precio, 1650000);
  assert.equal(c.comodidades['Sala'], true);
  assert.equal(c.comodidades['Unidad Cerrada'], true);
  assert.equal(c.comodidades['Gimnasio'], false);
  assert.equal(c.observaciones, 'n/a');
  assert.deepEqual(c.fotos, [FOTO(1), FOTO(2)]);
});

test('el precio escrito con puntos de miles se lee completo', () => {
  assert.equal(interpretarPrecio('1850000'), 1850000);
  assert.equal(interpretarPrecio('1850.000'), 1850000);
  assert.equal(interpretarPrecio('1.850.000'), 1850000);
  assert.equal(interpretarPrecio('$ 1,850,000'), 1850000);
  assert.equal(interpretarPrecio('1850000.50'), 1850000.5);
  assert.ok(Number.isNaN(interpretarPrecio('')));
  assert.ok(Number.isNaN(interpretarPrecio('un millón')));
  // «1.850» queda en 1850: por debajo del mínimo, el formulario lo devuelve.
  assert.ok(interpretarPrecio('1.850') < PRECIO_MINIMO);
});

test('a Nuby llega el precio completo aunque se haya escrito con punto', () => {
  const c = leerCamposCaptacion((k) => ({ ...FORMULARIO, 'Precio(COP)': '1850.000' } as Record<string, unknown>)[k]);
  assert.equal(c.precio, 1850000);
  assert.equal(construirPayloadNuby(c).Propiedad.valor_arriendo, 1850000);
  assert.match(textoPublicacion(c), /Precio: \$ 1\.850\.000/);
});

test('un sí/no como nombre de unidad se descarta', () => {
  assert.equal(campos({ Unidad: 'Si' }).unidad, 'n/a');
  assert.equal(campos({ Unidad: '' }).unidad, 'n/a');
});

test('las fotos aceptan un arreglo y descartan lo que no es una dirección', () => {
  const c = leerCamposCaptacion((llave) => (llave === 'Fotos_URLs' ? [FOTO(1), 'javascript:alert(1)', 7] : undefined));
  assert.deepEqual(c.fotos, [FOTO(1)]);
  assert.deepEqual(campos({ Fotos_URLs: 'no es json' }).fotos, []);
});

test('dirección para Nuby: dirección + unidad + apartamento, en mayúsculas', () => {
  assert.equal(direccionParaNuby(campos()), 'CALLE 99 #12-34 TORRES DEL EJEMPLO APTO 502 T1');
  assert.equal(direccionParaNuby(campos({ Unidad: 'n/a', Apartamento: '' })), 'CALLE 99 #12-34');
});

test('payload de Nuby: propiedad, propietario, características y fotos', () => {
  const p = construirPayloadNuby(campos());
  assert.deepEqual(p.Propiedad, {
    txtTitulo: 'Apartamento con balcón en Niquía',
    tipo_id: 1247,
    propiedad_tipo: 'arriendo',
    municipio_id: 19,
    direccion: 'CALLE 99 #12-34 TORRES DEL EJEMPLO APTO 502 T1',
    estrato: 1257,
    urbanizacion: 'Torres del Ejemplo',
    propiedad_area: 62,
    observaciones: 'n/a',
    barrio_id: 62,
    asesor_id: 15,
    valor_arriendo: 1650000,
  });
  assert.equal(p.Propietarios.length, 1);
  assert.equal(p.Propietarios[0].documento, 'SD3000000000');
  assert.equal(p.Propietarios[0].nombre1, 'Ana');
  assert.equal(p.Propietarios[0].apellido1, 'María Pérez Gómez');
  assert.equal(p.Propietarios[0].municipio_id, 19);
  assert.equal(p.Propietarios[0].email, 'propietaria@ejemplo.com');
  // 1 habitaciones, 2 baños, 31 closets, 10 gas, 36 sala, 22 balcón.
  assert.deepEqual(p.Caracteristicas, { '1': '3', '2': '2', '31': '3', '10': '1', '36': '1', '22': '1' });
  assert.deepEqual(p.Fotos, [
    { url: FOTO(1), nombre: 'foto-1.jpg' },
    { url: FOTO(2), nombre: 'foto-2.jpg' },
  ]);
});

test('venta y «venta y arriendo» ponen el precio donde toca', () => {
  const venta = construirPayloadNuby(campos({ 'Tipo Operacion': 'venta' })).Propiedad;
  assert.equal(venta.propiedad_tipo, 'venta');
  assert.equal(venta.valor_venta, 1650000);
  assert.equal(venta.valor_arriendo, undefined);

  const ambas = construirPayloadNuby(campos({ 'Tipo Operacion': 'venta y arriendo' })).Propiedad;
  assert.equal(ambas.propiedad_tipo, 'venta y arriendo');
  assert.equal(ambas.valor_venta, 1650000);
  assert.equal(ambas.valor_arriendo, 1650000);
});

test('a Nuby no se le mandan más de 25 fotos', () => {
  const muchas = JSON.stringify(Array.from({ length: 40 }, (_, i) => FOTO(i)));
  assert.equal(construirPayloadNuby(campos({ Fotos_URLs: muchas })).Fotos?.length, 25);
});

test('texto para publicar: sin unidad ni propietario, con el código de Nuby', () => {
  const t = textoPublicacion(campos(), 2026999);
  assert.match(t, /^🏡 Apartamento con balcón en Niquía/);
  assert.match(t, /📍 Niquia \(Código: 2026999\)/);
  assert.match(t, /💰 Precio: \$ 1\.650\.000/);
  assert.match(t, /• Habitaciones: 3/);
  assert.match(t, /• Sala\n/);
  assert.match(t, /• Turco/);
  assert.doesNotMatch(t, /Torres del Ejemplo/);
  assert.doesNotMatch(t, /Ana María|300 000/);
  assert.doesNotMatch(t, /Parqueadero|Gimnasio|Observaciones/);
});

test('texto para publicar: sin código cuando Nuby no lo creó', () => {
  assert.match(textoPublicacion(campos(), null), /📍 Niquia\n/);
});

test('ficha interna: propietario, dirección completa y condiciones', () => {
  const t = textoFicha(campos());
  assert.match(t, /^PROP: Ana María Pérez Gómez - 300 000 0000\nDIRECCIÓN: Calle 99 #12-34\nBARRIO: Niquia\nUNIDAD: Torres del Ejemplo\nAPARTAMENTO: 502 T1/);
  assert.match(t, /• Unidad: Torres del Ejemplo/);
  assert.match(t, /Precio: \$ 1\.650\.000 \| Asesor: Sebastian \| Comisión: n\/a$/);
});

// --- Creación en Nuby (con un fetch de mentira) ---

type Respuesta = { status: number; cuerpo: unknown } | Error;

function fetchSimulado(respuestas: Respuesta[]) {
  const llamadas: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    llamadas.push({ url: String(url), init: init || {} });
    const r = respuestas[Math.min(llamadas.length - 1, respuestas.length - 1)];
    if (r instanceof Error) throw r;
    const cuerpo = typeof r.cuerpo === 'string' ? r.cuerpo : JSON.stringify(r.cuerpo);
    return new Response(cuerpo, { status: r.status });
  }) as typeof fetch;
  return { fetchFn, llamadas };
}

const opciones = (fetchFn: typeof fetch) => ({ instancia: 'ejemplo.nuby.one', token: 'token-de-prueba', fetchFn, pausaMs: 0 });

test('Nuby crea la propiedad: se devuelve el código', async () => {
  const { fetchFn, llamadas } = fetchSimulado([
    { status: 201, cuerpo: { error: false, type: 'success', msg: 'ok', propiedad_id: 2026999, warnings: [] } },
  ]);
  const r = await crearPropiedadEnNuby(construirPayloadNuby(campos()), opciones(fetchFn));
  assert.deepEqual(r, { ok: true, codigo: 2026999, advertencias: [] });
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].url, 'https://ejemplo.nuby.one/service/v2/public/properties');
  assert.equal((llamadas[0].init.headers as Record<string, string>).Authorization, 'Bearer token-de-prueba');
  assert.equal(JSON.parse(String(llamadas[0].init.body)).Propiedad.municipio_id, 19);
});

test('Nuby crea con advertencias: se conservan', async () => {
  const { fetchFn } = fetchSimulado([
    { status: 201, cuerpo: { type: 'warning', propiedad_id: 2027000, warnings: ['Fotos: Foto #0: No se pudo obtener el contenido de la imagen'] } },
  ]);
  const r = await crearPropiedadEnNuby(construirPayloadNuby(campos()), opciones(fetchFn));
  assert.equal(r.ok, true);
  assert.deepEqual(r.ok && r.advertencias, ['Fotos: Foto #0: No se pudo obtener el contenido de la imagen']);
});

test('dirección repetida (422): no se reintenta y queda marcada como duplicada', async () => {
  const { fetchFn, llamadas } = fetchSimulado([
    { status: 422, cuerpo: { error: true, msg: 'Ya existe una propiedad con la misma dirección en el municipio.' } },
  ]);
  const r = await crearPropiedadEnNuby(construirPayloadNuby(campos()), opciones(fetchFn));
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.duplicada, true);
  assert.match(!r.ok ? r.error : '', /422.*misma dirección/);
  assert.equal(llamadas.length, 1);
});

test('otra regla de negocio (422): falla sin marcarse como duplicada', async () => {
  const { fetchFn } = fetchSimulado([{ status: 422, cuerpo: { error: true, msg: 'El barrio_id no pertenece al municipio_id enviado.' } }]);
  const r = await crearPropiedadEnNuby(construirPayloadNuby(campos()), opciones(fetchFn));
  assert.equal(!r.ok && r.duplicada, false);
});

test('el WAF rechaza (415) y luego pasa: se reintenta', async () => {
  const { fetchFn, llamadas } = fetchSimulado([
    { status: 415, cuerpo: '<html>Unsupported Media Type</html>' },
    { status: 201, cuerpo: { propiedad_id: 2027001, warnings: [] } },
  ]);
  const r = await crearPropiedadEnNuby(construirPayloadNuby(campos()), opciones(fetchFn));
  assert.equal(r.ok && r.codigo, 2027001);
  assert.equal(llamadas.length, 2);
});

test('el WAF rechaza siempre: se rinde al tercer intento', async () => {
  const { fetchFn, llamadas } = fetchSimulado([{ status: 503, cuerpo: 'Service Unavailable' }]);
  const r = await crearPropiedadEnNuby(construirPayloadNuby(campos()), opciones(fetchFn));
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.error : '', /503/);
  assert.equal(llamadas.length, 3);
});

test('un 500 no se reintenta: no se sabe si alcanzó a crearse', async () => {
  const { fetchFn, llamadas } = fetchSimulado([{ status: 500, cuerpo: { error: true, msg: 'Error interno' } }]);
  const r = await crearPropiedadEnNuby(construirPayloadNuby(campos()), opciones(fetchFn));
  assert.equal(r.ok, false);
  assert.equal(llamadas.length, 1);
});

test('si Nuby no responde a tiempo, se avisa que puede haber quedado creado', async () => {
  const agotado = new Error('The operation was aborted due to timeout');
  agotado.name = 'TimeoutError';
  const { fetchFn, llamadas } = fetchSimulado([agotado]);
  const r = await crearPropiedadEnNuby(construirPayloadNuby(campos()), { ...opciones(fetchFn), timeoutMs: 5000 });
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.error : '', /más de 5 segundos.*revísalo en Nuby antes de reintentar/);
  assert.equal(llamadas.length, 1);
});

test('sin token no se llama a Nuby', async () => {
  const { fetchFn, llamadas } = fetchSimulado([{ status: 201, cuerpo: { propiedad_id: 1 } }]);
  const r = await crearPropiedadEnNuby(construirPayloadNuby(campos()), { ...opciones(fetchFn), token: '' });
  assert.equal(r.ok, false);
  assert.equal(llamadas.length, 0);
});
