import { Interpretation } from "./ChaosInterpreter.ts";
import InstructionInterface from "./InstructionInterface.ts";

//*Consecutive instructions of the same agrupable type are merged into a single routine.
//*Each one generates its code as a list of items (wrapItems), delimited by markers, so the
//*agrupator can join the item lists instead of cutting the generated code by line count.
const ITEMS_START = "/*<group-items>*/";
const ITEMS_END = "/*</group-items>*/";

abstract class AgrupableInstructionInterface extends InstructionInterface{
  protected agrupable = true;

  //Generated code for one routine that receives `items` (a comma-separated list of JS expressions)
  protected abstract wrapItems(items: string): string;

  protected wrapGroup(items: Array<string>): string {
    return this.wrapItems(ITEMS_START + items.join(",\n") + ITEMS_END);
  }

  private extractItems(code: string): string {
    const start = code.indexOf(ITEMS_START);
    const end = code.lastIndexOf(ITEMS_END);
    if(start == -1 || end == -1 || end < start){
      throw new Error(`${this.constructor.name}: generated code has no group markers, it can't be grouped`);
    }
    return code.slice(start + ITEMS_START.length, end);
  }

  agrupator(interpretedInstructions: Array<Interpretation>): Interpretation {
    const items = interpretedInstructions.map(e => this.extractItems(e.result as string));
    const res = structuredClone(interpretedInstructions[0]);
    res.result = this.wrapGroup(items);
    return res;
  }
}
export default AgrupableInstructionInterface
