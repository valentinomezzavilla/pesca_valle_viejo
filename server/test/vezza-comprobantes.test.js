import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { env } from '../src/config/env.js';
import { _configurarParaTests } from '../src/modules/vezza/vezza.service.js';
import { sincronizarComprobantes } from '../src/modules/vezza/vezza.comprobantes.js';
import { db, reiniciarBase, login, crearCajero } from './helpers.js';

const comprobante = (n, extra = {}) => ({
  numero: `0001-${String(n).padStart(8, '0')}`,
  emitido_en: '2026-12-03 10:00:00',
  anulado: false,
  anulado_en: null,
  motivo_anulacion: null,
  actualizado_en: `2026-12-03 10:00:0${n}`,
  datos: { numero: `0001-${String(n).padStart(8, '0')}`, fecha: '2026-12-03', concepto: `Mantenimiento · mes ${n}`, monto: '45000.00', moneda: 'ARS', medio: 'Transferencia', cliente: { nombre: 'Pescadería Valle Viejo' }, emisor: { nombre: 'VEZZA' }, periodo: null, leyenda: 'Comprobante no válido como factura' },
  ...extra,
});
const respuesta = (status, cuerpo) => ({ status, ok: status >= 200 && status < 300, json: async () => cuerpo });

describe('Comprobantes de VEZZA copiados en el sistema', () => {
  let admin;
  let pedidos;
  let paginas; // cursor → respuesta
  let responder;

  beforeEach(async () => {
    await reiniciarBase();
    admin = await login();
    pedidos = [];
    paginas = {};
    responder = (url) => {
      const desde = new URL(url).searchParams.get('desde') ?? '';
      return respuesta(200, { data: paginas[desde] ?? { comprobantes: [], siguiente: desde || null, hay_mas: false } });
    };
    env.VEZZA_URL = 'https://vezza.test';
    env.VEZZA_TOKEN = 'vz_token-de-prueba';
    _configurarParaTests({
      fetchImpl: async (url, opciones) => {
        pedidos.push({ url, opciones });
        return responder(url);
      },
    });
  });

  afterEach(() => {
    env.VEZZA_URL = undefined;
    env.VEZZA_TOKEN = undefined;
  });

  it('copia los comprobantes, guarda el cursor y la próxima vez pide solo lo nuevo', async () => {
    paginas[''] = { comprobantes: [comprobante(1), comprobante(2)], siguiente: 'c2', hay_mas: false };
    const res = await admin.get('/api/vezza/comprobantes');
    expect(res.status).toBe(200);
    expect(res.body.desactualizado).toBe(false);
    expect(res.body.comprobantes.map((c) => c.numero)).toEqual(['0001-00000002', '0001-00000001']);
    expect(res.body.comprobantes[0]).toEqual({ numero: '0001-00000002', fecha: '2026-12-03', concepto: 'Mantenimiento · mes 2', monto: '45000.00', moneda: 'ARS', anulado: false, motivo_anulacion: null });
    expect(pedidos[0].url).toBe('https://vezza.test/api/sistema-comprobantes');
    expect(pedidos[0].opciones.headers.Authorization).toBe('Bearer vz_token-de-prueba');

    paginas.c2 = { comprobantes: [comprobante(3)], siguiente: 'c3', hay_mas: false };
    const res2 = await admin.get('/api/vezza/comprobantes');
    expect(pedidos[1].url).toBe('https://vezza.test/api/sistema-comprobantes?desde=c2');
    expect(res2.body.comprobantes).toHaveLength(3);
  });

  it('sigue las páginas mientras haya más', async () => {
    paginas[''] = { comprobantes: [comprobante(1)], siguiente: 'c1', hay_mas: true };
    paginas.c1 = { comprobantes: [comprobante(2)], siguiente: 'c2', hay_mas: false };
    expect(await sincronizarComprobantes()).toEqual({ copiados: 2 });
    expect(Number((await db('vezza_comprobantes').count('* as n').first()).n)).toBe(2);
  });

  it('copiar dos veces lo mismo no duplica, y la anulación llega', async () => {
    paginas[''] = { comprobantes: [comprobante(1)], siguiente: 'c1', hay_mas: false };
    await sincronizarComprobantes();
    paginas.c1 = { comprobantes: [comprobante(1, { anulado: true, anulado_en: '2026-12-04 09:00:00', motivo_anulacion: 'Se borró el pago' })], siguiente: 'c1b', hay_mas: false };
    await sincronizarComprobantes();
    const filas = await db('vezza_comprobantes');
    expect(filas).toHaveLength(1);
    expect(filas[0].anulado).toBe(true);
    expect(filas[0].motivo_anulacion).toBe('Se borró el pago');
  });

  it('un comprobante anulado nunca vuelve a vigente ni cambia lo que dice', async () => {
    paginas[''] = { comprobantes: [comprobante(1, { anulado: true, motivo_anulacion: 'Se borró el pago' })], siguiente: 'c1', hay_mas: false };
    await sincronizarComprobantes();
    paginas.c1 = { comprobantes: [comprobante(1, { datos: { ...comprobante(1).datos, monto: '1.00' } })], siguiente: 'c2', hay_mas: false };
    await sincronizarComprobantes();
    const f = await db('vezza_comprobantes').first();
    expect(f.anulado).toBe(true);
    expect(f.datos.monto).toBe('45000.00');
  });

  it('descarta lo que no tiene forma de comprobante', async () => {
    paginas[''] = { comprobantes: [{ numero: "1'; DROP TABLE x", datos: {} }, { numero: '0001-00000009', datos: null }, comprobante(1)], siguiente: 'c1', hay_mas: false };
    expect(await sincronizarComprobantes()).toEqual({ copiados: 1 });
  });

  it('con VEZZA caído muestra lo ya copiado marcado como desactualizado', async () => {
    paginas[''] = { comprobantes: [comprobante(1)], siguiente: 'c1', hay_mas: false };
    await sincronizarComprobantes();
    responder = () => {
      throw new Error('timeout');
    };
    const res = await admin.get('/api/vezza/comprobantes');
    expect(res.status).toBe(200);
    expect(res.body.desactualizado).toBe(true);
    expect(res.body.comprobantes).toHaveLength(1);
  });

  it('un token rechazado no borra lo ya copiado', async () => {
    paginas[''] = { comprobantes: [comprobante(1)], siguiente: 'c1', hay_mas: false };
    await sincronizarComprobantes();
    responder = () => respuesta(401, { error: 'Token inválido' });
    await expect(sincronizarComprobantes()).rejects.toMatchObject({ codigo: 'VEZZA_TOKEN_INVALIDO' });
    expect((await admin.get('/api/vezza/comprobantes')).body.comprobantes).toHaveLength(1);
  });

  it('dos copias a la vez hacen un solo pedido', async () => {
    paginas[''] = { comprobantes: [comprobante(1)], siguiente: 'c1', hay_mas: false };
    await Promise.all([sincronizarComprobantes(), sincronizarComprobantes()]);
    expect(pedidos).toHaveLength(1);
  });

  it('el detalle sale de la base local para imprimirlo', async () => {
    paginas[''] = { comprobantes: [comprobante(1)], siguiente: 'c1', hay_mas: false };
    await sincronizarComprobantes();
    const res = await admin.get('/api/vezza/comprobantes/0001-00000001');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ numero: '0001-00000001', anulado: false, concepto: 'Mantenimiento · mes 1', leyenda: 'Comprobante no válido como factura' });
    expect((await admin.get('/api/vezza/comprobantes/0001-00000099')).status).toBe(404);
    expect((await admin.get('/api/vezza/comprobantes/cualquiera')).status).toBe(404);
  });

  it('un cajero no los ve', async () => {
    const cajero = await crearCajero();
    expect((await cajero.get('/api/vezza/comprobantes')).status).toBe(403);
    expect((await cajero.get('/api/vezza/comprobantes/0001-00000001')).status).toBe(403);
  });

  it('sin la conexión configurada muestra lo que hay sin llamar a VEZZA', async () => {
    env.VEZZA_TOKEN = undefined;
    const res = await admin.get('/api/vezza/comprobantes');
    expect(res.status).toBe(200);
    expect(res.body.comprobantes).toEqual([]);
    expect(pedidos).toHaveLength(0);
  });
});
