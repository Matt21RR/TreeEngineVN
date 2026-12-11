export default class EngTexture{
  #image: ImageBitmap;
  //*Archivo comprimido: la textura se decodifica y sube a la GPU bajo demanda
  #source: Blob | null = null;
  #resolution: {width:number,height:number, widthHeightRelation:number, heightWidthRelation:number};
  #id:string;

  constructor(){
    return this;
  }

  private setResolution(width:number, height:number){
    this.#resolution = {width, height, widthHeightRelation:width/height, heightWidthRelation:height/width};
  }

  /** Registra la imagen sin decodificarla: solo el archivo y su tamaño. */
  fromSource(source: Blob, image: HTMLImageElement, id:string): EngTexture{
    this.#source = source;
    this.#id = id;
    this.setResolution(image.naturalWidth, image.naturalHeight);
    return this;
  }
  get hasSource(){return this.#source != null;}
  /** Decodifica una copia nueva; quien la pide la cierra. */
  async decode(): Promise<ImageBitmap>{
    const source = this.#source as Blob;
    if(!source.type.includes("svg")) return createImageBitmap(source);
    //createImageBitmap no acepta un SVG como archivo, solo como imagen
    const image = new Image();
    image.src = URL.createObjectURL(source);
    try {
      await image.decode();
      return await createImageBitmap(image);
    } finally {
      URL.revokeObjectURL(image.src);
    }
  }

  instanceIt(image: HTMLImageElement,id:string):Promise<EngTexture>{
    return new Promise((response)=>{
      createImageBitmap(image).then((res)=>{
        this.#image = res;

        this.#id = id;
        
        this.setResolution(res.width, res.height);
        response(this);
      })
    })

  }
  get id(){return this.#id;}
  // get texture(){return this.#image;}
  get resolution(){return this.#resolution}
  /**
   * 
   * @param {GraphObject} graphObject 
   */
  getTexture(){
    return this.#image;
  }
}