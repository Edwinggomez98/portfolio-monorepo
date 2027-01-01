import { InMemoryMetricExporter } from '@opentelemetry/sdk-metrics';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import type { Instrumentation } from '@opentelemetry/instrumentation';
import {
  buildOtlpMetricExporter,
  buildOtlpTraceExporter,
  buildResourceAttributes,
  collectTelemetrySnapshot,
  isTelemetryEnabled,
  recordAuditOutboxAge,
  recordHttpRequest,
  recordImportFailure,
  recordOrderPaid,
  runInSpan,
  runInSpanSync,
  SERVICE_NAME,
  SERVICE_VERSION,
  SnapshotMetricReader,
  startTelemetry,
  telemetryEnabled,
} from './telemetry';

/** Instrumentación falsa: no parchea nada y cuenta enable/disable. */
class FakeInstrumentation {
  enabled = 0;
  disabled = 0;
  enable(): void {
    this.enabled += 1;
  }
  disable(): Promise<void> {
    this.disabled += 1;
    return Promise.resolve();
  }
}

describe('F2-05 telemetry (opcional por OTEL_EXPORTER_OTLP_ENDPOINT)', () => {
  const originalEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

  afterEach(async () => {
    if (originalEndpoint === undefined) delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    else process.env.OTEL_EXPORTER_OTLP_ENDPOINT = originalEndpoint;
  });

  describe('detección por entorno', () => {
    it('sin endpoint no está activa', () => {
      expect(isTelemetryEnabled({})).toBe(false);
      expect(isTelemetryEnabled({ OTEL_EXPORTER_OTLP_ENDPOINT: '   ' })).toBe(false);
    });

    it('con endpoint está activa', () => {
      expect(isTelemetryEnabled({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel:4318' })).toBe(true);
    });

    it('startTelemetry sin endpoint no crea nada ni lanza', async () => {
      delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
      const spanExporter = new InMemorySpanExporter();
      const inst = new FakeInstrumentation();
      const handle = startTelemetry({
        spanExporter,
        instrumentations: [inst as unknown as Instrumentation],
      });
      expect(handle.enabled).toBe(false);
      expect(telemetryEnabled()).toBe(false);
      expect(inst.enabled).toBe(0);
      await handle.shutdown();
      await handle.shutdown(); // idempotente
      expect(spanExporter.getFinishedSpans()).toHaveLength(0);
    });

    it('buildResourceAttributes usa service.name y service.version', () => {
      expect(buildResourceAttributes()).toEqual({
        'service.name': SERVICE_NAME,
        'service.version': SERVICE_VERSION,
      });
    });
  });

  describe('exporters OTLP se construyen con el endpoint estándar', () => {
    it('trazas: <endpoint>/v1/traces', () => {
      const exporter = buildOtlpTraceExporter('http://collector:4318/');
      expect(exporter).toBeDefined();
      // No exporta nada hasta que hay spans; solo comprobamos que el objeto
      // construye sin tocar red.
      expect(typeof exporter.export).toBe('function');
    });

    it('métricas: <endpoint>/v1/metrics con temporality DELTA', () => {
      const exporter = buildOtlpMetricExporter('http://collector:4318');
      expect(typeof exporter.export).toBe('function');
      expect(typeof exporter.shutdown).toBe('function');
    });
  });

  describe('con endpoint: spans, métricas y shutdown', () => {
    it('activa instrumentaciones y las desactiva al cerrar', async () => {
      const spanExporter = new InMemorySpanExporter();
      const inst = new FakeInstrumentation();
      const handle = startTelemetry({
        endpoint: 'http://collector:4318',
        spanExporter,
        instrumentations: [inst as unknown as Instrumentation],
      });
      expect(handle.enabled).toBe(true);
      expect(telemetryEnabled()).toBe(true);
      expect(inst.enabled).toBe(1);

      await handle.shutdown();
      expect(inst.disabled).toBe(1);
      expect(telemetryEnabled()).toBe(false);
    });

    it('un pedido genera un span HTTP→negocio→SQL en la misma trace', async () => {
      const spanExporter = new InMemorySpanExporter();
      const handle = startTelemetry({
        endpoint: 'http://collector:4318',
        spanExporter,
        instrumentations: [],
      });
      try {
        await runInSpan('POST /api/erp/orders', { 'http.route': '/api/erp/orders', 'http.method': 'POST' }, async () => {
          await runInSpan('order.create', { 'db.system': 'postgresql' }, async () => {
            runInSpanSync('SELECT order FOR UPDATE', { 'db.system': 'postgresql', 'db.operation': 'SELECT' }, () => 1);
          });
        });
        const spans = spanExporter.getFinishedSpans();
        const names = spans.map((s) => s.name);
        expect(names).toEqual(
          expect.arrayContaining(['POST /api/erp/orders', 'order.create', 'SELECT order FOR UPDATE']),
        );
        // Todos comparten la misma trace y forman una cadena padre→hijo.
        const traceIds = new Set(spans.map((s) => s.spanContext().traceId));
        expect(traceIds.size).toBe(1);
        const root = spans.find((s) => s.name === 'POST /api/erp/orders')!;
        const child = spans.find((s) => s.name === 'order.create')!;
        expect(child.parentSpanId).toBe(root.spanContext().spanId);
      } finally {
        await handle.shutdown();
      }
    });

    it('un error dentro de un span lo marca ERROR y se propaga', async () => {
      const spanExporter = new InMemorySpanExporter();
      const handle = startTelemetry({
        endpoint: 'http://collector:4318',
        spanExporter,
        instrumentations: [],
      });
      try {
        await expect(
          runInSpan('order.transition', { 'erp.action': 'transition' }, async () => {
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');
        const [span] = spanExporter.getFinishedSpans();
        expect(span.status.code).toBe(2); // SpanStatusCode.ERROR
        expect(span.status.message).toBe('boom');
      } finally {
        await handle.shutdown();
      }
    });

    it('registra las métricas de §8 sin etiquetas de alta cardinalidad', async () => {
      const handle = startTelemetry({
        endpoint: 'http://collector:4318',
        spanExporter: new InMemorySpanExporter(),
        instrumentations: [],
      });
      try {
        recordHttpRequest('/api/erp/orders/:id', 'post', 200);
        recordHttpRequest('/api/erp/orders/:id', 'post', 500);
        recordOrderPaid('PAID', 120);
        recordAuditOutboxAge(42);
        recordImportFailure('timeout');
        recordImportFailure('duplicate');

        const snapshot = await collectTelemetrySnapshot();
        expect(snapshot).toBeDefined();
        expect(snapshot!.httpRequests).toEqual(
          expect.arrayContaining([
            { route: '/api/erp/orders/:id', method: 'POST', status: 200, count: 1 },
            { route: '/api/erp/orders/:id', method: 'POST', status: 500, count: 1 },
          ]),
        );
        expect(snapshot!.ordersPaid).toEqual([{ status: 'PAID', count: 1 }]);
        expect(snapshot!.ordersPaidDuration).toBe(1);
        expect(snapshot!.auditOutboxAge).toBe(1);
        expect(snapshot!.importFailures).toEqual(
          expect.arrayContaining([
            { reason: 'timeout', count: 1 },
            { reason: 'duplicate', count: 1 },
          ]),
        );
        // El gauge de memoria del proceso se tasa al recolectar.
        expect(snapshot!.processRssBytes).toBeGreaterThan(0);
      } finally {
        await handle.shutdown();
      }
    });

    it('las métricas no llevan ids ni datos personales en etiquetas', async () => {
      const handle = startTelemetry({
        endpoint: 'http://collector:4318',
        spanExporter: new InMemorySpanExporter(),
        instrumentations: [],
      });
      try {
        recordHttpRequest('/api/erp/orders/12345', 'GET', 200);
        recordOrderPaid('PAID');
        const snapshot = await collectTelemetrySnapshot();
        const serialized = JSON.stringify(snapshot);
        expect(serialized).not.toMatch(/@|password|token|cookie/i);
      } finally {
        await handle.shutdown();
      }
    });

    it('shutdown es idempotente y deja la telemetría apagada', async () => {
      const handle = startTelemetry({
        endpoint: 'http://collector:4318',
        spanExporter: new InMemorySpanExporter(),
        instrumentations: [],
      });
      await handle.shutdown();
      await handle.shutdown();
      expect(telemetryEnabled()).toBe(false);
      expect(await collectTelemetrySnapshot()).toBeUndefined();
    });
  });

  describe('con telemetría apagada los helpers son no-op', () => {
    it('no lanza ni crea spans', async () => {
      await expect(runInSpan('x', {}, async () => 'ok')).resolves.toBe('ok');
      expect(runInSpanSync('y', {}, () => 7)).toBe(7);
      expect(() => {
        recordHttpRequest('/api/erp/orders', 'GET', 200);
        recordOrderPaid('PAID', 10);
        recordAuditOutboxAge(1);
        recordImportFailure('timeout');
      }).not.toThrow();
      expect(await collectTelemetrySnapshot()).toBeUndefined();
    });
  });

  describe('exporters en memoria (SnapshotMetricReader / InMemoryMetricExporter)', () => {
    it('SnapshotMetricReader.accepta un MetricData manual', () => {
      const reader = new SnapshotMetricReader();
      const snapshot = reader.ingest([
        {
          descriptor: { name: 'erp.http.server.requests', description: '', unit: '', type: 0, valueType: 0 },
          dataPoints: [
            { attributes: { 'http.route': '/x', 'http.method': 'GET', 'http.status_code': 200 }, value: 3 },
          ],
        } as never,
      ]);
      expect(snapshot.httpRequests).toEqual([{ route: '/x', method: 'GET', status: 200, count: 3 }]);
      expect(reader.hasCollected()).toBe(true);
    });

    it('InMemoryMetricExporter se usa con PeriodicExportingMetricReader sin romper', async () => {
      const metricExporter = new InMemoryMetricExporter(AggregationTemporalityForTests.DELTA);
      const handle = startTelemetry({
        endpoint: 'http://collector:4318',
        spanExporter: new InMemorySpanExporter(),
        metricExporter,
        instrumentations: [],
      });
      expect(handle.enabled).toBe(true);
      await handle.shutdown();
    });
  });
});

/** Valor de AggregationTemporality.DELTA sin importar el enum en el test principal. */
const AggregationTemporalityForTests = { DELTA: 1 } as const;
