'use server';

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getCurrentUser } from '@/lib/auth-helpers';
import { contratosActivos, empezoHacePoco } from '@/lib/contratos-activos';
import { revalidatePath } from 'next/cache';

/**
 * Guarda un inventario nuevo y sus tareas.
 *
 * ENTREGAR (por defecto, como siempre): el inmueble se lee e inserta con la
 * sesión de quien llama, así que la RLS decide (un asesor, sus inmuebles).
 *
 * RECIBIR (9 dic 2026): el inquilino devuelve el inmueble al terminar el
 * contrato. Quien recibe casi nunca es el asesor asignado, y la RLS no le
 * deja ver ese inmueble; por eso se lee e inserta con service role, pero
 * SOLO después de comprobar aquí dos cosas: que el inmueble es de la
 * inmobiliaria de quien llama y que su contrato sigue activo en Nuby. El
 * contrato queda asociado al inventario desde el principio. Después el
 * asesor ve el inmueble por la política «Asesores ven los inmuebles de sus
 * inventarios» (migración 2026-12-09).
 *
 * ENTREGAR UN RECIÉN ARRENDADO (16 dic 2026): si el contrato ya se firmó en
 * Nuby, el inmueble está arrendado y el asesor que entrega quizá no lo ve
 * por la RLS. Llega con contratoId y sigue el mismo camino que el recibo,
 * con una condición más: ese contrato tiene que haber empezado hace poco.
 */
export async function registrarInventario(
  inmuebleId: string,
  titulo: string,
  items: any,
  opciones: { tipo?: 'entregar' | 'recibir'; contratoId?: string | null } = {}
) {
  if (!inmuebleId || !titulo || !items) {
    return { success: false, error: 'El inmueble, el título y los contenidos son obligatorios.' };
  }
  const recibir = opciones.tipo === 'recibir';
  // Por contrato de Nuby: todo recibo, y la entrega de un recién arrendado.
  const porContrato = recibir || Boolean(opciones.contratoId);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: 'Sesión de usuario no válida.' };

  let escritor = supabase;
  let contratoRecibo: string | null = null;

  if (porContrato) {
    const perfil = await getCurrentUser();
    if (!perfil?.profile || !['admin', 'asesor'].includes(perfil.profile.rol)) {
      return { success: false, error: 'No tienes permiso para registrar inventarios.' };
    }
    escritor = createAdminClient() as unknown as typeof supabase;

    const { data: inmRecibo } = await escritor
      .from('inmuebles')
      .select('arrendasoft_id, inmobiliaria_id')
      .eq('id', inmuebleId)
      .maybeSingle();
    if (!inmRecibo || inmRecibo.inmobiliaria_id !== perfil.profile.inmobiliaria_id) {
      return { success: false, error: 'Ese inmueble no es de tu inmobiliaria.' };
    }

    let contrato;
    try {
      contrato = (await contratosActivos()).find((c) => c.codigo === Number(inmRecibo.arrendasoft_id));
    } catch {
      return { success: false, error: 'No se pudo confirmar el contrato en Nuby. Intenta de nuevo en un momento.' };
    }
    if (!contrato) {
      return { success: false, error: 'Ese inmueble ya no tiene un contrato activo en Nuby.' };
    }
    if (!recibir && (contrato.contratoId !== opciones.contratoId || !empezoHacePoco(contrato.fechaInicio))) {
      return { success: false, error: 'El contrato de ese inmueble no es reciente: no se puede registrar como entrega.' };
    }
    contratoRecibo = contrato.contratoId || opciones.contratoId || null;
  }

  // 1. Obtener el inmueble para heredar de forma transparente el arrendasoft_contrato_id
  const { data: inmueble, error: inmErr } = await escritor
    .from('inmuebles')
    .select('arrendasoft_contrato_id, inmobiliaria_id, direccion')
    .eq('id', inmuebleId)
    .single();

  if (inmErr || !inmueble) {
    return { success: false, error: `Error al recuperar datos del inmueble: ${inmErr?.message || 'No encontrado'}` };
  }

  // 2. Insertar inventario con estado pendiente y contrato heredado
  const { data: nuevoInventario, error } = await escritor
    .from('inventarios')
    .insert({
      inmueble_id: inmuebleId,
      titulo,
      items,
      creado_por: user.id,
      estado: 'pendiente', // Por defecto pendiente
      arrendasoft_contrato_id: contratoRecibo || inmueble.arrendasoft_contrato_id || null,
    })
    .select('id')
    .single();

  if (error || !nuevoInventario) {
    return { success: false, error: `Error de base de datos: ${error?.message}` };
  }

  // 3. Crear tareas automáticas asociadas al inventario sin columnas de ZapSign
  try {
    const tareas = [
        {
          inmobiliaria_id: inmueble.inmobiliaria_id,
          usuario_id: user.id, // Asignado al creador del inventario (asesor/admin)
          entidad_tipo: 'inventario',
          entidad_id: nuevoInventario.id,
          evento_origen: 'inventario_creado',
          evento_titulo: titulo,
          titulo: 'Firmar inventario',
          estado: 'pendiente'
        },
        {
          inmobiliaria_id: inmueble.inmobiliaria_id,
          usuario_id: user.id,
          entidad_tipo: 'inventario',
          entidad_id: nuevoInventario.id,
          evento_origen: 'inventario_creado',
          evento_titulo: titulo,
          titulo: 'Asociar contrato al inventario',
          estado: 'pendiente'
        },
        {
          inmobiliaria_id: inmueble.inmobiliaria_id,
          usuario_id: user.id,
          entidad_tipo: 'inventario',
          entidad_id: nuevoInventario.id,
          evento_origen: 'inventario_creado',
          evento_titulo: titulo,
          titulo: 'Firmar contrato',
          estado: 'pendiente'
        }
    ];
    // Si el contrato ya viene de Nuby (recibo o recién arrendado) no se firma
    // ni se asocia uno nuevo: solo queda la tarea de firmar el inventario.
    const { error: taskErr } = await supabase
      .from('tareas')
      .insert(porContrato ? tareas.filter((t) => t.titulo === 'Firmar inventario') : tareas);

    if (taskErr) {
      console.error('[Biometrics] Error crítico al insertar tareas del inventario:', taskErr.message);
    }
  } catch (err: any) {
    console.error('[Biometrics] Excepción crítica al insertar tareas:', err);
  }

  revalidatePath('/inventarios');
  revalidatePath('/dashboard');
  return { success: true, message: 'El inventario ha sido guardado y las tareas asociadas han sido creadas.' };
}

export async function proponerAsociacionContrato(inventarioId: string, contratoId: string) {
  if (!inventarioId || !contratoId) {
    return { success: false, error: 'Inventario o Contrato ID inválido.' };
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: 'No autorizado.' };

  const { data: inventario, error: invErr } = await supabase
    .from('inventarios')
    .select('titulo, inmuebles(inmobiliaria_id)')
    .eq('id', inventarioId)
    .single();

  if (invErr || !inventario) {
    return { success: false, error: 'Inventario no encontrado.' };
  }

  const inmobiliariaId = Array.isArray(inventario.inmuebles) 
    ? inventario.inmuebles[0].inmobiliaria_id 
    : (inventario.inmuebles as any).inmobiliaria_id;

  const { error: updateErr } = await supabase
    .from('inventarios')
    .update({ contrato_id_propuesto: contratoId })
    .eq('id', inventarioId);

  if (updateErr) {
    return { success: false, error: 'No se pudo guardar la propuesta de contrato.' };
  }

  const { error: taskErr } = await supabase
    .from('tareas')
    .insert([{
      inmobiliaria_id: inmobiliariaId,
      usuario_id: null, // Asignado a todo admin
      entidad_tipo: 'inventario',
      entidad_id: inventarioId,
      evento_origen: 'asociacion_contrato',
      evento_titulo: inventario.titulo,
      titulo: 'Aceptar asociacion inventario',
      estado: 'pendiente'
    }]);

  if (taskErr) {
    await supabase.from('inventarios').update({ contrato_id_propuesto: null }).eq('id', inventarioId);
    return { success: false, error: 'No se pudo crear la tarea de revisión.' };
  }

  revalidatePath('/inventarios');
  revalidatePath('/dashboard');
  revalidatePath('/tareas');
  return { success: true };
}

export async function resolverAsociacionContrato(tareaId: string, inventarioId: string, propuestoId: string, aprobado: boolean) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: 'No autorizado.' };

  if (aprobado) {
    const { error: invErr } = await supabase
      .from('inventarios')
      .update({ 
        arrendasoft_contrato_id: propuestoId,
        contrato_id_propuesto: null 
      })
      .eq('id', inventarioId);

    if (invErr) return { success: false, error: 'Error al actualizar inventario.' };

    await supabase.from('tareas').update({ 
      estado: 'completada', 
      completada_at: new Date().toISOString(),
      completada_por: user.id
    }).eq('id', tareaId);

    // También marcar como completada la tarea original "Asociar contrato al inventario"
    // que se creó al registrar el inventario (evento_origen: 'inventario_creado')
    await supabase.from('tareas').update({
      estado: 'completada',
      completada_at: new Date().toISOString(),
      completada_por: user.id
    })
      .eq('entidad_tipo', 'inventario')
      .eq('entidad_id', inventarioId)
      .eq('titulo', 'Asociar contrato al inventario')
      .eq('estado', 'pendiente');

  } else {
    const { error: invErr } = await supabase
      .from('inventarios')
      .update({ contrato_id_propuesto: null })
      .eq('id', inventarioId);
    
    if (invErr) return { success: false, error: 'Error al actualizar inventario.' };

    await supabase.from('tareas').update({ 
      estado: 'completada', 
      completada_at: new Date().toISOString(),
      completada_por: user.id
    }).eq('id', tareaId);
  }

  revalidatePath('/inventarios');
  revalidatePath('/dashboard');
  revalidatePath('/tareas');
  return { success: true };
}
