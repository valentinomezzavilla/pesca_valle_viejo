import { db } from '../../config/db.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { ErrorNoEncontrado } from '../../lib/errores.js';
import { configurado, pedirAVezza } from './vezza.service.js';

// Copia local de los comprobantes de pago que VEZZA le emite al negocio. VEZZA es la fuente: este sistema le pide lo que cambió
// desde la última vez (con un cursor) y lo guarda por número. Repetir la copia no duplica nada, y un comprobante anulado nunca
// vuelve a vigente. La lista sale de esta base, así que se ve aunque VEZZA no responda.

const CLAVE_CURSOR = 'comprobantes_cursor';
const PAGINAS_MAX = 50; // 200 por página: alcanza y sobra; si no, sigue en la próxima copia
const SINCRONIZAR_CADA_MS = 6 * 60 * 60_000;
const ESPERA_AL_ABRIR_MS = 6_000; // al abrir el módulo se espera la copia como mucho esto; si tarda, se muestra lo guardado
const NUMERO = /^0001-\d{8}$/;

let enCurso = null;

/** Copia lo nuevo de VEZZA. Si ya hay una copia en curso, devuelve esa (nunca corren dos a la vez). */
export function sincronizarComprobantes() {
  if (!configurado()) return Promise.resolve({ copiados: 0 });
  enCurso ??= copiar().finally(() => {
    enCurso = null;
  });
  return enCurso;
}

async function copiar() {
  let cursor = (await db('vezza_sincronizacion').where({ clave: CLAVE_CURSOR }).first())?.valor ?? '';
  let copiados = 0;
  for (let pagina = 0; pagina < PAGINAS_MAX; pagina++) {
    const r = await pedirAVezza(`/api/sistema-comprobantes${cursor ? `?desde=${encodeURIComponent(cursor)}` : ''}`);
    const { comprobantes = [], siguiente = null, hay_mas: hayMas = false } = r;
    await db.transaction(async (trx) => {
      for (const c of comprobantes) {
        if (!NUMERO.test(String(c?.numero)) || typeof c.datos !== 'object' || c.datos === null) continue;
        await trx.raw(
          `INSERT INTO vezza_comprobantes (numero, emitido_en, anulado, anulado_en, motivo_anulacion, actualizado_en, datos)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (numero) DO UPDATE SET
             anulado = vezza_comprobantes.anulado OR EXCLUDED.anulado,
             anulado_en = COALESCE(vezza_comprobantes.anulado_en, EXCLUDED.anulado_en),
             motivo_anulacion = COALESCE(vezza_comprobantes.motivo_anulacion, EXCLUDED.motivo_anulacion),
             actualizado_en = EXCLUDED.actualizado_en,
             datos = vezza_comprobantes.datos,
             copiado_en = now()`,
          [c.numero, String(c.emitido_en ?? ''), Boolean(c.anulado), c.anulado_en ?? null, c.motivo_anulacion ?? null, String(c.actualizado_en ?? ''), JSON.stringify(c.datos)],
        );
        copiados++;
      }
      if (siguiente && siguiente !== cursor) {
        await trx('vezza_sincronizacion').insert({ clave: CLAVE_CURSOR, valor: siguiente, actualizado_en: trx.fn.now() })
          .onConflict('clave').merge();
      }
    });
    cursor = siguiente ?? cursor;
    if (!hayMas) break;
  }
  return { copiados };
}

/** Lo que muestra la lista: copia primero (esperando poco) y siempre responde con lo que hay guardado. */
export async function listarComprobantes() {
  let desactualizado = false;
  if (configurado()) {
    try {
      await Promise.race([
        sincronizarComprobantes(),
        new Promise((_, rechazar) => setTimeout(() => rechazar(new Error('La copia tardó más de lo esperado')), ESPERA_AL_ABRIR_MS).unref()),
      ]);
    } catch (err) {
      desactualizado = true;
      logger.warn({ err: err?.message }, 'No se pudieron copiar los comprobantes de VEZZA');
    }
  }
  const filas = await db('vezza_comprobantes').orderBy('numero', 'desc').select('numero', 'anulado', 'motivo_anulacion', 'datos');
  const ultima = await db('vezza_sincronizacion').where({ clave: CLAVE_CURSOR }).first('actualizado_en');
  return {
    comprobantes: filas.map((f) => ({
      numero: f.numero,
      fecha: f.datos.fecha,
      concepto: f.datos.concepto,
      monto: f.datos.monto,
      moneda: f.datos.moneda,
      anulado: f.anulado,
      motivo_anulacion: f.motivo_anulacion,
    })),
    copiado_en: ultima?.actualizado_en ?? null,
    desactualizado,
  };
}

export async function obtenerComprobante(numero) {
  if (!NUMERO.test(String(numero))) throw new ErrorNoEncontrado('El comprobante');
  const f = await db('vezza_comprobantes').where({ numero }).first();
  if (!f) throw new ErrorNoEncontrado('El comprobante');
  return { numero: f.numero, anulado: f.anulado, anulado_en: f.anulado_en, motivo_anulacion: f.motivo_anulacion, ...f.datos };
}

/** Al arrancar el servidor: una copia enseguida y después cada 6 horas. Nunca tira abajo el servidor. */
export function iniciarCopiaPeriodica() {
  if (!configurado() || env.NODE_ENV === 'test') return;
  const copiarYa = () => sincronizarComprobantes().then(
    (r) => r.copiados && logger.info(`Comprobantes de VEZZA copiados: ${r.copiados}`),
    (err) => logger.warn({ err: err?.message }, 'No se pudieron copiar los comprobantes de VEZZA'),
  );
  copiarYa();
  setInterval(copiarYa, SINCRONIZAR_CADA_MS).unref();
}

