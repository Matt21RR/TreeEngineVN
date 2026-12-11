import { Dictionary } from "../../../global.ts";
import AgrupableInstructionInterface from "../AgrupableInstructionInterface.ts";
import { TokenType } from "../Token.ts";

class NarrationInstruction extends AgrupableInstructionInterface{
  //A lone "string" line inside a multiline array/object literal must stay JS
  protected allowedInsideBlocks = false;

  isOfThisType(instruction){
    return this.conditionsChecker(instruction, {
      0: {type:TokenType.text, instructionLength:1, result:(tokens)=>{
        return {narration: tokens[0].value}
      }}
    });
  }
  interpretate(isInRoutineMode: boolean, extractedData:Dictionary) {
    //The text literal itself (string or template) is the item, evaluated when the routine runs
    return this.wrapGroup([extractedData.narration]);
  }
  protected wrapItems(items: string): string {
    return `engine.routines.push((engine)=>{
      engine.dialogManager.startNarration(engine, [${items}]);
    });`;
  }
}

export default NarrationInstruction;