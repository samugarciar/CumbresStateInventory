/**
 * Alertas de portales → agente de captaciones.
 *
 * Reemplaza el flujo de n8n «Alertas de portales»: revisa el buzón que recibe
 * los correos de «nuevos anuncios» (Mercado Libre, FincaRaíz…) y le reenvía
 * cada correo, crudo, a la plataforma. Toda la lógica (qué es un anuncio, si es
 * dueño directo, qué mensaje escribir) sigue en el repo; esto solo hace de cartero.
 *
 * Corre en Google Apps Script, DENTRO de la cuenta de Gmail que recibe las
 * alertas (script.google.com). No guarda contraseñas: usa el permiso de Gmail
 * que se le da al instalarlo y el mismo token del webhook que ya usaba n8n.
 *
 * Propiedades del script (Configuración del proyecto → Propiedades del script):
 *   CAPTACIONES_WEBHOOK_TOKEN  obligatoria  el valor de esa variable en Vercel
 *   AVISAR_A                   opcional     correo que recibe el aviso de prospectos nuevos
 *   BUSQUEDA                   opcional     filtro de Gmail, si no sirve el de abajo
 *   URL_AGENTE                 opcional     otra dirección del endpoint
 *
 * Instalación: ver LEEME.md de esta carpeta.
 */

var BUSQUEDA_POR_DEFECTO =
  'from:(mercadolibre.com OR fincaraiz.com.co OR metrocuadrado.com OR ciencuadras.com OR properati.com.co) newer_than:2d';
var URL_POR_DEFECTO = 'https://cumbres-state-inventory.vercel.app/api/agentes/captaciones/intake-email';
var BANDEJA = 'https://cumbres-state-inventory.vercel.app/captaciones';

// Apps Script corta una ejecución a los 6 minutos, y el agente puede tardar
// varios en un correo con muchos anuncios. Se deja margen y lo que no alcance
// sale en la siguiente ejecución (el activador corre cada 5 minutos).
var PRESUPUESTO_SEGUNDOS = 330;
var MINIMO_PARA_EMPEZAR_OTRO = 90;
// Un correo que falla dos veces se deja quieto y se avisa, para no reenviarlo sin fin.
var MAX_INTENTOS = 2;
// Los correos ya atendidos se recuerdan 4 días (la búsqueda solo mira 2). Una
// propiedad del script admite 9 KB: con este tope caben de sobra.
var DIAS_DE_MEMORIA = 4;
var MAX_RECORDADOS = 200;

/** Lo que corre el activador. */
function revisarAlertas() {
  var inicio = Date.now();
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('CAPTACIONES_WEBHOOK_TOKEN');
  if (!token) throw new Error('Falta la propiedad CAPTACIONES_WEBHOOK_TOKEN (Configuración del proyecto → Propiedades del script).');

  var url = props.getProperty('URL_AGENTE') || URL_POR_DEFECTO;
  var busqueda = props.getProperty('BUSQUEDA') || BUSQUEDA_POR_DEFECTO;
  var avisarA = props.getProperty('AVISAR_A');

  // Solo una ejecución a la vez: dos a la par mandarían el mismo correo dos veces.
  var candado = LockService.getScriptLock();
  if (!candado.tryLock(1000)) return;

  try {
    var memoria = leerMemoria_(props);
    var hilos = GmailApp.search(busqueda, 0, 50);
    var pendientes = [];
    hilos.forEach(function (hilo) {
      // Gmail junta en un mismo hilo las alertas con el mismo asunto: se mira cada mensaje.
      hilo.getMessages().forEach(function (mensaje) {
        var estado = memoria[mensaje.getId()];
        if (!estado || (!estado.ok && estado.intentos < MAX_INTENTOS)) pendientes.push(mensaje);
      });
    });
    // Del más viejo al más nuevo, como llegaron.
    pendientes.sort(function (a, b) { return a.getDate().getTime() - b.getDate().getTime(); });

    for (var i = 0; i < pendientes.length; i++) {
      var restante = PRESUPUESTO_SEGUNDOS - (Date.now() - inicio) / 1000;
      if (restante < MINIMO_PARA_EMPEZAR_OTRO) break;

      var mensaje = pendientes[i];
      var id = mensaje.getId();
      var previo = memoria[id] || { intentos: 0 };
      var resultado = enviarAlAgente_(mensaje, url, token, Math.floor(restante - 15));

      // Agente pausado en /agentes: no se cuenta como intento; se vuelve a probar en la próxima ejecución.
      if (resultado.pausado) break;

      memoria[id] = { ok: resultado.ok, intentos: previo.intentos + 1, t: Date.now() };
      // Se guarda después de cada correo: si la ejecución se corta, no se repite lo ya hecho.
      guardarMemoria_(props, memoria);

      if (resultado.ok && resultado.creados > 0 && avisarA) {
        avisarProspectos_(avisarA, resultado.datos);
      }
      if (!resultado.ok && memoria[id].intentos >= MAX_INTENTOS && avisarA) {
        MailApp.sendEmail(
          avisarA,
          'Captaciones: no se pudo procesar un correo de alerta',
          'Asunto del correo: ' + mensaje.getSubject() + '\nRecibido: ' + mensaje.getDate() + '\nError: ' + resultado.error +
            '\n\nSe intentó ' + MAX_INTENTOS + ' veces y no se volverá a enviar solo.'
        );
      }
    }
  } finally {
    candado.releaseLock();
  }
}

/** Manda un correo a la plataforma. Devuelve { ok, creados, datos, error }. */
function enviarAlAgente_(mensaje, url, token, timeoutSegundos) {
  try {
    var respuesta = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-webhook-token': token },
      payload: JSON.stringify({
        asunto: mensaje.getSubject(),
        html: mensaje.getBody(),
        texto: mensaje.getPlainBody(),
        from: mensaje.getFrom(),
      }),
      muteHttpExceptions: true,
      timeoutSeconds: Math.max(30, Math.min(300, timeoutSegundos)),
    });
    var codigo = respuesta.getResponseCode();
    var datos = {};
    try { datos = JSON.parse(respuesta.getContentText()); } catch (e) { datos = {}; }

    if (codigo === 409) return { ok: false, pausado: true, creados: 0, datos: datos, error: 'El agente está pausado.' };
    if (codigo >= 200 && codigo < 300 && datos.estado === 'ok') {
      return { ok: true, creados: Number(datos.creados) || 0, datos: datos };
    }
    return { ok: false, creados: 0, datos: datos, error: 'HTTP ' + codigo + ' ' + (datos.error || respuesta.getContentText().slice(0, 200)) };
  } catch (e) {
    return { ok: false, creados: 0, datos: {}, error: String(e && e.message ? e.message : e) };
  }
}

function avisarProspectos_(destinatario, d) {
  var cuerpo =
    'Entraron ' + d.creados + ' prospecto(s) nuevo(s) a la bandeja de Captaciones.\n\n' +
    'Detectados en el correo: ' + (d.anuncios_detectados || 0) + '\n' +
    'Duplicados: ' + (d.duplicados || 0) + '\n' +
    'Descartados: ' + (d.descartados || 0) + '\n' +
    'Fallidos: ' + (d.fallidos || 0) +
    (d.aviso_recorte ? '\n\nAVISO: ' + d.aviso_recorte : '') +
    '\n\nRevísalos en ' + BANDEJA;
  MailApp.sendEmail(destinatario, d.creados + ' prospecto(s) nuevo(s) en Captaciones', cuerpo);
}

// La memoria se guarda compacta: { idDelMensaje: [minuto, intentos, ok(1/0)] }.
function leerMemoria_(props) {
  var cruda = {};
  try { cruda = JSON.parse(props.getProperty('MENSAJES_ATENDIDOS') || '{}'); } catch (e) { cruda = {}; }
  var limite = Date.now() - DIAS_DE_MEMORIA * 24 * 60 * 60 * 1000;
  var memoria = {};
  Object.keys(cruda).forEach(function (id) {
    var v = cruda[id];
    if (!v || v[0] * 60000 < limite) return;
    memoria[id] = { t: v[0] * 60000, intentos: v[1], ok: v[2] === 1 };
  });
  return memoria;
}

function guardarMemoria_(props, memoria) {
  var ids = Object.keys(memoria).sort(function (a, b) { return memoria[b].t - memoria[a].t; }).slice(0, MAX_RECORDADOS);
  var cruda = {};
  ids.forEach(function (id) {
    cruda[id] = [Math.floor(memoria[id].t / 60000), memoria[id].intentos, memoria[id].ok ? 1 : 0];
  });
  props.setProperty('MENSAJES_ATENDIDOS', JSON.stringify(cruda));
}

/**
 * Se corre UNA vez a mano al instalar, antes de crear el activador: marca como
 * atendidos los correos que ya están en el buzón (n8n ya los procesó), para que
 * el primer recorrido no los mande todos otra vez.
 */
function marcarLoQueYaEsta() {
  var props = PropertiesService.getScriptProperties();
  var memoria = leerMemoria_(props);
  var n = 0;
  GmailApp.search(props.getProperty('BUSQUEDA') || BUSQUEDA_POR_DEFECTO, 0, 50).forEach(function (hilo) {
    hilo.getMessages().forEach(function (mensaje) {
      if (!memoria[mensaje.getId()]) {
        memoria[mensaje.getId()] = { ok: true, intentos: 0, t: Date.now() };
        n++;
      }
    });
  });
  guardarMemoria_(props, memoria);
  Logger.log('Marcados como ya atendidos: ' + n);
}

/** Se corre UNA vez a mano: deja el activador cada 5 minutos (y quita los que hubiera). */
function instalarActivador() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'revisarAlertas') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('revisarAlertas').timeBased().everyMinutes(5).create();
  Logger.log('Activador creado: revisarAlertas cada 5 minutos.');
}
