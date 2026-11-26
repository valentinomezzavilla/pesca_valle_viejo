import { Router } from 'express';
import { requierePermiso } from '../../middlewares/auth.js';
import * as service from './vezza.service.js';

export const vezzaRouter = Router();

// GET /api/vezza/cuenta[?actualizar=1] → la cuenta del negocio con VEZZA (solo el dueño).
vezzaRouter.get('/cuenta', requierePermiso('vezza.ver'), async (req, res) => {
  res.json(await service.obtenerCuenta({ actualizar: req.query.actualizar === '1' }));
});
