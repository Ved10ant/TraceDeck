import { Worker, Job } from "bullmq";
import Redis from "ioredis";
import { prisma, CheckOutcome } from "@tracedeck/database";
import { safeCheck } from "@tracedeck/shared";
import { CheckJobPayload, MONITORING_QUEUE_NAME, getRedisConnection } from "./queue";
import { workerConfig } from "./config";

export interface CheckExecutionResult {
  monitorId: string;
  outcome: CheckOutcome;
  statusCode?: number;
  latencyMs?: number;
  errorCode?: string;
  incidentAction?: "opened" | "resolved" | "none";
  incidentId?: string;
}

export interface IncidentEvaluator {
  evaluate(monitorId: string, monitorName: string, failures: number, successes: number): Promise<{ action: string; incidentId?: string }>;
}

export class DefaultIncidentEvaluator implements IncidentEvaluator {
  private db: typeof prisma;

  constructor(customPrisma?: typeof prisma) {
    this.db = customPrisma || prisma;
  }

  async evaluate(
    monitorId: string,
    monitorName: string,
    failures: number,
    successes: number
  ): Promise<{ action: string; incidentId?: string }> {
    if (failures >= 3) {
      try {
        const existing = await this.db.incident.findFirst({
          where: { monitorId, status: { not: "RESOLVED" } },
        });
        if (existing) {
          return { action: "none", incidentId: existing.id };
        }

        const incident = await this.db.incident.create({
          data: {
            monitorId,
            title: `${monitorName} is unreachable`,
            severity: "CRITICAL",
            status: "INVESTIGATING",
            startedAt: new Date(),
          },
        });

        await this.db.incidentEvent.create({
          data: {
            incidentId: incident.id,
            eventType: "OPENED",
            message: `Incident auto-opened after ${failures} consecutive check failures.`,
          },
        });

        console.log(`[Incident Engine] Auto-opened CRITICAL incident for monitor ${monitorId}`);
        return { action: "opened", incidentId: incident.id };
      } catch (err) {
        return { action: "none" };
      }
    }

    if (successes >= 2) {
      try {
        const activeIncident = await this.db.incident.findFirst({
          where: { monitorId, status: { not: "RESOLVED" } },
        });

        if (!activeIncident) {
          return { action: "none" };
        }

        const resolved = await this.db.incident.update({
          where: { id: activeIncident.id },
          data: {
            status: "RESOLVED",
            resolvedAt: new Date(),
          },
        });

        await this.db.incidentEvent.create({
          data: {
            incidentId: resolved.id,
            eventType: "RESOLVED",
            message: `Incident automatically resolved after ${successes} consecutive successful checks.`,
          },
        });

        console.log(`[Incident Engine] Auto-resolved incident for monitor ${monitorId}`);
        return { action: "resolved", incidentId: resolved.id };
      } catch (err) {
        return { action: "none" };
      }
    }

    return { action: "none" };
  }
}

export class MonitoringWorkerService {
  private db: typeof prisma;
  private worker: Worker<CheckJobPayload> | null = null;
  private customSafeCheck?: typeof safeCheck;
  private incidentEvaluator?: IncidentEvaluator;

  constructor(customDb?: typeof prisma, customCheck?: typeof safeCheck, incidentEval?: IncidentEvaluator) {
    this.db = customDb || prisma;
    this.customSafeCheck = customCheck;
    this.incidentEvaluator = incidentEval || (customDb ? undefined : new DefaultIncidentEvaluator(this.db));
  }

  /**
   * Processes a single monitoring check job.
   */
  async processJob(job: { data: CheckJobPayload }): Promise<CheckExecutionResult> {
    const { monitorId, url, method, timeoutSeconds, expectedStatusCodes } = job.data;
    const checkFn = this.customSafeCheck || safeCheck;

    let outcome: CheckOutcome = "SUCCESS";
    let statusCode: number | undefined;
    let latencyMs: number | undefined;
    let errorCode: string | undefined;

    try {
      const res = await checkFn(url, {
        method,
        timeoutMs: timeoutSeconds * 1000,
      });

      statusCode = res.statusCode;
      latencyMs = res.latencyMs;

      if (statusCode !== undefined && expectedStatusCodes.includes(statusCode)) {
        outcome = "SUCCESS";
      } else {
        outcome = "FAILURE";
        errorCode = `HTTP_${statusCode}`;
      }
    } catch (err: any) {
      const msg = err.message || "";
      if (msg.includes("blocked_destination") || msg.includes("blocked_scheme")) {
        outcome = "SSRF_BLOCKED";
        errorCode = "SSRF_SECURITY_BLOCK";
      } else if (msg.includes("timeout") || err.code === "UND_ERR_HEADERS_TIMEOUT") {
        outcome = "TIMEOUT";
        errorCode = "REQUEST_TIMEOUT";
      } else {
        outcome = "FAILURE";
        errorCode = err.code || "NETWORK_ERROR";
      }
    }

    const isSuccess = outcome === "SUCCESS";

    // 1. Persist result in MonitorResult
    await this.db.monitorResult.create({
      data: {
        monitorId,
        outcome,
        statusCode,
        latencyMs,
        errorCode,
        checkedAt: new Date(),
      },
    });

    // 2. Update Monitor state & failure counters, then read back fresh counters
    const updatedMonitor = await this.db.monitor.update({
      where: { id: monitorId },
      data: {
        lastCheckedAt: new Date(),
        consecutiveFailures: isSuccess ? 0 : { increment: 1 },
        consecutiveSuccesses: isSuccess ? { increment: 1 } : 0,
      },
    });

    // 3. Evaluate incident state machine with fresh counters
    let incidentAction: "opened" | "resolved" | "none" = "none";
    let incidentId: string | undefined;

    if (this.incidentEvaluator) {
      const incidentResult = await this.incidentEvaluator.evaluate(
        monitorId,
        (updatedMonitor as any).name || monitorId,
        updatedMonitor.consecutiveFailures,
        updatedMonitor.consecutiveSuccesses
      );
      incidentAction = incidentResult.action as any;
      incidentId = incidentResult.incidentId;
    }

    return {
      monitorId,
      outcome,
      statusCode,
      latencyMs,
      errorCode,
      incidentAction,
      incidentId,
    };
  }

  start(connection?: Redis) {
    const conn = connection || getRedisConnection();

    this.worker = new Worker<CheckJobPayload>(
      MONITORING_QUEUE_NAME,
      async (job: Job<CheckJobPayload>) => {
        return this.processJob(job);
      },
      {
        connection: conn as any,
        concurrency: workerConfig.concurrency,
      }
    );

    this.worker.on("completed", (job) => {
      console.log(`[Monitoring Worker] Job ${job.id} completed for monitor ${job.data.monitorId}`);
    });

    this.worker.on("failed", (job, err) => {
      console.error(`[Monitoring Worker] Job ${job?.id} failed:`, err);
    });

    console.log(
      `[Monitoring Worker] Started listening on '${MONITORING_QUEUE_NAME}' with concurrency ${workerConfig.concurrency}`
    );
  }

  async close() {
    if (this.worker) {
      await this.worker.close();
      this.worker = null;
      console.log("[Monitoring Worker] Closed.");
    }
  }
}

export const monitoringWorkerService = new MonitoringWorkerService();

