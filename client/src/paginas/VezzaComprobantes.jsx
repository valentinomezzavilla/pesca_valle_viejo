import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { CloudOff, FileText, Printer } from 'lucide-react';
import { get } from '../api/cliente.js';
import { useDialogos } from '../contexto/Dialogos.jsx';
import { Boton } from '../componentes/Boton.jsx';
import { Etiqueta, Tabla, Tarjeta } from '../componentes/Varios.jsx';
import { fecha, fechaHora } from '../lib/formato.js';

// Comprobantes de pago que VEZZA le emitió al negocio, copiados en este sistema. La lista sale de la base local: se ve aunque
// VEZZA no responda. Cada uno se imprime (o se guarda como PDF) en A4 desde #area-impresion, como los tickets.

export function monto(valor, moneda = 'ARS') {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: moneda, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(valor ?? 0));
}

export function ComprobantesVezza() {
  const { avisar } = useDialogos();
  const lista = useQuery({ queryKey: ['vezza-comprobantes'], queryFn: () => get('/vezza/comprobantes'), staleTime: 60_000, retry: false });
  const [imprimiendo, setImprimiendo] = useState(null);

  const imprimir = async (numero) => {
    try {
      setImprimiendo({ ...(await get(`/vezza/comprobantes/${numero}`)), clave: Date.now() });
    } catch (err) {
      avisar(err.message, 'error');
    }
  };

  useEffect(() => {
    if (!imprimiendo) return;
    const t = setTimeout(() => window.print(), 150);
    return () => clearTimeout(t);
  }, [imprimiendo]);

  const datos = lista.data;
  return (
    <Tarjeta titulo="Comprobantes de pago" icono={FileText}>
      <p className="-mt-2 mb-4 text-sm text-texto-suave">
        Cada pago que le hacés a VEZZA tiene su comprobante (no válido como factura). Quedan guardados en este sistema: tocá uno para imprimirlo o guardarlo como PDF.
      </p>
      {datos?.desactualizado && (
        <p role="status" className="mb-3 flex items-center gap-2 text-sm text-alerta-texto">
          <CloudOff size={16} aria-hidden /> No pudimos traer los nuevos de VEZZA: te mostramos los que ya estaban guardados.
        </p>
      )}
      {lista.isError ? (
        <p className="text-texto-suave">{lista.error.message}</p>
      ) : (
        <Tabla
          claveFila={(f) => f.numero}
          alTocarFila={(f) => imprimir(f.numero)}
          iconoVacio={FileText}
          vacio={lista.isPending ? 'Buscando comprobantes...' : 'Todavía no hay comprobantes.'}
          columnas={[
            {
              clave: 'numero', titulo: 'Número', principal: true,
              render: (f) => (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span className="whitespace-nowrap">N° {f.numero}</span>
                  {f.anulado && <Etiqueta tono="rojo">Anulado</Etiqueta>}
                </span>
              ),
            },
            { clave: 'fecha', titulo: 'Fecha', render: (f) => fecha(f.fecha) },
            { clave: 'concepto', titulo: 'Concepto', render: (f) => f.concepto },
            { clave: 'monto', titulo: 'Monto', derecha: true, render: (f) => monto(f.monto, f.moneda) },
            {
              clave: 'imprimir',
              render: (f) => (
                <Boton variante="fantasma" tamanio="icono" icono={Printer} title="Imprimir o guardar como PDF" onClick={(e) => { e.stopPropagation(); imprimir(f.numero); }} aria-label={`Imprimir el comprobante ${f.numero}`} />
              ),
            },
          ]}
          filas={datos?.comprobantes ?? []}
        />
      )}
      {datos?.copiado_en && <p className="mt-3 text-xs text-texto-suave">Copiados de VEZZA el {fechaHora(datos.copiado_en)}.</p>}
      {imprimiendo && createPortal(<ComprobanteImprimible key={imprimiendo.clave} c={imprimiendo} />, document.getElementById('area-impresion'))}
    </Tarjeta>
  );
}

const fechaCorta = (iso) => {
  if (!iso) return '';
  const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return `${d}/${m}/${a}`;
};

/** El comprobante en A4, igual al que muestra el portal de VEZZA. Solo se ve al imprimir. */
function ComprobanteImprimible({ c }) {
  const fila = (k, v) => v ? (
    <div style={{ display: 'grid', gridTemplateColumns: '40mm 1fr', gap: '4mm', padding: '2mm 0' }}>
      <span style={{ color: '#555' }}>{k}</span><strong>{v}</strong>
    </div>
  ) : null;
  return (
    <div style={{ width: '180mm', margin: '0 auto', padding: '14mm 0', fontFamily: 'system-ui, sans-serif', fontSize: '12pt', color: '#000' }}>
      <style>{'@page { size: A4; margin: 0; }'}</style>
      <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #999', paddingBottom: '5mm' }}>
        <div>
          <div style={{ fontSize: '20pt', fontWeight: 800 }}>{c.emisor?.nombre ?? 'VEZZA'}</div>
          {c.emisor?.cuit && <div style={{ color: '#555' }}>CUIT {c.emisor.cuit}</div>}
          {c.emisor?.contacto && <div style={{ color: '#555' }}>{c.emisor.contacto}</div>}
        </div>
        <div style={{ textAlign: 'right' }}>
          <div>Comprobante de pago</div>
          <div style={{ fontSize: '14pt', fontWeight: 800 }}>N° {c.numero}</div>
          <div style={{ color: '#555' }}>{fechaCorta(c.fecha)}</div>
        </div>
      </div>
      {c.anulado && (
        <p style={{ margin: '5mm 0 0', padding: '3mm', border: '2px solid #000', fontWeight: 800 }}>
          ANULADO{c.anulado_en ? ` el ${fechaCorta(c.anulado_en)}` : ''}{c.motivo_anulacion ? ` · ${c.motivo_anulacion}` : ''}
        </p>
      )}
      <div style={{ margin: '5mm 0' }}>
        {fila('Cliente', c.cliente?.nombre)}
        {fila('Concepto', c.concepto)}
        {fila('Período', c.periodo ? `${fechaCorta(c.periodo.desde)} al ${fechaCorta(c.periodo.hasta)}` : '')}
        {fila('Medio de pago', c.medio)}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #999', paddingTop: '4mm', fontSize: '14pt' }}>
        <span>Total pagado</span><strong style={{ fontSize: '18pt' }}>{monto(c.monto, c.moneda)}</strong>
      </div>
      <p style={{ marginTop: '8mm', textAlign: 'center', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#555' }}>
        {c.leyenda ?? 'Comprobante no válido como factura'}
      </p>
    </div>
  );
}
