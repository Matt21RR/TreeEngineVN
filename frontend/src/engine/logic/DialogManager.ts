import type { RenderEngine } from "../renderCore/RenderEngine.tsx";
import type GraphObject from "../engineComponents/GraphObject.ts";
import type Actor from "../engineComponents/Actor.ts";
import { getStr, lambdaConverter } from "./Misc.ts";

/**
 * Dialogs ("- ...") and narration ("..." alone) of the scripts.
 *
 * Two drivers (config.driver):
 *  - "script" (default): the engine only queues the data (dialogs/narration) and shows the
 *    boxes; the project draws the text and advances with its own CodedRoutine/Trigger, using
 *    the helper methods at the end of this class (isPendingCharsInActualDialog, ...).
 *  - "engine": the engine itself types the text, advances with click / advanceKeys, skips while
 *    skipKeys are held, can auto-advance and opens the backlog with backlogKey.
 *    The project only has to define the boxes.
 *    Enable it with `set Engine dialogManager {config:{driver:"engine"}}`.
 *
 * Dialog lines arrive as segments ({type:"text"|"expression"|"config"}). When a line starts it
 * is "prepared": expressions are evaluated and the text is split in one element per char, the
 * shape the "script" driver modules read with getActualDialogChar().
 */
export type DialogDriver = "script" | "engine";
export type DialogPhase = "idle" | "typing" | "waiting";
type ActiveKind = "dialog" | "narration" | null;
export type DialogHistoryEntry = { kind: "dialog" | "narration" | "choice", speaker: string | null, text: string };

export type DialogManagerState = {
  active: ActiveKind,
  speakerId: string | null,
  dialogs: Array<Array<any>>,
  dialogNumber: number,
  narration: Array<string>,
  paragraphNumber: number,
  history: Array<DialogHistoryEntry>
};

export class DialogManager {
  config = {
    driver: "script" as DialogDriver,
    //IDs of the project objects that show the dialogs/narration
    dialogBoxId: "dialogbox",
    speakerNameId: "voiceByName",
    narrationBoxId: "narrationBox",
    //grayscale applied to the actor that stops talking
    inactiveSpeakerGrayscale: 0.3,
    //entries kept in history (backlog)
    historyLimit: 200,
    //*driver "engine" only
    charsPerSecond: 45,
    advanceOnClick: true,
    advanceKeys: ["Space", "Enter", "NumpadEnter"],
    skipKeys: ["ControlLeft", "ControlRight"],
    //key that opens/closes the backlog ("" disables it)
    backlogKey: "KeyH",
    //ms between lines while skipping
    skipDelay: 60,
    autoAdvance: false,
    //ms to wait after a line is complete in auto mode, plus autoAdvancePerChar per char
    autoAdvanceDelay: 1000,
    autoAdvancePerChar: 30,
    //"blip" sound per actor id while their lines are typed: {john:"blipLow"}; narrationVoice for narration
    voices: {} as Record<string, string>,
    narrationVoice: "",
    //play the voice every N revealed chars (spaces don't count)
    voiceEvery: 3
  };

  actualSpeaker: Actor | null = null;
  //NarrationText
  narration: any[] = [];
  paragraphNumber = 0;
  paragraph = "";
  //ActorText
  dialogs: any[] = [];
  dialogNumber = 0;
  charNumber = 0;
  //Lines/paragraphs/choices already shown, oldest first
  history: Array<DialogHistoryEntry> = [];

  //*Driver "engine" state
  active: ActiveKind = null;
  phase: DialogPhase = "idle";
  private typingCarry = 0; //fraction of chars pending to be revealed
  private waitingFor = 0; //ms since the current text was completed
  private revealedChars = 0; //chars (code points) of the current text already shown
  private textLength = 0; //chars (code points) of the current text
  private lineSpeed = 1; //{speed:x} inside a line multiplies charsPerSecond until the line ends
  private pauseLeft = 0; //{pause:ms} inside a line stops the typing for a while
  private voiceCounter = 0;

  private engineRef: RenderEngine | null = null;
  private preparedLines = new WeakSet<object>();
  //Missing objects are reported once per id, not every time a line is shown
  private warnedMissing = new Set<string>();

  get usesEngineDriver(): boolean {
    return this.config.driver == "engine";
  }

  get isActive(): boolean {
    return this.active != null;
  }

  private getObjectOrWarn(engine: RenderEngine, id: string, purpose: string): GraphObject | null {
    const object = engine.graphArray.get(id);
    if(!object && !this.warnedMissing.has(id)){
      this.warnedMissing.add(id);
      console.warn(`DialogManager: no object with id "${id}" (${purpose}). Create it in the script or change engine.dialogManager.config.`);
    }
    return object;
  }

  //UI overlays (decisions, backlog) take the input: the dialog must not advance below them
  private inputBlocked(engine: RenderEngine): boolean {
    return !!(engine as any).uiInstance?.isBlockingInput?.();
  }

  private pushHistory(entry: DialogHistoryEntry){
    if(entry.text == "") return;
    this.history.push(entry);
    const overflow = this.history.length - Math.max(0, this.config.historyLimit);
    if(overflow > 0) this.history.splice(0, overflow);
  }

  recordChoice(label: string){
    this.pushHistory({ kind: "choice", speaker: null, text: label });
  }

  //*Called by the routine generated for "- ..." lines. Starts a new block: lines from
  //previous blocks are discarded so they are never shown again.
  startDialog(engine: RenderEngine, lines: any[]): void {
    this.engineRef = engine;
    this.dialogs = lines;
    this.dialogNumber = 0;
    this.charNumber = 0;

    const dialogBox = this.getObjectOrWarn(engine, this.config.dialogBoxId, "dialog box");
    if(!dialogBox || lines.length == 0){
      //Without a box nobody could advance the dialog: skip it instead of pausing forever
      this.dialogs = [];
      return;
    }
    this.prepareLine(0);
    engine.resume = false;
    dialogBox.text = "";
    dialogBox.visibleChars = null;
    dialogBox.enabled = true;

    //The name box shows the speaker: without one ("- ..." before any "says") it stays hidden
    const speakerName = this.actualSpeaker ? this.getObjectOrWarn(engine, this.config.speakerNameId, "speaker name") : null;
    if(speakerName) speakerName.enabled = true;

    if(this.usesEngineDriver) this.beginDialogLine(engine);
  }

  //*Called by the routine generated for narration lines ("..." alone). Starts a new block
  //showing its first paragraph; the rest are added by concatActualParagraphToNarrationText.
  startNarration(engine: RenderEngine, paragraphs: any[]): void {
    this.engineRef = engine;
    this.narration = paragraphs;
    this.paragraphNumber = 0;
    this.paragraph = "";

    const narrationBox = this.getObjectOrWarn(engine, this.config.narrationBoxId, "narration box");
    if(!narrationBox || paragraphs.length == 0){
      this.narration = [];
      return;
    }
    engine.resume = false;
    this.paragraph = this.paragraphText(this.paragraphNumber);
    this.pushHistory({ kind: "narration", speaker: null, text: this.paragraph });
    narrationBox.visibleChars = null;
    narrationBox.enabled = true;

    if(this.usesEngineDriver){
      this.revealedChars = 0;
      this.beginTyping("narration");
      this.showNarration(engine);
    }
  }

  //*Called by "actor says"
  setSpeaker(engine: RenderEngine, actorId: string): void {
    const actor = engine.actors.get(actorId);
    if(!actor){
      console.warn(`DialogManager: "${actorId} says" refers to an actor that does not exist.`);
      return;
    }
    if(this.actualSpeaker && this.actualSpeaker !== actor){
      const previousMask = this.actualSpeaker.getActiveMask();
      if(previousMask) previousMask.grayscale = this.config.inactiveSpeakerGrayscale;
    }
    this.actualSpeaker = actor;
    const mask = actor.getActiveMask();
    if(mask) mask.grayscale = 0;
  }

  // ───────────────────────────── line preparation ─────────────────────────────

  private paragraphText(index: number): string {
    return getStr(lambdaConverter(this.narration[index]) ?? "");
  }

  //Evaluates the expressions and splits the text of a line in one element per char
  private prepareLine(index: number, recordHistory = true){
    const line = this.dialogs[index];
    if(!Array.isArray(line) || this.preparedLines.has(line)) return;
    const chars: Array<any> = [];
    let text = "";
    for (const element of line) {
      if(element?.type == "text" || element?.type == "expression" || element?.type == "expresion"){
        const value = element.type == "text" ? String(element.value ?? "") : this.evaluateExpression(element);
        for (const ch of Array.from(value)) chars.push({ type: "text", value: ch });
        text += value;
      }else if(element != null){
        chars.push(element);
      }
    }
    this.preparedLines.add(chars);
    this.dialogs[index] = chars;
    if(recordHistory) this.pushHistory({ kind: "dialog", speaker: this.actualSpeaker?.name ?? null, text });
  }

  //"${...}" segments of template literals
  private evaluateExpression(element: any): string {
    const engine = this.engineRef;
    try {
      if(typeof element.fn == "function") return String(element.fn(engine));
      return String(new Function("engine", "return `" + element.value + "`;")(engine));
    } catch (error) {
      console.warn("DialogManager: could not evaluate", element.value, error);
      return "";
    }
  }

  private lineText(index: number): string {
    const line = this.dialogs[index];
    if(!Array.isArray(line)) return "";
    return line.filter(e => e?.type == "text").map(e => e.value).join("");
  }

  // ───────────────────────────── driver "engine" ─────────────────────────────

  private beginTyping(kind: ActiveKind){
    this.active = kind;
    this.phase = "typing";
    this.typingCarry = 0;
    this.waitingFor = 0;
    this.lineSpeed = 1;
    this.pauseLeft = 0;
    this.voiceCounter = 0;
  }

  //The whole line is laid out at once and revealed with visibleChars: words don't jump of line
  private beginDialogLine(engine: RenderEngine){
    this.charNumber = 0;
    this.revealedChars = 0;
    const text = this.lineText(this.dialogNumber);
    this.textLength = Array.from(text).length;
    const box = engine.graphArray.get(this.config.dialogBoxId);
    if(box){
      box.text = text;
      box.visibleChars = 0;
    }
    this.beginTyping("dialog");
  }

  private showNarration(engine: RenderEngine){
    this.textLength = Array.from(this.paragraph).length;
    const box = engine.graphArray.get(this.config.narrationBoxId);
    if(box){
      box.text = this.paragraph;
      box.visibleChars = this.revealedChars;
    }
  }

  private isSkipping(engine: RenderEngine): boolean {
    const pressed = engine.inputManager?.pressedKeys ?? [];
    return this.config.skipKeys.some(key => pressed.includes(key));
  }

  //*Called every frame (animateGraphics). deltaMs: real time since the previous frame.
  update(engine: RenderEngine, deltaMs: number): void {
    if(!this.usesEngineDriver || this.active == null) return;
    if(this.inputBlocked(engine)) return;
    const skipping = this.isSkipping(engine);

    if(this.phase == "typing"){
      if(skipping){
        this.revealAll(engine);
      }else{
        let elapsed = Math.max(0, deltaMs);
        if(this.pauseLeft > 0){
          const paused = Math.min(this.pauseLeft, elapsed);
          this.pauseLeft -= paused;
          elapsed -= paused;
        }
        this.typingCarry += elapsed * this.config.charsPerSecond * this.lineSpeed / 1000;
        //An element can be free (a config): reveal at least the free ones even with carry < 1
        while(this.phase == "typing" && this.pauseLeft <= 0 && (this.typingCarry >= 1 || this.nextIsFree())){
          this.typingCarry -= this.revealNext(engine);
        }
        //A pause started in the middle of this frame drops the remaining typing time
        if(this.pauseLeft > 0) this.typingCarry = Math.min(this.typingCarry, 0);
      }
      return;
    }

    if(this.phase == "waiting"){
      this.waitingFor += Math.max(0, deltaMs);
      const autoDelay = this.config.autoAdvanceDelay + this.config.autoAdvancePerChar * this.textLength;
      if((skipping && this.waitingFor >= this.config.skipDelay) || (this.config.autoAdvance && this.waitingFor >= autoDelay)){
        this.advance(engine);
      }
    }
  }

  //Reveals the next element; returns how many "chars" of typing time it used
  private revealNext(engine: RenderEngine, silent = false): number {
    if(this.active == "dialog"){
      const box = engine.graphArray.get(this.config.dialogBoxId);
      if(!box || !this.isPendingCharsInActualDialog()){ this.finishTyping(); return 0; }
      const element = this.getActualDialogChar();
      this.charNumber++;
      let cost = 0;
      if(element?.type == "config"){
        this.applyLineConfig(element.value);
      }else if(element != null){
        this.revealedChars++;
        box.visibleChars = this.revealedChars;
        if(!silent) this.playVoice(engine, element.value, this.actualSpeaker ? this.config.voices[this.actualSpeaker.id] : "");
        cost = 1;
      }
      if(!this.isPendingCharsInActualDialog()) this.finishTyping();
      return cost;
    }
    if(this.active == "narration"){
      const box = engine.graphArray.get(this.config.narrationBoxId);
      if(!box || this.revealedChars >= this.textLength){ this.finishTyping(); return 0; }
      this.revealedChars++;
      box.visibleChars = this.revealedChars;
      if(!silent) this.playVoice(engine, Array.from(this.paragraph)[this.revealedChars - 1] ?? "", this.config.narrationVoice);
      if(this.revealedChars >= this.textLength) this.finishTyping();
      return 1;
    }
    return 0;
  }

  private playVoice(engine: RenderEngine, ch: string, soundId: string | undefined){
    if(!soundId || /\s/.test(ch)) return;
    this.voiceCounter++;
    if((this.voiceCounter - 1) % Math.max(1, this.config.voiceEvery) != 0) return;
    try { engine.audioManager?.play(soundId); } catch (error) { /* a missing sound must not stop the dialog */ }
  }

  private nextIsFree(): boolean {
    if(this.active != "dialog" || !this.isPendingCharsInActualDialog()) return false;
    return this.getActualDialogChar()?.type == "config";
  }

  private revealAll(engine: RenderEngine){
    //Completing the text ignores pauses (they only exist while typing)
    this.pauseLeft = 0;
    let guard = 100000;
    while(this.phase == "typing" && guard-- > 0){
      this.revealNext(engine, true);
      this.pauseLeft = 0;
    }
    if(this.phase == "typing") this.finishTyping();
  }

  private finishTyping(){
    this.phase = "waiting";
    this.waitingFor = 0;
    this.typingCarry = 0;
  }

  //{emotion:"happy"}, {speed:0.5}, {pause:400} entries inside a dialog line
  private applyLineConfig(config: any){
    if(!config || typeof config != "object") return;
    if("emotion" in config && this.actualSpeaker){
      this.actualSpeaker.emotion = config.emotion;
    }
    if("speed" in config){
      const speed = Number(config.speed);
      if(speed > 0) this.lineSpeed = speed;
    }
    if("pause" in config){
      const pause = Number(config.pause);
      if(pause > 0) this.pauseLeft = pause;
    }
  }

  //*Click / advance key. While typing completes the text; once complete goes to the next
  //line/paragraph, or closes the box and resumes the script.
  advance(engine: RenderEngine): void {
    if(!this.usesEngineDriver || this.active == null) return;
    if(this.phase == "typing"){
      this.revealAll(engine);
      return;
    }
    if(this.active == "dialog"){
      if(this.isPendingDialogsToLoad()){
        this.loadNextDialog();
        this.beginDialogLine(engine);
      }else{
        this.closeDialog(engine);
      }
      return;
    }
    if(this.active == "narration"){
      this.paragraphNumber++;
      if(this.isPendingParagraphsToLoad()){
        this.concatActualParagraphToNarrationText();
        this.beginTyping("narration");
        this.showNarration(engine);
      }else{
        this.closeNarration(engine);
      }
    }
  }

  private closeDialog(engine: RenderEngine){
    const box = engine.graphArray.get(this.config.dialogBoxId);
    if(box){ box.text = ""; box.visibleChars = null; box.enabled = false; }
    const speakerName = engine.graphArray.get(this.config.speakerNameId);
    if(speakerName) speakerName.enabled = false;
    this.cleanActorDialogs();
    this.active = null;
    this.phase = "idle";
    engine.resume = true;
  }

  private closeNarration(engine: RenderEngine){
    const box = engine.graphArray.get(this.config.narrationBoxId);
    if(box){ box.text = ""; box.visibleChars = null; box.enabled = false; }
    this.cleanNarration();
    this.revealedChars = 0;
    this.active = null;
    this.phase = "idle";
    engine.resume = true;
  }

  setAutoAdvance(enabled: boolean){
    this.config.autoAdvance = enabled;
  }

  // ───────────────────────────── save / load ─────────────────────────────

  //*Plain-data snapshot (JSON safe) of what is being shown, plus the history.
  //Pending lines are prepared (expressions evaluated now) so no functions are kept.
  serialize(): DialogManagerState {
    for (let i = 0; i < this.dialogs.length; i++) this.prepareLine(i, false);
    return JSON.parse(JSON.stringify({
      active: this.active ?? (this.dialogs.length ? "dialog" : this.narration.length ? "narration" : null),
      speakerId: this.actualSpeaker?.id ?? null,
      dialogs: this.dialogs,
      dialogNumber: this.dialogNumber,
      narration: this.narration.map((_, i) => this.paragraphText(i)),
      paragraphNumber: this.paragraphNumber,
      history: this.history
    }));
  }

  //*Shows again the saved text: the current line/paragraphs appear complete, waiting for an advance
  //(driver "engine"), or retyped from the start of the current line by the project modules ("script").
  restore(engine: RenderEngine, state: DialogManagerState){
    this.cleaner();
    this.engineRef = engine;
    this.history = (state.history ?? []).slice();
    if(state.speakerId){
      const actor = engine.actors.get(state.speakerId);
      if(actor) this.actualSpeaker = actor;
    }
    if(state.active == "dialog" && state.dialogs?.length){
      const box = this.getObjectOrWarn(engine, this.config.dialogBoxId, "dialog box");
      if(!box) return;
      this.dialogs = state.dialogs.map(line => { const copy = line.slice(); this.preparedLines.add(copy); return copy; });
      this.dialogNumber = Math.min(Math.max(0, state.dialogNumber), this.dialogs.length - 1);
      this.charNumber = 0;
      box.text = "";
      box.visibleChars = null;
      box.enabled = true;
      const speakerName = this.actualSpeaker ? engine.graphArray.get(this.config.speakerNameId) : null;
      if(speakerName) speakerName.enabled = true;
      engine.resume = false;
      if(this.usesEngineDriver){
        this.beginDialogLine(engine);
        this.revealAll(engine);
      }
    }else if(state.active == "narration" && state.narration?.length){
      const box = this.getObjectOrWarn(engine, this.config.narrationBoxId, "narration box");
      if(!box) return;
      this.narration = state.narration.slice();
      this.paragraphNumber = Math.min(Math.max(0, state.paragraphNumber), this.narration.length - 1);
      this.paragraph = this.narration.slice(0, this.paragraphNumber + 1).join("\n\n");
      box.text = "";
      box.visibleChars = null;
      box.enabled = true;
      engine.resume = false;
      if(this.usesEngineDriver){
        this.beginTyping("narration");
        this.revealedChars = Array.from(this.paragraph).length;
        this.showNarration(engine);
        this.finishTyping();
      }
    }
  }

  // ───────────────────────────── shared / driver "script" helpers ─────────────────────────────

  cleaner(): void {
    this.actualSpeaker = null;
    this.narration = [];
    this.paragraphNumber = 0;
    this.paragraph = "";
    this.dialogNumber = 0;
    this.charNumber = 0;
    this.dialogs = [];
    this.active = null;
    this.phase = "idle";
    this.revealedChars = 0;
    this.textLength = 0;
  }

  isPendingParagraphsToLoad(){
    return this.paragraphNumber < this.narration.length;
  }
  getActualParagraph(){
    return this.narration[this.paragraphNumber];
  }
  concatActualParagraphToNarrationText(){
    const text = this.paragraphText(this.paragraphNumber);
    this.pushHistory({ kind: "narration", speaker: null, text });
    this.paragraph += '\n\n' + text;
  }
  cleanNarration(){
    this.narration = [];
    this.paragraphNumber = 0;
    this.paragraph = "";
  }

  isPendingDialogsToLoad():boolean{
    return this.dialogNumber+1 < this.dialogs.length;
  }
  loadNextDialog():void{
    this.dialogNumber++;
    this.charNumber = 0;
    this.prepareLine(this.dialogNumber);
  }
  isPendingCharsInActualDialog():boolean{
    //number of chars joined to the showing text < Number of chars in actual dialog
    const dialog = this.dialogs[this.dialogNumber];
    return !!dialog && this.charNumber < dialog.length;
  }
  getActualDialogChar(){
    return this.dialogs[this.dialogNumber][this.charNumber];
  }

  cleanActorDialogs():void{
    this.dialogNumber = 0;
    this.charNumber = 0;
    this.dialogs = [];
  }
}

export default DialogManager;
