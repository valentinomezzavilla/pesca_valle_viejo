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

  describe('Pagar en el portal (acceso automático)', () => {
    const LINK = 'https://vezza.test/clientes/entrar?t=' + 'a'.repeat(64);
    const destinoDe = (res) => res.text.match(/content="0;url=([^"]+)"/)?.[1];

    it('pide el link a VEZZA con el token del sistema y salta a él', async () => {
      responder = () => respuesta(200, { data: { url: LINK } });
      const res = await admin.post('/api/vezza/acceder');
      expect(res.status).toBe(200);
      expect(res.type).toBe('text/html');
      expect(destinoDe(res)).toBe(LINK);
      expect(res.text).toContain(`href="${LINK}"`);
      expect(pedidos).toHaveLength(1);
      expect(pedidos[0].url).toBe('https://vezza.test/api/sistema-acceso');
      expect(pedidos[0].opciones.method).toBe('POST');
      expect(pedidos[0].opciones.headers.Authorization).toBe('Bearer vz_token-de-prueba');
    });

    it('si VEZZA no da el link, lleva al portal común', async () => {
      for (const falla of [() => respuesta(500, { error: 'Error interno' }), () => respuesta(401, { error: 'Token inválido' }), () => respuesta(200, {}), () => { throw new Error('timeout'); }]) {
        responder = falla;
        const res = await admin.post('/api/vezza/acceder');
        expect(res.status).toBe(200);
        expect(destinoDe(res)).toBe('https://vezza.test/clientes');
      }
    });

    it('no sigue un link que no sea del dominio de VEZZA', async () => {
      for (const ajeno of ['https://malo.test/clientes/entrar?t=1', 'javascript:alert(1)', 'no es una url', 42]) {
        responder = () => respuesta(200, { data: { url: ajeno } });
        const res = await admin.post('/api/vezza/acceder');
        expect(destinoDe(res)).toBe('https://vezza.test/clientes');
      }
    });

    it('escapa el link en la página', async () => {
      responder = () => respuesta(200, { data: { url: 'https://vezza.test/clientes/entrar?t=1&x="><script>' } });
      const res = await admin.post('/api/vezza/acceder');
      expect(res.text).not.toContain('<script>');
      expect(res.text).toContain('&amp;x=');
    });

    it('un cajero no puede y sin sesión pide ingresar, sin llamar a VEZZA', async () => {
      const { app } = await import('./helpers.js');
      const { default: request } = await import('supertest');
      expect((await (await crearCajero()).post('/api/vezza/acceder')).status).toBe(403);
      expect((await request(app).post('/api/vezza/acceder')).status).toBe(401);
      expect(pedidos).toHaveLength(0);
    });

    it('sin configurar avisa y no llama a VEZZA', async () => {
      env.VEZZA_TOKEN = undefined;
      const res = await admin.post('/api/vezza/acceder');
      expect(res.status).toBe(503);
      expect(res.body.error.codigo).toBe('VEZZA_NO_CONFIGURADO');
      expect(pedidos).toHaveLength(0);
    });
  });
});
