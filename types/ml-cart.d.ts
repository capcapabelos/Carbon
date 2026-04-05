declare module 'ml-cart' {
  export class DecisionTreeClassifier {
    constructor(options?: Record<string, any>);
    train(x: number[][], y: number[]): void;
    predict(x: number[][]): number[];
    toJSON(): any;
    static fromJSON(json: any): DecisionTreeClassifier;
  }
  export class DecisionTreeRegression {
    constructor(options?: Record<string, any>);
    train(x: number[][], y: number[]): void;
    predict(x: number[][]): number[];
    toJSON(): any;
    static fromJSON(json: any): DecisionTreeRegression;
  }
}
