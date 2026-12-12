import type { WorldState } from '../types';

/** Commands resolve entities against the current world on each replay. No DOM,
 * Canvas, or React references belong in history. */
export type Command = (world: WorldState, forward: boolean) => void;

export class EditorStore {
  private past: Command[] = [];
  private future: Command[] = [];
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  clear() {
    this.past = [];
    this.future = [];
  }

  execute(world: WorldState, command: Command) {
    command(world, true);
    this.past.push(command);
    if (this.past.length > 40) this.past.shift();
    this.future = [];
  }

  undo(world: WorldState) {
    const cmd = this.past.pop();
    if (!cmd) return;
    cmd(world, false);
    this.future.push(cmd);
  }

  redo(world: WorldState) {
    const cmd = this.future.pop();
    if (!cmd) return;
    cmd(world, true);
    this.past.push(cmd);
  }
}
