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
