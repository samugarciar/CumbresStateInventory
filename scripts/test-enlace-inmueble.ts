import test from 'node:test';
import assert from 'node:assert/strict';
import { enlaceWebDeInmueble, publicadoEnLaWeb } from '../lib/enlace-inmueble.ts';

const PLANTILLA = 'https://inmobiliaria-cumbres.com/detalle-propiedad/?{tipo}-en-{servicio}-{codigo}';

const activo = {
  arrendasoft_id: 2026248,
  estado_erp: 'disponible',
  precio: 1950000,
  precio_oferta: null,
  tipo_inmueble: 'apartamento',
  tipo_transaccion: 'arriendo',
};

test('activo en el ERP: sale el enlace con la forma que usa el sitio', () => {
  assert.equal(publicadoEnLaWeb(activo), true);
  assert.equal(
    enlaceWebDeInmueble(PLANTILLA, activo),
    'https://inmobiliaria-cumbres.com/detalle-propiedad/?Apartamento-en-Arriendo-2026248'
  );
});

test('casa en venta', () => {
  assert.equal(
    enlaceWebDeInmueble(PLANTILLA, { ...activo, arrendasoft_id: 2026041, tipo_inmueble: 'casa', tipo_transaccion: 'venta' }),
    'https://inmobiliaria-cumbres.com/detalle-propiedad/?Casa-en-Venta-2026041'
  );
});

test('ofertado a mano o empalme (el ERP lo tiene arrendado): no está publicado', () => {
  assert.equal(publicadoEnLaWeb({ ...activo, estado_erp: 'arrendado' }), false);
  assert.equal(publicadoEnLaWeb({ ...activo, estado_erp: 'inactivo' }), false);
  assert.equal(publicadoEnLaWeb({ ...activo, estado_erp: null }), false);
});

test('canon de oferta distinto al del ERP: no, la web mostraría otro precio (caso Vidanta 2025207)', () => {
  assert.equal(publicadoEnLaWeb({ ...activo, precio: 1600000, precio_oferta: 1550000 }), false);
  // Igual al del ERP no estorba (caso Mi Mundo 2024213).
  assert.equal(publicadoEnLaWeb({ ...activo, precio: 1700000, precio_oferta: 1700000 }), true);
});

test('sin código del ERP no hay publicación ni enlace', () => {
  assert.equal(publicadoEnLaWeb({ ...activo, arrendasoft_id: null }), false);
  assert.equal(enlaceWebDeInmueble(PLANTILLA, { ...activo, arrendasoft_id: null }), null);
  assert.equal(enlaceWebDeInmueble(PLANTILLA, { ...activo, arrendasoft_id: '20x6' }), null);
});

test('sin plantilla, o con una que no sirve, no hay enlace: el bot cae a la galería', () => {
  assert.equal(enlaceWebDeInmueble(null, activo), null);
  assert.equal(enlaceWebDeInmueble('  ', activo), null);
  assert.equal(enlaceWebDeInmueble('https://ejemplo.com/inmuebles/', activo), null);
  assert.equal(enlaceWebDeInmueble('http://ejemplo.com/?{codigo}', activo), null);
  assert.equal(enlaceWebDeInmueble('https://ejemplo.com/ ?{codigo}', activo), null);
});

test('el tipo va en una sola palabra: un guion de más cambiaría la forma del enlace', () => {
  const enlace = (tipo: string | null) =>
    enlaceWebDeInmueble(PLANTILLA, { ...activo, tipo_inmueble: tipo })?.split('?')[1];
  assert.equal(enlace('local comercial'), 'Localcomercial-en-Arriendo-2026248');
  assert.equal(enlace('Apartaestudio-dúplex'), 'Apartaestudioduplex-en-Arriendo-2026248');
  assert.equal(enlace(null), 'Inmueble-en-Arriendo-2026248');
  assert.equal(enlace('123'), 'Inmueble-en-Arriendo-2026248');
});

test('una plantilla con solo el código también vale', () => {
  assert.equal(enlaceWebDeInmueble('https://ejemplo.com/p/{codigo}', activo), 'https://ejemplo.com/p/2026248');
});
