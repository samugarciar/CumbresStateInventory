'use client';

import React, { useMemo, useState } from 'react';
import { Check, ImageOff, Search } from 'lucide-react';

export interface InmuebleElegible {
  id: string;
  titulo: string;
  direccion: string;
  unidad?: string | null;
  arrendasoft_id?: number | null;
  estado?: string;
  /** La primera foto, ya reparada en el servidor (ver page.tsx). */
  foto?: string | null;
  /** Al recibir, el contrato activo de Nuby; al entregar, el contrato recién empezado de un inmueble ya arrendado. */
  contrato?: ContratoDelInmueble | null;
}

export interface ContratoDelInmueble {
  id: string;
  /** El número de contrato que usa el equipo en Nuby (consecutivo). */
  numero?: string | null;
  inquilino: string | null;
  propietario: string | null;
  fechaInicio: string | null;
  fechaFin: string | null;
}

/** Un contrato nuevo de Nuby cuyo inmueble aún no llega a la plataforma. */
export interface ContratoSinInmueble {
  codigo: number;
  numero: string | null;
  direccion: string | null;
}

/** Para buscar: sin tildes ni mayúsculas, la puntuación como espacio. */
function normalizar(s: string | null | undefined): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, ' ')
    .trim();
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** «2027-03-15» → «15 mar 2027», sin pasar por Date (una fecha sola no tiene zona). */
function fechaCorta(fecha: string | null): string {
  const m = (fecha || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${Number(m[3])} ${MESES[Number(m[2]) - 1]} ${m[1]}` : '';
}

/**
 * Cuántas tarjetas se pintan de una vez. Al recibir son cientos de contratos
 * (378 el 9 dic 2026) y cada foto del ERP llega a 810×1080 sin miniatura:
 * pintarlas todas, con una tira de seis por tarjeta, agotaba la memoria de
 * Safari en el iPhone y la página se caía en bucle. El resto se alcanza con
 * el buscador o con «Mostrar más».
 */
const POR_TANDA = 20;

/**
 * «AV 31 #67-221 APTO 1509 · Mi Mundo»: la dirección del ERP (que ya trae
 * el apartamento) y el nombre de la unidad. Sin el título comercial
 * («Arriendo apartamento en…»), que no sirve para reconocerlo en la calle.
 */
export function descripcionInmueble(inm: Pick<InmuebleElegible, 'direccion' | 'unidad' | 'titulo'>): string {
  const direccion = (inm.direccion || '').trim();
  const unidad = (inm.unidad || '').trim();
  if (!direccion && !unidad) return inm.titulo || 'Inmueble';
  if (!unidad || direccion.toLowerCase().includes(unidad.toLowerCase())) return direccion || unidad;
  return direccion ? `${direccion} · ${unidad}` : unidad;
}

// La foto es de apoyo: la tarjeta ya dice código y dirección, así que va
// con alt vacío para que el lector de pantalla no repita la dirección.
function Foto({ url }: { url: string | null | undefined }) {
  const [rota, setRota] = useState(false);

  if (!url || rota) {
    return (
      <div style={styles.sinFoto}>
        <ImageOff size={20} color="var(--text-muted)" aria-hidden="true" />
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- foto del ERP, dominio externo
    <img
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      style={styles.foto}
      onError={() => setRota(true)}
    />
  );
}

/**
 * La elección del inmueble a inventariar: una lista que se recorre con el
 * dedo, del código más reciente al más viejo, con la foto de portada de
 * cada inmueble para reconocerlo de un vistazo. Disponibles (y, desde el 16 dic,
 * los recién arrendados que aún no tienen acta de entrega); el que llegue
 * ya elegido por enlace (?inmuebleId=) se muestra aunque no lo esté.
 *
 * Pedido de Samuel (7 dic 2026): reemplaza el desplegable con
 * «[código] Título - (dirección)» y los botones Disponibles / Arrendados.
 *
 * Al RECIBIR (9 dic) la lista son los inmuebles con contrato activo en Nuby
 * (ya vienen filtrados del servidor) y cada tarjeta dice el inquilino y
 * hasta cuándo va el contrato; la búsqueda también encuentra por inquilino.
 */
export default function SelectorInmueble({
  inmuebles,
  valor,
  onCambio,
  tipo = 'entregar',
  pendientes = [],
}: {
  inmuebles: InmuebleElegible[];
  valor: string;
  onCambio: (id: string) => void;
  tipo?: 'entregar' | 'recibir';
  pendientes?: ContratoSinInmueble[];
}) {
  const recibir = tipo === 'recibir';
  const [busqueda, setBusqueda] = useState('');
  const [mostrando, setMostrando] = useState(POR_TANDA);

  const ordenados = useMemo(
    () =>
      inmuebles
        .filter((inm) => recibir || inm.estado === 'disponible' || inm.contrato || inm.id === valor)
        .sort((a, b) => (b.arrendasoft_id ?? -1) - (a.arrendasoft_id ?? -1)),
    // Solo cambia si cambia la lista; el elegido por enlace ya viene al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inmuebles]
  );

  const visibles = useMemo(() => {
    const q = normalizar(busqueda);
    if (!q) return ordenados;
    return ordenados.filter((inm) =>
      [String(inm.arrendasoft_id ?? ''), inm.direccion, inm.unidad, inm.titulo, inm.contrato?.inquilino, inm.contrato?.numero]
        .some((campo) => normalizar(campo).includes(q))
    );
  }, [ordenados, busqueda]);

  const elegido = ordenados.find((inm) => inm.id === valor);

  return (
    <div style={styles.contenedor}>
      <div style={styles.buscador}>
        <Search size={16} color="var(--text-muted)" aria-hidden="true" style={styles.lupa} />
        <input
          type="search"
          aria-label={recibir ? 'Buscar por número de contrato, código, dirección, unidad o inquilino' : 'Buscar inmueble por código, dirección o unidad'}
          placeholder={recibir ? 'Buscar por contrato, código, dirección o inquilino' : 'Buscar por código, dirección o unidad'}
          className="form-input"
          value={busqueda}
          onChange={(e) => {
            setBusqueda(e.target.value);
            setMostrando(POR_TANDA);
          }}
          style={styles.campoBusqueda}
        />
      </div>

      {elegido && (
        <p style={styles.resumen} aria-live="polite">
          <Check size={16} aria-hidden="true" />
          <span>
            <strong>[{elegido.arrendasoft_id ?? 's/c'}]</strong> {descripcionInmueble(elegido)}
          </span>
        </p>
      )}

      <div role="radiogroup" aria-label="Inmueble a inventariar" style={styles.lista}>
        {visibles.length === 0 && (
          <p style={styles.vacio}>
            {recibir
              ? busqueda ? 'Ningún contrato activo coincide con la búsqueda.' : 'No hay contratos activos.'
              : busqueda ? 'Ningún inmueble para entregar coincide con la búsqueda.' : 'No hay inmuebles para entregar.'}
          </p>
        )}
        {visibles.slice(0, mostrando).map((inm) => {
          const activo = inm.id === valor;
          const descripcion = descripcionInmueble(inm);
          return (
            <label key={inm.id} className="selector-inmueble-tarjeta" style={{ ...styles.tarjeta, ...(activo ? styles.tarjetaActiva : null) }}>
              <input
                type="radio"
                name="inmueble_inventario"
                value={inm.id}
                checked={activo}
                onChange={() => onCambio(inm.id)}
                style={styles.radioOculto}
              />
              <Foto url={inm.foto} />
              <span style={styles.columna}>
                <span style={styles.texto}>
                  <span style={styles.codigo}>[{inm.arrendasoft_id ?? 's/c'}]</span>{' '}
                  <span>{descripcion}</span>
                  {!recibir && inm.estado && inm.estado !== 'disponible' && (
                    <span style={styles.estado}> · {inm.contrato ? 'recién arrendado' : inm.estado}</span>
                  )}
                </span>
                {inm.contrato && (
                  <span style={styles.contrato}>
                    {inm.contrato.numero ? `Contrato ${inm.contrato.numero} · ` : ''}
                    {inm.contrato.inquilino ? `Inquilino: ${inm.contrato.inquilino}` : 'Inquilino sin nombre en Nuby'}
                    {recibir
                      ? inm.contrato.fechaFin ? ` · contrato hasta el ${fechaCorta(inm.contrato.fechaFin)}` : ''
                      : inm.contrato.fechaInicio ? ` · contrato desde el ${fechaCorta(inm.contrato.fechaInicio)}` : ''}
                  </span>
                )}
              </span>
              {activo && (
                <span style={styles.marca} aria-hidden="true">
                  <Check size={14} strokeWidth={3} />
                </span>
              )}
            </label>
          );
        })}
        {visibles.length > mostrando && (
          <button type="button" className="btn btn-secondary" style={styles.masBtn} onClick={() => setMostrando((n) => n + POR_TANDA)}>
            Mostrar {Math.min(POR_TANDA, visibles.length - mostrando)} más
          </button>
        )}
      </div>
      <p style={styles.cuenta}>
        {visibles.length}{' '}
        {recibir
          ? visibles.length === 1 ? 'contrato activo' : 'contratos activos'
          : visibles.length === 1 ? 'inmueble para entregar' : 'inmuebles para entregar'}{' '}
        · del código más reciente al más antiguo
      </p>
      {pendientes.length > 0 && (
        <p style={styles.pendientes}>
          {pendientes.length === 1 ? 'Un contrato nuevo de Nuby' : `${pendientes.length} contratos nuevos de Nuby`} todavía
          no {pendientes.length === 1 ? 'tiene' : 'tienen'} su inmueble en la plataforma:{' '}
          {pendientes
            .map((p) => `${p.numero ? `contrato ${p.numero}, ` : ''}[${p.codigo}]${p.direccion ? ` ${p.direccion}` : ''}`)
            .join('; ')}
          . Se trae solo en la próxima sincronización con Nuby, cada hora; entonces aparece aquí.
        </p>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  contenedor: { display: 'flex', flexDirection: 'column', gap: '10px' },
  pendientes: {
    margin: 0,
    padding: '10px 12px',
    borderRadius: '8px',
    border: '1px dashed var(--border-color)',
    fontSize: '13px',
    lineHeight: 1.45,
    color: 'var(--text-muted)',
  },
  buscador: { position: 'relative' },
  lupa: { position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' },
  campoBusqueda: {
    width: '100%',
    minHeight: '44px',
    padding: '8px 12px 8px 36px',
    border: '1px solid var(--border-color)',
    borderRadius: '8px',
    fontSize: '16px',
    boxSizing: 'border-box',
  },
  resumen: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    margin: 0,
    padding: '10px 12px',
    borderRadius: '8px',
    background: 'var(--bg-surface-elevated)',
    color: 'var(--text-primary)',
    fontSize: '0.9rem',
  },
  lista: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    maxHeight: 'min(60vh, 560px)',
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    padding: '2px',
  },
  tarjeta: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    flexShrink: 0,
    padding: '10px',
    border: '1px solid var(--border-color)',
    borderRadius: '12px',
    background: 'var(--bg-surface)',
    cursor: 'pointer',
  },
  tarjetaActiva: {
    border: '2px solid var(--primary)',
    padding: '9px',
    background: 'var(--bg-surface-elevated)',
  },
  radioOculto: { position: 'absolute', opacity: 0, width: '1px', height: '1px', margin: 0 },
  foto: {
    flex: '0 0 auto',
    width: '88px',
    height: '66px',
    objectFit: 'cover',
    borderRadius: '8px',
    background: 'var(--bg-surface-elevated)',
  },
  sinFoto: {
    flex: '0 0 auto',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '88px',
    height: '66px',
    borderRadius: '8px',
    background: 'var(--bg-surface-elevated)',
  },
  columna: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0, flex: 1 },
  texto: { fontSize: '0.95rem', lineHeight: 1.35, color: 'var(--text-primary)', paddingRight: '28px' },
  codigo: { fontWeight: 700, fontVariantNumeric: 'tabular-nums' },
  estado: { color: 'var(--text-muted)' },
  contrato: { fontSize: '0.85rem', lineHeight: 1.35, color: 'var(--text-secondary)', paddingRight: '28px' },
  marca: {
    position: 'absolute',
    right: '10px',
    bottom: '10px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '22px',
    height: '22px',
    borderRadius: '9999px',
    background: 'var(--primary)',
    color: '#ffffff',
  },
  masBtn: { flexShrink: 0, minHeight: '44px' },
  vacio: { margin: 0, padding: '14px', color: 'var(--text-muted)', fontSize: '0.9rem' },
  cuenta: { margin: 0, color: 'var(--text-muted)', fontSize: '0.8rem' },
};
