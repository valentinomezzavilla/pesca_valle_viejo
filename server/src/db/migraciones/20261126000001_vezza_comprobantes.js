// Copia de los comprobantes de pago que VEZZA (quien hizo y mantiene el sistema) le emite al negocio. VEZZA es la fuente: acá se
// guarda cada uno por número tal como llegó (solo puede cambiar a anulado) y se ven aunque VEZZA no responda.
// vezza_sincronizacion guarda hasta dónde se copió (el cursor que se le manda a VEZZA en el próximo pedido).
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE vezza_comprobantes (
      numero           TEXT PRIMARY KEY,
      emitido_en       TEXT NOT NULL,
      anulado          BOOLEAN NOT NULL DEFAULT FALSE,
      anulado_en       TEXT,
      motivo_anulacion TEXT,
      actualizado_en   TEXT NOT NULL,
      datos            JSONB NOT NULL,
      copiado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE vezza_sincronizacion (
      clave          TEXT PRIMARY KEY,
      valor          TEXT,
      actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

export async function down(knex) {
  await knex.raw('DROP TABLE vezza_sincronizacion; DROP TABLE vezza_comprobantes;');
}
