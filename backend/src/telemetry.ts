import {
  metrics,
  SpanKind,
  SpanStatusCode,
  trace,
  context,
  type Attributes,
  type Counter,
  type Histogram,
  type Meter,
  type ObservableGauge,
  type Tracer,
} from '@opentelemetry/api';
import { AsyncHooksContextManager } from '@opentelemetry/context-async-hooks';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import type { Instrumentation } from '@opentelemetry/instrumentation';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { Resource } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  BasicTracerProvider,
  SimpleSpanProcessor,
  type ReadableSpan,
  type SpanExporter,
} from '@opentelemetry/sdk-trace-base';
import {
  AggregationTemporality,
  MeterProvider,
  MetricReader,
  PeriodicExportingMetricReader,
  type MetricData,
  type MetricReaderOptions,
  type PushMetricExporter,
} from '@opentelemetry/sdk-metrics';

/**
 * F2-05 — Trazas y métricas opcionales por OTLP (PLAN_REFORMA_ERP §8).
 *
 * - Se activa SOLO si `OTEL_EXPORTER_OTLP_ENDPOINT` tiene valor. Sin endpoint,
 *   `startTelemetry()` no crea exporters, ni providers, ni instrumentaciones:
 *   el coste es un `if`. Los helpers de negocio (`recordHttpRequest`,
 *   `recordOrderPaid`, `recordImportFailure`, `runInSpan`…) son no-op.
 * - `main.ts` lo importa como PRIMERO: las instrumentaciones (`http`, `express`,
 *   `pg`, `ioredis`) parchean los módulos al cargarse, así que tienen que
 *   ejecutarse antes de importar Nest, TypeORM y BullMQ.
 * - Sin etiquetas de alta cardinalidad ni datos personales: en HTTP se usa
 *   `http.route` (plantilla `/api/erp/orders/:id`), nunca la URL cruda; `pg` y
 *   `ioredis` no reportan parámetros ni valores; las importaciones usan una
 *   causa (`reason`) acotada. El recurso lleva `service.name`/`service.version`.
 * - Memoria acotada (riesgo 9 del plan: 512 MB en Render gratis): batches de
 *   spans de `ERP_OTEL_MAX_SPANS` (2048), temporality DELTA y atributos de
 *   cardinalidad fija por operación.
 */

/** Atributos de recurso (`service.name` / `service.version`, no etiquetas). */
export const SERVICE_NAME = 'erp-api';
export const SERVICE_VERSION = '1.0.0';
export const TELEMETRY_SCOPE = 'erp';

export function buildResourceAttributes(
  serviceName = SERVICE_NAME,
  serviceVersion = SERVICE_VERSION,
): Attributes {
  return {
    'service.name': serviceName,
    'service.version': serviceVersion,
  };
}

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** ¿Está configurado OTLP? Sin `OTEL_EXPORTER_OTLP_ENDPOINT` no se instrumenta nada. */
export function isTelemetryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const endpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT;
  return typeof endpoint === 'string' && endpoint.trim() !== '';
}

export function endpointFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const endpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT;
  return isTelemetryEnabled(env) ? endpoint!.trim() : undefined;
}

/** Instrumentaciones automáticas: HTTP, Express, pg e ioredis. */
export function buildInstrumentations(): Instrumentation[] {
  return [
    new HttpInstrumentation({
      // Los health checks no aportan trazas y el monitor externo golpea `live`.
      ignoreIncomingRequestHook: (req) => {
        const url = req.url ?? '';
        return url === '/api/erp/health/live' || url.startsWith('/api/erp/health/live?');
      },
    }),
    new ExpressInstrumentation(),
    new PgInstrumentation({
      // Nunca anotar parámetros de consultas (datos personales o de negocio).
      enhancedDatabaseReporting: false,
    }),
    new IORedisInstrumentation(),
  ];
}

/** Opciones de los exporters OTLP (menos memoria: DELTA + timeout por env). */
export function buildMetricExporterOptions() {
  return {
    temporalityPreference: AggregationTemporality.DELTA,
    timeoutMillis: envNumber('OTEL_EXPORTER_OTLP_TIMEOUT', 10_000),
  };
}

/** Exporter de métricas OTLP/HTTP hacia `<endpoint>/v1/metrics`. */
export function buildOtlpMetricExporter(endpoint: string): OTLPMetricExporter {
  return new OTLPMetricExporter({
    ...buildMetricExporterOptions(),
    url: `${endpoint.replace(/\/+$/, '')}/v1/metrics`,
  });
}

/** Exporter de trazas OTLP/HTTP hacia `<endpoint>/v1/traces`. */
export function buildOtlpTraceExporter(endpoint: string): OTLPTraceExporter {
  return new OTLPTraceExporter({
    url: `${endpoint.replace(/\/+$/, '')}/v1/traces`,
    timeoutMillis: envNumber('OTEL_EXPORTER_OTLP_TIMEOUT', 10_000),
  });
}

/** Resumen plano de las métricas de §8 (para tests y depuración; sin red). */
export interface MetricsSnapshot {
  httpRequests: Array<{ route: string; method: string; status: number; count: number }>;
  ordersPaid: Array<{ status: string; count: number }>;
  ordersPaidDuration: number;
  auditOutboxAge: number;
  importFailures: Array<{ reason: string; count: number }>;
  processRssBytes: number;
}

function emptySnapshot(): MetricsSnapshot {
  return {
    httpRequests: [],
    ordersPaid: [],
    ordersPaidDuration: 0,
    auditOutboxAge: 0,
    importFailures: [],
    processRssBytes: 0,
  };
}

/**
 * Reader en memoria: no exporta nada; guarda una foto plana de las métricas
 * de §8 al recolectar (lo usa `collectTelemetrySnapshot` y los tests).
 */
export class SnapshotMetricReader extends MetricReader {
  private snapshot: MetricsSnapshot = emptySnapshot();
  private collected = false;

  constructor(options?: MetricReaderOptions) {
    super(options);
  }

  getSnapshot(): MetricsSnapshot {
    return this.snapshot;
  }

  hasCollected(): boolean {
    return this.collected;
  }

  /** Convierte el resultado del SDK en un resumen plano sin datos personales. */
  ingest(metricData: MetricData[]): MetricsSnapshot {
    const snapshot = emptySnapshot();
    for (const metric of metricData) {
      const name = metric.descriptor.name;
      for (const point of metric.dataPoints as Array<{ attributes: Attributes; value: number | { count: number } }>) {
        const value = point.value;
        const count = typeof value === 'number' ? value : value.count;
        if (name === 'erp.http.server.requests') {
          snapshot.httpRequests.push({
            route: String(point.attributes['http.route'] ?? ''),
            method: String(point.attributes['http.method'] ?? ''),
            status: Number(point.attributes['http.status_code'] ?? 0),
            count,
          });
        } else if (name === 'erp.orders.paid') {
          snapshot.ordersPaid.push({
            status: String(point.attributes['order.status'] ?? ''),
            count,
          });
        } else if (name === 'erp.orders.paid.duration_ms') {
          snapshot.ordersPaidDuration = count;
        } else if (name === 'erp.audit.outbox.age_seconds') {
          snapshot.auditOutboxAge = count;
        } else if (name === 'erp.import.failures') {
          snapshot.importFailures.push({
            reason: String(point.attributes['reason'] ?? ''),
            count,
          });
        } else if (name === 'erp.process.memory.rss_bytes') {
          snapshot.processRssBytes = count;
        }
      }
    }
    this.snapshot = snapshot;
    this.collected = true;
    return snapshot;
  }

  protected async onForceFlush(): Promise<void> {
    return;
  }

  protected async onShutdown(): Promise<void> {
    return;
  }
}

let activeReader: SnapshotMetricReader | undefined;

/** Recolecta y devuelve la foto actual de las métricas (undefined si no está activo). */
export async function collectTelemetrySnapshot(): Promise<MetricsSnapshot | undefined> {
  const reader = activeReader;
  if (!reader) return undefined;
  await collectIntoSnapshot(reader);
  return reader.getSnapshot();
}

async function collectIntoSnapshot(reader: SnapshotMetricReader): Promise<void> {
  const raw = reader as unknown as {
    collect?: (options: { timeoutMillis: number }) => Promise<{
      resourceMetrics: { scopeMetrics: Array<{ metrics: MetricData[] }> };
    }>;
  };
  if (typeof raw.collect !== 'function') return;
  const result = await raw.collect.call(reader, { timeoutMillis: 1000 });
  const metricData: MetricData[] = [];
  for (const scope of result?.resourceMetrics?.scopeMetrics ?? []) {
    metricData.push(...scope.metrics);
  }
  reader.ingest(metricData);
}

/** Handle de la telemetría activa (lo usan tests y el shutdown ordenado). */
export interface TelemetryHandle {
  enabled: boolean;
  shutdown: () => Promise<void>;
  reader?: SnapshotMetricReader;
}

const NOOP_HANDLE: TelemetryHandle = { enabled: false, shutdown: async () => undefined };

/**
 * Arranca trazas + métricas si hay endpoint. Los parámetros permiten inyectar
 * exporters en memoria en tests; en producción todo sale de las variables
 * `OTEL_*` estándar + `OTEL_EXPORTER_OTLP_ENDPOINT`.
 */
export function startTelemetry(options: {
  endpoint?: string;
  spanExporter?: SpanExporter;
  metricExporter?: MetricReader | PushMetricExporter;
  instrumentations?: Instrumentation[];
} = {}): TelemetryHandle {
  const endpoint = options.endpoint ?? endpointFromEnv();
  if (!endpoint) return NOOP_HANDLE;

  const resource = new Resource(buildResourceAttributes());

  // Sin un context manager, `startActiveSpan` anidados no propagan la trace:
  // cada span manual sería una trace raíz distinta. `AsyncHooksContextManager`
  // (Node) mantiene el contexto activo a través de await/async.
  const contextManager = new AsyncHooksContextManager().enable();
  context.setGlobalContextManager(contextManager);

  const spanExporter = options.spanExporter ?? buildOtlpTraceExporter(endpoint);
  const spanProcessor = options.spanExporter
    ? new SimpleSpanProcessor(spanExporter) // tests: export síncrono
    : new BatchSpanProcessor(spanExporter, {
        maxExportBatchSize: 128,
        maxQueueSize: envNumber('ERP_OTEL_MAX_SPANS', 2048),
        scheduledDelayMillis: 5_000,
        exportTimeoutMillis: envNumber('OTEL_EXPORTER_OTLP_TIMEOUT', 10_000),
      });
  const tracerProvider = new BasicTracerProvider({ resource, spanProcessors: [spanProcessor] });
  trace.setGlobalTracerProvider(tracerProvider);
  activeTracer = tracerProvider.getTracer(TELEMETRY_SCOPE);

  let snapshotReader: SnapshotMetricReader | undefined;
  let metricReader: MetricReader;
  const provided = options.metricExporter;
  if (!provided) {
    snapshotReader = new SnapshotMetricReader();
    metricReader = snapshotReader;
  } else if (provided instanceof SnapshotMetricReader) {
    snapshotReader = provided;
    metricReader = provided;
  } else if (provided instanceof MetricReader) {
    metricReader = provided;
  } else {
    metricReader = new PeriodicExportingMetricReader({
      exporter: provided,
      exportIntervalMillis: envNumber('ERP_OTEL_METRICS_INTERVAL_MS', 30_000),
    });
  }
  const meterProvider = new MeterProvider({ resource, readers: [metricReader] });
  metrics.setGlobalMeterProvider(meterProvider);
  const meter = meterProvider.getMeter(TELEMETRY_SCOPE);
  configureInstruments(meter);
  registerProcessMemoryGauge(meter);

  const instrumentations = options.instrumentations ?? buildInstrumentations();
  for (const instrumentation of instrumentations) {
    instrumentation.enable();
  }

  activeReader = snapshotReader;

  let stopped = false;
  const shutdown = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    await Promise.allSettled(instrumentations.map((instrumentation) => instrumentation.disable()));
    await Promise.allSettled([meterProvider.shutdown(), tracerProvider.shutdown()]);
    contextManager.disable();
    if (activeReader === snapshotReader) activeReader = undefined;
    activeTracer = noopTracer;
  };

  return { enabled: true, shutdown, reader: snapshotReader };
}

// ---------------------------------------------------------------------------
// Instrumentación de negocio (no-op si la telemetría está apagada)
// ---------------------------------------------------------------------------

interface ErpInstruments {
  httpRequests: Counter;
  ordersPaid: Counter;
  ordersPaidDuration: Histogram;
  auditOutboxAge: Histogram;
  importFailures: Counter;
}

let instruments: ErpInstruments | undefined;
const noopTracer: Tracer = trace.getTracer(TELEMETRY_SCOPE);
let activeTracer: Tracer = noopTracer;

function configureInstruments(meter: Meter): void {
  instruments = {
    httpRequests: meter.createCounter('erp.http.server.requests', {
      description: 'Peticiones HTTP servidas por ruta plantilla y estado.',
    }),
    ordersPaid: meter.createCounter('erp.orders.paid', {
      description: 'Pedidos pasados a PAID (facturados) por estado final.',
    }),
    ordersPaidDuration: meter.createHistogram('erp.orders.paid.duration_ms', {
      description: 'Latencia del paso a PAID con emisión de factura.',
      unit: 'ms',
    }),
    auditOutboxAge: meter.createHistogram('erp.audit.outbox.age_seconds', {
      description: 'Antigüedad del evento más viejo pendiente en el outbox de auditoría.',
      unit: 's',
    }),
    importFailures: meter.createCounter('erp.import.failures', {
      description: 'Importaciones fallidas por causa técnica.',
    }),
  };
}

function registerProcessMemoryGauge(meter: Meter): void {
  const gauge: ObservableGauge = meter.createObservableGauge('erp.process.memory.rss_bytes', {
    description: 'Memoria residente del proceso (bytes).',
  });
  gauge.addCallback((result) => {
    result.observe(process.memoryUsage().rss);
  });
}

/** ¿La telemetría está activa (startTelemetry llamado con endpoint)? */
export function telemetryEnabled(): boolean {
  return activeReader !== undefined;
}

/** Petición HTTP servida: ruta plantilla, método y estado. Nunca la URL cruda. */
export function recordHttpRequest(route: string, method: string, status: number): void {
  if (!instruments) return;
  instruments.httpRequests.add(1, {
    'http.route': route,
    'http.method': method.toUpperCase(),
    'http.status_code': status,
  });
}

/** Pedido pagado/facturado: estado final y latencia del paso a PAID. */
export function recordOrderPaid(status: string, durationMs?: number): void {
  if (!instruments) return;
  instruments.ordersPaid.add(1, { 'order.status': status });
  if (typeof durationMs === 'number' && Number.isFinite(durationMs)) {
    instruments.ordersPaidDuration.record(durationMs, { 'order.status': status });
  }
}

/** Antigüedad del pendiente más viejo del outbox (segundos). */
export function recordAuditOutboxAge(ageSeconds: number): void {
  if (!instruments || !Number.isFinite(ageSeconds) || ageSeconds < 0) return;
  instruments.auditOutboxAge.record(ageSeconds);
}

/** Fallo técnico de importación; `reason` debe ser un código acotado. */
export function recordImportFailure(reason: string): void {
  if (!instruments) return;
  instruments.importFailures.add(1, { reason: reason.slice(0, 64) });
}

/**
 * Ejecuta `fn` dentro de un span manual. Con la telemetría apagada el span es
 * no-op (`NonRecordingSpan`): `fn` se ejecuta igual y su resultado o error se
 * propaga sin cambios.
 */
export async function runInSpan<T>(
  name: string,
  attributes: Attributes,
  fn: () => Promise<T>,
  kind: SpanKind = SpanKind.INTERNAL,
): Promise<T> {
  return activeTracer.startActiveSpan(name, { kind, attributes }, async (span) => {
    try {
      const result = await fn();
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: err instanceof Error ? err.message : String(err),
      });
      throw err;
    } finally {
      span.end();
    }
  });
}

/** Variante sincrónica de `runInSpan` (pasos cortos, p. ej. registrar auditoría). */
export function runInSpanSync<T>(name: string, attributes: Attributes, fn: () => T): T {
  return activeTracer.startActiveSpan(name, { attributes }, (span) => {
    try {
      const result = fn();
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: err instanceof Error ? err.message : String(err),
      });
      throw err;
    } finally {
      span.end();
    }
  });
}

/** Tracer activo (para instrumentación ad-hoc). */
export function getTracer(): Tracer {
  return activeTracer;
}

/** Tipos re-exportados para los tests. */
export type TelemetrySpan = ReadableSpan;
export type TelemetryKind = SpanKind;
