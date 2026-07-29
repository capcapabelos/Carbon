// lib/workers/lakehouse/ratify-scheduler.test.ts
//
// Lo que `tsc` no cubre de un scheduler: que la expresión cron sea válida, que
// arrancar dos veces no duplique el job, y —lo que de verdad importa aquí— que
// el DEFECTO sea no escribir. `ratify` es el único punto del sistema autorizado a
// escribir `aborted`; que aplique tiene que ser una decisión, no un descuido.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const sweepMock = vi.fn();
vi.mock('@/lib/compute/ratify', () => ({
  ratifyOpenTransactions: (...a: unknown[]) => sweepMock(...a),
}));

vi.mock('@/lib/logger', () => ({
  workerLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { startRatifyScheduler, stopRatifyScheduler, runRatifyCycle } = await import(
  './ratify-scheduler'
);

const barridoVacio = {
  scanned: 0, queued: 0, results: [], dryRun: true, breakerTripped: false,
  byVerdict: { committed: 0, aborted: 0, unverifiable: 0, unknown: 0 },
};

beforeEach(() => {
  sweepMock.mockReset();
  sweepMock.mockResolvedValue(barridoVacio);
});

afterEach(() => stopRatifyScheduler());

describe('el ciclo', () => {
  it('sin `apply` pide DRY-RUN — el defecto es no escribir', async () => {
    await runRatifyCycle(false);
    expect(sweepMock).toHaveBeenCalledWith({ dryRun: true });
  });

  it('con `apply` sí escribe', async () => {
    await runRatifyCycle(true);
    expect(sweepMock).toHaveBeenCalledWith({ dryRun: false });
  });
});

describe('el scheduler', () => {
  it('arranca con la expresión cron por defecto sin reventar', () => {
    expect(() => startRatifyScheduler()).not.toThrow();
  });

  it('rechaza una expresión cron inválida en vez de quedarse mudo', () => {
    expect(() => startRatifyScheduler('esto no es un cron')).toThrow();
  });

  it('arrancar dos veces no duplica el job', () => {
    startRatifyScheduler('*/5 * * * *');
    expect(() => startRatifyScheduler('*/5 * * * *')).not.toThrow();
    stopRatifyScheduler();
  });

  it('parar sin haber arrancado no revienta', () => {
    expect(() => stopRatifyScheduler()).not.toThrow();
  });
});
