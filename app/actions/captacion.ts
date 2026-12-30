'use server';

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { revalidatePath } from 'next/cache';
import { ASESOR_IDS_VALIDOS } from '@/lib/captacion/asesores';
import { leerCamposCaptacion, PRECIO_MINIMO, type CamposCaptacion } from '@/lib/captacion/ficha';
import { construirPayloadNuby, crearPropiedadEnNuby, type ResultadoNuby } from '@/lib/captacion/nuby-crear';
import { getNubyConfig, obtenerTokenJWT } from '@/lib/nuby';

const MENSAJE_PRECIO_INCOMPLETO =
  'El precio parece incompleto. Escríbelo completo, en pesos y sin puntos: por ejemplo 1850000.';

export interface ResultadoCaptacion {
  success: boolean;
  message: string;
  /** El registro quedó guardado, pero algo necesita revisión (p. ej. Nuby no lo aceptó). */
  advertencia?: boolean;
  error?: string;
}

/** Lo que se guarda en `webhook_logs.payload._nuby` después de cada intento. */
export interface EstadoNuby {
  codigo: number | null;
  error: string | null;
  duplicada: boolean;
  advertencias: string[];
  intentos: number;
  ultimo_intento: string;
}

/** Solo se le pasan a Nuby fotos de nuestro propio bucket: Nuby las descarga por su dirección. */
function soloFotosPropias(urls: string[]): string[] {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  if (!base) return urls;
  const prefijo = `${base}/storage/v1/object/public/captaciones/`;
  return urls.filter((u) => u.startsWith(prefijo));
}

async function crearEnNuby(campos: CamposCaptacion): Promise<ResultadoNuby> {
  try {
    const config = getNubyConfig();
    const token = await obtenerTokenJWT(config);
    return await crearPropiedadEnNuby(construirPayloadNuby(campos), { instancia: config.instancia, token });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error('[Captación] Falló la creación en Nuby:', error);
    return { ok: false, duplicada: false, error };
  }
}

/**
 * Deja en el registro lo que respondió Nuby. `webhook_logs` no tiene política
 * de UPDATE para los usuarios (por eso los registros viejos se quedaron en
 * «enviando»), así que se escribe con la llave de servicio, siempre sobre una
 * fila que ya se validó que le pertenece a quien llama.
 */
async function guardarResultadoNuby(
  logId: string,
  payload: Record<string, unknown>,
  resultado: ResultadoNuby
): Promise<void> {
  const previo = payload._nuby as Partial<EstadoNuby> | undefined;
  const estadoNuby: EstadoNuby = {
    codigo: resultado.ok ? resultado.codigo : null,
    error: resultado.ok ? null : resultado.error,
    duplicada: resultado.ok ? false : resultado.duplicada,
    advertencias: resultado.ok ? resultado.advertencias : [],
    intentos: (Number(previo?.intentos) || 0) + 1,
    ultimo_intento: new Date().toISOString(),
  };

  const { error } = await createAdminClient()
    .from('webhook_logs')
    .update({
      estado: resultado.ok ? 'exito' : 'fallido',
      error_detalles: resultado.ok ? null : resultado.error,
      payload: { ...payload, _nuby: estadoNuby },
    })
    .eq('id', logId);

  if (error) console.error('[Captación] No se pudo guardar el resultado de Nuby:', error.message);
}

/**
 * Registra un inmueble captado («Subir inmueble»): guarda la ficha y las fotos
 * en la plataforma y crea el inmueble en Nuby. Si Nuby falla, el registro no se
 * pierde: queda en el historial con el motivo y administración puede reintentar.
 */
export async function registrarCaptacion(
  prevState: ResultadoCaptacion | null,
  formData: FormData
): Promise<ResultadoCaptacion> {
  const supabase = await createClient();

  // 1. Validar sesión de usuario
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, message: 'Sesión no válida. Por favor, inicia sesión de nuevo.' };
  }

  // 2. Obtener perfil e inmobiliaria
  const { data: profile, error: profileErr } = await supabase
    .from('usuarios')
    .select('inmobiliaria_id, nombre_completo, rol, activo')
    .eq('id', user.id)
    .single();

  if (profileErr || !profile) {
    return { success: false, message: 'No se pudo verificar el perfil del usuario.' };
  }

  // Solo el equipo que capta: admin o asesor ACTIVO. Un usuario desactivado
  // o el rol revisor (la cuenta de Meta) no registran inmuebles.
  if (!profile.activo || (profile.rol !== 'admin' && profile.rol !== 'asesor')) {
    return { success: false, message: 'Tu usuario no puede registrar captaciones.' };
  }

  // 3. Leer y validar los campos
  const campos = leerCamposCaptacion((llave) => formData.get(llave));

  if (
    !campos.titulo || !campos.direccion || !campos.barrio || !campos.precioTexto || !campos.asesor ||
    !campos.tipoOperacion || !campos.emailProp || campos.estrato === null || !campos.municipio ||
    campos.barrioId === null || campos.asesorId === null
  ) {
    return { success: false, message: 'Por favor, completa todos los campos requeridos.' };
  }

  if (isNaN(campos.precio) || campos.precio <= 0) {
    return { success: false, message: 'El precio debe ser un número positivo válido.' };
  }
  if (campos.precio < PRECIO_MINIMO) {
    return { success: false, message: MENSAJE_PRECIO_INCOMPLETO };
  }

  const tiposOperacionValidos = ['arriendo', 'venta', 'venta y arriendo'];
  if (!tiposOperacionValidos.includes(campos.tipoOperacion)) {
    return { success: false, message: 'El tipo de operación seleccionado no es válido.' };
  }

  const municipiosValidos = ['Medellin', 'Bello', 'Sabaneta', 'Envigado'];
  if (!municipiosValidos.includes(campos.municipio)) {
    return { success: false, message: 'El municipio seleccionado no es válido.' };
  }

  if (campos.estrato < 1 || campos.estrato > 6) {
    return { success: false, message: 'El estrato debe ser un número entre 1 y 6.' };
  }

  if (campos.barrioId <= 0) {
    return { success: false, message: 'El barrio seleccionado no es válido.' };
  }

  if (!ASESOR_IDS_VALIDOS.has(campos.asesorId)) {
    return { success: false, message: 'El asesor seleccionado no es válido.' };
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(campos.emailProp)) {
    return { success: false, message: 'El email del propietario no tiene un formato válido.' };
  }

  // 4. Fotos: llegan como URLs (el navegador las sube directo a Supabase
  // Storage), no como binarios. Así el body del Server Action es pequeño y no
  // choca con el tope de ~4.5 MB de Vercel para funciones serverless.
  campos.fotos = soloFotosPropias(campos.fotos);
  if (campos.fotos.length === 0) {
    return { success: false, message: 'No se recibió ninguna foto. Vuelve a intentarlo.' };
  }

  // 5. Guardar la ficha completa (todo menos binarios) en el registro
  const payloadJson: Record<string, unknown> = {};
  formData.forEach((value, key) => {
    if (key !== 'Fotos' && typeof value === 'string') payloadJson[key] = value;
  });
  payloadJson['Fotos_URLs'] = JSON.stringify(campos.fotos);

  const totalSizeBytes = Number(formData.get('Fotos_size_bytes')) || 0;

  const { data: logRecord, error: logInsertError } = await supabase
    .from('webhook_logs')
    .insert({
      inmobiliaria_id: profile.inmobiliaria_id,
      usuario_id: user.id,
      titulo_captacion: campos.titulo,
      asesor_nombre: campos.asesor,
      precio: campos.precio,
      estado: 'enviando',
      payload: payloadJson,
      files_count: campos.fotos.length,
      files_size_bytes: totalSizeBytes
    })
    .select('id')
    .single();

  if (logInsertError || !logRecord) {
    console.error('Error al guardar el registro de captación:', logInsertError);
    return { success: false, message: 'No se pudo guardar el registro. Vuelve a intentarlo.' };
  }

  const logId = logRecord.id as string;

  // 6. Crear el inmueble en Nuby y dejar constancia de lo que respondió
  const resultado = await crearEnNuby(campos);
  await guardarResultadoNuby(logId, payloadJson, resultado);

  // 7. Tareas para administración. Se crean siempre: el registro ya existe en
  // la plataforma aunque Nuby haya fallado (ahí «Subir a ERP» es justo lo pendiente).
  const { error: tareasError } = await supabase
    .from('tareas')
    .insert(['Subir a marketplace', 'Subir a ERP'].map((titulo) => ({
      inmobiliaria_id: profile.inmobiliaria_id,
      usuario_id: user.id,
      entidad_tipo: 'captacion',
      entidad_id: logId,
      evento_origen: 'captacion_creada',
      evento_titulo: campos.direccion || campos.titulo,
      titulo,
      estado: 'pendiente'
    })));
  if (tareasError) console.error('Error al crear las tareas de la captación:', tareasError.message);

  revalidatePath('/inmuebles');

  if (resultado.ok) {
    return { success: true, message: `Inmueble registrado. Quedó creado en Nuby con el código ${resultado.codigo}.` };
  }

  if (resultado.duplicada) {
    return {
      success: true,
      advertencia: true,
      message: 'Tu registro quedó guardado con sus fotos, pero Nuby ya tiene un inmueble con esa misma dirección y no creó otro. No lo vuelvas a enviar: administración lo revisa.',
      error: resultado.error,
    };
  }

  return {
    success: true,
    advertencia: true,
    message: 'Tu registro quedó guardado con sus fotos, pero no se pudo crear en Nuby. No lo vuelvas a enviar: administración ya lo ve en el historial y lo reintenta.',
    error: resultado.error,
  };
}

/**
 * Vuelve a intentar la creación en Nuby de un registro que no subió. Solo
 * administración. Nuby rechaza una dirección repetida en el mismo municipio,
 * así que reintentar algo que sí se había creado no lo duplica.
 */
export async function reintentarCaptacionEnNuby(logId: string): Promise<ResultadoCaptacion> {
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, message: 'Sesión no válida. Por favor, inicia sesión de nuevo.' };
  }

  const { data: profile } = await supabase
    .from('usuarios')
    .select('inmobiliaria_id, rol, activo')
    .eq('id', user.id)
    .single();

  if (!profile || !profile.activo || profile.rol !== 'admin') {
    return { success: false, message: 'Solo administración puede reintentar la subida a Nuby.' };
  }

  // Se lee con la sesión del usuario: la política de la tabla ya limita a su inmobiliaria.
  const { data: registro } = await supabase
    .from('webhook_logs')
    .select('id, payload')
    .eq('id', logId)
    .eq('inmobiliaria_id', profile.inmobiliaria_id)
    .maybeSingle();

  if (!registro) {
    return { success: false, message: 'No se encontró ese registro.' };
  }

  const payload = (registro.payload || {}) as Record<string, unknown>;
  const previo = payload._nuby as Partial<EstadoNuby> | undefined;
  if (previo?.codigo) {
    return { success: true, message: `Este inmueble ya está en Nuby con el código ${previo.codigo}.` };
  }

  const campos = leerCamposCaptacion((llave) => payload[llave]);
  campos.fotos = soloFotosPropias(campos.fotos);
  // Un registro viejo puede traer un asesor que ya no está: Nuby asigna entonces el usuario de la integración.
  if (campos.asesorId !== null && !ASESOR_IDS_VALIDOS.has(campos.asesorId)) campos.asesorId = null;

  if (!campos.titulo || !campos.direccion) {
    return { success: false, message: 'Al registro le faltan datos (título o dirección) y no se puede enviar a Nuby.' };
  }
  if (!(campos.precio >= PRECIO_MINIMO)) {
    return {
      success: false,
      message: `El precio guardado («${campos.precioTexto}») parece incompleto. Créalo a mano en Nuby con el precio correcto.`,
    };
  }

  const resultado = await crearEnNuby(campos);
  await guardarResultadoNuby(logId, payload, resultado);
  revalidatePath('/inmuebles');

  if (resultado.ok) {
    return { success: true, message: `Creado en Nuby con el código ${resultado.codigo}.` };
  }
  return {
    success: false,
    message: resultado.duplicada
      ? 'Nuby ya tiene un inmueble con esa misma dirección; no creó otro.'
      : `Nuby no lo aceptó. ${resultado.error}`,
    error: resultado.error,
  };
}
