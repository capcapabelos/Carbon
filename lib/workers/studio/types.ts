// Es vital que diga "declare module" para que TS sepa 
// que esto describe a la librería instalada en node_modules
declare module 'minhash' {
  export class Minhash {
    constructor(options?: { numPerm?: number; seed?: number });
    update(str: string): void;
    hashvalues: number[];
  }

  export class LshIndex {
    constructor(options?: { threshold?: number; numPerm?: number; bands?: number; rows?: number });
    insert(key: string, minhash: Minhash): void;
    query(minhash: Minhash): string[];
  }
}
