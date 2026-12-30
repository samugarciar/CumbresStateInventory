'use client';

import React, { useMemo, useState, useTransition } from 'react';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Calendar,
  Image as ImageIcon,
  User,
  FileText,
  AlertCircle,
  Copy,
  Check,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  History,
} from 'lucide-react';
import { reintentarCaptacionEnNuby, type EstadoNuby } from '@/app/actions/captacion';
import { interpretarPrecio, leerCamposCaptacion, textoFicha, textoPublicacion } from '@/lib/captacion/ficha';

interface WebhookLog {
  id: string;
  titulo_captacion: string;
  asesor_nombre: string;
  precio: number;
  estado: 'enviando' | 'exito' | 'fallido';
  error_detalles: string | null;
  files_count: number;
  files_size_bytes: number;
  created_at: string;
  payload: Record<string, unknown> | null;
}

interface LogsWebhookTableProps {
  logs: WebhookLog[];
  isAdmin: boolean;
}

// Hasta dic 2026 los registros salían por un flujo de n8n y la plataforma nunca
// supo si llegaban a Nuby. Ese flujo dejó de funcionar el 9 dic 2026 (Nuby cambió
// de dominio): lo registrado desde entonces sin respuesta de Nuby no se creó.
const FLUJO_ANTERIOR_ROTO_DESDE = Date.parse('2026-12-09T05:00:00Z'); // 9 dic, medianoche en Bogotá

type Situacion =
  | { tipo: 'creado'; codigo: number; advertencias: string[] }
  | { tipo: 'sin_crear'; motivo: string; duplicada: boolean }
  | { tipo: 'anterior' };

// El precio tal como se escribió («1850.000»), no el número que quedó en la columna:
// los registros viejos lo guardaron leído como decimal.
function precioDe(log: WebhookLog): number {
  const escrito = interpretarPrecio(log.payload?.['Precio(COP)']);
  return Number.isFinite(escrito) && escrito > 0 ? escrito : Number(log.precio) || 0;
}

function situacionDe(log: WebhookLog): Situacion {
  const nuby = (log.payload?._nuby ?? null) as Partial<EstadoNuby> | null;
  if (nuby?.codigo) {
    return { tipo: 'creado', codigo: nuby.codigo, advertencias: nuby.advertencias ?? [] };
  }
  if (nuby) {
    return { tipo: 'sin_crear', motivo: nuby.error || 'Nuby no lo aceptó.', duplicada: Boolean(nuby.duplicada) };
  }
  if (log.estado === 'fallido') {
    return { tipo: 'sin_crear', motivo: log.error_detalles || 'El envío falló.', duplicada: false };
  }
  if (Date.parse(log.created_at) >= FLUJO_ANTERIOR_ROTO_DESDE) {
    return {
      tipo: 'sin_crear',
      motivo: 'Este registro no llegó a Nuby: la automatización anterior dejó de funcionar el 9 de diciembre de 2026.',
      duplicada: false,
    };
  }
  return { tipo: 'anterior' };
}

const fecha = (iso: string) =>
  new Date(iso).toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

function EtiquetaEstado({ situacion }: { situacion: Situacion }) {
  if (situacion.tipo === 'creado') {
    return (
      <span className="badge badge-success" style={styles.statusBadge}>
        <CheckCircle2 size={10} style={{ marginRight: 3 }} />
        En Nuby · {situacion.codigo}
      </span>
    );
  }
  if (situacion.tipo === 'sin_crear') {
    return (
      <span className="badge badge-danger" style={styles.statusBadge} title={situacion.motivo}>
        <XCircle size={10} style={{ marginRight: 3 }} />
        {situacion.duplicada ? 'Dirección repetida' : 'No subió a Nuby'}
      </span>
    );
  }
  return (
    <span className="badge badge-info" style={styles.statusBadge} title="Se registró con la automatización anterior; búscalo en Nuby por su dirección.">
      <History size={10} style={{ marginRight: 3 }} />
      Registro anterior
    </span>
  );
}

function BotonCopiar({ texto }: { texto: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <button
      type="button"
      style={styles.botonMenor}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(texto);
          setCopiado(true);
          setTimeout(() => setCopiado(false), 2000);
        } catch {
          setCopiado(false);
        }
      }}
    >
      {copiado ? <Check size={12} /> : <Copy size={12} />}
      {copiado ? 'Copiado' : 'Copiar'}
    </button>
  );
}

function Ficha({ log, situacion, isAdmin }: { log: WebhookLog; situacion: Situacion; isAdmin: boolean }) {
  const [pendiente, iniciar] = useTransition();
  const [respuesta, setRespuesta] = useState<{ ok: boolean; texto: string } | null>(null);

  const { publicacion, ficha, fotos } = useMemo(() => {
    const payload = log.payload || {};
    const campos = leerCamposCaptacion((llave) => payload[llave]);
    return {
      publicacion: textoPublicacion(campos, situacion.tipo === 'creado' ? situacion.codigo : null),
      ficha: textoFicha(campos),
      fotos: campos.fotos,
    };
  }, [log.payload, situacion]);

  const reintentar = () => {
    setRespuesta(null);
    iniciar(async () => {
      const r = await reintentarCaptacionEnNuby(log.id);
      setRespuesta({ ok: r.success, texto: r.message });
    });
  };

  return (
    <div style={styles.ficha} className="animate-fade-in">
      {situacion.tipo === 'sin_crear' && (
        <div style={styles.avisoFalla}>
          <AlertCircle size={16} color="rgb(239, 68, 68)" style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={styles.avisoTitulo}>
              {situacion.duplicada ? 'Nuby ya tiene un inmueble con esta dirección' : 'Este inmueble no quedó creado en Nuby'}
            </p>
            <p style={styles.avisoTexto}>
              {situacion.duplicada
                ? 'Nuby no crea dos inmuebles con la misma dirección en un municipio. Si es el mismo inmueble, ya está en Nuby; si es otro, créalo a mano allá con esta ficha.'
                : situacion.motivo}
            </p>
            {isAdmin && (
              <button type="button" style={styles.botonReintentar} onClick={reintentar} disabled={pendiente}>
                {pendiente ? <Loader2 size={13} className="spin-anim" /> : <RefreshCw size={13} />}
                {pendiente ? 'Creando en Nuby…' : situacion.duplicada ? 'Volver a intentar' : 'Crear en Nuby ahora'}
              </button>
            )}
          </div>
        </div>
      )}

      {situacion.tipo === 'creado' && situacion.advertencias.length > 0 && (
        <div style={styles.avisoSuave}>
          <p style={{ ...styles.avisoTitulo, color: 'rgb(180, 83, 9)' }}>Nuby lo creó, con estas observaciones:</p>
          <ul style={styles.listaAvisos}>
            {situacion.advertencias.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}

      {respuesta && (
        <p style={{ ...styles.respuesta, color: respuesta.ok ? 'var(--success)' : 'var(--danger)' }} role="status">
          {respuesta.texto}
        </p>
      )}

      <div style={styles.fichaColumnas}>
        <section style={styles.bloque}>
          <div style={styles.bloqueCabecera}>
            <h4 style={styles.bloqueTitulo}>Texto para publicar</h4>
            <BotonCopiar texto={publicacion} />
          </div>
          <pre style={styles.textoPlano}>{publicacion}</pre>
        </section>

        <section style={styles.bloque}>
          <div style={styles.bloqueCabecera}>
            <h4 style={styles.bloqueTitulo}>Ficha interna</h4>
            <BotonCopiar texto={ficha} />
          </div>
          <pre style={styles.textoPlano}>{ficha}</pre>
        </section>
      </div>

      <section style={styles.bloque}>
        <div style={styles.bloqueCabecera}>
          <h4 style={styles.bloqueTitulo}>Fotos ({fotos.length})</h4>
          <span style={styles.ayuda}>Toca una foto para abrirla en grande y guardarla.</span>
        </div>
        {fotos.length === 0 ? (
          <p style={styles.ayuda}>Este registro no conserva las direcciones de sus fotos.</p>
        ) : (
          <div style={styles.galeria}>
            {fotos.map((url, i) => (
              <a key={url} href={url} target="_blank" rel="noreferrer" style={styles.miniatura} title={`Foto ${i + 1}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt={`Foto ${i + 1} de ${log.titulo_captacion}`} loading="lazy" style={styles.miniaturaImg} />
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export default function LogsWebhookTable({ logs, isAdmin }: LogsWebhookTableProps) {
  const [abierto, setAbierto] = useState<string | null>(null);
  const alternar = (id: string) => setAbierto((prev) => (prev === id ? null : id));

  const sinCrear = logs.filter((l) => situacionDe(l).tipo === 'sin_crear').length;

  return (
    <div style={styles.tableContainer}>
      <header style={styles.tableHeader}>
        <h3 style={styles.tableTitle}>Inmuebles registrados</h3>
        <p style={styles.tableSub}>
          Abre un registro para ver su ficha, copiar el texto de publicación y descargar las fotos.
        </p>
      </header>

      {sinCrear > 0 && (
        <div style={styles.avisoFalla} role="status">
          <AlertCircle size={16} color="rgb(239, 68, 68)" style={{ flexShrink: 0, marginTop: 2 }} />
          <p style={{ ...styles.avisoTexto, margin: 0 }}>
            {sinCrear === 1 ? 'Hay 1 registro que no quedó creado en Nuby.' : `Hay ${sinCrear} registros que no quedaron creados en Nuby.`}{' '}
            {isAdmin ? 'Ábrelos para crearlos desde aquí.' : 'Administración ya los puede ver y crear.'}
          </p>
        </div>
      )}

      {logs.length === 0 ? (
        <div style={styles.emptyLogs} className="glass-card">
          <AlertCircle size={36} color="var(--text-muted)" />
          <p style={{ marginTop: '0.75rem', fontWeight: 600, margin: 0 }}>Todavía no hay inmuebles registrados.</p>
          <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.15rem', marginBottom: 0 }}>
            Lo que se registre con «Registrar inmueble» aparece aquí.
          </p>
        </div>
      ) : (
        <>
          {/* VISTA DE ESCRITORIO */}
          <div style={styles.responsiveTableWrapper} className="desktop-only">
            <table style={styles.table}>
              <thead>
                <tr style={styles.thRow}>
                  <th style={{ ...styles.th, width: '26%' }}>Título</th>
                  <th style={{ ...styles.th, width: '13%' }}>Asesor</th>
                  <th style={{ ...styles.th, width: '13%' }}>Precio (COP)</th>
                  <th style={{ ...styles.th, width: '8%' }}>Fotos</th>
                  <th style={{ ...styles.th, width: '17%' }}>Estado</th>
                  <th style={{ ...styles.th, width: '14%' }}>Fecha</th>
                  <th style={{ ...styles.th, width: '9%', textAlign: 'right' }}>Ficha</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => {
                  const situacion = situacionDe(log);
                  const estaAbierto = abierto === log.id;
                  return (
                    <React.Fragment key={log.id}>
                      <tr style={styles.tr}>
                        <td style={styles.td} title={log.titulo_captacion}>
                          <span style={styles.captacionTitle}>{log.titulo_captacion}</span>
                        </td>
                        <td style={styles.td}>
                          <div style={styles.rowFlex}>
                            <User size={12} color="var(--text-secondary)" />
                            <span>{log.asesor_nombre}</span>
                          </div>
                        </td>
                        <td style={styles.td}>
                          <span style={styles.priceVal}>${precioDe(log).toLocaleString('es-CO')}</span>
                        </td>
                        <td style={styles.td}>
                          <div style={styles.rowFlex}>
                            <ImageIcon size={12} color="var(--primary)" />
                            <strong>{log.files_count}</strong>
                          </div>
                        </td>
                        <td style={styles.td}>
                          <EtiquetaEstado situacion={situacion} />
                        </td>
                        <td style={{ ...styles.td, fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                          <div style={styles.rowFlex}>
                            <Calendar size={12} color="var(--text-muted)" />
                            <span>{fecha(log.created_at)}</span>
                          </div>
                        </td>
                        <td style={{ ...styles.td, textAlign: 'right' }}>
                          <button
                            type="button"
                            onClick={() => alternar(log.id)}
                            style={styles.payloadToggleBtn}
                            aria-expanded={estaAbierto}
                          >
                            {estaAbierto ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                            {estaAbierto ? 'Cerrar' : 'Ver'}
                          </button>
                        </td>
                      </tr>
                      {estaAbierto && (
                        <tr>
                          <td colSpan={7} style={styles.celdaFicha}>
                            <Ficha log={log} situacion={situacion} isAdmin={isAdmin} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* VISTA MÓVIL */}
          <div style={styles.mobileListContainer} className="mobile-only">
            {logs.map((log) => {
              const situacion = situacionDe(log);
              const estaAbierto = abierto === log.id;
              return (
                <div key={log.id} style={styles.mobileCard}>
                  <div style={styles.mobileCardHeader}>
                    <h4 style={styles.mobileCardTitle}>{log.titulo_captacion}</h4>
                    <span style={styles.priceVal}>${precioDe(log).toLocaleString('es-CO')}</span>
                  </div>

                  <div style={styles.mobileCardMeta}>
                    <div style={styles.mobileMetaItem}>
                      <User size={12} color="var(--text-secondary)" />
                      <span>{log.asesor_nombre}</span>
                    </div>
                    <div style={styles.mobileMetaItem}>
                      <Calendar size={12} color="var(--text-muted)" />
                      <span>{fecha(log.created_at)}</span>
                    </div>
                  </div>

                  <div style={styles.mobileCardActions}>
                    <EtiquetaEstado situacion={situacion} />
                    <button
                      type="button"
                      onClick={() => alternar(log.id)}
                      style={styles.payloadToggleBtn}
                      aria-expanded={estaAbierto}
                    >
                      <FileText size={12} />
                      {estaAbierto ? 'Cerrar ficha' : `Ver ficha · ${log.files_count} ${log.files_count === 1 ? 'foto' : 'fotos'}`}
                    </button>
                  </div>

                  {estaAbierto && <Ficha log={log} situacion={situacion} isAdmin={isAdmin} />}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  tableContainer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1.5rem',
  },
  tableHeader: {
    borderBottom: '1px solid var(--border-color)',
    paddingBottom: '1rem',
  },
  tableTitle: {
    fontSize: '1.3rem',
    fontWeight: '800',
    color: 'var(--text-primary)',
    margin: 0,
  },
  tableSub: {
    fontSize: '0.85rem',
    color: 'var(--text-secondary)',
    margin: 0,
    marginTop: '0.25rem',
  },
  responsiveTableWrapper: {
    width: '100%',
    overflowX: 'auto',
    borderRadius: '12px',
    border: '1px solid var(--border-color)',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.02)',
    backgroundColor: '#ffffff',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    textAlign: 'left',
  },
  thRow: {
    backgroundColor: 'var(--bg-secondary)',
    borderBottom: '1px solid var(--border-color)',
  },
  th: {
    padding: '0.9rem 0.6rem',
    fontSize: '0.78rem',
    fontWeight: '700',
    color: 'var(--text-secondary)',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
  },
  tr: {
    borderBottom: '1px solid var(--border-color)',
    transition: 'background-color var(--transition-fast)',
  },
  td: {
    padding: '0.9rem 0.6rem',
    fontSize: '0.82rem',
    color: 'var(--text-primary)',
    verticalAlign: 'middle',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  celdaFicha: {
    padding: '0 0.9rem 1.1rem',
    backgroundColor: 'var(--bg-secondary)',
    borderBottom: '1px solid var(--border-color)',
  },
  captacionTitle: {
    fontWeight: '600',
    color: 'var(--text-primary)',
    display: 'block',
    maxWidth: '230px',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  rowFlex: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.4rem',
  },
  priceVal: {
    fontFamily: 'monospace',
    fontWeight: '600',
    color: 'var(--text-primary)',
  },
  statusBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '0.2rem 0.5rem',
    fontSize: '0.7rem',
    fontWeight: '700',
    borderRadius: '4px',
    whiteSpace: 'nowrap',
  },
  emptyLogs: {
    padding: '4rem 2rem',
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '0.5rem',
  },
  ficha: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1rem',
    paddingTop: '1rem',
    whiteSpace: 'normal',
  },
  fichaColumnas: {
    display: 'grid',
    // min(…, 100%): en la tarjeta del celular no caben 260 px y el bloque se salía.
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))',
    gap: '1rem',
  },
  bloque: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.5rem',
    padding: '0.9rem',
    borderRadius: '10px',
    backgroundColor: '#ffffff',
    border: '1px solid var(--border-color)',
    minWidth: 0,
  },
  bloqueCabecera: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '0.5rem',
    flexWrap: 'wrap',
  },
  bloqueTitulo: {
    fontSize: '0.8rem',
    fontWeight: '700',
    color: 'var(--text-primary)',
    margin: 0,
  },
  textoPlano: {
    margin: 0,
    fontFamily: 'inherit',
    fontSize: '0.8rem',
    lineHeight: 1.5,
    color: 'var(--text-primary)',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  ayuda: {
    fontSize: '0.74rem',
    color: 'var(--text-muted)',
    margin: 0,
  },
  galeria: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))',
    gap: '0.5rem',
  },
  miniatura: {
    display: 'block',
    aspectRatio: '1 / 1',
    borderRadius: '8px',
    overflow: 'hidden',
    border: '1px solid var(--border-color)',
    backgroundColor: 'var(--bg-secondary)',
  },
  miniaturaImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
  },
  botonMenor: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.3rem',
    padding: '0.3rem 0.6rem',
    fontSize: '0.74rem',
    fontWeight: '700',
    color: 'var(--primary)',
    backgroundColor: 'rgba(0, 171, 216, 0.06)',
    border: 'none',
    borderRadius: '6px',
    cursor: 'pointer',
  },
  botonReintentar: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.4rem',
    marginTop: '0.6rem',
    padding: '0.45rem 0.85rem',
    fontSize: '0.78rem',
    fontWeight: '700',
    color: '#ffffff',
    backgroundColor: 'rgb(220, 38, 38)',
    border: 'none',
    borderRadius: '6px',
    cursor: 'pointer',
  },
  avisoFalla: {
    display: 'flex',
    gap: '0.6rem',
    alignItems: 'flex-start',
    padding: '0.9rem 1rem',
    borderRadius: '10px',
    backgroundColor: 'rgba(239, 68, 68, 0.05)',
    border: '1px solid rgba(239, 68, 68, 0.15)',
  },
  avisoSuave: {
    padding: '0.9rem 1rem',
    borderRadius: '10px',
    backgroundColor: 'rgba(245, 158, 11, 0.06)',
    border: '1px solid rgba(245, 158, 11, 0.2)',
  },
  avisoTitulo: {
    fontSize: '0.84rem',
    fontWeight: '700',
    color: 'rgb(185, 28, 28)',
    margin: 0,
  },
  avisoTexto: {
    fontSize: '0.8rem',
    color: 'var(--text-secondary)',
    margin: 0,
    marginTop: '0.25rem',
    lineHeight: 1.45,
    wordBreak: 'break-word',
    whiteSpace: 'pre-wrap',
  },
  listaAvisos: {
    margin: '0.35rem 0 0',
    paddingLeft: '1.1rem',
    fontSize: '0.78rem',
    color: 'var(--text-secondary)',
    lineHeight: 1.45,
  },
  respuesta: {
    fontSize: '0.82rem',
    fontWeight: '600',
    margin: 0,
  },
  mobileCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.75rem',
    padding: '1.25rem',
    borderRadius: '12px',
    backgroundColor: '#ffffff',
    border: '1px solid var(--border-color)',
    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.02)',
    marginBottom: '1rem',
  },
  mobileCardHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: '0.5rem',
  },
  mobileCardTitle: {
    fontSize: '0.95rem',
    fontWeight: '700',
    color: 'var(--text-primary)',
    margin: 0,
    lineHeight: '1.3',
  },
  mobileCardMeta: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '0.5rem',
    fontSize: '0.78rem',
    color: 'var(--text-secondary)',
    borderBottom: '1px dashed var(--border-color)',
    paddingBottom: '0.5rem',
  },
  mobileMetaItem: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.25rem',
  },
  mobileCardActions: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '0.5rem',
    flexWrap: 'wrap',
  },
  payloadToggleBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.25rem',
    border: 'none',
    color: 'var(--primary)',
    fontSize: '0.75rem',
    fontWeight: '700',
    cursor: 'pointer',
    padding: '0.35rem 0.6rem',
    borderRadius: '6px',
    backgroundColor: 'rgba(0, 171, 216, 0.05)',
    transition: 'all var(--transition-fast)',
  },
  mobileListContainer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.75rem',
  },
};
