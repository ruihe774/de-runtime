throw new Error("type-only module must not be evaluated");
export interface Thrown {
  a: number;
}
export type ThrownT = string;
export class ThrownClass {}
export const thrownValue = 1;
