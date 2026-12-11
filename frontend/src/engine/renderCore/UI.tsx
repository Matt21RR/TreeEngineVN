import gsap from "gsap";
import React from "react";
import { Decision } from "../engineComponents/ScriptNode.ts";
import { RenderEngine } from "./RenderEngine.tsx";

//Keys typed into an input/textarea (editor panels) must not drive the game
const isTypingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

const DIGIT_CODES = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

class UI extends React.Component{
  private static instance: UI;
  static getInstance(){
    return UI.instance;
  }


  mounted:boolean = false;
  decisions:Array<Decision>
  question:string = "";
  //Decision box open and waiting for a choice (also avoids choosing twice while it closes)
  decideOpen:boolean = false;
  highlighted:number = 0;
  backlogOpen:boolean = false;
  base:React.RefObject<HTMLDivElement>;
  decideRef:React.RefObject<HTMLDivElement>;
  backlogListRef:React.RefObject<HTMLDivElement>;
  constructor(props){
    super(props);
    UI.instance = this;
    this.decisions = [];
    this.base = React.createRef() as React.RefObject<HTMLDivElement>;
    this.decideRef = React.createRef() as React.RefObject<HTMLDivElement>;
    this.backlogListRef = React.createRef() as React.RefObject<HTMLDivElement>;
    this.onKeydown = this.onKeydown.bind(this);
  }
  componentDidMount(): void {
    UI.instance = this;
    if(!this.mounted){
      this.mounted = true;
      //Starts closed: this layer covers the canvas and must let the clicks reach the triggers
      this.updatePointerEvents();
      window.addEventListener("keydown", this.onKeydown);
      //Re-render once the base is mounted: the decide box width depends on its height
      this.forceUpdate();
    }
  }
  componentWillUnmount(): void {
    window.removeEventListener("keydown", this.onKeydown);
  }

  //*Decisions / backlog on screen: the dialog below must not advance nor auto-advance
  isBlockingInput(): boolean {
    return this.decideOpen || this.backlogOpen;
  }

  private updatePointerEvents(){
    if(this.base.current) this.base.current.style.pointerEvents = this.isBlockingInput() ? "auto" : "none";
  }

  loadDecisions(decisions: Array<Decision>, question: string = "") {
    RenderEngine.getInstance().resume = false;
    this.decisions = decisions;
    this.question = question ?? "";
    this.highlighted = 0;
    this.decideOpen = true;
    this.updatePointerEvents();
    //Open after the new options are rendered, so their height can be measured
    this.forceUpdate(() => this.openDecide());
  }
  private visibleDecisions(): Array<{decision: Decision, index: number}> {
    const engine = RenderEngine.getInstance();
    return this.decisions
      .map((decision, index) => ({decision, index}))
      .filter(({decision}) => decision.condition ? decision.condition(engine) : true);
  }
  private choose(decision: Decision, index: number){
    if(!this.decideOpen) return;
    this.decideOpen = false;
    const engine = RenderEngine.getInstance();
    const label = String(decision.label);
    engine.gameVars.lastChoice = { question: this.question, label, index };
    engine.dialogManager?.recordChoice(label);
    this.closeDecide(decision);
  }
  private closeDecide(finalDecision: Decision){
    const decideRef = this.decideRef.current;
    this.updatePointerEvents();
    //A choice made while the box is still opening: drop the opening tweens (they would show it again)
    gsap.killTweensOf(decideRef);
    gsap.to(decideRef, {duration:0.15, height:0, opacity:0}).then(()=>{
      gsap.to(decideRef, {height:"fit-content"});
      RenderEngine.getInstance().resume = true;
      if("nextNode" in finalDecision && finalDecision.nextNode){
        RenderEngine.getInstance().runNode(finalDecision.nextNode);
      }
    });
  }
  private openDecide(){
    const decideRef = this.decideRef.current;
    const h = decideRef.clientHeight;
    gsap.to(decideRef, {height:0, overflowY:"hidden"}).then(()=>{
      if(!this.decideOpen) return; //already chosen (keyboard) before the box finished opening
      gsap.to(decideRef, {opacity:1});
      gsap.to(decideRef, {duration:0.15, height:h});
    });
  }

  toggleBacklog(open: boolean = !this.backlogOpen){
    this.backlogOpen = open;
    this.updatePointerEvents();
    this.forceUpdate(() => {
      const list = this.backlogListRef.current;
      if(list) list.scrollTop = list.scrollHeight;
    });
  }

  //*Keyboard: arrows + Enter/Space or 1-9 choose a decision; backlogKey / Escape for the backlog
  private onKeydown(e: KeyboardEvent){
    if(isTypingTarget(e.target)) return;
    const dialogManager = RenderEngine.getInstance()?.dialogManager;
    if(this.backlogOpen){
      if(e.code == "Escape" || (dialogManager && e.code == dialogManager.config.backlogKey)){
        e.preventDefault();
        this.toggleBacklog(false);
      }
      return;
    }
    if(this.decideOpen){
      const options = this.visibleDecisions();
      if(options.length == 0) return;
      let handled = true;
      if(e.code == "ArrowDown" || e.code == "ArrowRight"){
        this.highlighted = (this.highlighted + 1) % options.length;
        this.forceUpdate();
      }else if(e.code == "ArrowUp" || e.code == "ArrowLeft"){
        this.highlighted = (this.highlighted - 1 + options.length) % options.length;
        this.forceUpdate();
      }else if(e.code == "Enter" || e.code == "NumpadEnter" || e.code == "Space"){
        const option = options[Math.min(this.highlighted, options.length - 1)];
        this.choose(option.decision, option.index);
      }else{
        const digit = DIGIT_CODES.indexOf(e.key);
        if(digit != -1 && digit < options.length){
          this.choose(options[digit].decision, options[digit].index);
        }else{
          handled = false;
        }
      }
      if(handled) e.preventDefault();
      return;
    }
    if(dialogManager?.usesEngineDriver && dialogManager.config.backlogKey && e.code == dialogManager.config.backlogKey){
      e.preventDefault();
      this.toggleBacklog(true);
    }
  }

  private decideOptions(){
    return this.visibleDecisions().map(({decision, index}, position) => (
      <span key={index}
        className={`hover:text-gray-400 backdrop-opacity-50 cursor-pointer select-none ${position == this.highlighted ? "text-amber-300" : "text-white"}`}
        onMouseEnter={()=>{ this.highlighted = position; this.forceUpdate(); }}
        onClick={()=>{ this.choose(decision, index); }}>
        {position + 1}. {decision.label}
      </span>
    ));
  }
  private decideComponent(){
    const h = this.base.current?.clientHeight;
    return <div ref={this.decideRef} className="relative border-2 h-fit opacity-0 my-auto mx-auto flex flex-col backdrop-blur-xs" style={{width:`${h}px`}}>
      {this.question != "" && <span className="text-white font-semibold select-none border-b border-white/40 mb-1">{this.question}</span>}
      {this.decideOptions()}
    </div>
  }
  private backlogComponent(){
    if(!this.backlogOpen) return null;
    const history = RenderEngine.getInstance()?.dialogManager?.history ?? [];
    return <div className="absolute inset-0 bg-black/80 flex flex-col p-6 text-white select-none" data-backlog
      onClick={(e)=>{ if(e.target == e.currentTarget) this.toggleBacklog(false); }}>
      <div className="flex justify-between items-center mb-3 border-b border-white/30 pb-2">
        <span className="font-semibold">Historial</span>
        <span className="text-xs text-white/60">Esc para cerrar</span>
      </div>
      <div ref={this.backlogListRef} className="flex-1 overflow-y-auto flex flex-col gap-2 pr-2">
        {history.length == 0 && <span className="text-white/50 italic">Aún no hay diálogos.</span>}
        {history.map((entry, index) => (
          <div key={index} className={entry.kind == "narration" ? "italic text-white/80" : entry.kind == "choice" ? "text-amber-300" : ""}>
            {entry.kind == "dialog" && entry.speaker && <span className="font-semibold text-sky-300">{entry.speaker}: </span>}
            {entry.kind == "choice" && <span>➜ </span>}
            <span className="whitespace-pre-wrap">{entry.text}</span>
          </div>
        ))}
      </div>
    </div>;
  }
  render(){
    return <div ref={this.base} className="absolute w-full h-full top-0 left-0 flex">
      {this.decideComponent()}
      {this.backlogComponent()}
    </div>
  }
}
export default UI;
