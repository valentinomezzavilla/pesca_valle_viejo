import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { _configurarParaTests } from '../src/modules/vezza/vezza.service.js';
import { reiniciarBase, login, crearCajero } from './helpers.js';

const CUENTA = {
  cliente: { nombre: 'Pescadería Valle Viejo' },
  sistema: { nombre: 'Sistema de gestión' },
  suscripciones: [{ plan: 'Mantenimiento', monto: '25000.00', moneda: 'ARS', frecuencia: 'mensual', modalidad: 'transferencia', estado: 'activa', pago_hasta: '2026-12-15', cobro_estado: 'al_dia', cobro_dias: 19 }],
  pagos: [],
  pendientes: [],
};

const respuesta = (status, cuerpo) => ({ status, ok: status >= 200 && status < 300, json: async () => cuerpo });

describe('Acceder a VEZZA', () => {
  let admin;
  let pedidos;
  let responder;

  beforeEach(async () => {
    await reiniciarBase();
    admin = await login();
    pedidos = [];
    responder = () => respuesta(200, { data: CUENTA });
    env.VEZZA_URL = 'https://vezza.test/';
    env.VEZZA_TOKEN = 'vz_token-de-prueba';
    _configurarParaTests({
      fetchImpl: async (url, opciones) => {
        pedidos.push({ url, opciones });
        return responder();
      },
    });
  });

  afterEach(() => {
    env.VEZZA_URL = undefined;
    env.VEZZA_TOKEN = undefined;
    vi.useRealTimers();
  });

  it('el dueño ve su cuenta, pedida a VEZZA con el token del sistema', async () => {
    const res = await admin.get('/api/vezza/cuenta');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ...CUENTA, desactualizado: false });
    expect(res.body.actualizado_en).toBeTruthy();
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0].url).toBe('https://vezza.test/api/sistema-cuenta');
    expect(pedidos[0].opciones.headers.Authorization).toBe('Bearer vz_token-de-prueba');
  });

  it('el token nunca llega al navegador', async () => {
    const res = await admin.get('/api/vezza/cuenta');
    expect(JSON.stringify(res.body)).not.toContain('vz_token-de-prueba');
  });

  it('un cajero no puede entrar', async () => {
    const cajero = await crearCajero();
    const res = await cajero.get('/api/vezza/cuenta');
    expect(res.status).toBe(403);
    expect(pedidos).toHaveLength(0);
  });

  it('sin sesión pide ingresar', async () => {
    const { app } = await import('./helpers.js');
    const { default: request } = await import('supertest');
    expect((await request(app).get('/api/vezza/cuenta')).status).toBe(401);
  });

  it('sin configurar avisa y no llama a VEZZA', async () => {
    env.VEZZA_TOKEN = undefined;
    const res = await admin.get('/api/vezza/cuenta');
    expect(res.status).toBe(503);
    expect(res.body.error.codigo).toBe('VEZZA_NO_CONFIGURADO');
    expect(pedidos).toHaveLength(0);
  });

  it('guarda la respuesta 5 minutos y "Actualizar" respeta un mínimo de 30 segundos', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await admin.get('/api/vezza/cuenta');
    await admin.get('/api/vezza/cuenta');
    expect(pedidos).toHaveLength(1);

    await admin.get('/api/vezza/cuenta?actualizar=1');
    expect(pedidos).toHaveLength(1);

    vi.setSystemTime(Date.now() + 31_000);
    await admin.get('/api/vezza/cuenta?actualizar=1');
    expect(pedidos).toHaveLength(2);

    vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
    await admin.get('/api/vezza/cuenta');
    expect(pedidos).toHaveLength(3);
  });

  it('si VEZZA no responde, muestra lo último que vio marcado como desactualizado', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await admin.get('/api/vezza/cuenta');
    responder = () => {
      throw new Error('timeout');
    };
    vi.setSystemTime(Date.now() + 6 * 60_000);
    const res = await admin.get('/api/vezza/cuenta');
    expect(res.status).toBe(200);
    expect(res.body.desactualizado).toBe(true);
    expect(res.body.cliente.nombre).toBe('Pescadería Valle Viejo');
  });

  it('si VEZZA no responde y no hay nada guardado, da un error claro', async () => {
    responder = () => respuesta(500, { error: 'Error interno' });
    const res = await admin.get('/api/vezza/cuenta');
    expect(res.status).toBe(502);
    expect(res.body.error.codigo).toBe('VEZZA_SIN_CONEXION');
  });

  it('si VEZZA ya no reconoce el token, no muestra datos viejos', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await admin.get('/api/vezza/cuenta');
    responder = () => respuesta(401, { error: 'Token inválido' });
    vi.setSystemTime(Date.now() + 6 * 60_000);
    const res = await admin.get('/api/vezza/cuenta');
    expect(res.status).toBe(502);
    expect(res.body.error.codigo).toBe('VEZZA_TOKEN_INVALIDO');
  });
});
