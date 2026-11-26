import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, CalendarClock, CloudOff, ExternalLink, History, Receipt, RefreshCw } from 'lucide-react';
import { get } from '../api/cliente.js';
import { useDialogos } from '../contexto/Dialogos.jsx';
import { Boton } from '../componentes/Boton.jsx';
import { Cargando, Dato, Encabezado, ErrorCarga, Etiqueta, Tabla, Tarjeta, Vacio } from '../componentes/Varios.jsx';
import { fecha, fechaHora } from '../lib/formato.js';
import { ComprobantesVezza, monto } from './VezzaComprobantes.jsx';

// "Acceder a VEZZA": el estado de la cuenta del negocio con VEZZA (quien hizo y mantiene este sistema).
// Se entra con la sesión del propio sistema; los datos los pide el servidor a VEZZA. Es solo informativo.

const ESTADO_COBRO = {
  al_dia: ['Al día', 'verde'],
  por_vencer: ['Por vencer', 'amarillo'],
  vencido: ['Vencido', 'rojo'],
  sin_fecha: ['Sin fecha de pago', 'gris'],
};
const ESTADO_SUSCRIPCION = { pausada: ['Pausada', 'gris'], cancelada: ['Dada de baja', 'gris'] };
const MODALIDAD = { debito: 'Débito automático', transferencia: 'Transferencia' };
const FRECUENCIA = { mensual: 'por mes', anual: 'por año' };

function diasTexto(dias) {
  if (dias === null || dias === undefined) return '';
  if (dias < 0) return `venció hace ${-dias} ${dias === -1 ? 'día' : 'días'}`;
  if (dias === 0) return 'vence hoy';
  return `faltan ${dias} ${dias === 1 ? 'día' : 'días'}`;
}

function Suscripcion({ s, portalUrl }) {
  const [texto, tono] = s.estado === 'activa' ? ESTADO_COBRO[s.cobro_estado] ?? ESTADO_COBRO.sin_fecha : ESTADO_SUSCRIPCION[s.estado];
  const debito = s.modalidad === 'debito' ? (s.debito_activo ? 'Débito automático' : 'Débito automático (pendiente de autorizar)') : MODALIDAD[s.modalidad];
  return (
    <Tarjeta titulo={s.plan} icono={BadgeCheck} accion={<Etiqueta tono={tono}>{texto}</Etiqueta>}>
      {s.descripcion && <p className="-mt-2 mb-4 text-sm text-texto-suave">{s.descripcion}</p>}
      <div className="space-y-2.5">
        <Dato etiqueta="Monto" fuerte>{`${monto(s.monto, s.moneda)} ${FRECUENCIA[s.frecuencia] ?? ''}`}</Dato>
        {s.estado === 'activa' && (
          <Dato etiqueta="Próximo vencimiento" tono={s.cobro_estado === 'vencido' ? 'malo' : s.cobro_estado === 'por_vencer' ? 'alerta' : undefined}>
            {s.pago_hasta ? `${fecha(s.pago_hasta)} · ${diasTexto(s.cobro_dias)}` : 'Sin fecha'}
          </Dato>
        )}
        {s.dia_vencimiento && <Dato etiqueta="Vence">{`El ${s.dia_vencimiento} de cada mes`}</Dato>}
        <Dato etiqueta="Forma de pago">{debito}</Dato>
        {s.fecha_inicio && <Dato etiqueta="Desde">{fecha(s.fecha_inicio)}</Dato>}
      </div>
      {/* El sistema no cobra nada: el pago (Mercado Pago, transferencia o débito) se hace en el portal de VEZZA. */}
      {/^https?:\/\//.test(portalUrl ?? '') && s.estado === 'activa' && !s.debito_activo && (
        <a
          href={portalUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primario px-4 font-semibold text-sobre-primario shadow-suave hover:bg-primario-hover focus-visible:ring-4 focus-visible:ring-anillo"
        >
          Pagar en el portal de VEZZA <ExternalLink size={16} aria-hidden />
        </a>
      )}
    </Tarjeta>
  );
}

export function Vezza() {
  const queryClient = useQueryClient();
  const { avisar } = useDialogos();
  const cuenta = useQuery({ queryKey: ['vezza-cuenta'], queryFn: () => get('/vezza/cuenta'), staleTime: 5 * 60_000, retry: false });

  const [actualizando, setActualizando] = useState(false);

  const actualizar = async () => {
    setActualizando(true);
    try {
      queryClient.setQueryData(['vezza-cuenta'], await get('/vezza/cuenta', { actualizar: '1' }));
    } catch (err) {
      avisar(err.message, 'error');
    } finally {
      setActualizando(false);
    }
  };

  if (cuenta.isPending) return <Cargando texto="Consultando con VEZZA..." />;
  if (cuenta.isError) {
    return (
      <div className="mx-auto max-w-4xl">
        <Encabezado titulo="Acceder a VEZZA" icono={BadgeCheck} subtitulo="Tu cuenta con VEZZA" />
        <ErrorCarga error={cuenta.error} reintentar={() => cuenta.refetch()} />
        <div className="mt-6"><ComprobantesVezza /></div>
      </div>
    );
  }

  const c = cuenta.data;
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Encabezado titulo="Acceder a VEZZA" icono={BadgeCheck} subtitulo={`Tu cuenta con VEZZA · ${c.cliente.nombre}`}>
        <Boton variante="secundario" icono={RefreshCw} onClick={actualizar} cargando={actualizando}>
          Actualizar
        </Boton>
      </Encabezado>

      {c.desactualizado && (
        <div role="status" className="flex items-start gap-3 rounded-2xl bg-alerta-suave p-4 text-alerta-texto ring-1 ring-alerta/25">
          <CloudOff size={20} className="mt-0.5 shrink-0" aria-hidden />
          <p>No pudimos actualizar con VEZZA. Te mostramos lo último que vimos, del {fechaHora(c.actualizado_en)}.</p>
        </div>
      )}

      {c.suscripciones.length ? (
        <div className="grid gap-6 md:grid-cols-2">
          {c.suscripciones.map((s, i) => <Suscripcion key={i} s={s} portalUrl={c.portal_url} />)}
        </div>
      ) : (
        <Vacio icono={BadgeCheck} titulo="Sin plan contratado">Todavía no tenés un plan de mantenimiento con VEZZA.</Vacio>
      )}

      {c.pendientes.length > 0 && (
        <Tarjeta titulo="Pendiente de pago" icono={CalendarClock}>
          <Tabla
            claveFila={(f, i) => i}
            columnas={[
              { clave: 'concepto', titulo: 'Concepto', principal: true, render: (f) => f.concepto || 'Sin concepto' },
              { clave: 'vencimiento', titulo: 'Vence', render: (f) => fecha(f.vencimiento) },
              { clave: 'monto', titulo: 'Monto', derecha: true, render: (f) => monto(f.monto, f.moneda) },
            ]}
            filas={c.pendientes}
          />
        </Tarjeta>
      )}

      <Tarjeta titulo="Últimos pagos" icono={History}>
        <Tabla
          claveFila={(f, i) => i}
          iconoVacio={Receipt}
          vacio="Todavía no hay pagos registrados."
          columnas={[
            { clave: 'fecha', titulo: 'Fecha', render: (f) => fecha(f.fecha) },
            { clave: 'concepto', titulo: 'Concepto', principal: true, render: (f) => f.concepto || 'Pago' },
            { clave: 'metodo', titulo: 'Medio', render: (f) => f.metodo || '' },
            { clave: 'monto', titulo: 'Monto', derecha: true, render: (f) => monto(f.monto, f.moneda) },
          ]}
          filas={c.pagos}
        />
      </Tarjeta>

      <ComprobantesVezza />

      <p className="text-center text-sm text-texto-suave">
        Actualizado el {fechaHora(c.actualizado_en)} · ¿Dudas con tu cuenta? Escribile a VEZZA.
      </p>
    </div>
  );
}
