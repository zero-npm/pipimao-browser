import { randomUUID } from "node:crypto";
import { prepareScript } from "./local-scripts.ts";
import { PortableScriptRunner } from "../core/execution/script-runner.ts";
export type { ScriptTarget } from "../core/execution/script-runner.ts";
export { ScriptHaltError, scriptDelay } from "../core/execution/script-runner.ts";
export class ScriptRunner extends PortableScriptRunner {
  constructor(notify: () => void) { super(notify, prepareScript, randomUUID); }
}
