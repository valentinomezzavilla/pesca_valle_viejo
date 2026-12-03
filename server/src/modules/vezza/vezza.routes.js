import { Router } from 'express';
import { requierePermiso } from '../../middlewares/auth.js';
import * as service from './vezza.service.js';
import * as comprobantes from './vezza.comprobantes.js';

export const vezzaRouter = Router();

// GET /api/vezza/cuenta[?actualizar=1] → la cuenta del negocio con VEZZA (solo el dueño).
vezzaRouter.get('/cuenta', requierePermiso('vezza.ver'), async (req, res) => {
  res.json(await service.obtenerCuenta({ actualizar: req.query.actualizar === '1' }));
});

// GET /api/vezza/comprobantes → los comprobantes de pago de VEZZA copiados en este sistema (antes copia lo nuevo).
vezzaRouter.get('/comprobantes', requierePermiso('vezza.ver'), async (_req, res) => {
  res.json(await comprobantes.listarComprobantes());
});

// GET /api/vezza/comprobantes/:numero → uno, completo, para imprimirlo.
vezzaRouter.get('/comprobantes/:numero', requierePermiso('vezza.ver'), async (req, res) => {
  res.json(await comprobantes.obtenerComprobante(req.params.numero));
});

const escaparHtml = (texto) => texto.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// POST /api/vezza/acceder → abre el portal de VEZZA con la sesión del negocio ya iniciada (solo el dueño). Lo usa el botón "Pagar en
// el portal", un formulario que abre una pestaña nueva. Responde una página que salta a VEZZA y no un 303: helmet manda
// form-action 'self' y Chrome no deja que un formulario termine en otro dominio por un redireccionamiento.
vezzaRouter.post('/acceder', requierePermiso('vezza.ver'), async (_req, res) => {
  const destino = escaparHtml(await service.urlDelPortal());
  res.set('Cache-Control', 'no-store').type('html').send(
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${destino}"><title>Yendo al portal de VEZZA</title></head>` +
      `<body><p>Yendo al portal de VEZZA… Si no pasa nada, <a href="${destino}">continuá acá</a>.</p></body></html>`,
  );
});
