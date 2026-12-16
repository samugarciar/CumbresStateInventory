import { getCurrentUser } from '@/lib/auth-helpers';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { contratosActivos, empezoHacePoco, DIAS_ENTREGA_RECIENTE, type ContratoActivo } from '@/lib/contratos-activos';
import { fotosDeInmueble } from '@/lib/fotos';
import type { ContratoDelInmueble, ContratoSinInmueble, InmuebleElegible } from './SelectorInmueble';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import FormRegisterInventario from './FormRegisterInventario';
import InventarioActions from './InventarioActions';
import { 
  ClipboardList, 
  Plus, 
  ArrowLeft, 
  Building2, 
  User, 
  Calendar, 
  Printer, 
  Eye,
  FileText
} from 'lucide-react';

interface InventariosPageProps {
  searchParams: Promise<{
    action?: string;
    inmuebleId?: string;
    tipo?: string;
  }>;
}

/**
 * Solo la primera foto del inmueble, ya reparada (ver lib/fotos.ts). Al
 * recibir la lista trae cientos de contratos: mandar la galería completa de
 * cada uno engorda la página y, con varias fotos por tarjeta, tumbaba Safari
 * en el iPhone («Ocurrió un problema varias veces», 9 dic 2026).
 */
function portada(imagenes: unknown): string | null {
  return fotosDeInmueble(imagenes)[0] ?? null;
}

function contratoDe(c: ContratoActivo): ContratoDelInmueble {
  return { id: c.contratoId, numero: c.numero, inquilino: c.inquilino, propietario: c.propietario, fechaInicio: c.fechaInicio, fechaFin: c.fechaFin };
}

/**
 * Contratos activos cuyo inmueble todavía no está en la plataforma: Nuby
 * crea el inmueble y el contrato al tiempo, y la sincronización lo trae en
 * su próxima vuelta. Se muestran para que el asesor sepa que existe y por
 * qué aún no lo puede elegir (16 dic 2026).
 */
function sinInmueble(contratos: ContratoActivo[], codigosEnBase: Set<number>): ContratoSinInmueble[] {
  return contratos
    .filter((c) => !codigosEnBase.has(c.codigo))
    .map((c) => ({ codigo: c.codigo, numero: c.numero, direccion: c.direccion }));
}

export default async function InventariosPage({ searchParams }: InventariosPageProps) {
  const user = await getCurrentUser();
  if (!user || !user.profile) {
    redirect('/login');
  }
  // La cuenta del revisor de Meta solo entra a /whatsapp.
  if (user.profile.rol === 'revisor') redirect('/whatsapp');

  const { profile } = user;
  const isAdmin = profile.rol === 'admin';
  const supabase = await createClient();

  const resolvedParams = await searchParams;
  const isNewAction = resolvedParams.action === 'new';

  // 1. Vista de Creación de un Nuevo Inventario
  if (isNewAction) {
    // ENTREGAR (por defecto): un inmueble disponible que se va a arrendar.
    // RECIBIR: el inquilino lo devuelve al terminar el contrato; se elige
    // entre los contratos activos de Nuby.
    const tipo: 'entregar' | 'recibir' = resolvedParams.tipo === 'recibir' ? 'recibir' : 'entregar';
    let inmuebles: InmuebleElegible[] = [];
    let errorContratos: string | null = null;
    let pendientes: ContratoSinInmueble[] = [];

    if (tipo === 'entregar') {
      let queryInm = supabase
        .from('inmuebles')
        .select('id, titulo, direccion, unidad, arrendasoft_id, estado, imagenes')
        .eq('inmobiliaria_id', profile.inmobiliaria_id)
        .neq('estado', 'inactivo');

      if (!isAdmin) {
        queryInm = queryInm.or(`asesor_id_override.eq.${profile.id},and(asesor_id_override.is.null,asesor_id.eq.${profile.id})`);
      }

      // Del código más reciente al más antiguo: es el orden del selector.
      const { data } = await queryInm.order('arrendasoft_id', { ascending: false, nullsFirst: false });
      inmuebles = (data || []).map(({ imagenes, ...inm }) => ({ ...inm, foto: portada(imagenes) }) as InmuebleElegible);

      // También los RECIÉN ARRENDADOS que aún no tienen acta de entrega: el
      // contrato se firma en Nuby antes de entregar, y desde ese momento el
      // inmueble queda arrendado y sale de los disponibles. Como al recibir,
      // quien entrega no siempre es el asesor asignado: se leen con service
      // role filtrados a la inmobiliaria, y registrarInventario vuelve a
      // comprobar el contrato al guardar. Si Nuby no responde, la lista de
      // disponibles sigue sirviendo.
      try {
        const recientes = (await contratosActivos()).filter((c) => empezoHacePoco(c.fechaInicio));
        if (recientes.length) {
          const admin = createAdminClient();
          const { data: arrendados, error } = await admin
            .from('inmuebles')
            .select('id, titulo, direccion, unidad, arrendasoft_id, estado, imagenes')
            .eq('inmobiliaria_id', profile.inmobiliaria_id)
            .neq('estado', 'inactivo')
            .in('arrendasoft_id', recientes.map((c) => c.codigo));
          if (error) throw new Error(error.message);

          // El acta de entrega puede hacerse unos días antes de que empiece
          // el contrato; cualquiera de esa ventana cuenta como hecha.
          const ids = (arrendados || []).map((i) => i.id);
          const { data: actas } = ids.length
            ? await admin.from('inventarios').select('inmueble_id, created_at, tipo:items->>tipo').in('inmueble_id', ids)
            : { data: [] as { inmueble_id: string; created_at: string; tipo: string | null }[] };

          const porCodigo = new Map(recientes.map((c) => [c.codigo, c]));
          const yaListados = new Map(inmuebles.map((i) => [i.id, i]));
          for (const { imagenes, ...inm } of arrendados || []) {
            const c = porCodigo.get(Number(inm.arrendasoft_id));
            if (!c) continue;
            const desde = Date.parse(`${(c.fechaInicio || '').slice(0, 10)}T00:00:00-05:00`) - DIAS_ENTREGA_RECIENTE * 86_400_000;
            const entregado = (actas || []).some(
              (a) => a.inmueble_id === inm.id && a.tipo !== 'recibir' && Date.parse(a.created_at) >= desde
            );
            if (entregado) continue;
            const propio = yaListados.get(inm.id);
            if (propio) propio.contrato = contratoDe(c);
            else inmuebles.push({ ...inm, foto: portada(imagenes), contrato: contratoDe(c) } as InmuebleElegible);
          }
          pendientes = sinInmueble(recientes, new Set((arrendados || []).map((i) => Number(i.arrendasoft_id))));
        }
      } catch (e) {
        console.error('[Inventarios] No se pudieron leer los contratos recientes de Nuby:', e);
      }
    } else {
      // Todos los contratos activos de la inmobiliaria, también para un
      // asesor: quien recibe casi nunca es el asesor asignado al inmueble.
      // Se lee con service role, filtrado a la inmobiliaria de quien entra;
      // al guardar, registrarInventario vuelve a comprobar el contrato.
      try {
        const contratos = await contratosActivos();
        const porCodigo = new Map(contratos.map((c) => [c.codigo, c]));
        const { data, error } = await createAdminClient()
          .from('inmuebles')
          .select('id, titulo, direccion, unidad, arrendasoft_id, estado, imagenes')
          .eq('inmobiliaria_id', profile.inmobiliaria_id)
          .in('arrendasoft_id', contratos.map((c) => c.codigo));
        if (error) throw new Error(error.message);
        inmuebles = (data || []).map(({ imagenes, ...inm }) => {
          const c = porCodigo.get(Number(inm.arrendasoft_id));
          return { ...inm, foto: portada(imagenes), contrato: c ? contratoDe(c) : null } as InmuebleElegible;
        });
        pendientes = sinInmueble(contratos.filter((c) => empezoHacePoco(c.fechaInicio)), new Set((data || []).map((i) => Number(i.arrendasoft_id))));
      } catch (e) {
        console.error('[Inventarios] No se pudieron leer los contratos activos de Nuby:', e);
        errorContratos = 'No se pudieron consultar los contratos activos en Nuby. Intenta de nuevo en un momento.';
      }
    }

    return (
      <div style={styles.container} className="animate-fade-in">
        <header style={styles.formHeader}>
          <Link href="/inventarios" style={styles.backBtn}>
            <ArrowLeft size={16} />
            Volver a inventarios
          </Link>
          <h1 style={styles.title}>Registrar Formato de Inventario</h1>
          <p style={styles.subtitle}>
            Completa la inspección física detallada del inmueble bajo los estándares de Cumbres Inmobiliaria.
          </p>
        </header>

        <FormRegisterInventario
          key={tipo}
          tipo={tipo}
          inmuebles={inmuebles}
          errorInmuebles={errorContratos}
          pendientes={pendientes}
          defaultInmuebleId={resolvedParams.inmuebleId || ''}
        />
      </div>
    );
  }

  // 2. Vista de Catálogo de Inventarios
  // Admins: inner join para filtrar por inmobiliaria_id en inmuebles
  // Asesores: left join (sin !inner) para que RLS filtre. Con !inner, si el asesor
  // creó el inventario pero no es asesor_id del inmueble, PostgREST lo excluye.
  const selectFields = (inner: boolean) => `
    id,
    titulo,
    created_at,
    creado_por,
    items,
    arrendasoft_contrato_id,
    contrato_id_propuesto,
    usuarios (nombre_completo),
    inmuebles${inner ? '!inner' : ''} (
      id,
      titulo,
      direccion,
      inmobiliaria_id,
      asesor_id
    )
  `;

  const inventariosQuery = isAdmin
    ? supabase.from('inventarios').select(selectFields(true)).eq('inmuebles.inmobiliaria_id', profile.inmobiliaria_id)
    : supabase.from('inventarios').select(selectFields(false));

  const { data: inventariosRaw } = await inventariosQuery.order('created_at', { ascending: false });
  const inventarios = (inventariosRaw || []) as any[];

  // 3. Consultar tareas pendientes asociadas a los inventarios
  const { data: tareasPendientes } = await supabase
    .from('tareas')
    .select('entidad_id')
    .eq('entidad_tipo', 'inventario')
    .eq('estado', 'pendiente')
    .in('entidad_id', (inventarios || []).map(inv => inv.id));

  const inventariosConTareas = new Set(tareasPendientes?.map(t => t.entidad_id) || []);

  return (
    <div style={styles.container} className="animate-fade-in">
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>Inventarios de Viviendas</h1>
          <p style={styles.subtitle}>
            {isAdmin
              ? 'Listado general de actas de entrega y de recibo de inmuebles firmadas por tu equipo comercial.'
              : 'Administra tus inventarios de entrega y de recibo y genera las actas en formato de impresión.'}
          </p>
        </div>
        <Link href="/inventarios?action=new" className="btn btn-primary" style={styles.addBtn}>
          <Plus size={18} />
          Nuevo Inventario
        </Link>
      </header>

      {/* Listado de Actas */}
      <section style={styles.list}>
        {!inventarios || inventarios.length === 0 ? (
          <div style={styles.emptyState} className="glass-card">
            <ClipboardList size={48} color="var(--text-muted)" />
            <p style={{ marginTop: '1rem', fontWeight: 600 }}>No se han registrado inventarios.</p>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
              Comienza realizando tu primera acta seleccionando el botón "Nuevo Inventario".
            </p>
          </div>
        ) : (
          inventarios.map((inv) => {
            const inmueble = Array.isArray(inv.inmuebles) ? inv.inmuebles[0] : (inv.inmuebles as any);
            const usuario = Array.isArray(inv.usuarios) ? inv.usuarios[0] : (inv.usuarios as any);
            const isFirmado = !!inv.items?.biometria?.inquilino?.firma_url;
            const hasPendingTasks = inventariosConTareas.has(inv.id);

            return (
              <div key={inv.id} className="glass-card animate-fade-in" style={styles.card}>
                <div style={styles.cardMain}>
                  <div style={styles.avatar}>
                    <ClipboardList size={22} color="var(--primary)" />
                  </div>
                  <div style={styles.info}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.25rem' }}>
                      <h3 style={styles.cardTitle}>{inv.titulo}</h3>
                      {isFirmado ? (
                        <span className="badge badge-success" style={{ fontSize: '0.75rem', backgroundColor: 'rgba(16, 185, 129, 0.12)', color: 'var(--success)', borderColor: 'rgba(16, 185, 129, 0.25)', padding: '0.2rem 0.5rem', fontWeight: 700 }}>
                          Firmado
                        </span>
                      ) : (
                        <span className="badge" style={{ fontSize: '0.75rem', backgroundColor: 'rgba(245, 158, 11, 0.12)', color: '#d97706', border: '1px solid rgba(245, 158, 11, 0.25)', fontWeight: 700, padding: '0.2rem 0.5rem', borderRadius: '4px' }}>
                          Pendiente Firma
                        </span>
                      )}
                    </div>
                    
                    <div style={styles.metaRow}>
                      <span style={styles.metaItem}>
                        <Building2 size={12} />
                        {inmueble?.direccion || 'Sin dirección'}
                      </span>
                      <span style={styles.metaItem}>
                        <Calendar size={12} />
                        {new Date(inv.created_at).toLocaleDateString('es-CO')}
                      </span>
                      <span style={styles.metaItem}>
                        <User size={12} />
                        Elaborado por: {usuario?.nombre_completo || 'Desconocido'}
                      </span>
                    </div>
                  </div>
                </div>

                <div style={styles.actions}>
                  <InventarioActions 
                    inventarioId={inv.id}
                    hasPendingTasks={hasPendingTasks}
                    arrendasoftContratoId={inv.arrendasoft_contrato_id}
                    contratoIdPropuesto={inv.contrato_id_propuesto}
                    items={inv.items}
                    asesorNombre={profile.nombre_completo}
                  />
                  <Link 
                    href={`/inventarios/print/${inv.id}`} 
                    target="_blank" 
                    className="btn btn-secondary" 
                    style={styles.printBtn}
                  >
                    <Printer size={14} />
                    <span>Imprimir / Ver</span>
                  </Link>
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2rem',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '1rem',
  },
  formHeader: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '0.75rem',
  },
  backBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.5rem',
    color: 'var(--primary)',
    fontWeight: '600',
    fontSize: '0.9rem',
    transition: 'color var(--transition-fast)',
  },
  title: {
    fontSize: '2rem',
    fontWeight: '800',
    color: 'var(--text-primary)',
    letterSpacing: '-0.02em',
    marginBottom: '0.25rem',
  },
  subtitle: {
    fontSize: '1rem',
    color: 'var(--text-secondary)',
  },
  addBtn: {
    padding: '0.65rem 1.25rem',
  },
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1rem',
  },
  card: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '1.5rem',
    flexWrap: 'wrap',
    gap: '1rem',
  },
  cardMain: {
    display: 'flex',
    alignItems: 'center',
    gap: '1.25rem',
    flex: 1,
    minWidth: '280px',
  },
  avatar: {
    width: '44px',
    height: '44px',
    borderRadius: '12px',
    backgroundColor: 'rgba(0, 171, 216, 0.08)',
    border: '1px solid rgba(0, 171, 216, 0.15)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.35rem',
    minWidth: 0,
  },
  cardTitle: {
    fontSize: '1.05rem',
    fontWeight: '700',
    color: 'var(--text-primary)',
  },
  metaRow: {
    display: 'flex',
    gap: '1.25rem',
    flexWrap: 'wrap',
  },
  metaItem: {
    fontSize: '0.8rem',
    color: 'var(--text-secondary)',
    display: 'flex',
    alignItems: 'center',
    gap: '0.35rem',
  },
  actions: {
    display: 'flex',
    gap: '0.5rem',
  },
  printBtn: {
    padding: '0.45rem 1rem',
    fontSize: '0.85rem',
  },
  emptyState: {
    padding: '5rem 2rem',
    textAlign: 'center',
    color: 'var(--text-secondary)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '0.5rem',
  },
};
