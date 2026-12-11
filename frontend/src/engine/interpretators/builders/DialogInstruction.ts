import { Dictionary } from "../../../global.ts";
import { isTemplateLiteral, templateLiteralSplitter } from "../../logic/Misc.ts";
import AgrupableInstructionInterface from "../AgrupableInstructionInterface.ts";
import Token, { TokenType } from "../Token.ts";

class DialogInstruction extends AgrupableInstructionInterface{
  private specialInstructionReductor(instruction){

    let dec:Array<string> = [];
    for (const token of instruction) {
      if(Array.isArray(token)){
        const configDict = this.getStrParamsFromTokenList(token);
        dec.push(`{type:"config",value:${configDict}}`);
        continue;
      }
      else if((token as Token).type == TokenType.text){ //is token and must to be an text token
        //One segment per text chunk (the DialogManager splits it in chars when the line starts).
        //JSON.stringify escapes \ " and control chars, so any text yields a valid JS string literal
        const textSegment = (text:string) => text == "" ? [] : [`{type:"text",value:${JSON.stringify(text)}}`];
        if(isTemplateLiteral(token.value)){
          const templateLit = templateLiteralSplitter(token.value);
          for (const element of templateLit) {
            if(element.indexOf("${") == 0){
              //Compiled to a function: evaluated (with the engine) when its line starts
              dec.push(`{type:"expression",value:${JSON.stringify(element)},fn:(engine)=>\`${element}\`}`);
            }else{
              dec = dec.concat(textSegment(element));
            }
          }
        }else{
          //Remove only the delimiters ("…" or '…'), keeping any quote that is part of the text
          dec = dec.concat(textSegment((token.value as string).slice(1, -1)));
        }
        continue;
      }
      throw new Error();
    }
    return dec.join(",");
  }
  protected isOfThisType(instruction){
    return this.conditionsChecker(instruction,{
      0: {type:TokenType.operator, wordMatch:"-"},
      1: {type:TokenType.text, result:(tokens)=>{
        tokens.shift();
        const dialog = this.specialInstructionReductor(tokens);
        return {dialog};
      }}
    });
  }
  interpretate(isInRoutineMode: boolean, extractedData:Dictionary) {
    //One item per line: the array of its text/config/expresion segments
    //TODO: Map the dictionary to know the config values to backup
    return this.wrapGroup(["["+extractedData.dialog+"]"]);
  }
  protected wrapItems(items: string): string {
    return `engine.routines.push((engine)=>{
      engine.dialogManager.startDialog(engine, [${items}]);
    });`;
  }
}

export default DialogInstruction