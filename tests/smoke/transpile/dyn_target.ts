export const val: number = 11;
export function fn<T extends number>(x: T): number {
  return x * 2;
}
