import RenList from "../engineComponents/RenList.ts";
import type { TextureAnim } from "../engineComponents/TextureAnim.ts";
import EngTexture from "./EngTexture.ts";
import ResourceLoader from "./ResourceLoader.ts";
import RenderMiscWebGPU from "./RenderMiscWebGPU.ts";

const DEFAULT_GPU_BUDGET = 256 * 1024 * 1024;

/** Escenas compiladas (los modulos ya van incluidos en su codigo). */
export interface SceneSource {
  scenes: Record<string, { main: string, nodes: Record<string, string> }>;
}

/**
 * Texturas 2D del proyecto. Mismo esquema que ModelManager:
 * - `loadTexture` registra todo el indice con su resolucion (el layout y los
 *   scripts la necesitan), pero de cada imagen solo guarda el archivo
 *   comprimido en RAM.
 * - A la GPU sube lo que nombra la escena actual y las que esta puede lanzar
 *   (ver preloadScene); lo demas, la primera vez que se dibuja (ver resolve).
 * - Al superar `gpuBudget` se liberan las que llevan mas tiempo sin dibujarse,
 *   nunca las que se ven. Vuelven a subirse solas.
 */
export default class TextureManager {
  texturesList: RenList<EngTexture> = new RenList();
  textureAnims: RenList<TextureAnim> = new RenList();
  noImageTexture!: EngTexture;

  /** VRAM maxima (bytes) para texturas 2D antes de liberar las no usadas. */
  gpuBudget = DEFAULT_GPU_BUDGET;
  /** No se libera una textura dibujada hace menos de esto (ms). */
  minIdleMs = 2000;

  private registering = new Map<string, Promise<null>>();
  private inflight = new Map<string, Promise<void>>();
  //*Fallos de carga: no se reintentan en cada frame.
  private failed = new Set<string>();
  private lastUsed = new Map<string, number>();
  //*Hora del ultimo frame del motor: con la ventana oculta no hay frames y
  //ninguna textura visible debe parecer olvidada.
  private frameAt = 0;
  //*Ultima textura que se pudo dibujar de cada objeto (ver resolve).
  private lastDrawn = new WeakMap<object, EngTexture>();
  private scene: { id: string, source: SceneSource } | null = null;

  constructor(fallbackImageSrc: string){
    const fallbackImage = new Image();
    fallbackImage.crossOrigin = "Anonymous";
    fallbackImage.src = fallbackImageSrc;
    fallbackImage.addEventListener("load", () => {
      new EngTexture().instanceIt(fallbackImage, "engineNoImageTexture").then((texture) => { this.noImageTexture = texture; });
    });
  }

  /** Registra el indice. Resuelve cuando las texturas de la escena actual estan en la GPU. */
  async loadTexture(indexPath: string): Promise<null>{
    //dos cargas simultaneas del mismo indice comparten el trabajo
    let task = this.registering.get(indexPath);
    if(!task){
      task = ResourceLoader.loadTexture(indexPath, this.texturesList.ids()).then((textures) => {
        for(const texture of textures) this.texturesList.push(texture);
        return null;
      }).finally(() => this.registering.delete(indexPath));
      this.registering.set(indexPath, task);
    }
    await task;
    this.failed.clear();
    if(this.scene) await this.preloadScene(this.scene.id, this.scene.source);
    return null;
  }

  /**
   * Sube las texturas que nombra el codigo de la escena y, despues, las de las
   * escenas que puede lanzar: asi ya estan listas al cambiar. Los nombres
   * construidos al vuelo no se detectan y suben al dibujarse.
   */
  async preloadScene(sceneId: string, source: SceneSource): Promise<void>{
    const scene = this.scene = { id: sceneId, source };
    await this.preload(this.texturesNamedIn(sceneId, source));

    const nextScenes = new Set([...TextureManager.sceneCode(sceneId, source).matchAll(/runScript\('([^']+)'/g)].map((m) => m[1]));
    nextScenes.delete(sceneId);
    //en segundo plano: no retrasa el arranque de la escena
    void (async () => {
      for(const next of nextScenes){
        if(this.scene !== scene) return;
        await this.preload(this.texturesNamedIn(next, source));
      }
    })();
  }

  private static sceneCode(sceneId: string, source: SceneSource): string{
    const scene = source.scenes[sceneId];
    if(!scene) return "";
    return [scene.main, ...Object.values(scene.nodes ?? {})].join("\n");
  }

  private texturesNamedIn(sceneId: string, source: SceneSource): string[]{
    const code = TextureManager.sceneCode(sceneId, source);
    return this.texturesList.ids().filter((id) => code.includes(id));
  }

  //*Nunca llena mas que el presupuesto: expulsaria lo que acaba de subir
  private async preload(ids: string[]){
    const renderer = RenderMiscWebGPU.getInstance();
    let bytes = this.gpuBytesUsed();
    const wanted = ids.filter((id) => {
      if(renderer.hasTexture(id)) return false;
      bytes += TextureManager.bytesOf(this.texturesList.get(id));
      return bytes <= this.gpuBudget;
    });
    await Promise.all(wanted.map((id) => this.request(id)));
  }

  /** Sube una textura a la GPU si no esta. Las peticiones repetidas comparten promesa. */
  request(id: string): Promise<void>{
    const running = this.inflight.get(id);
    if(running) return running;
    const texture = this.texturesList.get(id);
    const renderer = RenderMiscWebGPU.getInstance();
    if(!texture?.hasSource || this.failed.has(id) || renderer.hasTexture(id)) return Promise.resolve();
    const task = texture.decode()
      .then(async (bitmap) => {
        try { await renderer.preloadImage(bitmap, id); }
        finally { bitmap.close(); } //la copia decodificada ya esta en la GPU
        if(!renderer.hasTexture(id)) throw new Error("el renderer no la acepto");
        this.lastUsed.set(id, performance.now());
        this.enforceGpuBudget();
      })
      .catch((err) => {
        this.failed.add(id);
        console.warn(`Texture '${id}' no se pudo subir a la GPU:`, err);
      })
      .finally(() => this.inflight.delete(id));
    this.inflight.set(id, task);
    return task;
  }

  /** Llamar al empezar cada frame, antes de resolve(). */
  beginFrame(){
    this.frameAt = performance.now();
  }

  /**
   * Textura que se puede dibujar ahora para `owner`. Si la suya aun no esta en
   * la GPU la pide y, mientras llega, mantiene la anterior del mismo objeto
   * (cambiar un fondo no deja un hueco). null = todavia no hay nada.
   */
  resolve(owner: object, texture: EngTexture): EngTexture | null{
    if(!texture.hasSource) return texture; //sin imagen / subida a mano
    const renderer = RenderMiscWebGPU.getInstance();
    this.lastUsed.set(texture.id, this.frameAt);
    if(renderer.hasTexture(texture.id)){
      this.lastDrawn.set(owner, texture);
      return texture;
    }
    void this.request(texture.id);
    const previous = this.lastDrawn.get(owner);
    if(!previous || !renderer.hasTexture(previous.id)) return null;
    this.lastUsed.set(previous.id, this.frameAt);
    return previous;
  }

  private static bytesOf(texture: EngTexture | null): number{
    //RGBA8 + mipmaps
    return texture ? texture.resolution.width * texture.resolution.height * 4 * 4 / 3 : 0;
  }

  private gpuIds(): string[]{
    const renderer = RenderMiscWebGPU.getInstance();
    return this.texturesList.objects.filter((t) => t.hasSource && renderer.hasTexture(t.id)).map((t) => t.id);
  }

  /** VRAM estimada de las texturas 2D en la GPU (bytes). */
  gpuBytesUsed(): number{
    return this.gpuIds().reduce((sum, id) => sum + TextureManager.bytesOf(this.texturesList.get(id)), 0);
  }

  setGpuBudget(bytes: number){
    this.gpuBudget = Math.max(0, bytes);
    this.enforceGpuBudget();
  }

  private enforceGpuBudget(){
    let used = this.gpuBytesUsed();
    if(used <= this.gpuBudget) return;
    const usedAt = (id: string) => this.lastUsed.get(id) ?? 0;
    const oldestFirst = this.gpuIds().sort((a, b) => usedAt(a) - usedAt(b));
    for(const id of oldestFirst){
      if(used <= this.gpuBudget || this.frameAt - usedAt(id) < this.minIdleMs) return;
      RenderMiscWebGPU.getInstance().releaseTexture(id);
      used -= TextureManager.bytesOf(this.texturesList.get(id));
    }
  }

  isATextureAnim(id: string): boolean{
    return this.textureAnims.exist(id);
  }

  getTexture(id: string, engineTime?: number): EngTexture{
    const anim = this.textureAnims.get(id);
    if(anim){
      //todos los cuadros a la vez: pedirlos de uno en uno saltaria en la primera vuelta
      for(const frame of anim.list){
        this.lastUsed.set(frame, this.frameAt);
        if(!this.failed.has(frame)) void this.request(frame);
      }
      id = anim.getTexture(engineTime || 0);
    }
    return (id ? this.texturesList.get(id) : null) ?? this.noImageTexture;
  }

  getSolvedTexture(id: string): EngTexture | null{
    return id ? this.texturesList.get(id) : this.noImageTexture;
  }
}
