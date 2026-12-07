import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';

/**
 * El usuario de la sesión y su perfil.
 *
 * Con `cache`, una sola consulta por petición: el layout del panel y la
 * página lo piden los dos, y antes eran dos idas a Supabase Auth y dos a
 * `usuarios` en cada pantalla. Fuera de un render (server actions) no hay
 * caché y se comporta como antes.
 */
export const getCurrentUser = cache(async function getCurrentUser() {
  const supabase = await createClient();
  
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  // Obtener perfil y datos de inmobiliaria
  const { data: profile, error } = await supabase
    .from('usuarios')
    .select(`
      id,
      nombre_completo,
      email,
      rol,
      activo,
      inmobiliaria_id,
      inmobiliarias (
        id,
        nombre,
        nit
      )
    `)
    .eq('id', user.id)
    .single();

  // Un asesor desactivado ya no ve su perfil (get_my_inmobiliaria() le devuelve
  // NULL); el chequeo explícito cubre igual el caso. El layout cierra la sesión.
  if (error || !profile || profile.activo === false) {
    return {
      auth: user,
      profile: null,
      inmobiliaria: null,
    };
  }

  // Aplanar el resultado de la inmobiliaria
  const { inmobiliarias, ...profileData } = profile as any;

  return {
    auth: user,
    profile: profileData,
    inmobiliaria: inmobiliarias,
  };
});
