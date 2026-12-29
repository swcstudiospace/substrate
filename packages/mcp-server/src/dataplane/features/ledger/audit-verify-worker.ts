/** The worker thread of `divergencesOffThread`: one request in, one answer out; a throw reaches the parent as `error`. */
import { parentPort, workerData } from "node:worker_threads";
import { divergences, type VerifyRequest } from "./audit-verify.ts";

parentPort?.postMessage(await divergences(workerData as VerifyRequest));
