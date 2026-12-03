// Types for the parts of biz-kit's view.js the board uses (the module is vendored unchanged).
import type { View, Step, OtherStep } from "../model";
export function emptyView(): View;
export function applyFrame(view: View, frame: { changes: Array<{ kind: string; id: string; value: unknown }> }): View;
export const base64url: { encode(bytes: Uint8Array): string; decode(s: string): Uint8Array };
export function nextStep(taskId: string, view: View, me: string, keyId: string | null): Step;
export function otherSteps(taskId: string, view: View): OtherStep[];
export function todoRows(task: unknown): Array<{ id: string; title: string; state: string; complete: boolean; drop: boolean }>;
export function newTodoId(title: string, todos: unknown[]): string;
