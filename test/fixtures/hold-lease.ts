// Child process for the crash test: queue one bug, take its lease, say so, then wait to be killed.
import { BugQueue, type Found } from "../../src/bugs/queue.ts";

const [filePath, logPath, foundJson] = process.argv.slice(2);
if (!filePath || !logPath || !foundJson) throw new Error("usage: hold-lease.ts QUEUE LOG FOUND_JSON");
const queue = new BugQueue({ filePath, logPath });
queue.report(JSON.parse(foundJson) as Found);
const taken = queue.take();
process.stdout.write(`${JSON.stringify({ bug: taken?.bug, leaseId: taken?.leaseId })}\n`);
setInterval(() => {}, 1000);
