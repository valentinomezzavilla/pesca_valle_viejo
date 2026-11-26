import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { ErrorApp } from '../../lib/errores.js';

// Estado de la cuenta del negocio con VEZZA, leído del admin de VEZZA con el token de este sistema.
// El token nunca sale del servidor: el navegador solo habla con /api/vezza.
// Es solo informativo: si VEZZA no responde, el sistema sigue andando igual y se muestra lo último que se vio.

const CACHE_MS = 5 * 60_000; // la cuenta cambia poco: se pide a VEZZA como mucho cada 5 minutos
const ACTUALIZAR_MIN_MS = 30_000; // el botón "Actualizar" no puede pedir más seguido que esto
const TIMEOUT_MS = 8_000;

let cache = null; // { datos, en }
let pedir = (url, opciones) => fetch(url, opciones);

/** Solo para tests: reemplaza fetch y vacía la caché. */
export function _configurarParaTests({ fetchImpl } = {}) {
  if (fetchImpl) pedir = fetchImpl;
  cache = null;
}

export const configurado = () => Boolean(env.VEZZA_URL && env.VEZZA_TOKEN);

const conEstado = (desactualizado) => ({ ...cache.datos, actualizado_en: new Date(cache.en).toISOString(), desactualizado });

export async function obtenerCuenta({ actualizar = false } = {}) {
  if (!configurado()) {
    throw new ErrorApp('La conexión con VEZZA todavía no está configurada. Avisale a VEZZA para que la active.', { codigo: 'VEZZA_NO_CONFIGURADO', status: 503 });
  }
  const edad = cache ? Date.now() - cache.en : Infinity;
  if (edad < (actualizar ? ACTUALIZAR_MIN_MS : CACHE_MS)) return conEstado(false);

  let res;
  try {
    res = await pedir(`${env.VEZZA_URL.replace(/\/+$/, '')}/api/sistema-cuenta`, {
      headers: { Authorization: `Bearer ${env.VEZZA_TOKEN}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    logger.warn({ err: err?.message }, 'VEZZA no respondió');
    return ultimoConocido();
  }

  if (res.status === 401) {
    // El token ya no vale (lo regeneraron o borraron el sistema): no se muestran datos viejos como si siguieran conectados.
    cache = null;
    throw new ErrorApp('VEZZA no reconoce este sistema. Avisale a VEZZA para que revise la conexión.', { codigo: 'VEZZA_TOKEN_INVALIDO', status: 502 });
  }
  const cuerpo = res.ok ? await res.json().catch(() => null) : null;
  if (!cuerpo?.data) {
    logger.warn({ status: res.status }, 'VEZZA respondió con un error');
    return ultimoConocido();
  }
  cache = { datos: cuerpo.data, en: Date.now() };
  return conEstado(false);
}

function ultimoConocido() {
  if (cache) return conEstado(true);
  throw new ErrorApp('No pudimos conectarnos con VEZZA. Probá de nuevo en unos minutos.', { codigo: 'VEZZA_SIN_CONEXION', status: 502 });
}
