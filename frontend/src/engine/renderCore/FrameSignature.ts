/**
 * Contenido de un frame (numeros y textos, en orden) comparado con el anterior
 * para no volver a dibujar una imagen identica.
 *
 * Se compara lo que se va a dibujar en vez de marcar cada cambio en su setter:
 * asi no hay ningun camino (animacion, script, herramienta) que pueda olvidarse
 * de avisar. Los buffers se reutilizan: comparar no reserva memoria.
 */
export default class FrameSignature {
  private nums = new Float64Array(1024);
  private strs: string[] = [];
  private n = 0;
  private s = 0;
  private prevN = -1;
  private prevS = -1;
  private same = false;

  begin() {
    this.n = 0;
    this.s = 0;
    this.same = this.prevN >= 0;
  }

  num(v: number) {
    if (this.n === this.nums.length) {
      const bigger = new Float64Array(this.nums.length * 2);
      bigger.set(this.nums);
      this.nums = bigger;
    }
    //Object.is: NaN es igual a NaN (un valor invalido estable no fuerza redibujar)
    if (!Object.is(this.nums[this.n], v)) {
      this.nums[this.n] = v;
      this.same = false;
    }
    this.n++;
  }

  str(v: string) {
    if (this.strs[this.s] !== v) {
      this.strs[this.s] = v;
      this.same = false;
    }
    this.s++;
  }

  list(values: ArrayLike<number>) {
    this.num(values.length);
    for (let i = 0; i < values.length; i++) this.num(values[i]);
  }

  /** Todos los campos de un objeto plano (numero, booleano, texto o lista de numeros). */
  fields(o: object) {
    for (const key in o) {
      const v = (o as Record<string, unknown>)[key];
      if (typeof v === "number") this.num(v);
      else if (typeof v === "string") this.str(v);
      else if (typeof v === "boolean") this.num(v ? 1 : 0);
      else if (Array.isArray(v)) this.list(v);
      else this.num(NaN); //undefined/null
    }
  }

  /** true = identico al frame anterior. */
  end(): boolean {
    const same = this.same && this.n === this.prevN && this.s === this.prevS;
    this.prevN = this.n;
    this.prevS = this.s;
    return same;
  }

  /** El proximo frame se considera distinto. */
  reset() {
    this.prevN = -1;
  }
}
